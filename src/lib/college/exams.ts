/**
 * Examinations of a course (migration 34, docs/EXAMINATIONS.md). An examination is a quiz with more rules: sections, a fixed time, coding
 * tasks in the Chip Lab editor. So most of it is in quizzes.ts, assignments.ts and evaluation.ts, and this file has only what is new.
 * The time, who may take part, what is handed in and the marks: the database decides them. What is worked out here is only for showing.
 */
import type { Json, Tables } from "@/lib/supabase/database.types";
import { ask, type Answer, type Db } from "./api";
import type { Files, Port, PracticeRun, Problem, TestCase } from "./assignments";
import { readGrading } from "./evaluation";
import { checkQuiz, readQuestionsOf, totalMarks, type Attempt, type AnsweredQuestion, type Item, type ItemRow, type PaperQuestion, type Pool, type Quiz, type QuizInput, type ReviewedAttempt } from "./quizzes";

export const EXAM_TYPES = [
  { value: "mcq", label: "MCQ examination", help: "Only questions with answer choices, all marked automatically." },
  { value: "theory", label: "Theory examination", help: "Any questions of the question bank, without coding tasks." },
  { value: "practical", label: "Practical RTL examination", help: "Only coding tasks, which students solve in the Chip Lab editor." },
  { value: "combined", label: "Combined examination", help: "Questions and coding tasks, each in sections of their own or together." },
];
export const examTypeLabel = (t: string | null | undefined) => EXAM_TYPES.find((x) => x.value === t)?.label ?? "Examination";
export const MARKINGS = [
  { value: "automatic", label: "Automatic, where possible" },
  { value: "manual", label: "By a teacher, every answer" },
];
export const hasQuestions = (type: string) => type !== "practical";
export const hasTasks = (type: string) => type === "practical" || type === "combined";

// ------------------------------------------------------------------ building one
export interface PartInput {
  /** Made in the browser, so that questions and tasks can point to a section that isn't saved yet. */
  id: string;
  position: number;
  title: string;
  instructions: string;
  /** Its own time from the moment it is opened. null: the time of the examination. */
  minutes: number | null;
  /** What its questions must add up to. null: whatever they add up to. */
  marks: number | null;
  marking: string;
}
export interface TaskPlace {
  id: string;
  part_id: string;
  position: number;
}
export type ExamInput = Omit<QuizInput, "items" | "pools"> & {
  kind: "exam";
  exam_type: string;
  section_ids: string[] | null;
  late_start_minutes: number | null;
  parts?: PartInput[];
  items?: Array<Item & { part_id: string }>;
  pools?: Array<Pool & { part_id: string }>;
  tasks?: TaskPlace[];
};
export const saveExam = (db: Db, course: string, id: string | null, v: ExamInput) => ask<string>(db.rpc("academic_save_quiz", { p_course: course, p_quiz: id, p_data: v as unknown as Json }), "The examination couldn't be saved. Check the form and try again.");

export type ExamTask = Pick<Tables<"assignments">, "id" | "title" | "part_id" | "exam_position" | "top_module" | "max_marks" | "type_id"> & {
  /** none: no automatic tests. off: they aren't switched on, or changed since the solution passed. on: they mark by themselves. */
  tests: "on" | "off" | "none";
};
export interface ExamContent {
  parts: Tables<"assessment_parts">[];
  items: Array<ItemRow & { part_id: string | null }>;
  pools: Array<Pool & { part_id: string | null }>;
  tasks: ExamTask[];
}
/** What is in an examination, for whoever may write it. Others get nothing of it. */
export async function readExamContent(db: Db, exam: string): Promise<Answer<ExamContent>> {
  const [p, q, t] = await Promise.all([
    ask<Tables<"assessment_parts">[]>(db.from("assessment_parts").select("*").eq("assessment_id", exam).order("position").order("created_at")),
    readQuestionsOf(db, exam),
    ask<Omit<ExamTask, "tests">[]>(db.from("assignments").select("id, title, part_id, exam_position, top_module, max_marks, type_id").eq("exam_id", exam).order("exam_position").order("created_at")),
  ]);
  const bad = p.error ?? q.error ?? t.error;
  if (bad !== null) return { data: null, error: bad };
  const grading = await Promise.all(t.data!.map((x) => readGrading(db, x.id)));
  const tests = (i: number): ExamTask["tests"] => {
    const g = grading[i].data;
    return g?.settings?.enabled && g.config?.passed_at ? "on" : g?.config?.tests ? "off" : "none";
  };
  return { data: { parts: p.data!, items: q.data!.items, pools: q.data!.pools, tasks: t.data!.map((x, i) => ({ ...x, tests: tests(i) })) }, error: null };
}

