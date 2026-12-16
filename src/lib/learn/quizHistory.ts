/**
 * Quiz history summaries for the "My quizzes" page, from the student's own quiz_attempts rows (migration 17).
 * Pure functions, so they are unit tested (quizHistory.test.ts).
 */
import type { AttemptView, QuizInfo } from "@/lib/auth/workspace";
import type { AttemptRow } from "./quizApi";

const pct = (a: AttemptRow) => (a.percentage != null ? Number(a.percentage) : a.total_questions ? (100 * (a.score ?? 0)) / a.total_questions : 0);

export interface QuizHistoryStats {
  /** Every attempt, finished or not. */
  attempts: number;
  /** Distinct quizzes started. */
  quizzesAttempted: number;
  /** Distinct quizzes finished at least once. */
  quizzesCompleted: number;
  /** Mean percentage over finished attempts (0–100), or null when there are none. */
  averagePercent: number | null;
  /** Best percentage of any finished attempt. */
  bestPercent: number | null;
  /** The most recent finished attempt. */
  latest: AttemptRow | null;
}

export function historyStats(rows: AttemptRow[]): QuizHistoryStats {
  const done = rows.filter((r) => r.status === "completed");
  const latest = done.slice().sort((a, b) => (b.submitted_at ?? "").localeCompare(a.submitted_at ?? ""))[0] ?? null;
  return {
    attempts: rows.length,
    quizzesAttempted: new Set(rows.map((r) => r.quiz_id)).size,
    quizzesCompleted: new Set(done.map((r) => r.quiz_id)).size,
    averagePercent: done.length ? done.reduce((s, r) => s + pct(r), 0) / done.length : null,
    bestPercent: done.length ? Math.max(...done.map(pct)) : null,
    latest,
  };
}

export interface QuizSummaryRow {
  quizId: string;
  title: string;
  attempts: number;
  completed: number;
  bestPercent: number | null;
  latestPercent: number | null;
  /** Change from the previous finished attempt to the latest, in percentage points. */
  change: number | null;
  lastAt: string;
}

/** One row per quiz: attempts, best and latest score, and how the latest compares with the one before. */
export function perQuiz(rows: AttemptRow[], quizzes: Record<string, QuizInfo>): QuizSummaryRow[] {
  const by = new Map<string, AttemptRow[]>();
  for (const r of rows) by.set(r.quiz_id, [...(by.get(r.quiz_id) ?? []), r]);
  return [...by.entries()]
    .map(([quizId, list]) => {
      const done = list.filter((r) => r.status === "completed").sort((a, b) => (b.submitted_at ?? "").localeCompare(a.submitted_at ?? ""));
      const lastAt = list.map((r) => r.submitted_at ?? r.started_at).sort().reverse()[0];
      return {
        quizId,
        title: quizzes[quizId]?.title ?? list[0].quiz_title ?? quizId,
        attempts: list.length,
        completed: done.length,
        bestPercent: done.length ? Math.max(...done.map(pct)) : null,
        latestPercent: done[0] ? pct(done[0]) : null,
        change: done.length > 1 ? pct(done[0]) - pct(done[1]) : null,
        lastAt,
      };
    })
    .sort((a, b) => b.lastAt.localeCompare(a.lastAt));
}

/** Finished attempts in the shape the topic summary and revision list use. */
export function attemptViews(rows: AttemptRow[], marks: Array<{ attempt_id: string; question_id: string; is_correct: boolean }>, quizzes: Record<string, QuizInfo>): AttemptView[] {
  const byAttempt = new Map<string, { right: string[]; wrong: string[] }>();
  for (const m of marks) {
    const e = byAttempt.get(m.attempt_id) ?? { right: [], wrong: [] };
    (m.is_correct ? e.right : e.wrong).push(m.question_id);
    byAttempt.set(m.attempt_id, e);
  }
  return rows
    .filter((r) => r.status === "completed")
    .map((r) => {
      const total = r.total_questions && r.total_questions > 0 ? r.total_questions : 1;
      const score = r.score ?? 0;
      return {
        id: r.id,
        quizId: r.quiz_id,
        title: quizzes[r.quiz_id]?.title ?? r.quiz_title ?? r.quiz_id,
        category: quizzes[r.quiz_id]?.category ?? "other",
        score,
        total,
        accuracy: Math.min(1, score / total),
        at: r.submitted_at ?? r.started_at,
        seconds: r.duration_seconds,
        difficulty: "medium",
        correctIds: byAttempt.get(r.id)?.right ?? [],
        wrongIds: byAttempt.get(r.id)?.wrong ?? [],
      };
    })
    .sort((a, b) => b.at.localeCompare(a.at));
}
