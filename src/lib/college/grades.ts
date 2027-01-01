/**
 * The gradebook, final results, analytics and exports (migration 35, docs/GRADEBOOK.md). Every total, percentage and grade comes from the
 * database, from one function there. Nothing here adds up marks: a page or a file that did could show something else than the result.
 */
import type { Json } from "@/lib/supabase/database.types";
import { ask, PAGE, wrote, type Answer, type Db } from "./api";
import { toCsv } from "./csv";
import { assignmentHref, examHref, quizHref } from "./routes";
import { moment, type Tone } from "./text";
import { makeXlsx, type Sheet } from "./xlsx";

// ------------------------------------------------------------------ rules
export const WEIGHTED = ["assignment", "quiz", "exam", "practical", "internal"] as const;
export type Weighted = (typeof WEIGHTED)[number];
export type Category = Weighted | "bonus";
const CATEGORY: Record<Category, [one: string, many: string]> = {
  assignment: ["Assignment", "Assignments"],
  quiz: ["Quiz", "Quizzes"],
  exam: ["Examination", "Examinations"],
  practical: ["Practical examination", "Practical examinations"],
  internal: ["Internal assessment", "Internal assessment"],
  bonus: ["Bonus", "Bonus marks"],
};
export const categoryName = (c: string) => CATEGORY[c as Category]?.[0] ?? c;
export const categoriesName = (c: string) => CATEGORY[c as Category]?.[1] ?? c;
export const CATEGORY_OPTIONS = (Object.keys(CATEGORY) as Category[]).map((value) => ({ value, label: CATEGORY[value][0] }));

export interface Boundary {
  grade: string;
  from: number;
}
export interface Rules {
  /** Whether somebody has saved rules. Without any, all marks are added up, out of 100. */
  set?: boolean;
  method: "points" | "weighted";
  total_marks: number;
  weights: Record<Weighted, number>;
  passing_marks: number | null;
  boundaries: Boundary[];
  bonus_max: number;
  missing_zero: boolean;
}
/** What the form holds: text, because a field can be empty or half typed. */
export interface RulesForm {
  method: Rules["method"];
  total: string;
  weights: Record<Weighted, string>;
  pass: string;
  boundaries: Array<{ grade: string; from: string }>;
  bonus: string;
  missing_zero: boolean;
}
const text = (n: number | null | undefined) => (n === null || n === undefined ? "" : String(Number(n)));
export const rulesForm = (r: Rules): RulesForm => ({
  method: r.method,
  total: text(r.total_marks),
  weights: Object.fromEntries(WEIGHTED.map((w) => [w, text(r.weights[w])])) as Record<Weighted, string>,
  pass: text(r.passing_marks),
  boundaries: r.boundaries.map((b) => ({ grade: b.grade, from: text(b.from) })),
  bonus: text(r.bonus_max),
  missing_zero: r.missing_zero,
});
/** A scale to start from. Colleges differ, so nothing is set until a teacher saves it. */
export const EXAMPLE_GRADES: Array<{ grade: string; from: string }> = [
  ["O", "90"],
  ["A+", "80"],
  ["A", "70"],
  ["B+", "60"],
  ["B", "50"],
  ["C", "45"],
  ["P", "40"],
  ["F", "0"],
].map(([grade, from]) => ({ grade, from }));

