/**
 * Knowledge-check results from the lab lessons. Every finished check is kept in
 * this browser (localStorage) and announced with a `semitree:quiz-attempt`
 * event, so it can be moved to the visitor's account later. A signed-in
 * visitor's result is also saved by the site's own recorder (Supabase
 * learning_activity), exactly as for the quizzes in Learn.
 */
import type { QuizAttempt } from "@/lib/learn/quiz";
import type { LearningRecorder } from "@/lib/learn/recorder";

export const QUIZ_STORE_KEY = "semitree.lab-quiz-attempts";
export const QUIZ_EVENT = "semitree:quiz-attempt";
const KEEP = 100;

interface StorageLike {
  getItem(k: string): string | null;
  setItem(k: string, v: string): void;
}

const storage = (): StorageLike | null => {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
};

const isAttempt = (v: unknown): v is QuizAttempt => {
  const a = v as QuizAttempt;
  return !!a && typeof a.quizId === "string" && typeof a.score === "number" && typeof a.total === "number" && typeof a.finishedAt === "string" && Array.isArray(a.answers);
};

/** Attempts stored in this browser, oldest first. */
export function localQuizAttempts(store: StorageLike | null = storage()): QuizAttempt[] {
  try {
    const v = JSON.parse(store?.getItem(QUIZ_STORE_KEY) ?? "[]") as unknown;
    return Array.isArray(v) ? v.filter(isAttempt) : [];
  } catch {
    return [];
  }
}

/** Keep an attempt locally (the newest 100) and announce it. */
export function recordLocally(a: QuizAttempt, store: StorageLike | null = storage(), target: EventTarget | null = typeof window === "undefined" ? null : window): void {
  try {
    store?.setItem(QUIZ_STORE_KEY, JSON.stringify([...localQuizAttempts(store), a].slice(-KEEP)));
  } catch {
    /* storage full or blocked: the event still goes out */
  }
  target?.dispatchEvent(new CustomEvent(QUIZ_EVENT, { detail: a }));
}

/** Wraps the site's recorder so every attempt is also kept locally. */
export function withLocalRecord(inner: LearningRecorder, record: (a: QuizAttempt) => void = (a) => recordLocally(a)): LearningRecorder {
  const out: LearningRecorder = {
    canSave: inner.canSave,
    async saveAttempt(a) {
      record(a);
      const o = await inner.saveAttempt(a);
      return o.saved ? o : { saved: false, note: inner.canSave ? o.note : "Your result is kept in this browser. Sign in to save it to your account." };
    },
  };
  if (inner.requestSave) out.requestSave = (a) => inner.requestSave!(a);
  return out;
}
