/**
 * Verilog assignments (migration 31, docs/ASSIGNMENTS.md): what the pages ask the database, and the small rules they share.
 * Deadlines, attempts, who may see what: all of it is decided by the database. What is worked out here is only for showing.
 */
import type { Json, Tables } from "@/lib/supabase/database.types";
import { ask, PAGE, wrote, type Answer, type Db } from "./api";
import type { Course } from "./courses";
import { caseProblem } from "./evaluation";
import type { Tone } from "./text";

export type Assignment = Tables<"assignments">;
export type Materials = Tables<"assignment_materials">;
export type AssignmentType = Tables<"assignment_types">;
export type Version = Tables<"submission_versions">;
export type Files = Record<string, string>;

export interface Port {
  name: string;
  direction: "input" | "output" | "inout";
  width: number;
  description?: string;
}
export interface TestCase {
  name: string;
  input?: string;
  expected?: string;
  note?: string;
  marks?: number;
  /** Private ones only (migration 32): run automatically with this private testbench. */
  testbench?: string;
  mode?: "compare" | "self_check";
  args?: string;
  seconds?: number;
  partial?: boolean;
  show?: boolean;
}
export interface PracticeRun {
  verdict: string | null;
  status: string;
  testbench: string | null;
  at: string;
  same_version: boolean;
  passed: number | null;
  failed: number | null;
}

/** The jsonb columns come back as Json: these keep only what has the right shape. */
export function asFiles(v: unknown): Files {
  const out: Files = {};
  if (v && typeof v === "object" && !Array.isArray(v)) for (const [k, t] of Object.entries(v)) if (typeof t === "string") out[k] = t;
  return out;
}
export const asPorts = (v: unknown) => (Array.isArray(v) ? (v as Port[]) : []);
export const asCases = (v: unknown) => (Array.isArray(v) ? (v as TestCase[]) : []);

// ------------------------------------------------------------------ students
export interface MyVersion {
  id: string;
  version_number: number;
  submitted_at: string;
  is_late: boolean;
  files: number;
  practice_run: PracticeRun | null;
}
export interface MyAssignment {
  assignment: Omit<Assignment, "created_by" | "kind">;
  type: string;
  topic: string | null;
  course: { id: string; code: string; title: string; status: string };
  /** The database's clock, which the countdown goes by. */
  now: string;
  open: boolean;
  closes_at: string | null;
  workspace: { design_id: string; revision: number; saved_at: string; started_at: string; files: string[] } | null;
  submission: { id: string; status: string; return_note: string | null; versions: number; allowed: number; submitted_at: string | null; is_late: boolean } | null;
  versions: MyVersion[];
  released: boolean;
  marks: number | null;
  feedback: Array<{ id: string; body: string; kind?: string; file?: string | null; line?: number | null; at: string; version_id: string | null }>;
}
const isId = (s: string) => /^[0-9a-f-]{36}$/i.test(s);
/** null when it doesn't exist, isn't open to the caller, or they aren't a student of its course. */
export const myAssignment = async (db: Db, id: string): Promise<Answer<MyAssignment | null>> => (isId(id) ? ask<MyAssignment | null>(db.rpc("academic_my_assignment", { p_assignment: id })) : { data: null, error: null });
export interface StudentRow {
  id: string;
  course_id: string;
  course: string;
  title: string;
  description: string;
  type: string;
  difficulty: string | null;
  max_marks: number;
  due_at: string | null;
  closes_at: string | null;
  open: boolean;
  started: boolean;
  submission: string | null;
  versions: number;
  is_late: boolean | null;
  submitted_at: string | null;
  marks: number | null;
}
export const studentAssignments = (db: Db, course?: string) => ask<StudentRow[]>(db.rpc("academic_student_assignments", { p_course: course }));
export const startAssignment = (db: Db, id: string) => ask<{ design_id: string; created: boolean }>(db.rpc("academic_start_assignment", { p_assignment: id }));
export const handIn = (db: Db, id: string, revision: number | null, text: string) =>
  ask<{ version_number: number; submitted_at: string; is_late: boolean }>(db.rpc("academic_hand_in", { p_assignment: id, p_revision: revision ?? undefined, p_text: text || undefined }));