const num = (s: string) => (s.trim() === "" ? NaN : Number(s));
export const weightSum = (f: RulesForm) => Number(WEIGHTED.reduce((n, w) => n + (num(f.weights[w]) || 0), 0).toFixed(2));
/** What is wrong with the form, by field. The database checks the same again. */
export function rulesProblems(f: RulesForm): Partial<Record<"total" | "weights" | "pass" | "bonus" | "boundaries", string>> {
  const p: ReturnType<typeof rulesProblems> = {};
  const total = num(f.total);
  if (!(total > 0 && total <= 100000)) p.total = "Enter the marks of the course, for example 100.";
  if (f.method === "weighted") {
    if (WEIGHTED.some((w) => f.weights[w].trim() !== "" && !(num(f.weights[w]) >= 0 && num(f.weights[w]) <= 100))) p.weights = "Every share is a number from 0 to 100.";
    else if (weightSum(f) !== 100) p.weights = `The shares add up to ${weightSum(f)}. They have to add up to 100.`;
  }
  if (f.pass.trim() !== "" && !(num(f.pass) >= 0 && num(f.pass) <= total)) p.pass = "The pass mark is between 0 and the marks of the course.";
  if (f.bonus.trim() !== "" && !(num(f.bonus) >= 0 && num(f.bonus) <= total)) p.bonus = "The bonus is between 0 and the marks of the course.";
  const b = f.boundaries;
  if (b.length) {
    if (b.some((x) => !x.grade.trim() || !(num(x.from) >= 0 && num(x.from) <= 100))) p.boundaries = "Every grade needs a name and a percentage from 0 to 100.";
    else if (new Set(b.map((x) => x.grade.trim().toLowerCase())).size < b.length || new Set(b.map((x) => num(x.from))).size < b.length) p.boundaries = "Two grades have the same name or the same percentage.";
    else if (!b.some((x) => num(x.from) === 0)) p.boundaries = "The lowest grade has to start at 0, so that everybody gets one.";
  }
  return p;
}
export const rulesPayload = (f: RulesForm) => ({
  method: f.method,
  total_marks: num(f.total),
  weights: Object.fromEntries(WEIGHTED.map((w) => [w, num(f.weights[w]) || 0])),
  passing_marks: f.pass.trim() === "" ? null : num(f.pass),
  bonus_max: num(f.bonus) || 0,
  missing_zero: f.missing_zero,
  boundaries: f.boundaries.map((b) => ({ grade: b.grade.trim(), from: num(b.from) })),
});
export const saveRules = (db: Db, course: string, f: RulesForm) => ask<Rules>(db.rpc("academic_save_rules", { p_course: course, p_rules: rulesPayload(f) as unknown as Json }));

// ------------------------------------------------------------------ the gradebook
export type CellState = "final" | "pending" | "missing" | "open" | "returned" | "excused";
export interface Cell {
  /** Marks. */
  m?: number;
  s: CellState;
  src?: "automatic" | "teacher";
  rel?: true;
  rev?: true;
  /** A newer version than the marked one waits. */
  new?: true;
  late?: true;
  /** The submission or the attempt. */
  w?: string;
}
export interface Column {
  id: string;
  title: string;
  max: number;
  weight: number;
  category: Category;
  /** Chosen by a teacher, or null: what it is by itself. */
  chosen: Category | null;
  /** Added by a teacher, without an activity behind it. */
  own: boolean;
  kind: "assignment" | "quiz" | "exam" | "column";
  activity_id: string | null;
  section_id: string | null;
  section: string | null;
  released: boolean;
  release_at: string | null;
  due: string | null;
  can_edit: boolean;
  can_release: boolean;
}
export interface CategorySum {
  marks: number;
  max: number;
  percent: number | null;
  items: number;
  counted: number;
  weight: number | null;
  /** What this kind gives of its share. */
  weighted: number | null;
}
export interface Standing {
  marks: number;
  max: number;
  /** The percentage before the bonus. */
  base: number | null;
  bonus: number;
  total: number | null;
  total_marks: number;
  percent: number | null;
  grade: string | null;
  passed: boolean | null;
  categories: Partial<Record<Category, CategorySum>>;
  coding: { marks: number; max: number } | null;
  by_hand: number | null;
  pending: number;
  missing: number;
  open: number;
  returned: number;
  unreleased: number;
  /** Kinds with a share but without any work. */
  empty: Weighted[];
  complete: boolean;
}
export interface Result {
  revision: number;
  total: number;
  total_marks: number;
  percent: number;
  grade: string | null;
  passed: boolean | null;
  approved_at: string;
  released_at: string | null;
  reason: string | null;
  categories: Partial<Record<Category, CategorySum>> | null;
  bonus: number | null;
  weighted: boolean;
  passing_marks: number | null;
}
export interface Row extends Standing {
  id: string;
  name: string | null;
  roll_number: string | null;
  section: string | null;
  section_id: string | null;
  status: string;
  cells: Record<string, Cell>;
  result: Result | null;
  /** What the student sees while a correction waits to be released. */
  visible: Result | null;
  outdated: boolean;
  can_approve: boolean;
}
export interface Gradebook {
  course: { id: string; code: string; title: string };
  now: string;
  rules: Rules;
  items: Column[];
  can_rules: boolean;
  /** Sections the caller may add columns for; can_add: for everybody. */
  can_columns: string[];
  can_add: boolean;
  total: number;
  rows: Row[];
}
export const getGradebook = (db: Db, course: string, f: { section?: string; search?: string; enrolment?: string }, page = 0) =>
  ask<Gradebook>(db.rpc("academic_gradebook", { p_course: course, p_section: f.section || undefined, p_search: f.search || undefined, p_enrolment: f.enrolment, p_limit: PAGE, p_offset: page * PAGE }));
