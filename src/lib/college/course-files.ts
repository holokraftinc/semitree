/** Files of a course: which ones may be uploaded, uploading, opening and deleting them, and course pictures. Bucket: course-files. */
import { maybeSaved, type Answer, type Db } from "./api";
import { deleteMaterialRow, saveCourse, saveMaterial, type Course, type Material, type MaterialInput } from "./courses";
import { parseCsv } from "./csv";
import { logoInputError, redraw } from "./logo";

export const COURSE_BUCKET = "course-files";
export const MAX_FILE = 25 * 1024 * 1024;

/** Ending → the type it is stored as. Source files are stored as plain text, so a browser never runs one. */
const TYPES: Record<string, string> = {
  pdf: "application/pdf",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
  csv: "text/csv",
  zip: "application/zip",
  ppt: "application/vnd.ms-powerpoint",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  odp: "application/vnd.oasis.opendocument.presentation",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  odt: "application/vnd.oasis.opendocument.text",
  xls: "application/vnd.ms-excel",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ods: "application/vnd.oasis.opendocument.spreadsheet",
};
const SOURCE = ["v", "sv", "vh", "svh", "vhd", "vhdl", "tcl", "sdc", "xdc", "mem", "hex", "vcd"];
for (const e of ["txt", "md", ...SOURCE]) TYPES[e] = "text/plain";
export const ACCEPT = Object.keys(TYPES)
  .map((e) => `.${e}`)
  .join(",");