/** The assignment a Chip Lab project belongs to, for the bar above the editor. */
export async function assignmentOfDesign(db: Db, design: string): Promise<Answer<MyAssignment | null>> {
  const w = await ask<{ assignment_id: string } | null>(db.from("assignment_workspaces").select("assignment_id").eq("design_id", design).maybeSingle());
  if (w.error !== null) return w;
  return w.data ? myAssignment(db, w.data.assignment_id) : { data: null, error: null };
}
export const readVersion = (db: Db, id: string) => ask<Version | null>(db.from("submission_versions").select("*").eq("id", id).maybeSingle());

// ------------------------------------------------------------------ staff
export interface StaffRow {
  id: string;
  title: string;
  type: string;
  difficulty: string | null;
  status: string;
  section_id: string | null;
  section: string | null;
  topic: string | null;
  max_marks: number;
  available_from: string | null;
  due_at: string | null;
  late_until: string | null;
  released: boolean;
  can_edit: boolean;
  can_grade: boolean;
  students: number;
  handed_in: number;
  waiting: number;
}
export const listAssignments = (db: Db, course: string) => ask<{ now: string; rows: StaffRow[] }>(db.rpc("academic_list_assignments", { p_course: course }));
export const listTypes = (db: Db) => ask<AssignmentType[]>(db.from("assignment_types").select("*").order("position"));
export const readAssignment = async (db: Db, id: string): Promise<Answer<Assignment | null>> => (isId(id) ? ask<Assignment | null>(db.from("assignments").select("*").eq("id", id).maybeSingle()) : { data: null, error: null });
export const readMaterials = (db: Db, id: string) => ask<Materials | null>(db.from("assignment_materials").select("*").eq("assignment_id", id).maybeSingle());

export type AssignmentInput = Pick<
  Assignment,
  | "title"
  | "type_id"
  | "description"
  | "instructions"
  | "learning_objective"
  | "difficulty"
  | "topic_id"
  | "section_id"
  | "top_module"
  | "expected_behaviour"
  | "timing_requirements"
  | "design_constraints"
  | "max_marks"
  | "max_versions"
  | "late_penalty"
  | "submission_format"
  | "submission_files"
  | "status"
  | "available_from"
  | "due_at"
  | "late_until"
> & { ports: Port[]; sample_tests: TestCase[]; starter_files: Files };
export interface PrivateInput {
  test_cases: TestCase[];
  hidden_files: Files;
  solution_files: Files;
  answer_key: string;
  marking_notes: string | null;
}
/**
 * Saves the assignment and its private part, which are two tables. A new one is saved as a draft first and gets its state last, so that
 * students never see it half saved. `added` gets the new id at once: after a failure half-way, trying again must not add a second one.
 */
export async function saveAssignment(db: Db, course: Pick<Course, "id" | "institution_id">, id: string | null, v: AssignmentInput, p: PrivateInput, added: (id: string) => void): Promise<Answer<string>> {
  const row = { ...v, ports: v.ports as unknown as Json, sample_tests: v.sample_tests as unknown as Json, starter_files: v.starter_files as Json };
  const secret = { ...p, test_cases: p.test_cases as unknown as Json, hidden_files: p.hidden_files as Json, solution_files: p.solution_files as Json };
  const saved = await (id
    ? ask<Array<{ id: string }>>(db.from("assignments").update(row).eq("id", id).select("id"))
    : ask<Array<{ id: string }>>(db.from("assignments").insert({ institution_id: course.institution_id, course_id: course.id, ...row, status: "draft" }).select("id")));
  if (saved.error !== null) return saved;
  const got = saved.data[0]?.id;
  if (!got) return { data: null, error: "You don't have permission to do that." };
  if (!id) added(got);
  const had = await ask<{ assignment_id: string } | null>(db.from("assignment_materials").select("assignment_id").eq("assignment_id", got).maybeSingle());
  if (had.error !== null) return had;
  const m = await wrote(
    had.data
      ? db.from("assignment_materials").update(secret).eq("assignment_id", got).select("assignment_id")
      : db.from("assignment_materials").insert({ assignment_id: got, institution_id: course.institution_id, course_id: course.id, ...secret }).select("assignment_id"),
  );
  if (m.error !== null) return { data: null, error: `The part that only teachers see wasn't saved. ${m.error}` };
  if (!id && v.status !== "draft") {
    const s = await setStatus(db, got, v.status);
    if (s.error !== null) return s;
  }
  return { data: got, error: null };
}
export const setStatus = (db: Db, id: string, status: string) => wrote(db.from("assignments").update({ status }).eq("id", id).select("id"));
export const deleteAssignment = (db: Db, id: string) => wrote(db.from("assignments").delete().eq("id", id).select("id"));

