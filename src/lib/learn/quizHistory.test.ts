import { describe, expect, it } from "vitest";
import { attemptViews, historyStats, perQuiz } from "./quizHistory";
import type { AttemptRow } from "./quizApi";

const row = (o: Partial<AttemptRow>): AttemptRow => ({
  id: "x",
  quiz_id: "q1",
  quiz_title: "Quiz one",
  status: "completed",
  score: 2,
  total_questions: 4,
  correct_answers: 2,
  incorrect_answers: 2,
  unanswered_questions: 0,
  percentage: 50,
  duration_seconds: 60,
  started_at: "2026-12-01T10:00:00Z",
  submitted_at: "2026-12-01T10:01:00Z",
  timed: false,
  timed_out: false,
  ...o,
});

const rows: AttemptRow[] = [
  row({ id: "a", percentage: 50, submitted_at: "2026-12-01T10:01:00Z" }),
  row({ id: "b", percentage: 75, score: 3, submitted_at: "2026-12-02T10:01:00Z" }),
  row({ id: "c", quiz_id: "q2", quiz_title: "Quiz two", status: "in_progress", score: null, total_questions: null, percentage: null, submitted_at: null, started_at: "2026-12-03T10:00:00Z" }),
  row({ id: "d", quiz_id: "q3", percentage: 100, score: 4, submitted_at: "2026-11-30T10:01:00Z" }),
];

describe("quiz history", () => {
  it("counts attempts, quizzes attempted and completed, average and best", () => {
    const s = historyStats(rows);
    expect(s.attempts).toBe(4);
    expect(s.quizzesAttempted).toBe(3);
    expect(s.quizzesCompleted).toBe(2);
    expect(s.averagePercent).toBeCloseTo(75);
    expect(s.bestPercent).toBe(100);
    expect(s.latest?.id).toBe("b");
  });

  it("is empty-safe", () => {
    expect(historyStats([])).toEqual({ attempts: 0, quizzesAttempted: 0, quizzesCompleted: 0, averagePercent: null, bestPercent: null, latest: null });
  });

  it("summarises each quiz with best, latest and the change between the last two attempts", () => {
    const p = perQuiz(rows, { q1: { title: "Quiz one (current title)", category: "c", categoryTitle: "C" } });
    const q1 = p.find((x) => x.quizId === "q1")!;
    expect(q1).toMatchObject({ title: "Quiz one (current title)", attempts: 2, completed: 2, bestPercent: 75, latestPercent: 75, change: 25 });
    const q2 = p.find((x) => x.quizId === "q2")!;
    expect(q2).toMatchObject({ title: "Quiz two", attempts: 1, completed: 0, bestPercent: null, latestPercent: null, change: null });
    expect(p[0].quizId).toBe("q2"); // most recent activity first
  });

  it("turns finished attempts and their graded answers into topic views", () => {
    const v = attemptViews(rows, [
      { attempt_id: "a", question_id: "i1", is_correct: true },
      { attempt_id: "a", question_id: "i2", is_correct: false },
    ], { q1: { title: "Quiz one", category: "fundamentals", categoryTitle: "Fundamentals" } });
    expect(v.map((x) => x.id)).toEqual(["b", "a", "d"]);
    const a = v.find((x) => x.id === "a")!;
    expect(a).toMatchObject({ category: "fundamentals", correctIds: ["i1"], wrongIds: ["i2"], accuracy: 0.5 });
    expect(v.find((x) => x.id === "d")!.category).toBe("other");
  });
});
