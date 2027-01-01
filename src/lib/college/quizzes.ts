/**
 * Question banks and quizzes of a course (migration 33, docs/COURSE_QUIZZES.md): what the pages ask the database, and the small rules
 * they share. Access, time, marks and what of a result may be seen: all of it is decided by the database. What is worked out here is
 * only for showing. The public quizzes (src/lib/learn) are another thing and stay as they are.
 */
import type { Json, Tables } from "@/lib/supabase/database.types";
import { ask, PAGE, wrote, type Answer, type Db, type Page } from "./api";
import type { Problem } from "./assignments";
import type { Course } from "./courses";
import type { CodeFeedback, ExamPart, PartResult } from "./exams";
import { redraw } from "./logo";

export type Quiz = Tables<"assessments">;
export type Bank = Tables<"question_banks">;
export type QuestionRow = Tables<"bank_questions">;

export const SUBJECTS = [
  { value: "digital_logic", label: "Digital logic" },
  { value: "boolean_algebra", label: "Boolean algebra" },
  { value: "number_systems", label: "Number systems" },
  { value: "combinational", label: "Combinational circuits" },
  { value: "sequential", label: "Sequential circuits" },
  { value: "flip_flops_counters", label: "Flip-flops and counters" },
  { value: "verilog_basics", label: "Verilog basics" },
  { value: "rtl_design", label: "RTL design" },
  { value: "testbenches", label: "Testbench writing" },
  { value: "simulation", label: "Simulation" },
  { value: "synthesis", label: "Synthesis" },
  { value: "timing", label: "Timing concepts" },
  { value: "debugging", label: "Debugging" },
  { value: "other", label: "Other topics" },
];
export const subjectLabel = (s: string) => SUBJECTS.find((x) => x.value === s)?.label ?? s;

export type Kind = "mcq" | "multi" | "true-false" | "blanks" | "calculation" | "text" | "output" | "error-line" | "code" | "testbench";
export const KINDS: Array<{ value: Kind; label: string; help: string }> = [
  { value: "mcq", label: "Multiple choice", help: "One right answer." },
  { value: "multi", label: "Multiple select", help: "One or more right answers." },
  { value: "true-false", label: "True or false", help: "A statement to judge." },
  { value: "blanks", label: "Fill in the blanks", help: "Words or values to fill in. Capital letters and extra spaces don't matter unless you say so." },
  { value: "calculation", label: "Numeric answer", help: "A number, with a tolerance if you like." },
  { value: "text", label: "Short text answer", help: "Answers on your list are marked by themselves. You mark the others." },
  { value: "output", label: "Code output prediction", help: "What does this code print? Spaces at the end of lines don't matter." },
  { value: "error-line", label: "Find the error in the code", help: "The student gives the number of the faulty line." },
  { value: "code", label: "RTL code writing", help: "You mark the code. It isn't run." },
  { value: "testbench", label: "Testbench writing", help: "You mark the testbench. It isn't run." },
];
export const kindLabel = (k: string) => KINDS.find((x) => x.value === k)?.label ?? k;
/** Inside a sentence: "RTL" keeps its capitals. */
export const inText = (label: string) => (/^[A-Z]{2}/.test(label) ? label : label.charAt(0).toLowerCase() + label.slice(1));
/** A wrong answer to these never costs marks, because a teacher reads it. */
export const byHand = (k: string) => k === "text" || k === "code" || k === "testbench";

export interface Body {
  options?: string[];
  keep_order?: boolean;
  partial?: boolean;
  blanks?: number;
  unit?: string;
  code?: string;
  language?: string;
}
export interface Key {
  answer?: unknown;
  explanation?: string;
  accepted?: string[];
  tolerance?: number;
  case_sensitive?: boolean;
}
export const asBody = (v: unknown): Body => (v && typeof v === "object" && !Array.isArray(v) ? (v as Body) : {});
const isId = (s: string) => /^[0-9a-f-]{36}$/i.test(s);