/** Changing final marks needs a reason; the database refuses it otherwise. */
export const recordGrade = (db: Db, item: string, enrolment: string, v: { marks: number | null; status?: "final" | "provisional" | "excused"; reason?: string }) =>
  ask<null>(db.rpc("academic_record_grade", { p_grade_item: item, p_enrolment: enrolment, p_marks: v.marks, p_status: v.status ?? "final", p_reason: v.reason?.trim() || undefined }));
export const markReviewed = (db: Db, item: string, enrolments: string[], reviewed = true) => ask<number>(db.rpc("academic_mark_reviewed", { p_grade_item: item, p_enrolments: enrolments, p_reviewed: reviewed }));
export const backToCalculated = (db: Db, item: string, enrolment: string, reason: string) => ask<null>(db.rpc("academic_use_calculated", { p_grade_item: item, p_enrolment: enrolment, p_reason: reason.trim() }));
export const approveResults = (db: Db, course: string, enrolments: string[], reason?: string) =>
  ask<{ approved: number; unchanged: number; incomplete: number }>(db.rpc("academic_approve_results", { p_course: course, p_enrolments: enrolments, p_reason: reason?.trim() || undefined }));
export const releaseResults = (db: Db, course: string, enrolments: string[]) => ask<number>(db.rpc("academic_release_results", { p_course: course, p_enrolments: enrolments }));
export const addColumn = (db: Db, course: { id: string; institution_id: string }, v: { title: string; max_marks: number; category: Category; section_id: string | null }) =>
  wrote(db.from("grade_items").insert({ course_id: course.id, institution_id: course.institution_id, title: v.title.trim(), max_marks: v.max_marks, category: v.category === "internal" ? null : v.category, section_id: v.section_id }).select("id"));
export const saveColumn = (db: Db, id: string, v: { title?: string; max_marks?: number; category: Category | null; weight: number }) => wrote(db.from("grade_items").update(v).eq("id", id).select("id"));
export const deleteColumn = async (db: Db, id: string): Promise<Answer<true>> => {
  const r = await wrote(db.from("grade_items").delete().eq("id", id).select("id"));
  return r.error?.startsWith("It is still in use") ? { data: null, error: "Students have marks in this column, so it stays. To leave it out of the result, let it count 0 times." } : r;
};

export const studentName = (r: { name: string | null; roll_number: string | null }) => r.name ?? r.roll_number ?? "Former student";
export const n2 = (n: number) => String(Number(Number(n).toFixed(2)));
export const percent = (n: number | null | undefined) => (n === null || n === undefined ? "–" : `${n2(n)}%`);

const STATES: Record<CellState, [string, Tone]> = {
  final: ["Marked", "success"],
  pending: ["To be marked", "info"],
  missing: ["Missing", "danger"],
  open: ["Open", "neutral"],
  returned: ["Returned", "warning"],
  excused: ["Excused", "neutral"],
};
export const stateWords = (s: CellState) => STATES[s]?.[0] ?? s;
export const stateTone = (s: CellState): Tone => STATES[s]?.[1] ?? "neutral";
/** The same states, said to the student. */
export const studentState = (s: CellState, marked: boolean) => (s === "final" ? "Marked" : s === "pending" ? (marked ? "Partly marked" : "Waiting for marks") : s === "missing" ? "Not handed in" : s === "returned" ? "Returned to you" : s === "excused" ? "Excused" : "Open");

