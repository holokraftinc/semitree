/**
 * Class lists as CSV: reading them in the browser, the sample file and the report. The checks that count (addresses,
 * duplicates, departments, roll numbers) are the database's (academic_import_students); here a file only becomes rows.
 */
export const MAX_ROWS = 1000;
export const MAX_BYTES = 1024 * 1024;

export interface ImportRow {
  /** The row in the file, as a spreadsheet numbers it (the heading is 1). */
  line: number;
  email: string;
  name: string;
  roll_number: string;
  department: string;
  academic_year: string;
}
export interface ParsedList {
  rows: ImportRow[];
  /** Columns that are not used, a "role" column for example. */
  ignored: string[];
  error: string | null;
}

const COLUMNS: Record<Exclude<keyof ImportRow, "line">, string[]> = {
  email: ["email", "email address", "e mail", "mail", "student email"],
  name: ["name", "full name", "student name"],
  roll_number: ["roll number", "roll no", "roll", "rollno", "rollnumber", "register number", "registration number"],
  department: ["department", "department code", "dept", "branch"],
  academic_year: ["academic year", "year"],
};

/** RFC 4180 records with the line each one starts on. A quoted cell may hold separators, quotes ("") and line breaks. */
export function parseCsv(text: string, separator = ","): { records: Array<{ line: number; cells: string[] }>; error: string | null } {
  const records: Array<{ line: number; cells: string[] }> = [];
  let cells: string[] = [];
  let cell = "";
  let quoted = false;
  let line = 1;
  let start = 1;
  const endCell = () => {
    cells.push(cell);
    cell = "";
  };
  const endRecord = () => {
    endCell();
    if (cells.some((c) => c.trim())) records.push({ line: start, cells });
    cells = [];
    start = line;
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else quoted = false;
      } else {
        if (c === "\n") line++;
        cell += c;
      }
    } else if (c === '"' && !cell.trim()) {
      quoted = true;
      cell = "";
    } else if (c === separator) endCell();
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      line++;
      endRecord();
    } else cell += c;
  }
  if (quoted) return { records, error: `A quotation mark opened in row ${start} is never closed.` };
  if (cell || cells.length) endRecord();
  return { records, error: null };
}

const plain = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

export function readClassList(source: string): ParsedList {
  const fail = (error: string): ParsedList => ({ rows: [], ignored: [], error });
  const text = source.replace(/^\ufeff/, "");
  if (!text.trim()) return fail("This file is empty.");
  if (text.includes("\u0000")) return fail("This isn't a CSV file. In Excel, choose Save as, then CSV UTF-8 (comma delimited).");
  const heading = text.trimStart().split(/\r?\n|\r/, 1)[0];
  // Excel writes ; or a tab with some regional settings.
  const separator = [",", ";", "\t"].map((s) => ({ s, n: heading.split(s).length })).sort((a, b) => b.n - a.n)[0].s;
  const { records, error } = parseCsv(text, separator);
  if (error) return fail(error);
  const names = records[0].cells.map(plain);
  const at = {} as Record<keyof typeof COLUMNS, number>;
  for (const [key, aliases] of Object.entries(COLUMNS) as Array<[keyof typeof COLUMNS, string[]]>) {
    const hits = names.map((n, i) => (aliases.includes(n) ? i : -1)).filter((i) => i >= 0);
    if (hits.length > 1) return fail(`There are two columns for "${key}". Keep one of them.`);
    at[key] = hits[0] ?? -1;
  }
  const missing = (["email", "name"] as const).filter((k) => at[k] < 0);
  if (missing.length) return fail(`The first row must name the columns. Missing: ${missing.join(" and ")}.`);
  const body = records.slice(1);
  if (!body.length) return fail("There are no students below the heading row.");
  if (body.length > MAX_ROWS) return fail(`This file has ${body.length.toLocaleString("en-IN")} students. Import at most ${MAX_ROWS.toLocaleString("en-IN")} at a time.`);
  const long = body.find((r) => r.cells.slice(names.length).some((c) => c.trim()));
  if (long) return fail(`Row ${long.line} has more cells than the heading row. Put a value that contains a comma in quotation marks.`);
  const used = new Set(Object.values(at));
  return {
    rows: body.map((r) => {
      const get = (k: keyof typeof COLUMNS) => (at[k] < 0 ? "" : (r.cells[at[k]] ?? "").trim());
      return { line: r.line, email: get("email"), name: get("name"), roll_number: get("roll_number"), department: get("department"), academic_year: get("academic_year") };
    }),
    ignored: records[0].cells.filter((c, i) => c.trim() && !used.has(i)).map((c) => c.trim()),
    error: null,
  };
}

/** One CSV cell. A value that a spreadsheet would run as a formula gets a leading apostrophe. */
export function csvCell(value: unknown): string {
  let s = value === null || value === undefined ? "" : String(value);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
export const toCsv = (rows: unknown[][]) => `\ufeff${rows.map((r) => r.map(csvCell).join(",")).join("\r\n")}\r\n`;

/** The sample to download, with the college's own department codes when there are any. */
export function sampleCsv(departments: string[], year: string): string {
  const [a = "", b = a] = departments;
  return toCsv([
    ["email", "name", "roll_number", "department", "academic_year"],
    ["student.one@example.edu", "Student One", "24EC001", a, year],
    ["student.two@example.edu", "Student Two", "24EC002", b, year],
  ]);
}
