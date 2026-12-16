"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useAuth } from "@/components/auth/context";
import { Alert } from "@/components/ui/Alert";
import { cn } from "@/lib/utils/cn";
import { ROUTES, currentPath, withNext } from "@/lib/auth/routes";
import { listAttempts, startAttempt, submitAttempt, type AttemptRow } from "@/lib/learn/quizApi";
import {
  clearDraft,
  formatDuration,
  loadDraft,
  pruneDrafts,
  saveDraft,
  type AttemptResult,
  type Answers,
  type QuizError,
  type ServerAnswer,
  type StartedAttempt,
  attemptHref,
} from "@/lib/learn/serverQuiz";
import { AnswerInput } from "./AnswerInput";
import { AttemptReview } from "./AttemptReview";


type Phase = "intro" | "starting" | "answering" | "submitting" | "result";

const STATUS_LABEL: Record<string, string> = { in_progress: "In progress", completed: "Completed", abandoned: "Not finished", failed: "Couldn't be graded" };

/**
 * A quiz graded by the database. Pressing Start opens an attempt (start_quiz_attempt), which returns the questions
 * without answers; the student answers in any order and can change answers until they submit; the database grades
 * the submission and returns the result with explanations. Answers in progress are kept in this browser, so a
 * dropped connection, a reload or a session that needs a fresh sign-in doesn't lose them.
 */