const round2 = (n: number) => Math.round(n * 100) / 100;
/**
 * The marks of a section shared out evenly over its questions: what is left after the coding tasks, which have their own. Every question
 * of a random draw is worth the same, so a remainder goes to the first chosen question. null: it can't be shared out exactly.
 */
export function shareMarks(total: number, chosen: number, picks: number[], taken = 0): { chosen: number[]; picks: number[] } | null {
  const n = chosen + picks.reduce((a, b) => a + b, 0);
  const left = round2(total - taken);
  if (!n || !(left > 0)) return null;
  const each = Math.floor((left / n) * 100 + 1e-6) / 100;
  if (each <= 0) return null;
  const rest = round2(left - each * n);
  if (rest > 0 && chosen === 0) return null;
  return { chosen: Array.from({ length: chosen }, (_, i) => (i === 0 ? round2(each + rest) : each)), picks: picks.map(() => each) };
}

/** What the form complains about, beyond what it says of every quiz. Problems of one section have the field "part:<id>". */
export function checkExam(v: ExamInput, tasks: Array<{ part_id: string; max_marks: number }>, now: number): Problem[] {
  const live = v.status !== "draft";
  // Questions are checked here, section by section: a coding task isn't one of them.
  const out = checkQuiz({ ...v, items: undefined, pools: undefined, status: v.status } as QuizInput, now).map((p) => ({ ...p, text: p.text.replace("take this quiz", "take this examination").replace("the quiz needs", "the examination needs").replace("the quiz ends", "the examination ends") }));
  const add = (field: string, text: string) => out.push({ field, text });
  const at = (s: string | null) => (s ? Date.parse(s) : null);
  const [opens, closes] = [at(v.opens_at), at(v.closes_at)];
  if (live && !opens) add("opens_at", "Enter the start.");
  if (live && !closes) add("closes_at", "Enter the end.");
  if (live && v.duration_minutes === null) add("duration", "Enter the duration.");
  if (live && opens && closes && v.duration_minutes && closes > opens && closes - opens < v.duration_minutes * 60_000) add("closes_at", "The time from the start to the end is shorter than the duration.");
  if (v.late_start_minutes !== null && !(Number.isInteger(v.late_start_minutes) && v.late_start_minutes >= 1 && v.late_start_minutes <= 1440)) add("late", "Enter whole minutes, from 1 to 1440, or leave it empty.");
  const { parts, items = [], pools = [] } = v;
  if (!parts) return out;
  if (live && parts.length === 0) add("parts", "Add a section with questions before you publish.");
  for (const p of parts) {
    const field = `part:${p.id}`;
    const mine = items.filter((i) => i.part_id === p.id);
    const drawn = pools.filter((i) => i.part_id === p.id);
    const coding = tasks.filter((t) => t.part_id === p.id);
    if (!p.title.trim()) add(field, "Give every section a title.");
    const name = p.title.trim() || "A section";
    if (p.minutes !== null && !(Number.isInteger(p.minutes) && p.minutes >= 1 && p.minutes <= 1440)) add(field, `${name}: enter whole minutes, or leave its time empty.`);
    else if (live && p.minutes && v.duration_minutes && p.minutes > v.duration_minutes) add(field, `${name} has more time than the whole examination.`);
    if (p.marks !== null && !(p.marks > 0)) add(field, `${name}: enter marks of more than 0, or leave them empty.`);
    if ([...mine, ...drawn].some((x) => !(x.marks > 0 && x.marks <= 1000))) add(field, `${name}: every question needs marks, more than 0.`);
    else if ([...mine, ...drawn].some((x) => !(x.negative_marks >= 0 && x.negative_marks <= x.marks))) add(field, `${name}: negative marks are 0 or more, and not more than the marks of the question.`);
    else if (live && p.marks) {
      const has = round2(totalMarks(mine, drawn) + coding.reduce((n, t) => n + t.max_marks, 0));
      if (has !== p.marks) add(field, `${name} should have ${p.marks} marks, and its questions add up to ${has}.`);
    }
    if (drawn.some((x) => !(Number.isInteger(x.pick) && x.pick >= 1 && x.pick <= 200))) add(field, `${name}: a draw takes from 1 to 200 questions.`);
    if (live && mine.length + drawn.length + coding.length === 0) add(field, `${name} has no questions yet.`);
  }
  if (live && v.exam_type === "practical" && items.length + pools.length > 0) add("parts", "A practical examination has coding tasks only. Choose “Combined” to ask questions too.");
  if (live && v.exam_type === "practical" && tasks.length === 0) add("parts", "Add a coding task.");
  if (live && !hasTasks(v.exam_type) && tasks.length > 0) add("parts", "Coding tasks need a practical or a combined examination.");
  const total = round2(totalMarks(items, pools) + tasks.reduce((n, t) => n + t.max_marks, 0));
  if (live && v.passing_marks !== null && v.passing_marks > total) add("passing_marks", `The passing marks are more than the total of ${total}.`);
  return out;
}

