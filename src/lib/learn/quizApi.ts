/**
 * Calls to the quiz functions of migration 17. Every call runs as the signed-in user; the database checks the
 * session (auth.uid()) and never trusts a user id, score or time sent from here.
 */
import type { SemitreeSupabase } from "@/lib/supabase/client";
import { quizError, type AttemptResult, type Answers, type QuizError, type StartedAttempt } from "./serverQuiz";

type Out<T> = { data: T; error: null } | { data: null; error: QuizError };

async function call<T>(p: PromiseLike<{ data: unknown; error: { message?: string; code?: string } | null }>): Promise<Out<T>> {
  try {
    const { data, error } = await p;
    if (error) return { data: null, error: quizError(error) };
    return { data: data as T, error: null };
  } catch (e) {
    return { data: null, error: quizError(e as Error) };
  }
}

/** Opens an attempt (or resumes the open one, unless `fresh`) and returns the questions without answers. */
export const startAttempt = (db: SemitreeSupabase, quizId: string, fresh = false) =>
  call<StartedAttempt>(db.rpc("start_quiz_attempt", { p_quiz_id: quizId, p_fresh: fresh }));

/** Submits an attempt. Safe to repeat: a second call returns the stored result. */
export const submitAttempt = (db: SemitreeSupabase, attemptId: string, answers: Answers, timed: boolean) =>
  call<AttemptResult>(db.rpc("submit_quiz_attempt", { p_attempt_id: attemptId, p_answers: answers, p_timed: timed }));

/** A finished attempt with its answers and explanations. */
export const getAttemptResult = (db: SemitreeSupabase, attemptId: string) =>
  call<AttemptResult>(db.rpc("get_quiz_attempt_result", { p_attempt_id: attemptId }));

export interface AttemptRow {
  id: string;
  quiz_id: string;
  quiz_title: string | null;
  status: string;
  score: number | null;
  total_questions: number | null;
  correct_answers: number | null;
  incorrect_answers: number | null;
  unanswered_questions: number | null;
  percentage: number | null;
  duration_seconds: number | null;
  started_at: string;
  submitted_at: string | null;
  timed: boolean;
  timed_out: boolean;
}

export const ATTEMPT_COLUMNS =
  "id, quiz_id, quiz_title, status, score, total_questions, correct_answers, incorrect_answers, unanswered_questions, percentage, duration_seconds, started_at, submitted_at, timed, timed_out";

/** The signed-in student's attempts, newest first (RLS returns only their own). */
export async function listAttempts(db: SemitreeSupabase, opts: { quizId?: string; limit?: number } = {}): Promise<Out<AttemptRow[]>> {
  let q = db.from("quiz_attempts").select(ATTEMPT_COLUMNS).order("started_at", { ascending: false }).limit(opts.limit ?? 500);
  if (opts.quizId) q = q.eq("quiz_id", opts.quizId);
  return call<AttemptRow[]>(q);
}

/** Right and wrong question ids per attempt, for the topic summary. */
export async function listAnswerMarks(db: SemitreeSupabase): Promise<Out<Array<{ attempt_id: string; question_id: string; is_correct: boolean }>>> {
  return call(db.from("quiz_attempt_answers").select("attempt_id, question_id, is_correct").limit(5000));
}
