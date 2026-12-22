/**
 * Which files a project accepts, and checks that a file's contents match its name.
 *
 * The type is decided by the extension and then confirmed from the first bytes (a PDF must start with %PDF-, a DOCX
 * must be a ZIP archive, a text file must be valid UTF-8 without NUL bytes). Storage gets only the type decided here,
 * and the database checks it again against the bucket's allow-list.
 */

export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;

export const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

export type SpecFormat = "pdf" | "markdown" | "text" | "docx";

/** Specification files: PDF, Markdown, plain text and Word (DOCX). */
export const SPEC_EXTENSIONS: Record<string, { mime: string; format: SpecFormat }> = {
  pdf: { mime: "application/pdf", format: "pdf" },
  md: { mime: "text/markdown", format: "markdown" },
  markdown: { mime: "text/markdown", format: "markdown" },
  txt: { mime: "text/plain", format: "text" },
  docx: { mime: DOCX_MIME, format: "docx" },
};

/** Documents and generated outputs kept with a project (not HDL sources, which live in the project's files). */
export const ARTIFACT_EXTENSIONS: Record<string, string> = {
  pdf: "application/pdf",
  md: "text/markdown",
  markdown: "text/markdown",
  txt: "text/plain",
  log: "text/plain",
  rpt: "text/plain",
  vcd: "text/plain",
  sdc: "text/plain",
  xdc: "text/plain",
  csv: "text/csv",
  json: "application/json",
  docx: DOCX_MIME,
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  zip: "application/zip",
  gz: "application/gzip",
};

/** HDL and text files that go into the project's own file list (editable in the workspace). */
export const HDL_UPLOAD_EXTENSIONS = ["v", "sv", "vh", "svh", "vhd", "vhdl", "md", "txt", "json", "tcl"];

export const extensionOf = (name: string): string => {
  const base = name.split(/[\\/]/).pop() ?? name;
  const i = base.lastIndexOf(".");
  return i > 0 ? base.slice(i + 1).toLowerCase() : "";
};

const TEXT_MIMES = new Set(["text/plain", "text/markdown", "text/csv", "application/json"]);

const startsWith = (b: Uint8Array, sig: number[]) => sig.every((x, i) => b[i] === x);

/** Decodes UTF-8 text, or returns null if the bytes aren't text (invalid UTF-8 or NUL bytes). A BOM is dropped. */
export function decodeText(bytes: Uint8Array): string | null {
  if (bytes.includes(0)) return null;
  try {
    const t = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return t.charCodeAt(0) === 0xfeff ? t.slice(1) : t;
  } catch {
    return null;
  }
}

/** Why these bytes don't match the type their name says, or null if they do. */
export function contentProblem(bytes: Uint8Array, mime: string): string | null {
  if (mime === "application/pdf") return startsWith(bytes, [0x25, 0x50, 0x44, 0x46, 0x2d]) ? null : "This file's contents aren't a PDF.";
  if (mime === DOCX_MIME || mime === "application/zip") return startsWith(bytes, [0x50, 0x4b, 0x03, 0x04]) ? null : "This file's contents aren't a valid Word/ZIP file.";
  if (mime === "image/png") return startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]) ? null : "This file's contents aren't a PNG picture.";
  if (mime === "image/jpeg") return startsWith(bytes, [0xff, 0xd8, 0xff]) ? null : "This file's contents aren't a JPEG picture.";
  if (mime === "application/gzip") return startsWith(bytes, [0x1f, 0x8b]) ? null : "This file's contents aren't gzip-compressed.";
  if (TEXT_MIMES.has(mime)) return decodeText(bytes) === null ? "This file isn't plain UTF-8 text." : null;
  return "This file type isn't accepted.";
}

export type Checked = { ok: true; mime: string; ext: string } | { ok: false; message: string };

/** Checks an upload against a table of extensions: size, extension and contents. */
export function checkUpload(name: string, bytes: Uint8Array, allowed: Record<string, string>): Checked {
  const ext = extensionOf(name);
  const mime = allowed[ext];
  if (!mime) return { ok: false, message: `.${ext || "?"} files aren't accepted here. Accepted: ${[...new Set(Object.keys(allowed))].map((e) => `.${e}`).join(", ")}.` };
  if (bytes.length === 0) return { ok: false, message: "This file is empty." };
  if (bytes.length > MAX_UPLOAD_BYTES) return { ok: false, message: "Files can be at most 10 MB." };
  const problem = contentProblem(bytes, mime);
  return problem ? { ok: false, message: problem } : { ok: true, mime, ext };
}

export const SPEC_MIME_BY_EXT: Record<string, string> = Object.fromEntries(Object.entries(SPEC_EXTENSIONS).map(([e, v]) => [e, v.mime]));

/** Hex SHA-256 of some bytes. */
export async function sha256Hex(bytes: Uint8Array | string): Promise<string> {
  const data = typeof bytes === "string" ? new TextEncoder().encode(bytes) : bytes;
  const d = await crypto.subtle.digest("SHA-256", data as BufferSource);
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** A display path for a project document: letters, digits, spaces and _ . ( ) - only, folders by /. */
export function cleanDocPath(path: string): string | null {
  const p = path.trim().replace(/\\/g, "/").replace(/\/+/g, "/").replace(/^\//, "");
  if (!p || p.length > 200 || p.endsWith("/")) return null;
  if (!/^[A-Za-z0-9_][A-Za-z0-9 _.()\-/]*$/.test(p)) return null;
  if (p.split("/").some((s) => s === "." || s === ".." || s === "")) return null;
  return p;
}

/** Turns an uploaded file's name into an allowed document name (unusual characters become _). */
export function docNameFor(fileName: string): string {
  const base = (fileName.split(/[\\/]/).pop() ?? "file").replace(/[^A-Za-z0-9 _.()-]/g, "_").replace(/^[^A-Za-z0-9_]+/, "");
  return (base || "file").slice(0, 120);
}
