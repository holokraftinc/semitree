"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { Alert } from "@/components/ui/Alert";
import { Container } from "@/components/ui/Container";
import type { WorkspaceData } from "@/lib/auth/lessonIndex";
import { attemptsFromActivity, revisionLessons, topicResults, type QuizActivityRow } from "@/lib/auth/workspace";
import { listAnswerMarks, listAttempts, type AttemptRow } from "@/lib/learn/quizApi";
import { attemptViews, historyStats, perQuiz } from "@/lib/learn/quizHistory";
import { attemptHref, formatDuration } from "@/lib/learn/serverQuiz";
import { ACADEMIC_ENABLED } from "@/lib/features";
import { cn } from "@/lib/utils/cn";
import { useAuth } from "../context";
import { RequireAccount } from "./shared";
import { WorkspaceNav } from "./WorkspaceNav";

/** The quizzes of college courses are another thing (migration 33) and load only where the academic platform is on. */
const CourseQuizHistory = ACADEMIC_ENABLED ? dynamic(() => import("@/components/college/quizzes/StudentQuizzes").then((m) => m.CourseQuizHistory), { ssr: false }) : null;

const when = (s: string) => new Date(s).toLocaleString("en-IN", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" });
const pc = (x: number) => `${Math.round(x * 100)}%`;
const pct = (x: number | null) => (x == null ? "–" : `${Math.round(x)}%`);
const STATUS: Record<string, string> = { completed: "Completed", in_progress: "In progress", abandoned: "Not finished", failed: "Couldn't be graded" };

export function QuizzesPage({ data }: { data: WorkspaceData }) {
  return (
    <RequireAccount>
      <Quizzes data={data} />
    </RequireAccount>
  );
}

/**
 * The student's quiz history: every attempt from quiz_attempts (graded by the database, migration 17), with a
 * summary per quiz, the topics to revisit, and each finished result one click away. Results saved before quizzes
 * moved to the database (learning_activity rows, graded in the browser) are listed separately below.
 */
function Quizzes({ data }: { data: WorkspaceData }) {
  const { db } = useAuth();
  const [rows, setRows] = useState<AttemptRow[] | null>(null);
  const [marks, setMarks] = useState<Array<{ attempt_id: string; question_id: string; is_correct: boolean }>>([]);
  const [legacy, setLegacy] = useState<QuizActivityRow[]>([]);
  const [completed, setCompleted] = useState<Set<string>>(new Set());
  const [error, setError] = useState(false);

  useEffect(() => {
    if (!db) return;
    let live = true;
    void (async () => {
      const [a, m, old, p] = await Promise.all([
        listAttempts(db),
        listAnswerMarks(db),
        db.from("learning_activity").select("id, resource_id, metadata, created_at").eq("activity_type", "quiz_attempt").order("created_at", { ascending: false }).limit(200),
        db.from("learning_progress").select("lesson_id, status").eq("status", "completed").limit(500),
      ]);
      if (!live) return;
      if (a.error) setError(true);
      setRows(a.data ?? []);
      setMarks(m.data ?? []);
      setLegacy((old.data ?? []) as QuizActivityRow[]);
      setCompleted(new Set((p.data ?? []).map((x) => x.lesson_id)));
    })();
    return () => {
      live = false;
    };
  }, [db]);

  const stats = useMemo(() => historyStats(rows ?? []), [rows]);
  const quizzes = useMemo(() => perQuiz(rows ?? [], data.quizzes), [rows, data.quizzes]);
  const legacyViews = useMemo(() => attemptsFromActivity(legacy, data.quizzes), [legacy, data.quizzes]);
  const views = useMemo(() => [...attemptViews(rows ?? [], marks, data.quizzes), ...legacyViews], [rows, marks, data.quizzes, legacyViews]);
  const topics = useMemo(() => topicResults(views, data.quizzes), [views, data.quizzes]);
  const revise = useMemo(() => revisionLessons(topics, data.catalog, completed), [topics, data.catalog, completed]);
  const title = (r: AttemptRow) => data.quizzes[r.quiz_id]?.title ?? r.quiz_title ?? r.quiz_id;

  return (
    <Container className="space-y-6 py-10" data-testid="quizzes-page">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">My quizzes</h1>
        <p className="mt-1 text-sm text-muted-foreground">Every quiz attempt on your account, with scores, time taken and the topics to revisit. Only you can see this.</p>
      </div>
      <WorkspaceNav current="quizzes" />
      {CourseQuizHistory && db && <CourseQuizHistory db={db} />}
      {error && <Alert variant="warning">Your quiz history couldn&apos;t be loaded. Refresh the page to try again.</Alert>}
      {!rows ? (
        !error && <p className="text-sm text-muted-foreground">Loading your quizzes…</p>
      ) : rows.length === 0 && legacyViews.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground" data-testid="quiz-history-empty">
          No quiz attempts yet. <Link href="/quizzes/" className="text-brand hover:underline">Take a quiz</Link> and it is kept here.
        </div>
      ) : (
        <>
          <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
            {[
              ["Attempts", String(stats.attempts), "quiz-stat-attempts"],
              ["Quizzes attempted", String(stats.quizzesAttempted), "quiz-stat-distinct"],
              ["Quizzes completed", String(stats.quizzesCompleted), "quiz-stat-completed"],
              ["Average score", pct(stats.averagePercent), "quiz-stat-average"],
              ["Best score", pct(stats.bestPercent), "quiz-stat-best"],
            ].map(([k, v, id]) => (
              <div key={id} className="rounded-xl border border-border bg-card p-4 shadow-card">
                <dt className="text-xs text-muted-foreground">{k}</dt>
                <dd className="text-2xl font-semibold" data-testid={id}>
                  {v}
                </dd>
              </div>
            ))}
          </dl>

          {stats.latest && (
            <section aria-label="Latest attempt" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-brand/30 bg-brand/5 p-4 text-sm" data-testid="quiz-latest">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Latest attempt</p>
                <p className="font-semibold">{title(stats.latest)}</p>
                <p className="text-muted-foreground">
                  {stats.latest.score} of {stats.latest.total_questions} · {pct(Number(stats.latest.percentage))} · {formatDuration(stats.latest.duration_seconds)} · {when(stats.latest.submitted_at ?? stats.latest.started_at)}
                </p>
              </div>
              <div className="flex gap-3">
                <Link href={attemptHref(stats.latest.id)} className="font-medium text-brand hover:underline">
                  View result
                </Link>
                <Link href={`/quizzes/${stats.latest.quiz_id}/`} className="font-medium text-brand hover:underline">
                  Retry
                </Link>
              </div>
            </section>
          )}

          {quizzes.length > 0 && (
            <section aria-label="By quiz" className="rounded-xl border border-border bg-card p-5 shadow-card">
              <h2 className="text-lg font-semibold">By quiz</h2>
              <div className="mt-3 overflow-x-auto">
                <table className="w-full min-w-[34rem] text-left text-sm" data-testid="quiz-by-quiz">
                  <thead className="text-xs text-muted-foreground">
                    <tr>
                      <th className="py-1.5 pr-3 font-medium">Quiz</th>
                      <th className="py-1.5 pr-3 font-medium">Attempts</th>
                      <th className="py-1.5 pr-3 font-medium">Best</th>
                      <th className="py-1.5 pr-3 font-medium">Latest</th>
                      <th className="py-1.5 pr-3 font-medium">Last activity</th>
                      <th className="py-1.5 font-medium">
                        <span className="sr-only">Actions</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {quizzes.map((q) => (
                      <tr key={q.quizId} data-testid="quiz-summary-row">
                        <td className="py-2 pr-3 font-medium">{q.title}</td>
                        <td className="py-2 pr-3">{q.attempts}</td>
                        <td className="py-2 pr-3">{pct(q.bestPercent)}</td>
                        <td className="py-2 pr-3">
                          {pct(q.latestPercent)}
                          {q.change != null && q.change !== 0 && (
                            <span className={cn("ml-1 text-xs", q.change > 0 ? "text-success" : "text-danger")}>
                              {q.change > 0 ? "▲" : "▼"} {Math.abs(Math.round(q.change))}
                            </span>
                          )}
                        </td>
                        <td className="py-2 pr-3 text-xs text-muted-foreground">{when(q.lastAt)}</td>
                        <td className="py-2 text-right">
                          <Link href={`/quizzes/${q.quizId}/`} className="text-brand hover:underline">
                            {q.completed ? "Retry" : "Continue"}
                          </Link>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {topics.length > 0 && (
            <section aria-label="Topics" className="rounded-xl border border-border bg-card p-5 shadow-card" data-testid="quiz-topics">
              <h2 className="text-lg font-semibold">Topics: what you get right and wrong</h2>
              <ul className="mt-3 space-y-3">
                {topics.map((t) => (
                  <li key={t.category} className="text-sm" data-testid="quiz-topic">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium">{t.title}</span>
                      <span className="text-xs text-muted-foreground">
                        {t.correct} right · {t.incorrect} wrong · {pc(t.accuracy)}
                      </span>
                    </div>
                    <div className="mt-1 h-1.5 rounded-full bg-muted" aria-hidden="true">
                      <div className="h-1.5 rounded-full bg-brand" style={{ width: pc(t.accuracy) }} />
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          )}

          <section aria-label="Revision" className="rounded-xl border border-border bg-card p-5 shadow-card" data-testid="quiz-revision">
            <h2 className="text-lg font-semibold">Recommended revision</h2>
            {revise.length === 0 ? (
              <p className="mt-2 text-sm text-muted-foreground">No weak topics. Topics under 70% would be listed here with lessons to reread.</p>
            ) : (
              <ul className="mt-3 divide-y divide-border text-sm">
                {revise.map((l) => (
                  <li key={l.slug} className="flex items-center justify-between gap-2 py-2">
                    <Link href={l.href} className="font-medium text-brand hover:underline" data-testid="revision-lesson">
                      {l.title}
                    </Link>
                    <span className="text-xs text-muted-foreground">{l.topic}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {rows.length > 0 && (
            <section aria-label="All attempts" className="rounded-xl border border-border bg-card p-5 shadow-card">
              <h2 className="text-lg font-semibold">All attempts</h2>
              <ul className="mt-3 divide-y divide-border" data-testid="quiz-history">
                {rows.map((a) => (
                  <li key={a.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2.5 text-sm" data-testid="quiz-history-row" data-status={a.status}>
                    <span className="min-w-0 basis-full truncate font-medium sm:basis-0 sm:flex-1">{title(a)}</span>
                    {a.status === "completed" ? (
                      <span className="text-xs text-muted-foreground">
                        {a.score} of {a.total_questions} · {pct(Number(a.percentage))} · {a.correct_answers} right, {a.incorrect_answers} wrong
                        {a.unanswered_questions ? `, ${a.unanswered_questions} unanswered` : ""} · {formatDuration(a.duration_seconds)}
                      </span>
                    ) : (
                      <span className="rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground">{STATUS[a.status] ?? a.status}</span>
                    )}
                    <span className="text-xs text-muted-foreground">{when(a.submitted_at ?? a.started_at)}</span>
                    {a.status === "completed" ? (
                      <Link href={attemptHref(a.id)} className="text-xs font-medium text-brand hover:underline" data-testid="quiz-history-open">
                        View result
                      </Link>
                    ) : a.status === "in_progress" ? (
                      <Link href={`/quizzes/${a.quiz_id}/`} className="text-xs font-medium text-brand hover:underline">
                        Continue
                      </Link>
                    ) : null}
                  </li>
                ))}
              </ul>
            </section>
          )}

          {legacyViews.length > 0 && (
            <section aria-label="Earlier results" className="rounded-xl border border-border bg-card p-5 shadow-card" data-testid="quiz-legacy">
              <h2 className="text-lg font-semibold">Earlier results</h2>
              <p className="mt-1 text-xs text-muted-foreground">Saved before quizzes were graded on our server. They count towards your topics above, but not the totals.</p>
              <ul className="mt-3 divide-y divide-border">
                {legacyViews.map((a) => (
                  <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm">
                    <Link href={`/quizzes/${a.quizId}/`} className="min-w-0 flex-1 truncate font-medium text-brand hover:underline">
                      {a.title}
                    </Link>
                    <span className="text-xs text-muted-foreground">
                      {a.score} of {a.total} · {pc(a.accuracy)}
                      {a.seconds != null ? ` · ${a.seconds}s` : ""} · {when(a.at)}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </>
      )}
    </Container>
  );
}
