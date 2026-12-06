/**
 * Project progress: the learner's copies of projects, kept in this browser
 * (localStorage) and, for signed-in users, in the project_progress table
 * (src/lib/supabase/projects.ts). Pure functions over a plain store so they
 * are easy to test; the React hook is in src/components/projects.
 *
 * A "copy" is one run at a project. The first run has the project's id; a
 * duplicate gets "<projectId>~<n>" so a learner can try a variation without
 * losing the original.
 */
import { grade, type Question, type QuizAttempt, type Response } from "@/lib/learn/quiz";
import { BUILD_PROJECTS, type BuildProject } from "./build-projects";

export const PROJECT_STORE_KEY = "semitree.projects";
export const PROJECT_EVENT = "semitree:projects-changed";
/** Thumbnails are small data URLs; anything bigger is refused so storage stays small. */
export const MAX_THUMBNAIL_CHARS = 60_000;
export const MAX_NOTES = 5000;

export type CopyStatus = "in_progress" | "completed";

export interface AnswerRecord {
  response: Response;
  correct: boolean;
}

export interface ProjectCopy {
  copyId: string;
  projectId: string;
  name: string;
  status: CopyStatus;
  /** Indices of the steps the learner ticked off. */
  steps: number[];
  notes: string;
  answers: Record<string, AnswerRecord>;
  thumbnail?: string;
  startedAt: string;
  updatedAt: string;
  /** Set when the learner submits the finished project. */
  submittedAt?: string;
}

export interface ProjectStore {
  version: 1;
  copies: ProjectCopy[];
}

export const emptyStore = (): ProjectStore => ({ version: 1, copies: [] });

const isCopy = (v: unknown): v is ProjectCopy => {
  const c = v as ProjectCopy;
  return (
    !!c &&
    typeof c.copyId === "string" &&
    typeof c.projectId === "string" &&
    typeof c.name === "string" &&
    (c.status === "in_progress" || c.status === "completed") &&
    Array.isArray(c.steps) &&
    typeof c.notes === "string" &&
    !!c.answers &&
    typeof c.answers === "object" &&
    typeof c.startedAt === "string" &&
    typeof c.updatedAt === "string"
  );
};

/** Parse stored JSON; anything malformed is dropped rather than trusted. */
export function parseStore(raw: string | null): ProjectStore {
  try {
    const v = JSON.parse(raw ?? "null") as ProjectStore | null;
    if (!v || v.version !== 1 || !Array.isArray(v.copies)) return emptyStore();
    return { version: 1, copies: v.copies.filter(isCopy) };
  } catch {
    return emptyStore();
  }
}

export const copiesOf = (s: ProjectStore, projectId: string) => s.copies.filter((c) => c.projectId === projectId);
export const getCopy = (s: ProjectStore, copyId: string) => s.copies.find((c) => c.copyId === copyId);

const put = (s: ProjectStore, c: ProjectCopy): ProjectStore => ({ ...s, copies: [...s.copies.filter((x) => x.copyId !== c.copyId), c] });

/** Start a project (or return the existing first copy). */
export function startProject(s: ProjectStore, project: BuildProject, now = new Date().toISOString()): { store: ProjectStore; copy: ProjectCopy } {
  const existing = getCopy(s, project.id);
  if (existing) return { store: s, copy: existing };
  const copy: ProjectCopy = { copyId: project.id, projectId: project.id, name: project.title, status: "in_progress", steps: [], notes: "", answers: {}, startedAt: now, updatedAt: now };
  return { store: put(s, copy), copy };
}

/** Duplicate a copy: same steps and notes, a new id, answers and submission cleared so it can be redone. */
export function duplicateCopy(s: ProjectStore, copyId: string, now = new Date().toISOString()): { store: ProjectStore; copy: ProjectCopy } | undefined {
  const src = getCopy(s, copyId);
  if (!src) return undefined;
  let n = 2;
  while (getCopy(s, `${src.projectId}~${n}`)) n++;
  const copy: ProjectCopy = { ...src, copyId: `${src.projectId}~${n}`, name: `${src.name.replace(/ \(copy \d+\)$/, "")} (copy ${n - 1})`, status: "in_progress", answers: {}, submittedAt: undefined, thumbnail: undefined, startedAt: now, updatedAt: now };
  delete copy.submittedAt;
  delete copy.thumbnail;
  return { store: put(s, copy), copy };
}

export function updateCopy(s: ProjectStore, copyId: string, patch: Partial<Pick<ProjectCopy, "name" | "notes" | "steps" | "answers" | "thumbnail">>, now = new Date().toISOString()): ProjectStore {
  const c = getCopy(s, copyId);
  if (!c) return s;
  const next: ProjectCopy = { ...c, ...patch, updatedAt: now };
  next.notes = next.notes.slice(0, MAX_NOTES);
  next.name = next.name.trim().slice(0, 120) || c.name;
  if (next.thumbnail && next.thumbnail.length > MAX_THUMBNAIL_CHARS) next.thumbnail = c.thumbnail;
  if (!next.thumbnail) delete next.thumbnail;
  // Editing a submitted project reopens it.
  if (c.status === "completed") {
    next.status = "in_progress";
    delete next.submittedAt;
  }
  return put(s, next);
}

export function toggleStep(s: ProjectStore, copyId: string, index: number): ProjectStore {
  const c = getCopy(s, copyId);
  if (!c) return s;
  const has = c.steps.includes(index);
  return updateCopy(s, copyId, { steps: (has ? c.steps.filter((i) => i !== index) : [...c.steps, index]).sort((a, b) => a - b) });
}

export function answerQuestion(s: ProjectStore, copyId: string, q: Question, response: Response): ProjectStore {
  const c = getCopy(s, copyId);
  if (!c || c.answers[q.id]) return s;
  return updateCopy(s, copyId, { answers: { ...c.answers, [q.id]: { response, correct: grade(q, response) } } });
}

