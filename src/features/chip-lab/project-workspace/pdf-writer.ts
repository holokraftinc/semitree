/**
 * A small PDF writer for Chip Lab's text reports (A4, standard fonts, no images, no scripts).
 *
 * It uses the built-in Helvetica, Helvetica-Bold and Courier fonts (WinAnsi encoding), wraps lines to the page width
 * and starts new pages as needed. Characters the standard fonts can't show are replaced with "?". The result opens in
 * any PDF reader; nothing in it is executable.
 */

export type PdfLineStyle = "title" | "heading" | "body" | "mono" | "small";
export interface PdfLine {
  text: string;
  style?: PdfLineStyle;
}

// Helvetica glyph widths (1/1000 em) for characters 32..126, from the standard font metrics.
const HELV = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722,
  722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556,
  556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584,
];

const STYLE: Record<PdfLineStyle, { font: "F1" | "F2" | "F3"; size: number; gap: number }> = {
  title: { font: "F2", size: 17, gap: 8 },
  heading: { font: "F2", size: 12, gap: 6 },
  body: { font: "F1", size: 10, gap: 2 },
  mono: { font: "F3", size: 8.5, gap: 1 },
  small: { font: "F1", size: 8, gap: 1 },
};

// Unicode → WinAnsi (cp1252) for the characters reports commonly use.
const CP1252: Record<number, number> = { 0x2013: 0x96, 0x2014: 0x97, 0x2018: 0x91, 0x2019: 0x92, 0x201c: 0x93, 0x201d: 0x94, 0x2022: 0x95, 0x2026: 0x85, 0x20ac: 0x80, 0x2122: 0x99 };

/** The text as WinAnsi bytes in a JS string (one char per byte); unknown characters become "?". */
export function toWinAnsi(s: string): string {
  let out = "";
  for (const ch of s) {
    const c = ch.codePointAt(0)!;
    if (c === 9) out += "    ";
    else if ((c >= 32 && c <= 126) || (c >= 0xa0 && c <= 0xff)) out += String.fromCharCode(c);
    else if (CP1252[c]) out += String.fromCharCode(CP1252[c]);
    else if (c === 0x2192) out += "->";
    else if (c === 0x2713) out += "v";
    else out += "?";
  }
  return out;
}

function width(s: string, style: PdfLineStyle): number {
  const st = STYLE[style];
  if (st.font === "F3") return s.length * 0.6 * st.size;
  let w = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    w += c >= 32 && c <= 126 ? HELV[c - 32] : 556;
  }
  return (w / 1000) * st.size * (st.font === "F2" ? 1.06 : 1);
}

/** Splits one line into pieces that fit maxWidth (by words; very long words are cut). */
export function wrap(s: string, style: PdfLineStyle, maxWidth: number): string[] {
  if (width(s, style) <= maxWidth) return [s];
  const out: string[] = [];
  let cur = "";
  for (const word of s.split(/(\s+)/)) {
    const next = cur + word;
    if (width(next, style) <= maxWidth) {
      cur = next;
      continue;
    }
    if (cur.trim()) out.push(cur.trimEnd());
    cur = word.trimStart();
    while (width(cur, style) > maxWidth) {
      let n = cur.length;
      while (n > 1 && width(cur.slice(0, n), style) > maxWidth) n--;
      out.push(cur.slice(0, n));
      cur = cur.slice(n);
    }
  }
  if (cur.trim()) out.push(cur.trimEnd());
  return out.length ? out : [""];
}

const esc = (s: string) => s.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");

/** Builds a PDF from lines of text. `title` goes into the document information. */
export function makePdf(title: string, lines: PdfLine[]): Uint8Array {
  const W = 595.28;
  const H = 841.89;
  const M = 50;
  const maxW = W - 2 * M;
  const pages: string[] = [];
  let ops: string[] = [];
  let y = H - M;
  const footer = (n: number) => `BT /F1 7.5 Tf ${M} 28 Td (${esc(toWinAnsi(`${title} - page ${n}`))}) Tj ET`;
  const newPage = () => {
    ops.push(footer(pages.length + 1));
    pages.push(ops.join("\n"));
    ops = [];
    y = H - M;
  };
  for (const line of lines) {
    const style = line.style ?? "body";
    const st = STYLE[style];
    const lead = st.size * 1.3;
    if (style === "heading" || style === "title") y -= st.gap;
    for (const piece of wrap(toWinAnsi(line.text), style, maxW)) {
      if (y - lead < M) newPage();
      y -= lead;
      ops.push(`BT /${st.font} ${st.size} Tf ${M} ${y.toFixed(2)} Td (${esc(piece)}) Tj ET`);
    }
    y -= st.gap;
  }
  if (ops.length || pages.length === 0) newPage();

  // Objects: 1 catalog, 2 pages, 3-5 fonts, 6 info, then a page + content pair per page.
  const objs: string[] = [];
  const pageIds = pages.map((_, i) => 7 + i * 2);
  objs[1] = "<< /Type /Catalog /Pages 2 0 R >>";
  objs[2] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pages.length} >>`;
  objs[3] = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>";
  objs[4] = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>";
  objs[5] = "<< /Type /Font /Subtype /Type1 /BaseFont /Courier /Encoding /WinAnsiEncoding >>";
  objs[6] = `<< /Title (${esc(toWinAnsi(title))}) /Producer (Chip Lab) >>`;
  pages.forEach((content, i) => {
    const pid = pageIds[i];
    objs[pid] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /Font << /F1 3 0 R /F2 4 0 R /F3 5 0 R >> >> /Contents ${pid + 1} 0 R >>`;
    objs[pid + 1] = `<< /Length ${content.length} >>\nstream\n${content}\nendstream`;
  });
  let out = "%PDF-1.4\n%\xe2\xe3\xcf\xd3\n";
  const offsets: number[] = [];
  for (let i = 1; i < objs.length; i++) {
    offsets[i] = out.length;
    out += `${i} 0 obj\n${objs[i]}\nendobj\n`;
  }
  const xref = out.length;
  out += `xref\n0 ${objs.length}\n0000000000 65535 f \n`;
  for (let i = 1; i < objs.length; i++) out += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  out += `trailer\n<< /Size ${objs.length} /Root 1 0 R /Info 6 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  const bytes = new Uint8Array(out.length);
  for (let i = 0; i < out.length; i++) bytes[i] = out.charCodeAt(i) & 0xff;
  return bytes;
}
