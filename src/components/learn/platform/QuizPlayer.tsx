"use client";

import Link from "next/link";
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { summarize, type Quiz, type QuizAttempt } from "@/lib/learn/quiz";
import { anonymousRecorder, type LearningRecorder, type SaveOutcome } from "@/lib/learn/recorder";
import { cn } from "@/lib/utils/cn";
import { QuestionCard, type Answered } from "./QuestionCard";

/**
 * Where quiz results go. Anonymous by default (nothing is stored); with
 * accounts on, AuthProvider wraps the site in a provider with a recorder for
 * the signed-in user.
 */
const RecorderContext = createContext<LearningRecorder>(anonymousRecorder);
export function LearningRecorderProvider({ recorder, children }: { recorder: LearningRecorder; children: ReactNode }) {
  return <RecorderContext.Provider value={recorder}>{children}</RecorderContext.Provider>;
}
export const useLearningRecorder = () => useContext(RecorderContext);

/** Plays a quiz one question at a time, then shows the score. */
export function QuizPlayer({ quiz, sources, from }: { quiz: Quiz; sources: Record<string, string>; from?: string }) {
  const recorder = useLearningRecorder();
  const [round, setRound] = useState(0);
  const [i, setI] = useState(0);
  const [answers, setAnswers] = useState<QuizAttempt["answers"]>([]);
  const [saved, setSaved] = useState<SaveOutcome | null>(null);
  // Timed mode is optional and only offered for quizzes that suggest a limit.
  const limit = quiz.timeLimitSec;
  const [started, setStarted] = useState(!limit);
  const [timed, setTimed] = useState(false);
  const [left, setLeft] = useState(limit ?? 0);
  const [timedOut, setTimedOut] = useState(false);
  const t0 = useRef(0);
  const [seconds, setSeconds] = useState<number | undefined>(undefined);
  const q = quiz.questions[i];
  const done = timedOut || (answers.length === quiz.questions.length && i === quiz.questions.length);

  useEffect(() => {
    if (!started || !timed || done) return;
    const id = window.setInterval(() => {
      const used = Math.round((Date.now() - t0.current) / 1000);
      setLeft(Math.max(0, (limit ?? 0) - used));
      if (used >= (limit ?? 0)) setTimedOut(true);
    }, 500);
    return () => window.clearInterval(id);
  }, [started, timed, done, limit]);
  useEffect(() => {
    if (done && started && seconds === undefined) setSeconds(Math.round((Date.now() - t0.current) / 1000));
  }, [done, started, seconds]);
  const answeredThis = answers.some((a) => a.questionId === q?.id);

  const onAnswered = useCallback(
    (a: Answered) => {
      setAnswers((prev) => (prev.some((x) => x.questionId === q.id) ? prev : [...prev, { questionId: q.id, response: a.response, correct: a.correct }]));
    },
    [q],
  );

  const attempt = useCallback(() => summarize(quiz, answers, { seconds, timed, timedOut }), [quiz, answers, seconds, timed, timedOut]);
  const attemptRef = useRef(attempt);
  attemptRef.current = attempt;
  useEffect(() => {
    if (!done || (started && seconds === undefined)) return;
    let live = true;
    void recorder.saveAttempt(attemptRef.current()).then((o) => live && setSaved(o));
    return () => {
      live = false;
    };
  }, [done, recorder, started, seconds]);

  const restart = () => {
    setAnswers([]);
    setI(0);
    setSaved(null);
    setRound((r) => r + 1);
    setTimedOut(false);
    setSeconds(undefined);
    setLeft(limit ?? 0);
    setStarted(!limit);
  };
  const begin = () => {
    t0.current = Date.now();
    setLeft(limit ?? 0);
    setStarted(true);
  };

  if (!started && limit)
    return (
      <section className="space-y-3 rounded-xl border border-border bg-card p-5" data-testid="quiz-start">
        <p className="text-sm text-muted-foreground">
          {quiz.questions.length} questions. You can take this quiz untimed, or against a suggested limit of {Math.round(limit / 60)} minutes.
        </p>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={timed} onChange={(e) => setTimed(e.target.checked)} data-testid="quiz-timed" />
          Timed ({Math.round(limit / 60)} min)
        </label>
        <button type="button" onClick={begin} className="rounded-lg bg-brand px-4 py-1.5 text-sm font-semibold text-brand-foreground hover:opacity-90" data-testid="quiz-begin">
          Start quiz
        </button>
      </section>
    );

  if (done) {
    const score = answers.filter((a) => a.correct).length;
    return (
      <section className="space-y-4 rounded-xl border border-brand/30 bg-brand/5 p-5" aria-labelledby="quiz-done" data-testid="quiz-result">
        <h2 id="quiz-done" className="text-lg font-semibold">
          You scored {score} of {quiz.questions.length} ({Math.round((score / quiz.questions.length) * 100)} % accuracy)
        </h2>
        {(timedOut || seconds !== undefined) && limit && (
          <p className="text-sm text-muted-foreground" data-testid="quiz-time">
            {timedOut ? "Time ran out; unanswered questions count as wrong. " : ""}
            {seconds !== undefined ? `Time taken: ${Math.floor(seconds / 60)} min ${seconds % 60} s.` : ""}
          </p>
        )}
        <ol className="space-y-1 text-sm">
          {quiz.questions.map((x, k) => {
            const a = answers.find((y) => y.questionId === x.id);
            return (
              <li key={x.id} className="flex flex-wrap gap-2">
                <span className={cn("font-semibold", a?.correct ? "text-success" : "text-danger")}>{a?.correct ? "✓" : "✗"}</span>
                <span className="text-foreground">
                  {k + 1}. {x.prompt}
                </span>
                <span className="basis-full pl-5 text-xs text-muted-foreground">{x.explanation}</span>
              </li>
            );
          })}
        </ol>
        <p className="text-sm text-muted-foreground" data-testid="save-note">
          {saved ? saved.note : recorder.canSave ? "Saving your result…" : "You're not signed in, so this result isn't saved."}
        </p>
        <div className="flex flex-wrap gap-3">
          {recorder.requestSave && (
            <button
              type="button"
              onClick={() => recorder.requestSave?.(attempt())}
              className="rounded-lg border border-brand px-4 py-1.5 text-sm font-semibold text-brand hover:bg-brand/10"
              data-testid="quiz-sign-in-to-save"
            >
              Sign in to save this result
            </button>
          )}
          <button type="button" onClick={restart} className="rounded-lg bg-brand px-4 py-1.5 text-sm font-semibold text-brand-foreground hover:opacity-90" data-testid="quiz-restart">
            Try again
          </button>
          <Link href="/quizzes/" className="rounded-lg border border-border px-4 py-1.5 text-sm font-medium text-brand hover:bg-muted">
            More quizzes
          </Link>
        </div>
      </section>
    );
  }

  return (
    <div className="space-y-3" data-testid="quiz-player">
      {timed && limit && (
        <p className="text-right font-mono text-sm" role="timer" data-testid="quiz-clock">
          {Math.floor(left / 60)}:{String(left % 60).padStart(2, "0")}
        </p>
      )}
      <div className="flex items-center gap-2" aria-hidden="true">
        {quiz.questions.map((x, k) => {
          const a = answers.find((y) => y.questionId === x.id);
          return <span key={x.id} className={cn("h-1.5 flex-1 rounded-full", a ? (a.correct ? "bg-success" : "bg-danger") : k === i ? "bg-brand" : "bg-muted")} />;
        })}
      </div>
      <QuestionCard key={`${round}:${q.id}`} q={q} index={i} total={quiz.questions.length} sources={sources} onAnswered={onAnswered} from={from} />
      <div className="flex justify-end">
        <button
          type="button"
          disabled={!answeredThis}
          onClick={() => setI(i + 1)}
          className="rounded-lg bg-brand px-4 py-1.5 text-sm font-semibold text-brand-foreground hover:opacity-90 disabled:opacity-40"
          data-testid="quiz-next"
        >
          {i === quiz.questions.length - 1 ? "See your score" : "Next question →"}
        </button>
      </div>
      {!recorder.canSave && <p className="text-xs text-muted-foreground">Sample quiz: anyone can take it. Results are not saved unless you are signed in.</p>}
    </div>
  );
}

/** Inline knowledge check inside a lesson: every question shown, retry allowed, nothing saved. */
export function InlineCheck({ questions, sources, from }: { questions: Quiz["questions"]; sources: Record<string, string>; from?: string }) {
  return (
    <div className="space-y-3">
      {questions.map((q, k) => (
        <QuestionCard key={q.id} q={q} index={k} sources={sources} allowRetry from={from} />
      ))}
    </div>
  );
}
