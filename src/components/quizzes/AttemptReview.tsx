"use client";

import { cn } from "@/lib/utils/cn";
import { formatDuration, percent, type AttemptResult, type PublicQuestion } from "@/lib/learn/serverQuiz";
import { answerText, rightAnswerText } from "./AnswerInput";

/** A graded attempt: the score, the counts and every question with the student's answer, the right one and why. */
export function AttemptReview({
  result,
  questions,
  sources,
}: {
  result: AttemptResult;
  /** The quiz's questions (for the prompts). Missing ones are shown by id. */
  questions: PublicQuestion[];
  sources?: Record<string, string>;
}) {
  const byId = new Map(questions.map((q) => [q.id, q]));
  // Show questions in the quiz's order; results the quiz no longer has go last.
  const order = new Map(questions.map((q, i) => [q.id, i]));
  const rows = result.results.slice().sort((a, b) => (order.get(a.id) ?? 1e6) - (order.get(b.id) ?? 1e6));
  const pc = percent(result);
  return (
    <section className="space-y-4 rounded-xl border border-brand/30 bg-brand/5 p-5" aria-labelledby="quiz-done" data-testid="quiz-result">
      <div className="space-y-1">
        <h2 id="quiz-done" className="text-lg font-semibold">
          You scored {result.score} of {result.total} ({pc} %)
        </h2>
        <dl className="flex flex-wrap gap-x-5 gap-y-1 text-sm text-muted-foreground">
          <div>
            <dt className="inline">Correct: </dt>
            <dd className="inline font-medium text-foreground" data-testid="result-correct">{result.correct ?? result.score}</dd>
          </div>
          <div>
            <dt className="inline">Incorrect: </dt>
            <dd className="inline font-medium text-foreground" data-testid="result-incorrect">{result.incorrect ?? result.total - result.score}</dd>
          </div>
          <div>
            <dt className="inline">Unanswered: </dt>
            <dd className="inline font-medium text-foreground" data-testid="result-unanswered">{result.unanswered ?? 0}</dd>
          </div>
          <div>
            <dt className="inline">Time taken: </dt>
            <dd className="inline font-medium text-foreground" data-testid="result-time">{formatDuration(result.duration_seconds)}</dd>
          </div>
          {result.submitted_at && (
            <div>
              <dt className="inline">Submitted: </dt>
              <dd className="inline font-medium text-foreground">{new Date(result.submitted_at).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}</dd>
            </div>
          )}
        </dl>
        {result.timed_out && <p className="text-sm text-muted-foreground">Time ran out on this timed attempt.</p>}
      </div>
      <ol className="space-y-3 text-sm">
        {rows.map((r, k) => {
          const q = byId.get(r.id);
          return (
            <li key={r.id} className="rounded-lg border border-border bg-background p-3" data-testid="result-row" data-correct={r.correct}>
              <p className="flex gap-2">
                <span className={cn("font-semibold", r.correct ? "text-success" : "text-danger")} aria-label={r.correct ? "Correct" : r.answered ? "Incorrect" : "Unanswered"}>
                  {r.correct ? "✓" : "✗"}
                </span>
                <span className="font-medium text-foreground">
                  {k + 1}. {q?.prompt ?? `Question ${r.id}`}
                </span>
              </p>
              <p className="mt-1 pl-5 text-muted-foreground">
                Your answer: <span className="text-foreground">{r.answered ? answerText(q, r.response) : "No answer"}</span>
              </p>
              {!r.correct && r.answer != null && (
                <p className="pl-5 text-muted-foreground">
                  Right answer: <span className="text-foreground">{rightAnswerText(q, r.answer)}</span>
                </p>
              )}
              {r.explanation && <p className="mt-1 pl-5 text-xs text-muted-foreground">{r.explanation}</p>}
              {q?.source && sources?.[q.source] && <p className="pl-5 text-xs text-muted-foreground">Source: {sources[q.source]}</p>}
            </li>
          );
        })}
      </ol>
    </section>
  );
}