// ------------------------------------------------------------------ taking one
/** A section on an attempt. A closed one (its own time, not opened yet) has no questions on the paper. */
export interface ExamPart {
  id: string;
  title: string;
  instructions: string;
  minutes: number | null;
  marking: string;
  marks: number;
  questions: number;
  tasks: number;
  opened_at?: string;
  ends_at?: string | null;
}
export interface CodeState {
  design_id: string;
  revision: number;
  saved_at: string;
  submitted_at: string | null;
  /** More than the starter code. */
  changed: boolean;
}
export type ExamQuestion = PaperQuestion & { part?: string; n?: number; by_hand?: boolean };
export type ExamAttempt = Omit<Attempt, "paper"> & { paper: ExamQuestion[]; parts: ExamPart[]; code: Record<string, CodeState> };
export interface TaskBody {
  type: string;
  statement: string;
  top_module: string | null;
  ports: Port[];
  behaviour: string;
  timing: string;
  constraints: string;
  examples: TestCase[];
  starter: boolean;
}
export const taskBody = (q: Pick<PaperQuestion, "body">) => q.body as unknown as TaskBody;
export const openPart = (db: Db, attempt: string, part: string) => ask<ExamAttempt>(db.rpc("academic_open_part", { p_attempt: attempt, p_part: part }));
export const openCode = (db: Db, attempt: string, task: string) => ask<{ design_id: string; created: boolean }>(db.rpc("academic_open_code", { p_attempt: attempt, p_task: task }));
export const submitCode = (db: Db, attempt: string, task: string, revision: number) => ask<{ submitted_at: string; again: boolean }>(db.rpc("academic_submit_code", { p_attempt: attempt, p_task: task, p_revision: revision }));
export interface ExamOfDesign {
  attempt_id: string;
  exam_id: string;
  title: string;
  course: string;
  status: string;
  deadline_at: string;
  ends_at: string;
  server_time: string;
  task: ExamQuestion;
  starter: Files;
  submitted_at: string | null;
}
export const examOfDesign = (db: Db, design: string) => ask<ExamOfDesign | null>(db.rpc("academic_exam_of_design", { p_design: design }));

/** Which warning is due, in minutes: 10, 5 or 1, and none for a time that was that short from the start. */
export function warningAt(left: number, total: number): number | null {
  if (left <= 0) return null;
  return [1, 5, 10].find((m) => left <= m * 60 && total > m * 60 * 1.5) ?? null;
}

// ------------------------------------------------------------------ what the browser notices, for the teacher
export interface Noticed {
  kind: "left" | "offline" | "paste";
  seconds?: number;
  characters?: number;
}
export const reportEvents = (db: Db, attempt: string, client: string, events: Noticed[]) => ask<null>(db.rpc("academic_report_events", { p_attempt: attempt, p_client: client, p_events: events as unknown as Json }));
const CLIENT = "semitree:exam-browser";
/** A random name of this browser, so that working on an attempt from two of them is seen. It says nothing about the person or the computer. */
export function browserName(): string {
  const made = crypto.randomUUID();
  try {
    const had = localStorage.getItem(CLIENT);
    if (had) return had;
    localStorage.setItem(CLIENT, made);
  } catch {
    // Storage is blocked: a new name for every page.
  }
  return made;
}