export const workHref = (c: Pick<Column, "kind" | "activity_id">, cell: Cell | undefined, enrolment: string): string | null =>
  !c.activity_id ? null : c.kind === "assignment" ? `${assignmentHref(c.activity_id, "submissions")}&student=${encodeURIComponent(enrolment)}` : (c.kind === "exam" ? examHref : quizHref)(c.activity_id, { view: "results", attempt: cell?.w });
export const activityHref = (kind: Column["kind"], id: string | null, attempt?: string | null) => (!id ? null : kind === "assignment" ? assignmentHref(id) : (kind === "exam" ? examHref : quizHref)(id, attempt ? { attempt } : {}));

/** Why a final result can't be approved yet. */
export function waitsFor(r: Standing): string {
  const some = (n: number, one: string, many: string) => (n > 0 ? [`${n} ${n === 1 ? one : many}`] : []);
  const why = [
    ...some(r.pending, "piece of work to mark", "pieces of work to mark"),
    ...some(r.returned, "returned piece of work", "returned pieces of work"),
    ...some(r.open, "piece of work still open", "pieces of work still open"),
    ...r.empty.map((w) => `no work of the kind "${categoryName(w)}", which has a share`),
  ];
  return why.length ? why.join(", ") : r.total === null ? "no marks yet" : "";
}

// ------------------------------------------------------------------ history
export interface HistoryLine {
  id: number;
  at: string;
  action: "insert" | "update" | "delete";
  entity: string;
  old: Record<string, unknown> | null;
  new: Record<string, unknown> | null;
  reason: string | null;
  student: string | null;
  roll_number: string | null;
  item: string | null;
  max: number | null;
  question: string | null;
  question_max: number | null;
  /** null: nobody, it happened automatically. */
  actor: string | null;
}
export const gradeHistory = (db: Db, course: string, f: { enrolment?: string; item?: string; before?: number } = {}) =>
  ask<HistoryLine[]>(db.rpc("academic_grade_history", { p_course: course, p_enrolment: f.enrolment, p_grade_item: f.item, p_before: f.before, p_limit: PAGE }));

const given = (v: Record<string, unknown> | null) => (v?.status === "excused" ? "excused" : v?.marks === null || v?.marks === undefined ? "no marks" : `${n2(Number(v.marks))}${v.status === "provisional" || v.provisional === true ? " (not final)" : ""}`);
/** What happened, in a few words; who, when and why stand beside it. */
export function historyText(h: HistoryLine): string {
  const now = h.new ?? {};
  switch (h.entity) {
    case "grade_entries":
      if (h.action === "delete") return `Marks deleted, was ${given(h.old)}`;
      if ("reviewed" in now) return now.reviewed ? "Marked as reviewed" : "Put back on the list to review";
      if (h.action === "insert" || !h.old || h.old.marks === undefined) return `${now.source === "teacher" ? "Marked" : "Marked automatically"}: ${given(now)}`;
      if (h.old.source === "teacher" && now.source === "automatic") return `Back to the calculated marks, was ${given(h.old)}`;
      return `${given(h.old)} → ${given(now)}${h.old.source === "automatic" && now.source === "teacher" ? ", replaced the automatic marks" : ""}`;
    case "assessment_marks":
      return h.action === "insert" ? `Question marked: ${given(now)}` : `Question: ${given(h.old)} → ${given(now)}`;
    case "grade_items":
      if (h.action === "insert") return "Added to the gradebook";
      if (h.action === "delete") return "Deleted from the gradebook";
      if ("released_at" in now) return now.released_at ? "Marks released" : "Marks hidden again";
      return "Column changed";
    case "course_grading":
      return h.action === "insert" ? "Grading rules set" : "Grading rules changed";
    case "course_results":
      if (h.action === "update") return "Final result released";
      return `${Number(now.revision) > 1 ? "Corrected final result" : "Final result"} approved: ${n2(Number(now.total))} of ${n2(Number(now.total_marks))}${now.grade ? `, ${now.grade}` : ""}`;
    case "grade_export":
      return "Exported";
    default:
      return "Changed";
  }
}