export interface SubmissionRow {
  id: string;
  name: string | null;
  roll_number: string | null;
  section_id: string | null;
  section: string | null;
  submission_id: string | null;
  versions: number;
  allowed: number;
  submitted_at: string | null;
  is_late: boolean;
  return_note: string | null;
  started_at: string | null;
  marks: number | null;
  state: string;
}
export interface Submissions {
  total: number;
  counts: Record<"all" | "not_started" | "started" | "submitted" | "returned" | "reviewed" | "late" | "marked", number>;
  grade_item_id: string;
  released_at: string | null;
  can_release: boolean;
  rows: SubmissionRow[];
}
export const listSubmissions = (db: Db, id: string, f: { state?: string; section?: string; search?: string }, page = 0) =>
  ask<Submissions>(db.rpc("academic_assignment_submissions", { p_assignment: id, p_state: f.state || undefined, p_section: f.section || undefined, p_search: f.search || undefined, p_limit: PAGE, p_offset: page * PAGE }));
export const listVersions = (db: Db, submission: string) => ask<Version[]>(db.from("submission_versions").select("*").eq("submission_id", submission).order("version_number", { ascending: false }).limit(200));
export type Feedback = Tables<"teacher_feedback">;
export const listFeedback = (db: Db, item: string, enrolment: string) => ask<Feedback[]>(db.from("teacher_feedback").select("*").eq("grade_item_id", item).eq("enrolment_id", enrolment).order("created_at"));
export const addFeedback = (db: Db, course: Pick<Course, "id" | "institution_id">, v: Pick<Feedback, "grade_item_id" | "enrolment_id" | "submission_version_id" | "body"> & Partial<Pick<Feedback, "kind" | "file" | "line">>) =>
  wrote(db.from("teacher_feedback").insert({ institution_id: course.institution_id, course_id: course.id, status: "published", ...v }).select("id"));
export const editFeedback = (db: Db, id: string, body: string) => wrote(db.from("teacher_feedback").update({ body }).eq("id", id).select("id"));
export const deleteFeedback = (db: Db, id: string) => wrote(db.from("teacher_feedback").delete().eq("id", id).select("id"));
export const review = (db: Db, submission: string, status: string, v: { note?: string; marks?: number; reason?: string }) =>
  ask<null>(db.rpc("academic_review_submission", { p_submission: submission, p_status: status, p_note: v.note, p_marks: v.marks, p_reason: v.reason?.trim() || undefined }));
export const releaseMarks = (db: Db, item: string, released: boolean) => ask<null>(db.rpc("academic_release_grades", { p_grade_item: item, p_released: released }));

// ------------------------------------------------------------------ rules the pages share
export const FORMATS = [
  { value: "files", label: "Verilog files, written in Chip Lab" },
  { value: "text", label: "An answer in writing" },
  { value: "files_and_text", label: "Verilog files and a written answer" },
];
export const DIFFICULTIES = [
  { value: "beginner", label: "Beginner" },
  { value: "intermediate", label: "Intermediate" },
  { value: "advanced", label: "Advanced" },
];

