"use client";

import { useState } from "react";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import type { Db } from "@/lib/college/api";
import { clock, isAnswered, inText, kindLabel, type Attempt } from "@/lib/college/quizzes";
import { cn } from "@/lib/utils/cn";
import { ConfirmDialog } from "../ui";
import { AnswerField, Asked, number } from "./shared";
import { useAttempt } from "./useAttempt";

/** Taking a quiz. The questions come without answers, and nothing here says what is right. useAttempt() saves and keeps the time. */
export function QuizPlayer({ db, title, attempt, onDone }: { db: Db; title: string; attempt: Attempt; onDone: (late: boolean) => void }) {
  const paper = attempt.paper;
  const [i, setI] = useState(0);
  const { answers, answer, flagged, mark, saved, left, timeUp, asking, setAsking, error, handing, handIn } = useAttempt(db, attempt, onDone);
  const q = paper[i];
  const has = (id: string) => isAnswered(answers[id]);
  const answered = paper.filter((x) => has(x.question_id)).length;
  const go = (n: number) => {
    setI(n);
    document.getElementById("quiz-question")?.scrollIntoView({ block: "nearest" });
  };
  if (!q) return null;
  const on = flagged.includes(q.question_id);
  return (
    <div className="space-y-4" data-testid="quiz-player" data-attempt={attempt.attempt_id}>
      <div className="sticky top-16 z-10 -mx-4 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b border-border bg-background/95 px-4 py-2 text-sm backdrop-blur sm:mx-0 sm:rounded-lg sm:border" data-testid="quiz-bar">
        <span data-testid="answered-count">
          {answered} of {paper.length} answered
        </span>
        <span className={cn("text-muted-foreground", saved === "offline" && "font-medium text-warning")} role="status" data-testid="save-state" data-state={saved}>
          {saved === "saved" ? "All answers saved" : saved === "saving" ? "Saving…" : "Not saved yet. We keep trying."}
        </span>
        {left !== null && (
          <span className={cn("font-mono text-base font-semibold tabular-nums", left < 60 && "text-danger")} role="timer" aria-label="Time left" data-testid="time-left">
            {clock(left)}
          </span>
        )}
      </div>
      {left !== null && left > 0 && left < 60 && (
        <p className="sr-only" role="alert">
          Less than a minute left.
        </p>
      )}
      {error && <Alert variant="danger">{error}</Alert>}
      {saved === "offline" && !error && <Alert variant="warning">We can&apos;t reach Semitree just now. Your answers are kept in this browser and saved as soon as the connection is back. The time keeps running.</Alert>}
      <div className="grid items-start gap-4 lg:grid-cols-[1fr_15rem]">
        <section id="quiz-question" aria-label={`Question ${i + 1} of ${paper.length}`} className="min-w-0 scroll-mt-32 space-y-4 rounded-xl border border-border bg-card p-4 shadow-card sm:p-5" data-testid="question" data-id={q.question_id} data-kind={q.kind}>
          <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-muted-foreground">
            <p>
              Question {i + 1} of {paper.length}, {inText(kindLabel(q.kind))}
            </p>
            <p>
              {number(q.marks)} {Number(q.marks) === 1 ? "mark" : "marks"}
              {Number(q.negative) > 0 && `, −${number(q.negative)} if wrong`}
            </p>
          </div>
          <Asked db={db} q={q} />
          <fieldset disabled={timeUp || handing}>
            <legend className="sr-only">Your answer to question {i + 1}</legend>
            <AnswerField key={q.question_id} q={q} value={answers[q.question_id]} onChange={(v) => answer(q.question_id, v)} />
          </fieldset>
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-4">
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="outline" aria-pressed={on} onClick={() => mark(q.question_id)} data-testid="flag">
                {on ? "Unmark" : "Mark for review"}
              </Button>
              {has(q.question_id) && (q.kind === "mcq" || q.kind === "true-false" || q.kind === "multi") && (
                <Button size="sm" variant="ghost" disabled={timeUp || handing} onClick={() => answer(q.question_id, null)} data-testid="clear-answer">
                  Clear the answer
                </Button>
              )}
            </div>
            <div className="flex gap-2">
              <Button size="sm" variant="outline" disabled={i === 0} onClick={() => go(i - 1)} data-testid="previous">
                Previous
              </Button>
              {i < paper.length - 1 ? (
                <Button size="sm" onClick={() => go(i + 1)} data-testid="next">
                  Next
                </Button>
              ) : (
                <Button size="sm" disabled={handing} onClick={() => setAsking(true)} data-testid="finish">
                  Finish
                </Button>
              )}
            </div>
          </div>
        </section>
        <aside className="space-y-3 rounded-xl border border-border bg-card p-4 shadow-card">
          <h2 className="text-sm font-semibold">Questions</h2>
          <nav aria-label="Questions" className="flex flex-wrap gap-1.5">
            {paper.map((x, n) => {
              const f = flagged.includes(x.question_id);
              return (
                <button
                  key={x.question_id}
                  type="button"
                  aria-current={n === i ? "step" : undefined}
                  aria-label={`Question ${n + 1}, ${has(x.question_id) ? "answered" : "not answered"}${f ? ", marked for review" : ""}`}
                  onClick={() => go(n)}
                  className={cn(
                    "relative h-10 min-w-10 rounded-md border px-1.5 text-sm tabular-nums focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    has(x.question_id) ? "border-brand bg-brand/10 font-medium" : "border-border text-muted-foreground hover:bg-muted",
                    n === i && "ring-2 ring-brand",
                  )}
                  data-testid="question-number"
                  data-answered={has(x.question_id)}
                  data-flagged={f}
                >
                  {n + 1}
                  {f && <span aria-hidden="true" className="absolute -right-1 -top-1 h-2.5 w-2.5 rounded-full bg-warning" />}
                </button>
              );
            })}
          </nav>
          <p className="text-xs text-muted-foreground">Coloured: answered. Dot: marked for review.</p>
          <Button className="w-full" size="sm" variant="outline" disabled={handing} onClick={() => setAsking(true)} data-testid="hand-in">
            {handing ? "Handing in…" : "Hand in"}
          </Button>
        </aside>
      </div>
      <ConfirmDialog open={asking} onClose={() => setAsking(false)} title={`Hand in ${title}?`} confirm="Hand in" run={() => handIn(false)}>
        <span data-testid="hand-in-summary">
          You answered {answered} of {paper.length} questions.
          {flagged.length > 0 && ` ${flagged.length} ${flagged.length === 1 ? "is" : "are"} marked for review.`} After handing in you can&apos;t change your answers.
        </span>
      </ConfirmDialog>
    </div>
  );
}