export function deleteCopy(s: ProjectStore, copyId: string): ProjectStore {
  return { ...s, copies: s.copies.filter((c) => c.copyId !== copyId) };
}

export interface Readiness {
  stepsDone: number;
  stepsTotal: number;
  answered: number;
  questions: number;
  correct: number;
  ready: boolean;
  missing: string[];
}

/** Whether a copy can be submitted: every step ticked and every assessment question answered. */
export function readiness(c: ProjectCopy, p: BuildProject): Readiness {
  const stepsDone = c.steps.filter((i) => i >= 0 && i < p.steps.length).length;
  const answered = p.assessment.filter((q) => c.answers[q.id]).length;
  const correct = p.assessment.filter((q) => c.answers[q.id]?.correct).length;
  const missing: string[] = [];
  if (stepsDone < p.steps.length) missing.push(`${p.steps.length - stepsDone} step${p.steps.length - stepsDone === 1 ? "" : "s"} not ticked`);
  if (answered < p.assessment.length) missing.push(`${p.assessment.length - answered} assessment question${p.assessment.length - answered === 1 ? "" : "s"} unanswered`);
  return { stepsDone, stepsTotal: p.steps.length, answered, questions: p.assessment.length, correct, ready: missing.length === 0, missing };
}

/** Submit the finished project. Refused (store unchanged) until the copy is ready. */
export function submitCopy(s: ProjectStore, copyId: string, now = new Date().toISOString()): { store: ProjectStore; ok: boolean; reason?: string } {
  const c = getCopy(s, copyId);
  const p = c && BUILD_PROJECTS.find((x) => x.id === c.projectId);
  if (!c || !p) return { store: s, ok: false, reason: "That project copy was not found." };
  const r = readiness(c, p);
  if (!r.ready) return { store: s, ok: false, reason: `Not finished yet: ${r.missing.join(", ")}.` };
  return { store: put(s, { ...c, status: "completed", submittedAt: now, updatedAt: now }), ok: true };
}

/** A short plain-text summary the learner can copy or share. */
export function shareText(c: ProjectCopy, p: BuildProject, url: string): string {
  const r = readiness(c, p);
  return [`${p.title} (${p.level})`, c.status === "completed" ? `Completed with ${r.correct} of ${r.questions} assessment questions right.` : `In progress: ${r.stepsDone} of ${r.stepsTotal} steps done.`, url].join("\n");
}

/** Merge two stores copy by copy, keeping the more recently updated copy of each. Never drops a copy. */
export function mergeStores(a: ProjectStore, b: ProjectStore): ProjectStore {
  const out = new Map<string, ProjectCopy>();
  for (const c of [...a.copies, ...b.copies]) {
    const cur = out.get(c.copyId);
    if (!cur || c.updatedAt > cur.updatedAt) out.set(c.copyId, c);
  }
  return { version: 1, copies: [...out.values()] };
}

/* ------------------------------ progress summary ----------------------------- */

export interface TopicStat {
  category: string;
  /** Best quiz accuracy (0 to 1) across quizzes in the category, if any were taken. */
  best?: number;
  /** Accuracy of the most recent attempt. */
  latest?: number;
  attempts: number;
  projectsDone: number;
}

export interface ProgressSummary {
  projectsStarted: number;
  projectsCompleted: number;
  quizAttempts: number;
  averageAccuracy?: number;
  /** Categories where the learner has shown mastery (best quiz at least 80 % or a completed project plus a good quiz). */
  mastered: string[];
  /** Categories whose latest quiz attempt was under 60 %. */
  needsWork: string[];
  topics: TopicStat[];
}

export const MASTERY = 0.8;
export const WEAK = 0.6;

/**
 * Summarise progress from the project store and quiz attempts. `categoryOfQuiz`
 * says which category a quiz belongs to; quizzes without one are ignored for topics.
 */
export function summarizeProgress(store: ProjectStore, attempts: QuizAttempt[], categoryOfQuiz: (quizId: string) => string | undefined, projectCategory: (projectId: string) => string | undefined = (id) => BUILD_PROJECTS.find((p) => p.id === id)?.category): ProgressSummary {
  const byCat = new Map<string, TopicStat>();
  const stat = (cat: string) => {
    let t = byCat.get(cat);
    if (!t) byCat.set(cat, (t = { category: cat, attempts: 0, projectsDone: 0 }));
    return t;
  };
  const sorted = attempts.slice().sort((a, b) => a.finishedAt.localeCompare(b.finishedAt));
  let sum = 0;
  for (const a of sorted) {
    const acc = a.score / Math.max(1, a.total);
    sum += acc;
    const cat = categoryOfQuiz(a.quizId);
    if (!cat) continue;
    const t = stat(cat);
    t.attempts++;
    t.best = Math.max(t.best ?? 0, acc);
    t.latest = acc;
  }
  const started = new Set(store.copies.map((c) => c.projectId));
  const done = new Set(store.copies.filter((c) => c.status === "completed").map((c) => c.projectId));
  for (const id of done) {
    const cat = projectCategory(id);
    if (cat) stat(cat).projectsDone++;
  }
  const topics = [...byCat.values()].sort((a, b) => a.category.localeCompare(b.category));
  return {
    projectsStarted: started.size,
    projectsCompleted: done.size,
    quizAttempts: attempts.length,
    averageAccuracy: attempts.length ? sum / attempts.length : undefined,
    mastered: topics.filter((t) => (t.best ?? 0) >= MASTERY).map((t) => t.category),
    needsWork: topics.filter((t) => t.latest !== undefined && t.latest < WEAK).map((t) => t.category),
    topics,
  };
}
