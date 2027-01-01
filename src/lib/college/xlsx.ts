/**
 * Writes an Excel workbook in the browser: a ZIP of a few XML files, made with the ZIP writer of Chip Lab. Numbers stay numbers and everything
 * else is text, so nothing in a name or a title can run as a formula. No macros, no links, no styles but a bold heading row.
 */
import { makeZip } from "@/features/chip-lab/projects/zip";

export interface Sheet {
  name: string;
  rows: unknown[][];
  /** Rows at the top that stay in view and are bold: the heading. Counted from 1. */
  heading?: number;
}

const xml = (s: string) =>
  s
    // Characters that XML can't hold at all.
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

/** 1 is A, 27 is AA. */
export function column(n: number): string {
  let s = "";
  for (let i = n; i > 0; i = Math.floor((i - 1) / 26)) s = String.fromCharCode(65 + ((i - 1) % 26)) + s;
  return s;
}

/** Excel allows 31 characters without []:*?/\ and wants every name once. */
export function sheetNames(names: string[]): string[] {
  const seen = new Set<string>();
  return names.map((raw) => {
    const base = raw.replace(/[[\]:*?/\\]/g, " ").replace(/^'+|'+$/g, "").trim().slice(0, 31) || "Sheet";
    let name = base;
    for (let i = 2; seen.has(name.toLowerCase()); i++) name = `${base.slice(0, 31 - ` ${i}`.length)} ${i}`;
    seen.add(name.toLowerCase());
    return name;
  });
}

function sheetXml(s: Sheet): string {
  const wide = Math.max(1, ...s.rows.map((r) => r.length));
  const width = (i: number) => Math.min(48, Math.max(8, ...s.rows.slice(0, 500).map((r) => String(r[i] ?? "").length + 2)));
  const cell = (v: unknown, r: number, c: number) => {
    if (v === null || v === undefined || v === "") return "";
    const at = `r="${column(c + 1)}${r + 1}"${s.heading && r < s.heading ? ' s="1"' : ""}`;
    if (typeof v === "number" && Number.isFinite(v)) return `<c ${at}><v>${v}</v></c>`;
    return `<c ${at} t="inlineStr"><is><t xml:space="preserve">${xml(String(v).slice(0, 32767))}</t></is></c>`;
  };
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
    `<sheetViews><sheetView workbookViewId="0">${s.heading ? `<pane ySplit="${s.heading}" topLeftCell="A${s.heading + 1}" activePane="bottomLeft" state="frozen"/>` : ""}</sheetView></sheetViews>` +
    `<cols>${Array.from({ length: wide }, (_, i) => `<col min="${i + 1}" max="${i + 1}" width="${width(i)}" customWidth="1"/>`).join("")}</cols>` +
    `<sheetData>${s.rows.map((r, i) => `<row r="${i + 1}">${r.map((v, c) => cell(v, i, c)).join("")}</row>`).join("")}</sheetData></worksheet>`
  );
}

export function makeXlsx(sheets: Sheet[], when = new Date()): Uint8Array {
  const names = sheetNames(sheets.map((s) => s.name));
  const head = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n`;
  const main = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
  const rel = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
  const pack = "http://schemas.openxmlformats.org/package/2006";
  const type = "application/vnd.openxmlformats-officedocument.spreadsheetml";
  return makeZip(
    [
      {
        name: "[Content_Types].xml",
        text: `${head}<Types xmlns="${pack}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${type}.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="${type}.styles+xml"/>${names.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="${type}.worksheet+xml"/>`).join("")}</Types>`,
      },
      { name: "_rels/.rels", text: `${head}<Relationships xmlns="${pack}/relationships"><Relationship Id="rId1" Type="${rel}/officeDocument" Target="xl/workbook.xml"/></Relationships>` },
      { name: "xl/workbook.xml", text: `${head}<workbook xmlns="${main}" xmlns:r="${rel}"><sheets>${names.map((n, i) => `<sheet name="${xml(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets></workbook>` },
      {
        name: "xl/_rels/workbook.xml.rels",
        text: `${head}<Relationships xmlns="${pack}/relationships">${names.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${rel}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("")}<Relationship Id="rId${names.length + 1}" Type="${rel}/styles" Target="styles.xml"/></Relationships>`,
      },
      {
        name: "xl/styles.xml",
        text: `${head}<styleSheet xmlns="${main}"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`,
      },
      ...sheets.map((s, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, text: sheetXml(s) })),
    ],
    when,
  );
}