// ------------------------------------------------------------------ the question bank
export interface ListedQuestion {
  id: string;
  bank_id: string;
  bank: string;
  course: string | null;
  kind: string;
  prompt: string;
  subject: string;
  topic: string | null;
  difficulty: string | null;
  tags: string[];
  marks: number;
  negative: number;
  status: string;
  author: string | null;
  updated_at: string;
  has_image: boolean;
  has_code: boolean;
  version: number;
  quizzes: number;
}
export interface ListedBank {
  id: string;
  name: string;
  course_id: string | null;
  course: string | null;
  can_edit: boolean;
  questions: number;
}
export interface QuestionList extends Page<ListedQuestion> {
  topics: string[];
  tags: string[];
  banks: ListedBank[];
}
export interface QuestionFilter {
  bank?: string;
  subject?: string;
  topic?: string;
  difficulty?: string;
  kind?: string;
  tag?: string;
  status?: string;
  search?: string;
}
const filled = <T extends object>(f: T) => Object.fromEntries(Object.entries(f).filter(([, v]) => v !== "" && v !== undefined && v !== null)) as { [k: string]: Json };
export const listQuestions = (db: Db, institution: string, f: QuestionFilter, page = 0) =>
  ask<QuestionList>(db.rpc("academic_list_questions", { p_institution: institution, p_filter: filled(f), p_limit: PAGE, p_offset: page * PAGE }));
export const createBank = (db: Db, course: Pick<Course, "id" | "institution_id">, name: string, owner: "college" | { section: string | null }) =>
  ask<{ id: string }>(db.from("question_banks").insert({ institution_id: course.institution_id, name: name.trim(), ...(owner !== "college" && { course_id: course.id, section_id: owner.section }) }).select("id").single());
export const renameBank = (db: Db, id: string, name: string) => wrote(db.from("question_banks").update({ name: name.trim() }).eq("id", id).select("id"));
export const deleteBank = (db: Db, id: string) => wrote(db.from("question_banks").delete().eq("id", id).select("id"));

export interface OpenedQuestion {
  question: QuestionRow;
  key: Key;
}
export async function readQuestion(db: Db, id: string): Promise<Answer<OpenedQuestion | null>> {
  if (!isId(id)) return { data: null, error: null };
  const [q, k] = await Promise.all([
    ask<QuestionRow | null>(db.from("bank_questions").select("*").eq("id", id).maybeSingle()),
    ask<{ key: Key } | null>(db.from("bank_question_keys").select("key").eq("question_id", id).maybeSingle()),
  ]);
  const bad = q.error ?? k.error;
  if (bad !== null) return { data: null, error: bad };
  return { data: q.data ? { question: q.data, key: k.data?.key ?? {} } : null, error: null };
}
export interface VersionRow {
  version: number;
  kind: string;
  prompt: string;
  body: Body;
  key: Key | null;
  image_path: string | null;
  image_alt: string | null;
  created_at: string;
}
export const questionVersions = (db: Db, id: string) =>
  ask<VersionRow[]>(db.from("bank_question_versions").select("version, kind, prompt, body, key, image_path, image_alt, created_at").eq("question_id", id).order("version", { ascending: false }).limit(50));

export interface QuestionInput {
  kind: Kind;
  prompt: string;
  body: Body;
  key: Key;
  subject: string;
  topic: string;
  difficulty: string;
  tags: string[];
  default_marks: number;
  negative_marks: number;
  status: string;
  image_path: string | null;
  image_alt: string;
}
export const saveQuestion = (db: Db, bank: string, id: string | null, v: QuestionInput) => ask<{ id: string; version: number }>(db.rpc("academic_save_question", { p_bank: bank, p_question: id, p_data: v as unknown as Json }));
export const setQuestionStatus = (db: Db, id: string, status: string) => wrote(db.from("bank_questions").update({ status }).eq("id", id).select("id"));
export const deleteQuestion = (db: Db, id: string) => wrote(db.from("bank_questions").delete().eq("id", id).select("id"));