export function ServerQuizPlayer({ quizId, title, questionCount, timeLimitSec, sources }: { quizId: string; title: string; questionCount: number; timeLimitSec?: number; sources: Record<string, string> }) {
  const { db, signOut } = useAuth();
  const router = useRouter();
  const [phase, setPhase] = useState<Phase>("intro");
  const [attempt, setAttempt] = useState<StartedAttempt | null>(null);
  const [answers, setAnswers] = useState<Answers>({});
  const [i, setI] = useState(0);
  const [timed, setTimed] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [result, setResult] = useState<AttemptResult | null>(null);
  const [error, setError] = useState<QuizError | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [history, setHistory] = useState<AttemptRow[] | null>(null);
  const submitting = useRef(false);

  const refreshHistory = useCallback(async () => {
    if (!db) return;
    const r = await listAttempts(db, { quizId, limit: 50 });
    setHistory(r.data ?? []);
  }, [db, quizId]);

  useEffect(() => {
    pruneDrafts();
    void refreshHistory();
  }, [refreshHistory]);

  const open = useMemo(() => (history ?? []).find((a) => a.status === "in_progress" && Date.now() - Date.parse(a.started_at) < 24 * 3600 * 1000), [history]);

  // The session ended: keep the answers (they are in this browser) and sign in again, coming back here.
  const handleError = useCallback(
    (e: QuizError) => {
      setError(e);
      if (e.kind === "signed-out") {
        const here = currentPath();
        void signOut("local").finally(() => router.replace(withNext(ROUTES.signIn, here)));
      }
    },
    [signOut, router],
  );

  const begin = async (fresh: boolean) => {
    if (!db) return;
    setPhase("starting");
    setError(null);
    const r = await startAttempt(db, quizId, fresh);
    if (r.error) {
      setPhase("intro");
      return handleError(r.error);
    }
    const a = r.data;
    const draft = loadDraft(a.attempt_id);
    setAttempt(a);
    setAnswers(draft?.answers ?? {});
    setI(Math.min(draft?.index ?? 0, a.quiz.questions.length - 1));
    setTimed(draft?.timed ?? (a.resumed ? false : timed));
    setResult(null);
    setConfirming(false);
    setPhase("answering");
    void refreshHistory();
  };

  // Keep answers in this browser as they change.
  useEffect(() => {
    if (attempt && phase === "answering") saveDraft(attempt.attempt_id, { answers, index: i, timed });
  }, [attempt, answers, i, timed, phase]);

  const limit = attempt?.quiz.time_limit_sec ?? timeLimitSec ?? null;
  const left = attempt && timed && limit ? Math.max(0, Math.round(limit - (now - Date.parse(attempt.started_at)) / 1000)) : null;

  const submit = useCallback(async () => {
    if (!db || !attempt || submitting.current) return;
    submitting.current = true;
    setPhase("submitting");
    setError(null);
    const r = await submitAttempt(db, attempt.attempt_id, answers, timed);
    submitting.current = false;
    if (r.error) {
      setPhase("answering");
      return handleError(r.error);
    }
    if (r.data.status !== "completed") {
      setPhase("answering");
      return setError({ kind: "other", message: r.data.message ?? "This attempt couldn't be graded." });
    }
    clearDraft(attempt.attempt_id);
    setResult(r.data);
    setPhase("result");
    void refreshHistory();
  }, [db, attempt, answers, timed, handleError, refreshHistory]);

  // The clock for timed attempts. When it reaches zero the answers so far are submitted.
  useEffect(() => {
    if (phase !== "answering" || !timed || !limit) return;
    const id = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(id);
  }, [phase, timed, limit]);
  useEffect(() => {
    if (phase === "answering" && left === 0) void submit();
  }, [phase, left, submit]);

  // A dropped connection: try the submission again once the browser is back online.
  useEffect(() => {
    if (error?.kind !== "network" || phase !== "answering") return;
    const retry = () => void submit();
    window.addEventListener("online", retry);
    return () => window.removeEventListener("online", retry);
  }, [error, phase, submit]);

  const setAnswer = useCallback((qid: string, v: ServerAnswer) => setAnswers((a) => ({ ...a, [qid]: v })), []);

  const questions = attempt?.quiz.questions ?? [];
  const q = questions[i];
  const answeredCount = questions.filter((x) => answers[x.id] !== undefined).length;
  const unanswered = questions.length - answeredCount;

  return (
    <div className="space-y-8">
      {error && (
        <Alert variant={error.kind === "network" ? "warning" : "danger"} data-testid="quiz-error">
          {error.message}
          {error.kind === "network" && phase === "answering" && (
            <button type="button" className="ml-2 font-semibold underline" onClick={() => void submit()} data-testid="quiz-retry">
              Try again now
            </button>
          )}
          {error.kind === "closed" && (
            <button type="button" className="ml-2 font-semibold underline" onClick={() => void begin(true)}>
              Start again
            </button>
          )}
        </Alert>
      )}

      {(phase === "intro" || phase === "starting") && (
        <section className="space-y-3 rounded-xl border border-border bg-card p-5" data-testid="quiz-start">
          <p className="text-sm text-muted-foreground">
            {questionCount} questions. Answer them in any order and change your answers until you submit; then you&apos;ll see your score and every answer explained.
            {timeLimitSec ? ` You can take it untimed, or against a suggested limit of ${Math.round(timeLimitSec / 60)} minutes.` : ""}
          </p>
          {timeLimitSec && !open && (
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={timed} onChange={(e) => setTimed(e.target.checked)} data-testid="quiz-timed" />
              Timed ({Math.round(timeLimitSec / 60)} min)
            </label>
          )}
          {open && (
            <p className="text-sm text-foreground" data-testid="quiz-open-attempt">
              You have an unfinished attempt from {new Date(open.started_at).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}.
            </p>
          )}
          <div className="flex flex-wrap gap-3">
            <button
              type="button"
              disabled={phase === "starting" || history === null}
              onClick={() => void begin(false)}
              className="rounded-lg bg-brand px-4 py-1.5 text-sm font-semibold text-brand-foreground hover:opacity-90 disabled:opacity-50"
              data-testid="quiz-begin"
            >
              {phase === "starting" ? "Opening…" : open ? "Continue" : "Start quiz"}
            </button>
            {open && (
              <button type="button" disabled={phase === "starting"} onClick={() => void begin(true)} className="rounded-lg border border-border px-4 py-1.5 text-sm font-medium hover:bg-muted" data-testid="quiz-start-over">
                Start over
              </button>
            )}
          </div>
        </section>
      )}

      {(phase === "answering" || phase === "submitting") && q && (
        <div className="space-y-3" data-testid="quiz-player" data-attempt={attempt?.attempt_id}>
          <div className="flex items-center justify-between gap-3 text-sm">
            <span className="text-muted-foreground" data-testid="quiz-answered">
              {answeredCount} of {questions.length} answered
            </span>
            {left !== null && (
              <span className={cn("font-mono", left < 60 && "text-danger")} role="timer" data-testid="quiz-clock">
                {Math.floor(left / 60)}:{String(left % 60).padStart(2, "0")}
              </span>
            )}
          </div>
          <nav className="flex flex-wrap gap-1.5" aria-label="Questions">
            {questions.map((x, k) => (
              <button
                key={x.id}
                type="button"
                onClick={() => setI(k)}
                aria-current={k === i ? "step" : undefined}
                aria-label={`Question ${k + 1}${answers[x.id] !== undefined ? ", answered" : ""}`}
                className={cn(
                  "h-7 min-w-7 rounded-md border px-1.5 text-xs",
                  k === i ? "border-brand bg-brand text-brand-foreground" : answers[x.id] !== undefined ? "border-brand/40 bg-brand/10" : "border-border hover:bg-muted",
                )}
                data-testid="quiz-nav"
              >
                {k + 1}
              </button>
            ))}
          </nav>
          <AnswerInput key={`${attempt?.attempt_id}:${q.id}`} q={q} index={i} total={questions.length} value={answers[q.id]} onChange={(v) => setAnswer(q.id, v)} disabled={phase === "submitting"} />
          <div className="flex flex-wrap items-center justify-between gap-3">
            <button type="button" disabled={i === 0} onClick={() => setI(i - 1)} className="rounded-lg border border-border px-4 py-1.5 text-sm font-medium hover:bg-muted disabled:opacity-40" data-testid="quiz-prev">
              ← Previous
            </button>
            {i < questions.length - 1 ? (
              <button type="button" onClick={() => setI(i + 1)} className="rounded-lg bg-brand px-4 py-1.5 text-sm font-semibold text-brand-foreground hover:opacity-90" data-testid="quiz-next">
                Next question →
              </button>
            ) : (
              <button
                type="button"
                onClick={() => (unanswered > 0 ? setConfirming(true) : void submit())}
                disabled={phase === "submitting"}
                className="rounded-lg bg-brand px-4 py-1.5 text-sm font-semibold text-brand-foreground hover:opacity-90 disabled:opacity-50"
                data-testid="quiz-submit"
              >
                {phase === "submitting" ? "Submitting…" : "Submit answers"}
              </button>
            )}
          </div>
          {confirming && phase === "answering" && (
            <div className="rounded-lg border border-warning/40 bg-warning/10 p-3 text-sm" role="alertdialog" aria-label="Submit with unanswered questions" data-testid="quiz-confirm">
              <p>
                {unanswered === 1 ? "1 question is" : `${unanswered} questions are`} not answered. Unanswered questions count as wrong.
              </p>
              <div className="mt-2 flex gap-3">
                <button type="button" onClick={() => void submit()} className="rounded-lg bg-brand px-3 py-1 text-sm font-semibold text-brand-foreground" data-testid="quiz-confirm-submit">
                  Submit anyway
                </button>
                <button type="button" onClick={() => setConfirming(false)} className="rounded-lg border border-border px-3 py-1 text-sm">
                  Keep answering
                </button>
              </div>
            </div>
          )}
          <p className="text-xs text-muted-foreground">Your answers are saved on this device as you go and graded when you submit.</p>
        </div>
      )}

      {phase === "result" && result && attempt && (
        <div className="space-y-4">
          <AttemptReview result={result} questions={attempt.quiz.questions} sources={sources} />
          <p className="text-sm text-muted-foreground" data-testid="save-note">
            Saved to your account. You can reopen this result from <Link href={ROUTES.quizzes} className="text-brand hover:underline">My quizzes</Link>.
          </p>
          <div className="flex flex-wrap gap-3">
            <button type="button" onClick={() => void begin(true)} className="rounded-lg bg-brand px-4 py-1.5 text-sm font-semibold text-brand-foreground hover:opacity-90" data-testid="quiz-restart">
              Try again
            </button>
            <Link href="/quizzes/" className="rounded-lg border border-border px-4 py-1.5 text-sm font-medium text-brand hover:bg-muted">
              More quizzes
            </Link>
          </div>
        </div>
      )}

      <section aria-labelledby="history-h" className="space-y-2" data-testid="attempt-history">
        <h2 id="history-h" className="text-lg font-semibold tracking-tight">
          Your attempts at {title}
        </h2>
        {history === null ? (
          <p className="text-sm text-muted-foreground">Loading…</p>
        ) : history.length === 0 ? (
          <p className="text-sm text-muted-foreground">No attempts yet.</p>
        ) : (
          <ul className="divide-y divide-border rounded-lg border border-border text-sm">
            {history.slice(0, 10).map((a) => (
              <li key={a.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-3 py-2" data-testid="attempt-row" data-status={a.status}>
                {a.status === "completed" ? (
                  <>
                    <span className="font-semibold">
                      {a.score} / {a.total_questions}
                    </span>
                    <span className="text-muted-foreground">{Math.round(Number(a.percentage ?? 0))} %</span>
                    <span className="text-muted-foreground">{formatDuration(a.duration_seconds)}</span>
                    <Link href={attemptHref(a.id)} className="text-brand hover:underline">
                      View result
                    </Link>
                  </>
                ) : (
                  <span className="text-muted-foreground">{STATUS_LABEL[a.status] ?? a.status}</span>
                )}
                <time className="ml-auto text-xs text-muted-foreground" dateTime={a.submitted_at ?? a.started_at}>
                  {new Date(a.submitted_at ?? a.started_at).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}
                </time>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
