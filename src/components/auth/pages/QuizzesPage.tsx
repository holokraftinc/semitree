"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { Alert } from "@/components/ui/Alert";
import { Container } from "@/components/ui/Container";
import type { WorkspaceData } from "@/lib/auth/lessonIndex";
import { attemptsFromActivity, revisionLessons, topicResults, type QuizActivityRow } from "@/lib/auth/workspace";
import { useAuth } from "../context";
import { RequireAccount } from "./shared";
import { WorkspaceNav } from "./WorkspaceNav";

const when = (s: string) => new Date(s).toLocaleString("en-IN", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" });
const pc = (x: number) => `${Math.round(x * 100)}%`;

export function QuizzesPage({ data }: { data: WorkspaceData }) {
  return (
    <RequireAccount>
      <Quizzes data={data} />
    </RequireAccount>
  );
}

function Quizzes({ data }: { data: WorkspaceData }) {
  const { db } = useAuth();
  const [rows, setRows] = useState<QuizActivityRow[] | null>(null);
  const [completed, setCompleted] = useState<Set<string>>(new Set());
  const [error, setError] = useState(false);

  useEffect(() => {
    if (!db) return;
    let live = true;
    void (async () => {
      const [a, p] = await Promise.all([
        db.from("learning_activity").select("id, resource_id, metadata, created_at").eq("activity_type", "quiz_attempt").order("created_at", { ascending: false }).limit(200),
        db.from("learning_progress").select("lesson_id, status").eq("status", "completed").limit(500),
      ]);
      if (!live) return;
      if (a.error) setError(true);
      setRows((a.data ?? []) as QuizActivityRow[]);
      setCompleted(new Set((p.data ?? []).map((x) => x.lesson_id)));
    })();
    return () => {
      live = false;
    };
  }, [db]);

  const attempts = useMemo(() => (rows ? attemptsFromActivity(rows, data.quizzes) : []), [rows, data.quizzes]);
  const topics = useMemo(() => topicResults(attempts, data.quizzes), [attempts, data.quizzes]);
  const revise = useMemo(() => revisionLessons(topics, data.catalog, completed), [topics, data.catalog, completed]);
  const avg = attempts.length ? attempts.reduce((s, a) => s + a.accuracy, 0) / attempts.length : 0;
  const best = attempts.reduce((m, a) => Math.max(m, a.accuracy), 0);

  return (
    <Container className="space-y-6 py-10" data-testid="quizzes-page">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">My quizzes</h1>
        <p className="mt-1 text-sm text-muted-foreground">Every quiz you took while signed in, with scores and the topics to revisit.</p>
      </div>
      <WorkspaceNav current="quizzes" />
      {error && <Alert variant="warning">Your quiz history couldn&apos;t be loaded. Refresh the page to try again.</Alert>}
      {!rows ? (
        !error && <p className="text-sm text-muted-foreground">Loading your quizzes…</p>
      ) : attempts.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">
          No quiz results yet. <Link href="/quizzes/" className="text-brand hover:underline">Take a quiz</Link> while signed in and it is kept here.
        </div>
      ) : (
        <>
          <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {[
              ["Attempts", String(attempts.length), "quiz-stat-attempts"],
              ["Average accuracy", pc(avg), "quiz-stat-average"],
              ["Best score", pc(best), "quiz-stat-best"],
              ["Quizzes taken", String(new Set(attempts.map((a) => a.quizId)).size), "quiz-stat-distinct"],
            ].map(([k, v, id]) => (
              <div key={id} className="rounded-xl border border-border bg-card p-4 shadow-card">
                <dt className="text-xs text-muted-foreground">{k}</dt>
                <dd className="text-2xl font-semibold" data-testid={id}>{v}</dd>
              </div>
            ))}
          </dl>

          <section aria-label="Topics" className="rounded-xl border border-border bg-card p-5 shadow-card" data-testid="quiz-topics">
            <h2 className="text-lg font-semibold">Topics: what you get right and wrong</h2>
            <ul className="mt-3 space-y-3">
              {topics.map((t) => (
                <li key={t.category} className="text-sm" data-testid="quiz-topic">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium">{t.title}</span>
                    <span className="text-xs text-muted-foreground">{t.correct} right · {t.incorrect} wrong · {pc(t.accuracy)}</span>
                  </div>
                  <div className="mt-1 h-1.5 rounded-full bg-muted" aria-hidden="true"><div className="h-1.5 rounded-full bg-brand" style={{ width: pc(t.accuracy) }} /></div>
                </li>
              ))}
            </ul>
          </section>

          <section aria-label="Revision" className="rounded-xl border border-border bg-card p-5 shadow-card" data-testid="quiz-revision">
            <h2 className="text-lg font-semibold">Recommended revision</h2>
            {revise.length === 0 ? (
              <p className="mt-2 text-sm text-muted-foreground">No weak topics. Topics under 70% would be listed here with lessons to reread.</p>
            ) : (
              <ul className="mt-3 divide-y divide-border text-sm">
                {revise.map((l) => (
                  <li key={l.slug} className="flex items-center justify-between gap-2 py-2">
                    <Link href={l.href} className="font-medium text-brand hover:underline" data-testid="revision-lesson">{l.title}</Link>
                    <span className="text-xs text-muted-foreground">{l.topic}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section aria-label="History" className="rounded-xl border border-border bg-card p-5 shadow-card">
            <h2 className="text-lg font-semibold">History</h2>
            <ul className="mt-3 divide-y divide-border" data-testid="quiz-history">
              {attempts.map((a) => (
                <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm">
                  <Link href={`/quizzes/${a.quizId}/`} className="min-w-0 flex-1 truncate font-medium text-brand hover:underline">{a.title}</Link>
                  <span className="text-xs text-muted-foreground">{a.score} of {a.total} · {pc(a.accuracy)}{a.seconds != null ? ` · ${a.seconds}s` : ""} · {when(a.at)}</span>
                </li>
              ))}
            </ul>
          </section>
        </>
      )}
    </Container>
  );
}