/** What keeps a question from being used, in the words of the form. The database checks the same and more. */
export function checkQuestion(v: QuestionInput): Problem[] {
  const out: Problem[] = [];
  const add = (field: string, text: string) => out.push({ field, text });
  if (!v.prompt.trim()) add("prompt", "Write the question.");
  if (!(v.default_marks > 0 && v.default_marks <= 1000)) add("default_marks", "Enter the marks, more than 0.");
  else if (!(v.negative_marks >= 0 && v.negative_marks <= v.default_marks)) add("negative_marks", "Enter 0 or more, and not more than the marks.");
  if (v.image_path && !v.image_alt.trim()) add("image_alt", "Say in words what the picture shows, for students who can't see it.");
  if (v.tags.length > 20) add("tags", "Use 20 tags at most.");
  if (v.status === "draft") return out;
  const options = v.body.options ?? [];
  const a = v.key.answer;
  if (v.kind === "mcq" || v.kind === "multi") {
    if (options.length < 2 || options.some((o) => !o.trim())) add("options", "Give at least 2 answer choices, none of them empty.");
    else if (new Set(options.map((o) => o.trim())).size < options.length) add("options", "Two answer choices are the same.");
    else if (v.kind === "mcq" ? typeof a !== "number" : !Array.isArray(a) || a.length === 0) add("options", v.kind === "mcq" ? "Choose the right answer." : "Choose at least one right answer.");
  }
  if (v.kind === "true-false" && typeof a !== "boolean") add("answer", "Choose true or false.");
  if (v.kind === "calculation" && (typeof a !== "number" || !Number.isFinite(a))) add("answer", "Enter the right number.");
  if (v.kind === "calculation" && !((v.key.tolerance ?? 0) >= 0)) add("tolerance", "Enter 0 or more.");
  if (v.kind === "blanks" && (!Array.isArray(a) || a.length === 0 || (a as string[][]).some((b) => b.length === 0))) add("answer", "Give at least one accepted answer for each blank.");
  if ((v.kind === "output" || v.kind === "error-line") && !v.body.code?.trim()) add("code", "Add the code to read.");
  if (v.kind === "output" && (typeof a !== "string" || !a.trim())) add("answer", "Enter what the code prints.");
  if (v.kind === "error-line") {
    const lines = (v.body.code ?? "").split("\n").length;
    if (!Array.isArray(a) || a.length === 0 || (a as number[]).some((n) => !Number.isInteger(n) || n < 1 || n > lines)) add("answer", `Enter the number of the line with the mistake, from 1 to ${lines}.`);
  }
  return out;
}
/** "2, 5": line numbers as they are typed. */
export const readLines = (s: string) => [...new Set(s.split(/[\s,;]+/).filter(Boolean).map(Number))];

// ------------------------------------------------------------------ pictures
export const IMAGE_BUCKET = "question-images";
/** Redrawn in the browser at 1600 px or less, which also takes out where and with what it was taken. */
export async function uploadQuestionImage(db: Db, bank: string, file: File): Promise<Answer<string>> {
  if (!/^image\/(png|jpeg|webp)$/.test(file.type)) return { data: null, error: "Choose a PNG, JPEG or WebP image." };
  if (file.size > 20 * 1024 * 1024) return { data: null, error: "Choose an image under 20 MB." };
  let blob: Blob;
  try {
    blob = await redraw(file, 1600);
  } catch {
    return { data: null, error: "That image couldn't be read. Try another one." };
  }
  if (blob.size > 5 * 1024 * 1024) return { data: null, error: "That image is too large. Try a smaller one." };
  const path = `${bank}/${crypto.randomUUID()}.${blob.type === "image/webp" ? "webp" : "png"}`;
  const { error } = await db.storage.from(IMAGE_BUCKET).upload(path, blob, { contentType: blob.type, upsert: false });
  return error ? { data: null, error: "The picture couldn't be uploaded. Please try again." } : { data: path, error: null };
}
/** One that was uploaded and never saved with a question. The others can't be deleted, because attempts point to them. */
export const dropQuestionImage = (db: Db, path: string) => void db.storage.from(IMAGE_BUCKET).remove([path]).catch(() => {});
export async function questionImageUrl(db: Db, path: string): Promise<string | null> {
  const { data } = await db.storage.from(IMAGE_BUCKET).createSignedUrl(path, 6 * 3600);
  return data?.signedUrl ?? null;
}

