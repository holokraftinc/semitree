/**
 * Quizzes graded by the database (migration 17).
 *
 * The browser never has the answers before submission: questions come from public.quizzes (signed-in users only,
 * no answers in them), an attempt is opened with start_quiz_attempt(), and submit_quiz_attempt() grades it from
 * quiz_answer_keys, which no client role can read. The score the browser might compute is never sent.
 *
 * Answers in progress are kept in this browser (localStorage, per attempt) until the database confirms the
 * submission, so a dropped connection or a reload doesn't lose them.
 */
import type { Bit, GateType } from "@/lib/lab/logic";
import type { Response } from "./quiz";
import type { LabTarget } from "./labLaunch";
import { ROUTES } from "@/lib/auth/routes";

/** Where a finished attempt is reopened. */
export const attemptHref = (id: string) => `${ROUTES.quizAttempt}?id=${encodeURIComponent(id)}`;

interface PublicBase {
  id: string;
  prompt: string;
  source?: string;
}

/** A question as the database serves it before submission (see scripts/db/gen-seed.mts publicQuestion). */
export type PublicQuestion =
  | (PublicBase & { kind: "mcq"; options: string[] })
  | (PublicBase & { kind: "true-false" })
  | (PublicBase & { kind: "identify"; scene: { type: "cross-section"; step: string } })
  | (PublicBase & { kind: "order"; items: string[] })
  | (PublicBase & { kind: "model"; modelId: string; level?: string; lab?: LabTarget })
  | (PublicBase & { kind: "match"; lefts: string[]; rights: string[] })
  | (PublicBase & { kind: "logic"; inputs: Record<string, Bit>; nodes: Array<{ id: string; gate: GateType; from: string[] }>; ask: string; lab?: LabTarget })
  | (PublicBase & { kind: "calculation"; unit?: string });

export interface ServerQuiz {
  id: string;
  title: string;
  version: number;
  difficulty: string;
  time_limit_sec: number | null;
  questions: PublicQuestion[];
}

export interface StartedAttempt {
  attempt_id: string;
  started_at: string;
  resumed: boolean;
  status: AttemptStatus;
  quiz: ServerQuiz;
}

export type AttemptStatus = "in_progress" | "completed" | "abandoned" | "failed";

export interface QuestionResult {
  id: string;
  correct: boolean;
  answered: boolean;
  response: unknown;
  /** The right answer, as shown to the student (an option's text, a number with its unit, an order, pairs). */
  answer: unknown;
  explanation: string;
}

export interface AttemptResult {
  attempt_id: string;
  quiz_id: string;
  quiz_title: string | null;
  quiz_version: number | null;
  status: AttemptStatus;
  score: number;
  total: number;
  total_marks: number | null;
  correct: number | null;
  incorrect: number | null;
  unanswered: number | null;
  percentage: number | null;
  started_at: string;
  submitted_at: string | null;
  duration_seconds: number | null;
  timed: boolean;
  timed_out: boolean;
  results: QuestionResult[];
  duplicate?: boolean;
  message?: string;
}

/** What the database receives for one answer: the bare value grade_response() compares with the key. */
export type ServerAnswer = number | boolean | string | string[] | Record<string, string>;

export function toServerAnswer(r: Response): ServerAnswer {
  switch (r.kind) {
    case "mcq":
    case "true-false":
    case "identify":
    case "order":
    case "match":
    case "logic":
    case "calculation":
      return r.choice;
    case "model":
      // The key lists every accepted part and all the parts inside it, so the part that was clicked is enough.
      return r.choice;
  }
}

export type Answers = Record<string, ServerAnswer>;

// ------------------------------------------------------------------ drafts kept in this browser
const DRAFT_PREFIX = "semitree.quiz-draft.";
const DRAFT_TTL_MS = 24 * 3600 * 1000;

interface Draft {
  answers: Answers;
  index: number;
  timed: boolean;
  savedAt: number;
}

export function saveDraft(attemptId: string, d: Omit<Draft, "savedAt">): void {
  try {
    localStorage.setItem(DRAFT_PREFIX + attemptId, JSON.stringify({ ...d, savedAt: Date.now() }));
  } catch {
    /* storage full or blocked: the answers stay in the page */
  }
}

export function loadDraft(attemptId: string): Draft | null {
  try {
    const raw = localStorage.getItem(DRAFT_PREFIX + attemptId);
    if (!raw) return null;
    const d = JSON.parse(raw) as Draft;
    if (!d || typeof d !== "object" || typeof d.answers !== "object" || Date.now() - d.savedAt > DRAFT_TTL_MS) return null;
    return d;
  } catch {
    return null;
  }
}

export function clearDraft(attemptId: string): void {
  try {
    localStorage.removeItem(DRAFT_PREFIX + attemptId);
  } catch {
    /* ignore */
  }
}

/** Removes drafts older than a day (the database abandons those attempts anyway). */
export function pruneDrafts(): void {
  try {
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const k = localStorage.key(i);
      if (k?.startsWith(DRAFT_PREFIX) && !loadDraft(k.slice(DRAFT_PREFIX.length))) localStorage.removeItem(k);
    }
  } catch {
    /* ignore */
  }
}

// ------------------------------------------------------------------ errors
export type QuizErrorKind = "signed-out" | "network" | "rate-limited" | "closed" | "unknown-quiz" | "other";

export interface QuizError {
  kind: QuizErrorKind;
  message: string;
}

/** Turns a Supabase/PostgREST error into something the page can act on. */
export function quizError(e: { message?: string; code?: string; status?: number } | null | undefined): QuizError {
  const msg = e?.message ?? "";
  const code = e?.code ?? "";
  if (code === "42501" || code === "PGRST301" || code === "PGRST303" || /jwt|sign in/i.test(msg)) return { kind: "signed-out", message: "Your session has ended. Sign in again to continue." };
  if (/failed to fetch|network|load failed|fetch failed/i.test(msg)) return { kind: "network", message: "You seem to be offline. Your answers are kept on this device; try again when you're connected." };
  if (/too many/i.test(msg)) return { kind: "rate-limited", message: msg };
  if (/closed/i.test(msg)) return { kind: "closed", message: "This attempt was closed (it was left open too long or replaced by a newer one). Start the quiz again." };
  if (/unknown quiz/i.test(msg)) return { kind: "unknown-quiz", message: "This quiz isn't available right now." };
  return { kind: "other", message: msg || "Something went wrong. Please try again." };
}

export const percent = (r: Pick<AttemptResult, "percentage" | "score" | "total">) =>
  r.percentage != null ? Math.round(Number(r.percentage)) : Math.round((r.score / Math.max(1, r.total)) * 100);

export function formatDuration(seconds: number | null | undefined): string {
  if (seconds == null) return "–";
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return m ? `${m} min ${s} s` : `${s} s`;
}