// ------------------------------------------------------------------ results, and what a teacher sees
export interface PartResult {
  id: string;
  title: string;
  score: number;
  total: number;
  waiting: number;
}
export interface CodeFeedback {
  version_id: string;
  submitted_at: string;
  files: Files;
  state: "none" | "queued" | "running" | "done" | "delayed";
  compiled: boolean | null;
  message: string | null;
  tests: Array<{ name: string; status: string; marks: number; max: number }> | null;
}
export interface Watched {
  deadline_at: string;
  questions: number;
  answered: number;
  saved_at: string | null;
  events: Record<string, number>;
  /** Seconds away from the page, all together. */
  away: number;
  time_up: boolean;
  code: Partial<Record<"none" | "running" | "failed" | "done", number>>;
}
export const examWatch = (db: Db, exam: string) => ask<{ now: string; attempts: Record<string, Watched> }>(db.rpc("academic_exam_watch", { p_exam: exam }));
export interface AttemptEvent {
  at: string;
  kind: string;
  detail: { seconds?: number; characters?: number; part?: string; task?: string; questions?: number };
}
export interface HandedCode {
  submission_id: string;
  version_id: string;
  version_number: number;
  submitted_at: string;
  top_module: string | null;
  files: Files;
  practice_run: PracticeRun | null;
}
export type ReviewedExam = Omit<ReviewedAttempt, "result" | "questions"> & {
  result: (NonNullable<ReviewedAttempt["result"]> & { parts?: PartResult[] | null }) | null;
  questions: Array<AnsweredQuestion & { part?: string; n?: number; by_hand?: boolean }>;
  parts: ExamPart[];
  time_up: boolean;
  events: AttemptEvent[];
  code: Record<string, HandedCode>;
};
export const reviewExam = (db: Db, attempt: string) => ask<ReviewedExam>(db.rpc("academic_review_exam", { p_attempt: attempt }));

const some = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
export const spent = (seconds: number) => (seconds < 60 ? `${seconds} s` : `${Math.round(seconds / 60)} min`);
/** What a teacher may want to look into. Starting, coming back and handing in are ordinary and not in it. */
export function unusual(w: Pick<Watched, "events" | "away">): string[] {
  const e = w.events;
  return [
    e.other_device && (e.other_device === 1 ? "Used another browser" : `Changed the browser ${e.other_device} times`),
    e.left && `Left the page ${some(e.left, "time")}, ${spent(w.away)}`,
    e.paste && `Pasted ${some(e.paste, "time")}`,
    e.offline && `Offline ${some(e.offline, "time")}`,
    e.late_answer && "Answers arrived after the end",
  ].filter((x): x is string => !!x);
}
/** One line of the history of an attempt. `noticed`: reported by the student's browser, not seen by Semitree itself. */
export function eventText(e: AttemptEvent): { text: string; noticed: boolean; odd: boolean } {
  const d = e.detail;
  const [text, odd] = (
    {
      started: ["Started", false],
      resumed: ["Opened the examination again", false],
      other_device: ["Went on in another browser", true],
      part_opened: [`Opened ${d.part ?? "a section"}`, false],
      code_opened: [`Opened ${d.task ?? "a coding task"} in Chip Lab`, false],
      code_submitted: [`Submitted the code of ${d.task ?? "a coding task"}`, false],
      submitted: ["Submitted the examination", false],
      time_up: ["Submitted automatically when the time was over", false],
      closed: ["Submitted when the examination was closed", false],
      submitted_again: ["Pressed submit again. Nothing changed", false],
      late_answer: ["Answers arrived after the time and weren't taken", true],
      evaluation_failed: [`The tests of ${d.task ?? "a coding task"} couldn't be run. That is a failure of the platform, not of the student`, false],
      left: [`Was away from the page${d.seconds !== undefined ? ` for ${spent(d.seconds)}` : ""}`, true],
      offline: [`Had no connection${d.seconds !== undefined ? ` for ${spent(d.seconds)}` : ""}`, true],
      paste: [`Pasted ${d.characters !== undefined ? some(d.characters, "character") : "text"}`, true],
    } as Record<string, [string, boolean]>
  )[e.kind] ?? [e.kind, false];
  return { text, odd, noticed: e.kind === "left" || e.kind === "offline" || e.kind === "paste" };
}
export type { Quiz as Exam };