// ------------------------------------------------------------------ building a quiz
export interface Item {
  question_id: string;
  marks: number;
  negative_marks: number;
  position: number;
}
export interface Pool {
  bank_id: string;
  pick: number;
  marks: number;
  negative_marks: number;
  position: number;
  subject: string;
  topic: string;
  difficulty: string;
  kind: string;
  tag: string;
}
export type QuizInput = Pick<
  Quiz,
  "title" | "description" | "instructions" | "section_id" | "opens_at" | "closes_at" | "duration_minutes" | "max_attempts" | "passing_marks" | "shuffle_questions" | "shuffle_options" | "negative_marking" | "release_mode" | "release_at" | "release_level" | "status"
> & { items?: Item[]; pools?: Pool[] };
export const saveQuiz = (db: Db, course: string, id: string | null, v: QuizInput) => ask<string>(db.rpc("academic_save_quiz", { p_course: course, p_quiz: id, p_data: v as unknown as Json }), "The quiz couldn't be saved. Check the form and try again.");
export const readQuiz = async (db: Db, id: string, kind: "quiz" | "exam" = "quiz"): Promise<Answer<Quiz | null>> => (isId(id) ? ask<Quiz | null>(db.from("assessments").select("*").eq("id", id).eq("kind", kind).maybeSingle()) : { data: null, error: null });
export interface ItemRow extends Item {
  question: Pick<QuestionRow, "id" | "kind" | "prompt" | "subject" | "difficulty" | "status"> | null;
}
export async function readQuestionsOf(db: Db, quiz: string): Promise<Answer<{ items: Array<ItemRow & { part_id: string | null }>; pools: Array<Pool & { part_id: string | null }> }>> {
  const [i, p] = await Promise.all([
    ask<Array<Item & { part_id: string | null }>>(db.from("assessment_items").select("question_id, marks, negative_marks, position, part_id").eq("assessment_id", quiz).order("position").limit(300)),
    ask<Array<Pool & { part_id: string | null }>>(db.from("assessment_pools").select("bank_id, pick, marks, negative_marks, position, subject, topic, difficulty, kind, tag, part_id").eq("assessment_id", quiz).order("position").limit(100)),
  ]);
  const bad = i.error ?? p.error;
  if (bad !== null) return { data: null, error: bad };
  const ids = i.data!.map((x) => x.question_id);
  const q = ids.length ? await ask<Array<NonNullable<ItemRow["question"]>>>(db.from("bank_questions").select("id, kind, prompt, subject, difficulty, status").in("id", ids)) : { data: [], error: null };
  if (q.error !== null) return q;
  return { data: { items: i.data!.map((x) => ({ ...x, question: q.data.find((y) => y.id === x.question_id) ?? null })), pools: p.data! }, error: null };
}
export const countQuestions = (db: Db, p: Pool) => ask<number>(db.rpc("academic_count_questions", { p_pool: filled({ bank_id: p.bank_id, subject: p.subject, topic: p.topic, difficulty: p.difficulty, kind: p.kind, tag: p.tag }) }));
export const setQuizStatus = (db: Db, id: string, status: string) => wrote(db.from("assessments").update({ status }).eq("id", id).select("id"));
export const deleteQuiz = (db: Db, id: string) => wrote(db.from("assessments").delete().eq("id", id).select("id"));

export const RELEASE_MODES = [
  { value: "manual", label: "When I release them" },
  { value: "immediately", label: "Right after handing in" },
  { value: "after_close", label: "When the quiz ends" },
  { value: "on_date", label: "On a date" },
];
export const RELEASE_LEVELS = [
  { value: "score", label: "Score only" },
  { value: "correctness", label: "Score, and which answers were right" },
  { value: "answers", label: "… and the right answers" },
  { value: "explanations", label: "… and the explanations" },
  { value: "full", label: "Full report, with the class average" },
];
export const showsAnswers = (level: string) => level === "answers" || level === "explanations" || level === "full";