// ------------------------------------------------------------------ analytics
export interface ItemStats extends Column {
  students: number;
  handed_in: number;
  marked: number;
  pending: number;
  missing: number;
  open: number;
  returned: number;
  excused: number;
  late: number;
  opened: boolean;
  average: number | null;
  best: number | null;
  lowest: number | null;
  bands: number[];
}
export type WorkKind = "assignment" | "quiz" | "exam";
export interface CourseAnalytics {
  now: string;
  rules: Rules;
  students: number;
  pass_percent: number;
  pass_set: boolean;
  taking_part: number;
  average: number | null;
  with_marks: number;
  bands: number[];
  kinds: Partial<Record<WorkKind, { expected: number; done: number; students: number; average: number | null }>>;
  submissions: { handed_in: number; late: number; pending: number; returned: number; marked: number; missing: number; open: number };
  items: ItemStats[];
  topics: Array<{ name: string | null; subject: string | null; answers: number; percent: number }>;
  questions: Array<{ question_id: string; activity_id: string; item: string; kind: string; prompt: string; answers: number; full_marks: number; blank: number; percent: number }>;
  support: Array<{ id: string; name: string | null; roll_number: string | null; section: string | null; percent: number | null; missing: number; low: number; nothing: boolean }>;
}
export const courseAnalytics = (db: Db, course: string, section?: string) => ask<CourseAnalytics>(db.rpc("academic_course_analytics", { p_course: course, p_section: section || undefined }));
export const BANDS = Array.from({ length: 10 }, (_, i) => (i === 9 ? "90–100" : `${i * 10}–${i * 10 + 9}`));
/** done of expected, in per cent. null when nothing was due. */
export const share = (done: number, expected: number) => (expected > 0 ? Math.round((done / expected) * 100) : null);
export function supportReasons(s: CourseAnalytics["support"][number], pass: number): string[] {
  return [
    ...(s.nothing ? ["has handed in nothing"] : []),
    ...(s.percent !== null && s.percent < pass ? [`${percent(s.percent)} so far`] : []),
    ...(s.missing > 0 ? [`${s.missing} missing`] : []),
    ...(s.low > 0 ? [`below ${n2(pass)}% in ${s.low}`] : []),
  ];
}

type Share = [done: number, expected: number];
export interface CollegeCourse {
  course_id: string;
  department_id: string | null;
  code: string;
  title: string;
  status: string;
  term: string | null;
  teachers: number;
  students: number;
  expected_a: number;
  done_a: number;
  expected_q: number;
  done_q: number;
  expected_e: number;
  done_e: number;
  pending: number;
  approved: number;
  released: number;
}
export interface CollegeAnalytics {
  now: string;
  /** The whole college, or the caller's departments only. */
  whole: boolean;
  students: number;
  teachers: number;
  courses: number;
  all_courses: number;
  work: Record<WorkKind, Share> & { pending: number };
  departments: Array<{ id: string | null; name: string | null; active: number; courses: number; students: number; teachers: number } & Record<WorkKind, Share>>;
  weeks: Array<{ week: string } & Record<WorkKind, number>>;
  list: CollegeCourse[];
}
export const collegeAnalytics = (db: Db, institution: string, term?: string) => ask<CollegeAnalytics>(db.rpc("academic_college_analytics", { p_institution: institution, p_term: term || undefined }));

