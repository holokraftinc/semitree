/**
 * Takes the text out of an uploaded specification, without running anything in it.
 *
 * - Markdown and TXT: decoded as UTF-8 (must be valid text). Shown as plain text, never turned into HTML.
 * - DOCX: the archive is opened with the ZIP reader in zip-read.ts and only word/document.xml is read. Paragraphs,
 *   tabs, line breaks and text runs are picked out with a small tokenizer; DTDs and entity definitions are never
 *   processed, so no external entity or "billion laughs" expansion can happen. Macro-enabled documents are refused.
 * - PDF: parsed by a PDF text library inside a dedicated worker that is stopped after 30 seconds. Only the text
 *   layer is read (getTextContent); scripts, forms and fonts are not run or loaded. A scanned PDF has no text layer,
 *   which is reported honestly instead of guessing (no OCR).
 *
 * Every path caps the text at MAX_SPEC_CHARS.
 */
import { DOCX_MIME, decodeText } from "./file-types";
import { readZipEntry, zipEntries, ZipError } from "./zip-read";

export const MAX_SPEC_CHARS = 500_000;
const MAX_DOCX_XML_BYTES = 30 * 1024 * 1024;
export const PDF_TIMEOUT_MS = 30_000;
export const PDF_MAX_PAGES = 500;

export interface Extracted {
  text: string;
  /** How the text was obtained, as stored with the version. */
  extraction: "plain" | "pdf" | "docx" | "none";
  /** Shown with the version: what was or wasn't extracted. */
  note: string;
}

function cap(text: string, note: string): { text: string; note: string } {
  if (text.length <= MAX_SPEC_CHARS) return { text, note };
  return { text: text.slice(0, MAX_SPEC_CHARS), note: `${note} Only the first ${MAX_SPEC_CHARS.toLocaleString("en-IN")} characters were kept.`.trim() };
}

export function extractPlain(bytes: Uint8Array): Extracted {
  const t = decodeText(bytes);
  if (t === null) return { text: "", extraction: "none", note: "The file isn't valid UTF-8 text, so no text was taken from it." };
  const c = cap(t.replace(/\r\n?/g, "\n"), "");
  return { text: c.text, extraction: "plain", note: c.note };
}

const ENTITY: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
function decodeXmlText(s: string): string {
  return s.replace(/&(#x[0-9a-fA-F]{1,6}|#[0-9]{1,7}|[a-z]{2,4});/g, (m, e: string) => {
    if (e[0] === "#") {
      const n = e[1] === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : "";
    }
    return ENTITY[e] ?? m;
  });
}

/** The text of a WordprocessingML document.xml: paragraphs become lines, w:tab a tab, w:br/w:cr a line break. */
export function docxXmlToText(xml: string): string {
  const out: string[] = [];
  const re = /<(\/?)w:(p|t|tab|br|cr)\b[^>]*?(\/?)>/g;
  let inText = false;
  let textStart = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml))) {
    const [whole, close, tag, selfClose] = m;
    if (tag === "t") {
      if (!close && !selfClose) {
        inText = true;
        textStart = m.index + whole.length;
      } else if (close && inText) {
        out.push(decodeXmlText(xml.slice(textStart, m.index)));
        inText = false;
      }
    } else if (!inText) {
      if (tag === "p" && close) out.push("\n");
      else if (tag === "tab" && !close) out.push("\t");
      else if ((tag === "br" || tag === "cr") && !close) out.push("\n");
    }
  }
  return out.join("").replace(/\n{3,}/g, "\n\n").trim();
}