export const totalMarks = (items: Array<Pick<Item, "marks">>, pools: Array<Pick<Pool, "marks" | "pick">>) => round2(items.reduce((n, i) => n + i.marks, 0) + pools.reduce((n, p) => n + p.marks * p.pick, 0));
const round2 = (n: number) => Math.round(n * 100) / 100;
/** What the form complains about, in the order of the form. Publishing asks for more than saving a draft. */
export function checkQuiz(v: QuizInput, now: number): Problem[] {
  const out: Problem[] = [];
  const add = (field: string, text: string) => out.push({ field, text });
  const live = v.status !== "draft";
  const at = (s: string | null) => (s ? Date.parse(s) : null);
  if (v.title.trim().length < 2) add("title", "Enter a title.");
  const opens = at(v.opens_at);
  const closes = at(v.closes_at);
  if (opens && closes && closes <= opens) add("closes_at", "The end has to be after the start.");
  else if (live && closes && closes <= now) add("closes_at", "The end is already over, so nobody could take this quiz.");
  if (v.duration_minutes !== null && !(Number.isInteger(v.duration_minutes) && v.duration_minutes >= 1 && v.duration_minutes <= 1440)) add("duration", "Enter whole minutes, from 1 to 1440, or leave it empty.");
  if (!(Number.isInteger(v.max_attempts) && v.max_attempts >= 1 && v.max_attempts <= 50)) add("max_attempts", "Enter a number from 1 to 50.");
  const items = v.items ?? [];
  const pools = v.pools ?? [];
  if (v.items && v.pools) {
    if (live && items.length + pools.length === 0) add("questions", "Add at least one question before you publish.");
    if ([...items, ...pools].some((x) => !(x.marks > 0 && x.marks <= 1000))) add("questions", "Every question needs marks, more than 0.");
    else if ([...items, ...pools].some((x) => !(x.negative_marks >= 0 && x.negative_marks <= x.marks))) add("questions", "Negative marks are 0 or more, and not more than the marks of the question.");
    if (pools.some((p) => !(Number.isInteger(p.pick) && p.pick >= 1 && p.pick <= 200))) add("questions", "A draw takes from 1 to 200 questions.");
    if (v.passing_marks !== null && v.passing_marks > totalMarks(items, pools) && live) add("passing_marks", `The passing marks are more than the total of ${totalMarks(items, pools)}.`);
  }
  if (v.passing_marks !== null && !(v.passing_marks >= 0)) add("passing_marks", "Enter 0 or more.");
  if (v.release_mode === "after_close" && live && !closes) add("closes_at", "Results come out after the end, so the quiz needs an end.");
  if (v.release_mode === "on_date") {
    const r = at(v.release_at);
    if (!r) {
      if (live) add("release_at", "Enter the date of the results.");
    }
    else if (live && closes && r < closes) add("release_at", "Results can't come out before the quiz ends.");
  }
  return out;
}