// ------------------------------------------------------------------ a student's own page
export interface MyItem {
  id: string;
  title: string;
  category: Category;
  kind: Column["kind"];
  activity_id: string | null;
  max: number;
  state: CellState;
  marks: number | null;
  released: boolean;
  late: boolean;
  due: string | null;
  counts: boolean;
}
export interface MyFeedback {
  id: string;
  body: string;
  kind: string;
  file: string | null;
  line: number | null;
  at: string;
  item: string;
  item_kind: WorkKind | null;
  activity_id: string | null;
  attempt_id: string | null;
}
export interface MyCourse {
  id: string;
  code: string;
  title: string;
  status: string;
  section: string | null;
  college: string;
  rules: Rules;
  so_far: Omit<Standing, "grade" | "passed" | "complete" | "empty" | "unreleased" | "by_hand">;
  result: Result | null;
  corrected: boolean;
  result_reason: string | null;
  items: MyItem[];
  feedback: MyFeedback[];
}
export const myPerformance = (db: Db, course?: string) => ask<{ now: string; courses: MyCourse[] }>(db.rpc("academic_my_performance", { p_course: course }));
/** Handed in, of what has to be handed in: for the student's own tiles. */
export const doneOf = (items: MyItem[], kind: WorkKind) => {
  const mine = items.filter((i) => i.kind === kind && i.state !== "excused");
  return { done: mine.filter((i) => i.state !== "missing" && i.state !== "open").length, all: mine.length };
};

// ------------------------------------------------------------------ feedback
export const FEEDBACK_KINDS = [
  { value: "comment", label: "Comment" },
  { value: "code", label: "Code review" },
  { value: "improvement", label: "Suggested improvement" },
  { value: "resubmission", label: "For the next version" },
];
export const feedbackKind = (k: string | undefined) => FEEDBACK_KINDS.find((x) => x.value === k)?.label ?? "Comment";
export const feedbackPlace = (f: { file?: string | null; line?: number | null }) => [f.file, f.line && `line ${f.line}`].filter(Boolean).join(", ");

// ------------------------------------------------------------------ files
/** What a cell says in a file. Marks that don't count yet are never a bare number. */
export function cellForFile(c: Cell | undefined): string | number {
  if (!c) return "";
  const marks = c.m === undefined ? "" : n2(c.m);
  if (c.s === "final") return c.new ? `${marks} (new version waits)` : Number(c.m);
  return c.s === "pending" && marks ? `${marks} (pending)` : c.s === "pending" ? "pending" : c.s;
}
const resultState = (r: Result | null, visible?: Result | null) => (!r ? "not approved" : r.released_at ? "released" : visible ? "correction approved, not released" : "approved, not released");