export async function extractDocx(bytes: Uint8Array): Promise<Extracted> {
  try {
    const entries = zipEntries(bytes);
    const types = entries.find((e) => e.name === "[Content_Types].xml");
    if (types) {
      const t = new TextDecoder().decode(await readZipEntry(bytes, types, 1024 * 1024));
      if (/macroEnabled/i.test(t)) return { text: "", extraction: "none", note: "Macro-enabled Word files aren't read. Save it as a normal .docx and upload again." };
    }
    const doc = entries.find((e) => e.name === "word/document.xml");
    if (!doc) return { text: "", extraction: "none", note: "This doesn't look like a Word document (no document text found)." };
    const xml = new TextDecoder().decode(await readZipEntry(bytes, doc, MAX_DOCX_XML_BYTES));
    const c = cap(docxXmlToText(xml), "Text only: pictures, tables' layout, headers, footers and comments aren't included.");
    return c.text ? { text: c.text, extraction: "docx", note: c.note } : { text: "", extraction: "none", note: "The document has no text that could be read." };
  } catch (e) {
    return { text: "", extraction: "none", note: e instanceof ZipError ? e.message : "The Word file couldn't be read." };
  }
}

// ---------------------------------------------------------------------------------------------- PDF (worker)

type PdfWorkerReply = { ok: true; text: string; pages: number; readPages: number } | { ok: false; message: string };

/** Overridable in tests. */
export let makePdfWorker = (): Worker => new Worker(new URL("./pdf-text.worker.ts", import.meta.url), { type: "module", name: "chip-lab-pdf-text" });
export function setPdfWorkerFactory(f: () => Worker) {
  makePdfWorker = f;
}

export function extractPdf(bytes: Uint8Array, timeoutMs = PDF_TIMEOUT_MS): Promise<Extracted> {
  return new Promise((resolve) => {
    let w: Worker;
    try {
      w = makePdfWorker();
    } catch {
      resolve({ text: "", extraction: "none", note: "This browser can't read PDF text. The file is kept as it is." });
      return;
    }
    const timer = setTimeout(() => {
      w.terminate();
      resolve({ text: "", extraction: "none", note: "Reading the PDF took too long and was stopped. The file is kept as it is." });
    }, timeoutMs);
    w.onmessage = (ev: MessageEvent<PdfWorkerReply>) => {
      // The PDF library announces itself with its own messages; only our reply has a boolean "ok".
      if (!ev.data || typeof (ev.data as { ok?: unknown }).ok !== "boolean") return;
      clearTimeout(timer);
      w.terminate();
      const r = ev.data;
      if (!r.ok) {
        resolve({ text: "", extraction: "none", note: `No text could be taken from this PDF${r.message ? ` (${r.message})` : ""}. The file is kept as it is.` });
        return;
      }
      const text = r.text.replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
      if (!text) {
        resolve({ text: "", extraction: "none", note: `The PDF has ${r.pages} page${r.pages === 1 ? "" : "s"} but no text layer (it may be scanned). No text recognition is done; the file is kept as it is.` });
        return;
      }
      const partial = r.readPages < r.pages ? ` Only the first ${r.readPages} of ${r.pages} pages were read.` : "";
      const c = cap(text, `Text layer of ${r.readPages} page${r.readPages === 1 ? "" : "s"}; layout, pictures and tables' structure aren't kept.${partial}`);
      resolve({ text: c.text, extraction: "pdf", note: c.note });
    };
    w.onerror = () => {
      clearTimeout(timer);
      w.terminate();
      resolve({ text: "", extraction: "none", note: "The PDF couldn't be read. The file is kept as it is." });
    };
    const copy = bytes.slice();
    w.postMessage({ data: copy, maxPages: PDF_MAX_PAGES, maxChars: MAX_SPEC_CHARS }, [copy.buffer]);
  });
}

/** Text of a specification upload, by its type. */
export async function extractSpecText(bytes: Uint8Array, mime: string): Promise<Extracted> {
  if (mime === "text/markdown" || mime === "text/plain") return extractPlain(bytes);
  if (mime === DOCX_MIME) return extractDocx(bytes);
  if (mime === "application/pdf") return extractPdf(bytes);
  return { text: "", extraction: "none", note: "No text is taken from this kind of file." };
}