// ------------------------------------------------------------------ a teacher's view
export interface ListedQuiz {
  id: string;
  title: string;
  status: string;
  section_id: string | null;
  section: string | null;
  opens_at: string | null;
  closes_at: string | null;
  duration_minutes: number | null;
  max_attempts: number;
  questions: number;
  total_marks: number;
  released: boolean;
  can_edit: boolean;
  can_grade: boolean;
  students: number;
  took_part: number;
  attempts: number;
  waiting: number;
  average: number | null;
  /** Examinations only (exams.ts). */
  exam_type: string | null;
}
export const listQuizzes = (db: Db, course: string, kind: "quiz" | "exam" = "quiz") => ask<{ now: string; rows: ListedQuiz[] }>(db.rpc("academic_list_quizzes", { p_course: course, p_kind: kind }));
/** The status with the clock in it: "scheduled" until it opens, "ended" once the time is over. */
export function shownQuizStatus(q: Pick<Quiz, "status" | "opens_at" | "closes_at">, now: number): string {
  if (q.status !== "published" && q.status !== "scheduled") return q.status;
  if (q.opens_at && Date.parse(q.opens_at) > now) return "scheduled";
  if (q.closes_at && Date.parse(q.closes_at) <= now) return "over";
  return "open";
}
export interface AttemptLine {
  id: string;
  number: number;
  status: string;
  started_at: string;
  submitted_at: string | null;
  score: number | null;
  total: number | null;
  waiting: number | null;
  seconds: number | null;
}
export interface ResultRow {
  id: string;
  section: string | null;
  name: string | null;
  roll_number: string | null;
  attempts: AttemptLine[];
  best: number | null;
  marks: number | null;
  marks_source: string | null;
  state: "not_started" | "in_progress" | "waiting" | "marked";
}
export interface QuizResults extends Page<ResultRow> {
  counts: Record<"all" | "not_started" | "in_progress" | "waiting" | "marked", number>;
  summary: { students: number; took_part: number; attempts: number; average: number | null; highest: number | null; lowest: number | null; passed: number | null };
  total_marks: number;
  grade_item_id: string;
  released_at: string | null;
  can_release: boolean;
}
export const RESULT_STATES = [
  { value: "not_started", label: "Not started" },
  { value: "in_progress", label: "In progress" },
  { value: "waiting", label: "To mark" },
  { value: "marked", label: "Marked" },
];
export const quizResults = (db: Db, quiz: string, f: { state?: string; section?: string; search?: string }, page = 0) =>
  ask<QuizResults>(db.rpc("academic_quiz_results", { p_quiz: quiz, p_state: f.state || undefined, p_section: f.section || undefined, p_search: f.search || undefined, p_limit: PAGE, p_offset: page * PAGE }));
export interface QuestionStat {
  question_id: string;
  kind: string;
  prompt: string;
  given: number;
  answered: number;
  correct: number;
  waiting: number;
  average: number | null;
  max_marks: number;
  /** The average share of the marks, 0 to 1. */
  right_part: number | null;
}
export const quizQuestions = (db: Db, quiz: string) => ask<QuestionStat[]>(db.rpc("academic_quiz_questions", { p_quiz: quiz }));
export const remarkQuestion = (db: Db, quiz: string, question: string) => ask<number>(db.rpc("academic_remark_question", { p_quiz: quiz, p_question: question }));

export interface PaperQuestion {
  question_id: string;
  version: number;
  kind: string;
  prompt: string;
  body: Body;
  marks: number;
  negative: number;
  image: string | null;
  image_alt: string | null;
}
export interface AnsweredQuestion extends PaperQuestion {
  response: unknown;
  answered: boolean;
  awarded: number | null;
  source: string | null;
  answer?: unknown;
  tolerance?: number | null;
  accepted?: string[] | null;
  explanation?: string | null;
  /** Marked by tests that don't cover all its marks: a teacher still looks. */
  provisional?: boolean;
}
export interface ReviewedAttempt {
  attempt_id: string;
  quiz_id: string;
  quiz_version: number;
  enrolment_id: string;
  number: number;
  status: string;
  started_at: string;
  submitted_at: string | null;
  deadline_at: string | null;
  student: { name: string | null; roll_number: string | null; section: string | null };
  result: { score: number; total_marks: number; correct: number; partly: number; incorrect: number; unanswered: number; waiting: number; seconds: number } | null;
  attempts: Array<{ id: string; number: number; status: string }>;
  questions: AnsweredQuestion[];
}
export const reviewAttempt = async (db: Db, id: string): Promise<Answer<ReviewedAttempt>> => (isId(id) ? ask<ReviewedAttempt>(db.rpc("academic_review_attempt", { p_attempt: id })) : { data: null, error: "This attempt doesn't exist." });
export const markAnswer = (db: Db, attempt: string, question: string, marks: number, reason?: string) => ask<null>(db.rpc("academic_mark_answer", { p_attempt: attempt, p_question: question, p_marks: marks, p_reason: reason?.trim() || undefined }));
export interface AttemptFeedback {
  id: string;
  body: string;
  kind: string;
  file: string | null;
  line: number | null;
  created_by: string | null;
  updated_at: string;
}
export const attemptFeedback = (db: Db, attempt: string) => ask<AttemptFeedback[]>(db.from("teacher_feedback").select("id, body, kind, file, line, created_by, updated_at").eq("attempt_id", attempt).order("created_at"));
export const addAttemptFeedback = (db: Db, course: Pick<Course, "id" | "institution_id">, v: { grade_item_id: string; enrolment_id: string; attempt_id: string; body: string; kind?: string; file?: string | null; line?: number | null }) =>
  wrote(db.from("teacher_feedback").insert({ institution_id: course.institution_id, course_id: course.id, status: "published", ...v }).select("id"));