const STATE: Record<string, [string, Tone]> = {
  not_started: ["Not started", "neutral"],
  started: ["In progress", "info"],
  submitted: ["Submitted", "brand"],
  returned: ["Returned for changes", "warning"],
  reviewed: ["Reviewed", "success"],
  missed: ["Not handed in", "neutral"],
};
export const stateLabel = (s: string): { label: string; tone: Tone } => ({ label: STATE[s]?.[0] ?? s, tone: STATE[s]?.[1] ?? "neutral" });
export const STATES = Object.entries(STATE).filter(([v]) => v !== "missed").map(([value, [label]]) => ({ value, label }));

/** Where a student is with an assignment. */
export const stateOf = (r: { versions: number; submission: string | null; started: boolean }) => (r.versions > 0 ? (r.submission ?? "submitted") : r.started ? "started" : "not_started");

/** What an assignment is right now: a scheduled one becomes published by itself, and a published one stops taking work after its last date. */
export function shownStatus(a: Pick<Assignment, "status" | "available_from" | "due_at" | "late_until">, now: number): string {
  if (a.status === "scheduled" || a.status === "published") {
    if (a.available_from && Date.parse(a.available_from) > now) return "scheduled";
    const end = a.late_until ?? a.due_at;
    return end && Date.parse(end) < now ? "ended" : "published";
  }
  return a.status;
}

/** "2 days 3 hours", "45 minutes", "less than a minute". */
export function span(ms: number): string {
  const m = Math.floor(ms / 60_000);
  const some = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
  if (m < 1) return "less than a minute";
  const [d, h, min] = [Math.floor(m / 1440), Math.floor((m % 1440) / 60), m % 60];
  if (d) return some(d, "day") + (h ? ` ${some(h, "hour")}` : "");
  if (h) return some(h, "hour") + (min ? ` ${some(min, "minute")}` : "");
  return some(min, "minute");
}

/** Days (started ones count) between the due date and handing in, and what the late penalty takes off. */
export function lateBy(dueAt: string | null, submittedAt: string, penalty: number, max: number): { days: number; off: number } {
  const ms = dueAt ? Date.parse(submittedAt) - Date.parse(dueAt) : 0;
  const days = ms > 0 ? Math.ceil(ms / 86_400_000) : 0;
  return { days, off: Math.round(Math.min(100, days * penalty) * max) / 100 };
}

export function lateRule(a: Pick<Assignment, "due_at" | "late_until" | "late_penalty">, moment: (s: string) => string): string {
  if (!a.due_at) return "There is no due date.";
  if (!a.late_until) return "Late work isn't accepted.";
  return `Late work is accepted until ${moment(a.late_until)} and marked as late.${a.late_penalty > 0 ? ` ${a.late_penalty}% of the marks are taken off for each day.` : ""}`;
}

const portText = (p: Port) => `${p.direction}${p.width > 1 ? ` [${p.width - 1}:0]` : ""} ${p.name}`;
export function moduleHeader(name: string, ports: Port[]): string {
  return `module ${name || "design"} (${ports.length ? `\n${ports.map((p) => `  ${portText(p)}`).join(",\n")}\n` : ""});`;
}
/** Reads "input [3:0] a, b" lines, one or several ports each, so that a module header can be pasted. null: a line isn't understood. */
export function readPorts(text: string): Port[] | string {
  const out: Port[] = [];
  const body = text
    .replace(/\/\/.*$/gm, "")
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/^\s*module\s+\w+\s*\(/, "")
    .replace(/\)\s*;?\s*(endmodule)?\s*$/, "");
  let last: Omit<Port, "name"> | null = null;
  for (const raw of body.split(/[,;]/)) {
    const s = raw.trim();
    if (!s) continue;
    const m = /^(?:(input|output|inout)\s+)?(?:(?:wire|reg|logic|signed)\s+)*(?:\[\s*(\d+)\s*:\s*(\d+)\s*\]\s*)?([A-Za-z_][\w$]*)$/.exec(s);
    if (!m || (!m[1] && !last)) return s;
    const width = m[2] !== undefined ? Math.abs(Number(m[2]) - Number(m[3])) + 1 : 1;
    // "input [3:0] a, b": b is like a.
    if (m[1] || !last) last = { direction: m[1] as Port["direction"], width };
    else if (m[2] !== undefined) last = { direction: (last as Omit<Port, "name">).direction, width };
    out.push({ name: m[4], ...last });
  }
  return out;
}