export const ending = (name: string) => /\.([a-z0-9]{1,5})$/i.exec(name)?.[1].toLowerCase() ?? "";
export function fileError(f: { name: string; size: number }): string | null {
  if (!TYPES[ending(f.name)]) return "This type of file can't be uploaded. Use a PDF, an image, a presentation, a document, a spreadsheet, Verilog or VHDL source, or a ZIP file.";
  if (f.size === 0) return "This file is empty.";
  if (f.size > MAX_FILE) return "Choose a file of up to 25 MB. For something larger, add a link to it.";
  return null;
}
/** The name people see and download: no path, no control characters, at most 200 characters with the ending kept. */
export function tidyName(name: string): string {
  // eslint-disable-next-line no-control-regex -- exactly those
  const n = name.replace(/[/\\\u0000-\u001f\u007f]/g, "_").trim();
  const e = ending(n);
  return n.length <= 200 ? n : `${n.slice(0, 199 - e.length)}.${e}`;
}
export const sizeText = (n: number | null) => (n === null ? "" : n < 1024 ? `${n} bytes` : n < 1024 * 1024 ? `${Math.round(n / 1024)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);

export const CATEGORIES = [
  { value: "lecture_notes", label: "Lecture notes" },
  { value: "presentation", label: "Presentation" },
  { value: "reading", label: "Reading" },
  { value: "image", label: "Image" },
  { value: "code_example", label: "Code example" },
  { value: "source_file", label: "Verilog source file" },
  { value: "testbench", label: "Testbench" },
  { value: "practice", label: "Practice file" },
  { value: "other", label: "Other" },
];
const KINDS: Record<string, string> = { note: "Note", link: "Link", lesson: "Semitree lesson", file: "File", code: "Code" };
export const categoryLabel = (m: { kind: string; category: string | null }) => CATEGORIES.find((c) => c.value === m.category)?.label ?? KINDS[m.kind] ?? "Material";
export function guessCategory(name: string): string {
  const e = ending(name);
  if (/^(ppt|pptx|odp)$/.test(e)) return "presentation";
  if (/^(png|jpg|jpeg|webp|gif)$/.test(e)) return "image";
  if (/^(v|sv|vh|svh|vhd|vhdl)$/.test(e)) return /(^|[_\-. ])(tb|testbench|test)([_\-. ]|$)/i.test(name) ? "testbench" : "source_file";
  if (e === "zip") return "practice";
  return "lecture_notes";
}

async function upload(db: Db, course: string, name: string, body: Blob, type: string): Promise<Answer<string>> {
  const path = `${course}/${crypto.randomUUID()}.${name}`;
  const { error } = await db.storage.from(COURSE_BUCKET).upload(path, body, { contentType: type, upsert: false });
  if (!error) return { data: path, error: null };
  const refused = /row-level|policy|unauthor/i.test(error.message);
  return { data: null, error: refused ? "The file couldn't be saved. A course holds up to 500 files and 500 MB. Delete some, or add a link instead." : "The file couldn't be uploaded. Check your connection and try again." };
}

/** Uploads the file, if there is one, then saves the material. The old file goes last, so nothing is lost when a step fails. */
export async function saveWithFile(db: Db, course: Pick<Course, "id" | "institution_id">, old: Material | null, v: Partial<MaterialInput>, file: File | null): Promise<string | null> {
  let path: string | null = null;
  if (file) {
    const bad = fileError(file);
    if (bad) return bad;
    const up = await upload(db, course.id, ending(file.name), file.slice(0, file.size, TYPES[ending(file.name)]), TYPES[ending(file.name)]);
    if (up.error !== null) return up.error;
    path = up.data;
  }
  const r = await saveMaterial(db, course, old?.id ?? null, path ? { ...v, file_path: path, file_name: tidyName(file!.name) } : v);
  if (r.error !== null) {
    if (path && !maybeSaved(r.error)) await db.storage.from(COURSE_BUCKET).remove([path]);
    return r.error;
  }
  if (path && old?.file_path) await db.storage.from(COURSE_BUCKET).remove([old.file_path]);
  return null;
}
/** The file goes first: the right to delete it hangs on the material, and a file nobody can find any more would stay forever. */
export async function deleteMaterial(db: Db, m: Material): Promise<string | null> {
  if (m.file_path) {
    const { error } = await db.storage.from(COURSE_BUCKET).remove([m.file_path]);
    if (error) return "The file couldn't be deleted. Please try again.";
  }
  return (await deleteMaterialRow(db, m.id)).error;
}
/** An address that works for ten minutes. With `download` the browser saves the file under its own name. */
export async function fileUrl(db: Db, m: Pick<Material, "file_path" | "file_name">, download: boolean): Promise<string | null> {
  if (!m.file_path) return null;
  const { data } = await db.storage.from(COURSE_BUCKET).createSignedUrl(m.file_path, 600, download ? { download: m.file_name ?? true } : undefined);
  return data?.signedUrl ?? null;
}
/** What a browser shows by itself. */
export const opensInBrowser = (m: Pick<Material, "file_path">) => /\.(pdf|png|jpe?g|webp|gif)$/.test(m.file_path ?? "");

export const pictureError = logoInputError;
export async function savePicture(db: Db, course: Pick<Course, "id" | "thumbnail_path">, file: File | null): Promise<string | null> {
  let path: string | null = null;
  if (file) {
    const bad = pictureError(file);
    if (bad) return bad;
    let blob: Blob;
    try {
      blob = await redraw(file, 960);
    } catch {
      return "That image couldn't be read. Try another one.";
    }
    const up = await upload(db, course.id, blob.type === "image/webp" ? "webp" : "png", blob, blob.type);
    if (up.error !== null) return up.error;
    path = up.data;
  }
  const saved = await saveCourse(db, course.id, { thumbnail_path: path });
  if (saved.error !== null) {
    if (path && !maybeSaved(saved.error)) await db.storage.from(COURSE_BUCKET).remove([path]);
    return saved.error;
  }
  if (course.thumbnail_path) await db.storage.from(COURSE_BUCKET).remove([course.thumbnail_path]);
  return null;
}

/** Roll numbers or email addresses out of a pasted list or a CSV file: the column that is named so, or else the first one. */
export function enrolLines(text: string): string[] {
  const clean = text.replace(/^\ufeff/, "");
  const heading = clean.split(/\r?\n|\r/, 1)[0];
  const separator = [",", ";", "\t"].find((s) => heading.includes(s)) ?? ",";
  const { records } = parseCsv(clean, separator);
  if (!records.length) return [];
  const names = records[0].cells.map((c) => c.toLowerCase().replace(/[^a-z]+/g, " ").trim());
  const email = names.findIndex((n) => /^(student )?e ?mail( address)?$/.test(n));
  const roll = names.findIndex((n) => /^(roll|register|registration)( ?(no|number))?$/.test(n));
  const at = email >= 0 ? email : roll;
  return (at >= 0 ? records.slice(1) : records).map((r) => (r.cells[Math.max(at, 0)] ?? "").trim()).filter(Boolean);
}