// ------------------------------------------------------------------ a student's view
export interface StudentQuizRow {
  id: string;
  course_id: string;
  course: string;
  title: string;
  description: string;
  opens_at: string | null;
  closes_at: string | null;
  duration_minutes: number | null;
  open: boolean;
  upcoming: boolean;
  max_attempts: number;
  questions: number;
  total_marks: number;
  passing_marks: number | null;
  released: boolean;
  marks: number | null;
  provisional: boolean;
  /** Examinations only: what sort, and until when it can be started for the first time. */
  exam_type: string | null;
  late_until: string | null;
  attempts: Array<{ id: string; number: number; status: string; started_at: string; submitted_at: string | null; score: number | null }>;
}
export interface MyQuiz extends StudentQuizRow {
  now: string;
  instructions: string;
  negative_marking: boolean;
  release_mode: string;
  release_level: string;
  release_at: string | null;
  version: number;
  course_title: string;
  /** The sections of an examination. null for a quiz. */
  parts: ExamPart[] | null;
}
export const studentQuizzes = (db: Db, course?: string, kind: "quiz" | "exam" = "quiz") => ask<StudentQuizRow[]>(db.rpc("academic_student_quizzes", { p_course: course, p_kind: kind }));
/** null when it doesn't exist, isn't published, or the caller isn't a student it is for. */
export const myQuiz = async (db: Db, id: string): Promise<Answer<MyQuiz | null>> => (isId(id) ? ask<MyQuiz | null>(db.rpc("academic_my_quiz", { p_quiz: id })) : { data: null, error: null });
export interface Attempt {
  attempt_id: string;
  attempt_number: number;
  status: string;
  started_at: string;
  deadline_at: string | null;
  server_time: string;
  paper: PaperQuestion[];
  flagged: string[];
  answers: Record<string, unknown>;
  resumed: boolean;
}
export type Responses = Record<string, unknown>;
export const startQuiz = (db: Db, quiz: string) => ask<Attempt>(db.rpc("academic_start_attempt", { p_assessment: quiz }));
export const saveAnswers = (db: Db, attempt: string, answers: Responses) => ask<{ status: string; server_time?: string; /** Of a section whose time was over. */ refused?: string[] }>(db.rpc("academic_save_answers", { p_attempt: attempt, p_answers: answers as Json }));
export const submitQuiz = (db: Db, attempt: string, answers: Responses) => ask<{ status: string }>(db.rpc("academic_submit_attempt", { p_attempt: attempt, p_answers: answers as Json }));
export const flagQuestions = (db: Db, attempt: string, ids: string[]) => ask<null>(db.rpc("academic_flag_questions", { p_attempt: attempt, p_questions: ids }));
export interface AttemptResult {
  attempt_id: string;
  quiz_id: string;
  title: string;
  course_id: string;
  number: number;
  status: string;
  started_at: string;
  submitted_at: string | null;
  seconds: number | null;
  released: boolean;
  release_mode: string;
  release_at: string | null;
  level?: string;
  score?: number;
  total_marks?: number;
  waiting?: number;
  passing_marks?: number | null;
  answers_later?: boolean;
  feedback?: Array<{ id: string; body: string; kind?: string; file?: string | null; line?: number | null; at: string }>;
  correct?: number;
  partly?: number;
  incorrect?: number;
  unanswered?: number;
  questions?: AnsweredQuestion[];
  /** Examinations only. */
  parts?: PartResult[] | null;
  code?: Record<string, CodeFeedback>;
  class?: { average: number; students: number };
}
export const attemptResult = async (db: Db, id: string): Promise<Answer<AttemptResult>> => (isId(id) ? ask<AttemptResult>(db.rpc("academic_attempt_result", { p_attempt: id })) : { data: null, error: "This attempt doesn't exist." });

