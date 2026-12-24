/**
 * Bringing files into a project: several files at once, or a ZIP archive with its folders.
 *
 * Two steps, so nothing lands in a project unseen:
 *   1. readFiles() / readZip() turn what the learner picked into candidates, and planImport() works out what would
 *      happen to each one (added, clashes with an existing file, left out and why). This is the preview.
 *   2. applyImport() makes the new files map from that plan and the learner's choices.
 *
 * Contents are only ever read as text. Nothing is run, and nothing is decided by the extension alone: a file must
 * have an accepted extension and be valid UTF-8 text without NUL bytes or a known binary signature.
 */
import { isSafePath } from "../compiler/compile-core";
import { decodeText, extensionOf, HDL_UPLOAD_EXTENSIONS } from "../project-workspace/file-types";
import { readZipEntry, zipEntries, ZipError } from "../project-workspace/zip-read";
import { MAX_FILE_CHARS, MAX_PROJECT_BYTES, MAX_PROJECT_FILES, MAX_PROJECT_SIZE, PROJECT_FILE, allFolders, baseName, freePath, isTestbenchName, parseConfig, pathProblem, projectBytes, serializeConfig } from "./project-files";

/** Size limits for uploads and imports. The project's own limits (project-files.ts) match the database's. */
export const IMPORT_LIMITS = {
  /** One picked file, before it is read. Text of MAX_FILE_CHARS characters can take up to 4 bytes each. */
  maxFileBytes: MAX_FILE_CHARS * 4,
  /** One ZIP archive, before it is opened. */
  maxZipBytes: 10 * 1024 * 1024,
  maxFileChars: MAX_FILE_CHARS,
  maxProjectFiles: MAX_PROJECT_FILES,
  maxProjectBytes: MAX_PROJECT_BYTES,
};
export type ImportLimits = typeof IMPORT_LIMITS;

/** Extensions a project holds. VHDL can be kept and edited, not compiled. */
export const PROJECT_EXTENSIONS = HDL_UPLOAD_EXTENSIONS;
export const PROJECT_ACCEPT = PROJECT_EXTENSIONS.map((e) => `.${e}`).join(",");

export interface Candidate {
  /** The name as picked, or the path inside the archive. */
  source: string;
  text?: string;
  /** Why it can't be used. */
  problem?: string;
}

const kb = (n: number) => (n >= 1024 * 1024 ? `${+(n / 1024 / 1024).toFixed(1)} MB` : `${Math.ceil(n / 1024)} KB`);

/** First bytes of formats that can pass as text: PDF, ZIP, ELF, and the like. */
const SIGNATURES: [number[], string][] = [
  [[0x25, 0x50, 0x44, 0x46, 0x2d], "a PDF"],
  [[0x50, 0x4b, 0x03, 0x04], "a ZIP archive"],
  [[0x7f, 0x45, 0x4c, 0x46], "a program"],
  [[0x1f, 0x8b], "compressed data"],
];