export const FILE_NAME = /^[A-Za-z0-9_][A-Za-z0-9_.\-/]{0,127}$/;
export const fileNameOk = (p: string) => FILE_NAME.test(p) && !p.includes("..");
/** What keeps these files from being handed in, by the assignment's list. The database checks the same. */
export const missingFiles = (wanted: string[], files: Files) => wanted.filter((f) => !files[f]?.trim());
/** Of the working copy, the files that go along. */
export const handedIn = (wanted: string[], files: string[]) => (wanted.length ? files.filter((f) => wanted.includes(f) || f === "chiplab.project.json") : files);

export interface Problem {
  field: string;
  text: string;
}
/** What the form complains about, in the order of the form. Publishing asks for more than saving a draft. */
export function checkAssignment(v: AssignmentInput, p: PrivateInput, now: number): Problem[] {
  const out: Problem[] = [];
  const add = (field: string, text: string) => out.push({ field, text });
  const live = v.status !== "draft";
  if (v.title.trim().length < 2) add("title", "Enter a title.");
  if (!(v.max_marks > 0 && v.max_marks <= 10000)) add("max_marks", "Enter the maximum marks, more than 0.");
  if (live && !v.instructions.trim()) add("instructions", "Write the problem statement before you publish.");
  if (v.top_module && !/^[A-Za-z_][A-Za-z0-9_$]{0,63}$/.test(v.top_module)) add("top_module", "A module name has letters, digits and _, and doesn't start with a digit.");
  const names = v.ports.map((x) => x.name);
  if (v.ports.some((x) => !/^[A-Za-z_][A-Za-z0-9_$]*$/.test(x.name))) add("ports", "Give every port a name of letters, digits and _.");
  else if (new Set(names).size < names.length) add("ports", "Two ports have the same name.");
  else if (v.ports.some((x) => !Number.isInteger(x.width) || x.width < 1 || x.width > 9999)) add("ports", "The width of a port is a number of bits, 1 or more.");
  for (const [field, files] of [["starter_files", v.starter_files], ["hidden_files", p.hidden_files], ["solution_files", p.solution_files]] as const)
    if (Object.keys(files).some((f) => !fileNameOk(f))) add(field, "File names have letters, digits, _, - and dots, such as rtl/counter.v.");
  if (v.sample_tests.some((t) => !t.name.trim())) add("sample_tests", "Give every example a name.");
  if (p.test_cases.some((t) => !t.name.trim())) add("test_cases", "Give every test case a name.");
  const wrong = p.test_cases.map((t) => caseProblem(t, Object.keys(p.hidden_files))).find(Boolean);
  if (wrong) add("test_cases", wrong);
  if (!(Number.isInteger(v.max_versions) && v.max_versions >= 1 && v.max_versions <= 50)) add("max_versions", "Enter 1 to 50 attempts.");
  if (!(v.late_penalty >= 0 && v.late_penalty <= 100)) add("late_penalty", "Enter 0 to 100 percent.");
  if (v.due_at && v.available_from && Date.parse(v.due_at) <= Date.parse(v.available_from)) add("due_at", "The due date has to be after the start.");
  if (v.late_until && (!v.due_at || Date.parse(v.late_until) <= Date.parse(v.due_at))) add("late_until", "The last date for late work has to be after the due date.");
  if ((v.status === "published" || v.status === "scheduled") && Date.parse(v.late_until ?? v.due_at ?? "9999-01-01") <= now) add(v.late_until ? "late_until" : "due_at", "This date is already over, so nobody could hand anything in.");
  if (v.submission_format !== "text" && v.submission_files.some((f) => !fileNameOk(f))) add("submission_files", "Write one file name per line, such as rtl/counter.v.");
  return out;
}

/** For <input type="datetime-local">, in the reader's own time zone, and back. */
export function toLocalInput(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}
export const fromLocalInput = (s: string) => (s ? new Date(s).toISOString() : null);