export function gradebookSheets(g: Gradebook): Sheet[] {
  const num = (n: number | null | undefined) => (n === null || n === undefined ? "" : Number(n));
  const kinds = [...WEIGHTED, "bonus" as const].filter((k) => g.items.some((i) => i.category === k));
  const weighted = g.rules.method === "weighted";
  const head = [
    "Roll number",
    "Name",
    "Section",
    ...g.items.map((i) => `${i.title} (of ${n2(i.max)}${i.released ? "" : ", NOT RELEASED"})`),
    ...kinds.map((k) => `${categoriesName(k)}, raw marks`),
    ...(weighted ? kinds.filter((k) => k !== "bonus" && g.rules.weights[k] > 0).map((k) => `${categoriesName(k)}, weighted (of ${n2(g.rules.weights[k as Weighted])})`) : []),
    "Coding, raw marks",
    "Marked by hand, raw marks",
    "Raw marks",
    "Raw maximum",
    "Bonus counted",
    `Total so far (of ${n2(g.rules.total_marks)})`,
    "Percent so far",
    "Grade so far",
    "Pending",
    "Missing",
    "State",
    "Final total",
    "Final percent",
    "Final grade",
    "Passed",
    "Final result",
  ];
  const rows = g.rows.map((r) => [
    r.roll_number ?? "",
    r.name ?? "",
    r.section ?? "",
    ...g.items.map((i) => cellForFile(r.cells[i.id])),
    ...kinds.map((k) => num(r.categories[k]?.marks)),
    ...(weighted ? kinds.filter((k) => k !== "bonus" && g.rules.weights[k] > 0).map((k) => num(r.categories[k]?.weighted)) : []),
    num(r.coding?.marks),
    num(r.by_hand),
    num(r.marks),
    num(r.max),
    num(r.bonus),
    num(r.total),
    num(r.percent),
    r.grade ?? "",
    r.pending,
    r.missing,
    r.complete ? "complete" : "INCOMPLETE",
    num(r.result?.total),
    num(r.result?.percent),
    r.result?.grade ?? "",
    r.result?.passed === true ? "yes" : r.result?.passed === false ? "no" : "",
    resultState(r.result, r.visible),
  ]);
  const rule = g.rules;
  const about: unknown[][] = [
    ["Course", `${g.course.code} ${g.course.title}`],
    ["Exported", moment(g.now)],
    ["Method", weighted ? "Shares of each kind of work" : "All marks added up"],
    ["Marks of the course", rule.total_marks],
    ...(weighted ? WEIGHTED.filter((w) => rule.weights[w] > 0).map((w) => [`${categoriesName(w)}, share`, `${n2(rule.weights[w])}%`]) : []),
    ["Pass mark", rule.passing_marks ?? "none"],
    ["Highest bonus", rule.bonus_max],
    ["Work that is missing", rule.missing_zero ? "counts 0" : "is left out"],
    ...rule.boundaries.map((b) => [`Grade ${b.grade}`, `from ${n2(b.from)}%`]),
    [],
    ["How to read it", '"so far" leaves out work that is pending, open, returned or excused. Only a final result with the state "released" is what the student was told.'],
    ["NOT RELEASED", "Students don't see the marks of these columns."],
  ];
  return [
    { name: "Gradebook", rows: [head, ...rows], heading: 1 },
    { name: "Rules", rows: about },
  ];
}
export const exportGradebook = (db: Db, course: string, section?: string) => ask<Gradebook>(db.rpc("academic_export_gradebook", { p_course: course, p_section: section || undefined }));

export interface CollegeExport {
  courses: Array<CollegeCourse & { department: string | null }>;
  results: Array<{ course: string; title: string; name: string | null; roll_number: string | null; section: string | null; result: Result | null }>;
}
export const exportCollege = (db: Db, institution: string, term?: string) => ask<CollegeExport>(db.rpc("academic_export_college", { p_institution: institution, p_term: term || undefined }));
export function collegeSheets(e: CollegeExport): Sheet[] {
  return [
    {
      name: "Final results",
      heading: 1,
      rows: [
        ["Course", "Title", "Roll number", "Name", "Section", "Total", "Of", "Percent", "Grade", "Passed", "State"],
        ...e.results.map((r) => [r.course, r.title, r.roll_number ?? "", r.name ?? "", r.section ?? "", r.result?.total ?? "", r.result?.total_marks ?? "", r.result?.percent ?? "", r.result?.grade ?? "", r.result?.passed === true ? "yes" : r.result?.passed === false ? "no" : "", resultState(r.result)]),
      ],
    },
    {
      name: "Courses",
      heading: 1,
      rows: [
        ["Course", "Title", "Department", "Term", "Status", "Teachers", "Students", "Assignments handed in", "Assignments due", "Quizzes taken", "Quizzes due", "Examinations taken", "Examinations due", "Pending", "Results approved", "Results released"],
        ...e.courses.map((c) => [c.code, c.title, c.department ?? "", c.term ?? "", c.status, c.teachers, c.students, c.done_a, c.expected_a, c.done_q, c.expected_q, c.done_e, c.expected_e, c.pending, c.approved, c.released]),
      ],
    },
  ];
}

export type FileKind = "csv" | "xlsx";
/** CSV has one table, so it gets the first sheet. */
export const fileOf = (sheets: Sheet[], kind: FileKind): BlobPart => (kind === "csv" ? toCsv(sheets[0].rows) : (makeXlsx(sheets) as Uint8Array<ArrayBuffer>));
export const fileName = (what: string, kind: FileKind, now = new Date()) => `${what.replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "").slice(0, 80) || "marks"}-${now.toISOString().slice(0, 10)}.${kind}`;