/** The file's text, or why it isn't accepted. Line endings become \n, so the same file always compares equal. */
export function readText(name: string, bytes: Uint8Array, limits: ImportLimits = IMPORT_LIMITS): { text: string } | { problem: string } {
  const ext = extensionOf(name);
  if (!PROJECT_EXTENSIONS.includes(ext)) return { problem: `${ext ? `.${ext} files aren't` : "A file without an extension isn't"} accepted in a project. Accepted: ${PROJECT_EXTENSIONS.map((e) => `.${e}`).join(", ")}.` };
  if (bytes.length > limits.maxFileBytes) return { problem: `Too big (${kb(bytes.length)}; ${kb(limits.maxFileBytes)} at most).` };
  const sig = SIGNATURES.find(([s]) => s.every((b, i) => bytes[i] === b));
  if (sig) return { problem: `Its name ends in .${ext}, but it is ${sig[1]}, not text.` };
  const text = decodeText(bytes);
  if (text === null) return { problem: `Its name ends in .${ext}, but its contents aren't plain UTF-8 text.` };
  if (text.length > limits.maxFileChars) return { problem: `Over ${limits.maxFileChars.toLocaleString("en")} characters, the most one file can hold.` };
  return { text: text.replace(/\r\n?/g, "\n") };
}

/** Files left by operating systems and version control: skipped without fuss. */
const isClutter = (path: string) => {
  const parts = path.split("/");
  return parts.includes("__MACOSX") || parts.some((p) => p === ".git" || p === ".svn") || /^(\.DS_Store|Thumbs\.db|desktop\.ini|\._.*)$/i.test(parts[parts.length - 1]);
};

/**
 * A path as given in an archive or file name -> a project path. Paths that point outside the project (absolute, a
 * drive letter, or "..") are refused, never rewritten into something that looks fine. Other characters a project
 * path can't have become _.
 */
export function cleanPath(raw: string): { path: string; renamed: boolean } | { problem: string } {
  const p = raw.replace(/\\/g, "/");
  if (/[\u0000-\u001f\u007f]/.test(p)) return { problem: "Its name has control characters." };
  if (p.startsWith("/") || /^[A-Za-z]:/.test(p)) return { problem: "It has an absolute path, which could point outside the project." };
  const parts = p.split("/").filter((s) => s !== "" && s !== ".");
  if (parts.includes("..")) return { problem: 'Its path uses "..", which could point outside the project.' };
  const clean = parts.map((s) => s.replace(/[^A-Za-z0-9_.-]/g, "_").replace(/^[.-]+/, "_")).join("/");
  if (!clean) return { problem: "It has no usable name." };
  if (clean.length > 128) return { problem: "Its path is longer than 128 characters." };
  if (!isSafePath(clean)) return { problem: "Its name can't be used in a project." };
  return { path: clean, renamed: clean !== p };
}

/** Where a loose file goes when no folder is chosen: headers to include, testbenches to tb, notes to docs, ... */
export function suggestedFolder(name: string): string {
  const ext = extensionOf(name);
  if (ext === "vh" || ext === "svh") return "include";
  if (ext === "md" || ext === "txt") return "docs";
  if (ext === "json" || ext === "tcl") return "config";
  return isTestbenchName(name) || /(^|_)test/i.test(baseName(name)) ? "tb" : "rtl";
}

export async function readFiles(files: File[], limits: ImportLimits = IMPORT_LIMITS): Promise<Candidate[]> {
  const out: Candidate[] = [];
  for (const f of files) {
    if (f.size > limits.maxFileBytes) {
      out.push({ source: f.name, problem: `Too big (${kb(f.size)}; ${kb(limits.maxFileBytes)} at most).` });
      continue;
    }
    try {
      out.push({ source: f.name, ...readText(f.name, new Uint8Array(await f.arrayBuffer()), limits) });
    } catch {
      out.push({ source: f.name, problem: "The browser couldn't read it." });
    }
  }
  return out;
}

export interface ZipContents {
  candidates: Candidate[];
  /** The one folder everything in the archive is in, if there is one. */
  outerFolder: string | null;
}

/** Opens a ZIP archive. Throws ZipError when the archive itself can't be read. */
export async function readZip(bytes: Uint8Array, limits: ImportLimits = IMPORT_LIMITS): Promise<ZipContents> {
  if (bytes.length > limits.maxZipBytes) throw new ZipError(`This archive is too big (${kb(bytes.length)}; ${kb(limits.maxZipBytes)} at most).`);
  const entries = zipEntries(bytes).filter((e) => !/[\\/]$/.test(e.name) && !isClutter(e.name.replace(/\\/g, "/")));
  if (!entries.length) throw new ZipError("There are no files in this archive.");
  const candidates: Candidate[] = [];
  let room = limits.maxProjectBytes * 4;
  for (const e of entries) {
    const c = cleanPath(e.name);
    if ("problem" in c) {
      candidates.push({ source: e.name, problem: c.problem });
      continue;
    }
    if (!PROJECT_EXTENSIONS.includes(extensionOf(e.name))) {
      candidates.push({ source: e.name, ...readText(e.name, new Uint8Array(), limits) });
      continue;
    }
    if (room <= 0) {
      candidates.push({ source: e.name, problem: "Not read: the files before it already fill a project." });
      continue;
    }
    try {
      const data = await readZipEntry(bytes, e, limits.maxFileBytes);
      room -= data.length;
      candidates.push({ source: e.name, ...readText(e.name, data, limits) });
    } catch (err) {
      candidates.push({ source: e.name, problem: err instanceof ZipError ? err.message : "It couldn't be unpacked (the archive may be damaged)." });
    }
  }
  const good = candidates.filter((c) => c.text !== undefined).map((c) => c.source.replace(/\\/g, "/").replace(/^(\.\/)+/, ""));
  const first = good[0]?.includes("/") ? good[0].split("/")[0] : null;
  return { candidates, outerFolder: first && good.every((g) => g.startsWith(`${first}/`)) ? first : null };
}

/** Folder names that mean something in a project, so a lone "rtl/" isn't taken for a wrapper around it. */
const MEANINGFUL = /^(rtl|src|source|sources|hdl|include|inc|headers|tb|test|tests|testbench|sim|docs?|config|scripts?|ip|lib)$/i;
export const isWrapperFolder = (folder: string | null) => !!folder && !MEANINGFUL.test(folder);

export type ClashChoice = "keep-both" | "replace" | "skip";

export interface ImportRow {
  source: string;
  /** Where it goes in the project (empty for a file that is left out). */
  path: string;
  text: string;
  status: "add" | "clash" | "same" | "left-out" | "settings";
  /** Why it is left out, or something worth knowing (a changed name). */
  note?: string;
}

export interface ImportPlan {
  rows: ImportRow[];
}

export interface PlanOptions {
  existing: Record<string, string>;
  folders: string[];
  /** Put everything in this folder ("" = the project root), or null to pick a folder by file type. */
  folder: string | null;
  /** An outer folder to leave out of the paths. */
  strip?: string | null;
  /** Take over the archive's own project settings (a new project), instead of leaving them out. */
  takeSettings?: boolean;
}

/** What importing these candidates would do. Changes nothing. */
export function planImport(candidates: Candidate[], o: PlanOptions): ImportPlan {
  const rows: ImportRow[] = [];
  const existing = Object.keys(o.existing);
  const byLower = new Map(existing.map((p) => [p.toLowerCase(), p]));
  const taken = new Map<string, string>();
  const placed: string[] = [];
  const leave = (source: string, note: string) => rows.push({ source, path: "", text: "", status: "left-out", note });
  for (const c of candidates) {
    if (c.text === undefined) {
      leave(c.source, c.problem ?? "It couldn't be read.");
      continue;
    }
    let raw = c.source.replace(/\\/g, "/").replace(/^(\.\/)+/, "");
    if (o.strip && raw.startsWith(`${o.strip}/`)) raw = raw.slice(o.strip.length + 1);
    if (raw === PROJECT_FILE) {
      if (o.takeSettings) rows.push({ source: c.source, path: PROJECT_FILE, text: serializeConfig(parseConfig(c.text)), status: "settings", note: "Project settings (top module, include folders, macros)" });
      else leave(c.source, "Project settings of another project: this project keeps its own.");
      continue;
    }
    if (raw === "README.txt" && /\nExported from Chip Lab\.\n*$/.test(c.text)) {
      leave(c.source, "The note Chip Lab adds to every export.");
      continue;
    }
    const cleaned = cleanPath(raw);
    if ("problem" in cleaned) {
      leave(c.source, cleaned.problem);
      continue;
    }
    const dir = o.folder ?? (cleaned.path.includes("/") ? "" : suggestedFolder(cleaned.path));
    const path = dir ? `${dir}/${cleaned.path}` : cleaned.path;
    const twin = taken.get(path.toLowerCase());
    if (twin !== undefined) {
      leave(c.source, `Two files would both be ${path} (the other is ${twin}). Only the first is used.`);
      continue;
    }
    const note = cleaned.renamed ? "Characters a file name can't have here were replaced with _." : undefined;
    const here = byLower.get(path.toLowerCase());
    if (here !== undefined) {
      taken.set(path.toLowerCase(), c.source);
      rows.push({ source: c.source, path: here, text: c.text, status: o.existing[here] === c.text ? "same" : "clash", note });
      continue;
    }
    const problem = pathProblem(path, [...existing, ...placed], allFolders([...existing, ...placed], o.folders), "file");
    if (problem) {
      leave(c.source, problem);
      continue;
    }
    taken.set(path.toLowerCase(), c.source);
    placed.push(path);
    rows.push({ source: c.source, path, text: c.text, status: "add", note });
  }
  return { rows };
}

export interface AppliedImport {
  files: Record<string, string>;
  added: string[];
  replaced: string[];
  /** Why the result wouldn't fit in a project, if so (nothing should then be imported). */
  problem?: string;
}

/** The project's files after the import. Files the import doesn't name are never touched. */
export function applyImport(existing: Record<string, string>, plan: ImportPlan, clash: ClashChoice, limits: ImportLimits = IMPORT_LIMITS): AppliedImport {
  const files = { ...existing };
  const added: string[] = [];
  const replaced: string[] = [];
  const planned = plan.rows.map((r) => r.path);
  for (const r of plan.rows) {
    if (r.status === "add" || r.status === "settings") {
      files[r.path] = r.text;
      if (r.status === "add") added.push(r.path);
    } else if (r.status === "clash" && clash === "replace") {
      files[r.path] = r.text;
      replaced.push(r.path);
    } else if (r.status === "clash" && clash === "keep-both") {
      const p = freePath(r.path, [...Object.keys(files), ...planned], "new");
      files[p] = r.text;
      added.push(p);
    }
  }
  const n = Object.keys(files).length;
  const bytes = projectBytes(files);
  let problem: string | undefined;
  if (n > limits.maxProjectFiles) problem = `The project would have ${n} files; ${limits.maxProjectFiles} is the most it can hold.`;
  else if (bytes > limits.maxProjectBytes) problem = `The project's files would hold ${bytes.toLocaleString("en")} bytes of text; ${limits.maxProjectBytes.toLocaleString("en")} (about ${MAX_PROJECT_SIZE}) is the most it can hold.`;
  return { files, added, replaced, ...(problem ? { problem } : {}) };
}

export { ZipError };