/** As the database counts it: an empty text, no choice and only empty blanks are no answer. */
export function isAnswered(v: unknown): boolean {
  if (typeof v === "string") return v.trim() !== "";
  if (Array.isArray(v)) return v.some(isAnswered);
  return typeof v === "number" || typeof v === "boolean" || (!!v && typeof v === "object" && Object.keys(v).length > 0);
}
/** Can this student press Start or Continue, and if not, why not? */
export function standing(q: Pick<StudentQuizRow, "open" | "upcoming" | "attempts" | "max_attempts"> & { late_until?: string | null }, now = Date.now()): "continue" | "start" | "upcoming" | "used" | "closed" {
  if (q.attempts.some((a) => a.status === "in_progress")) return "continue";
  if (q.upcoming) return "upcoming";
  if (!q.open) return "closed";
  // Too late for a first start of an examination. The second attempt of somebody who was in time isn't late.
  if (q.attempts.length === 0 && q.late_until && now > Date.parse(q.late_until)) return "closed";
  return q.attempts.length < q.max_attempts ? "start" : "used";
}
/** "1:02:05" or "9:58". */
export function clock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const two = (n: number) => String(n).padStart(2, "0");
  return s >= 3600 ? `${Math.floor(s / 3600)}:${two(Math.floor((s % 3600) / 60))}:${two(s % 60)}` : `${Math.floor(s / 60)}:${two(s % 60)}`;
}
/** A given or a right answer in words. Code and printed text are shown as they are, by the page. */
export function answerWords(q: Pick<PaperQuestion, "kind" | "body">, v: unknown, key = false): string {
  if (!isAnswered(v)) return "No answer";
  const options = q.body.options ?? [];
  if (q.kind === "mcq") return options[Number(v)] ?? String(v);
  if (q.kind === "multi") return (Array.isArray(v) ? v : [v]).map((i) => options[Number(i)] ?? String(i)).join(", ");
  if (q.kind === "true-false") return v === true ? "True" : "False";
  if (q.kind === "blanks" && Array.isArray(v)) return v.map((b, i) => `${i + 1}: ${Array.isArray(b) ? b.join(" or ") : b || "empty"}`).join(", ");
  if (q.kind === "calculation") return `${String(v)}${q.body.unit ? ` ${q.body.unit}` : ""}`;
  if (q.kind === "error-line") return `Line ${Array.isArray(v) ? v.join(key ? " or " : ", ") : String(v)}`;
  return typeof v === "object" ? JSON.stringify(v) : String(v);
}
export const isCodeText = (kind: string) => kind === "code" || kind === "testbench" || kind === "output";
/** How a marked question went. null: it still waits for a teacher, or it isn't released. */
export function verdict(q: Pick<AnsweredQuestion, "answered" | "awarded" | "marks" | "provisional">): "right" | "partly" | "wrong" | "empty" | "waiting" {
  if (!q.answered) return "empty";
  if (q.awarded === null || q.provisional) return "waiting";
  return q.awarded >= q.marks ? "right" : q.awarded > 0 ? "partly" : "wrong";
}

// ------------------------------------------------------------------ answers kept in this browser until the database has them
const DRAFT = "semitree:course-quiz:";
/** Only what the database doesn't have yet: after a dropped connection and a reload, these go on top of what it returns. */
export function keepDraft(attempt: string, unsaved: Responses): void {
  try {
    if (Object.keys(unsaved).length) localStorage.setItem(DRAFT + attempt, JSON.stringify(unsaved));
    else localStorage.removeItem(DRAFT + attempt);
  } catch {
    // Private windows: the database still has what was saved.
  }
}
export function readDraft(attempt: string): Responses {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(DRAFT + attempt) ?? "{}");
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Responses) : {};
  } catch {
    return {};
  }
}
