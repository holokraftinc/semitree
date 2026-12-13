"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { Alert } from "@/components/ui/Alert";
import { Container } from "@/components/ui/Container";
import type { WorkspaceData } from "@/lib/auth/lessonIndex";
import { recommend } from "@/lib/auth/recommend";
import { pathProgress } from "@/lib/auth/workspace";
import { useAuth } from "../context";
import { RequireAccount } from "./shared";
import { WorkspaceNav } from "./WorkspaceNav";

interface Row {
  module_id: string;
  lesson_id: string;
  completion_percentage: number;
  status: string;
  last_accessed_at: string;
}

export function LearningPage({ data }: { data: WorkspaceData }) {
  return (
    <RequireAccount>
      <Learning data={data} />
    </RequireAccount>
  );
}

const picks = (v: unknown) => (Array.isArray(v) ? (v as unknown[]).filter((x): x is string => typeof x === "string") : []);

function Learning({ data }: { data: WorkspaceData }) {
  const { db, profile } = useAuth();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [quizPct, setQuizPct] = useState<Record<string, number>>({});
  const [error, setError] = useState(false);

  useEffect(() => {
    if (!db) return;
    let live = true;
    void (async () => {
      const [p, q] = await Promise.all([
        db.from("learning_progress").select("module_id, lesson_id, completion_percentage, status, last_accessed_at").neq("module_id", "microfluidics").order("last_accessed_at", { ascending: false }).limit(500),
        db.from("learning_activity").select("resource_id, metadata").eq("activity_type", "quiz_attempt").order("created_at", { ascending: false }).limit(100),
      ]);
      if (!live) return;
      if (p.error) setError(true);
      setRows((p.data ?? []) as Row[]);
      const byCat: Record<string, { s: number; t: number }> = {};
      for (const r of q.data ?? []) {
        const m = (r.metadata ?? {}) as { score?: number; total?: number };
        const cat = data.quizzes[r.resource_id]?.category;
        if (!cat || typeof m.score !== "number" || !m.total) continue;
        (byCat[cat] ??= { s: 0, t: 0 }).s += m.score;
        byCat[cat].t += m.total;
      }
      setQuizPct(Object.fromEntries(Object.entries(byCat).map(([k, v]) => [k, v.s / v.t])));
    })();
    return () => {
      live = false;
    };
  }, [db, data.quizzes]);

  const completed = useMemo(() => new Set((rows ?? []).filter((r) => r.status === "completed" || r.completion_percentage >= 100).map((r) => r.lesson_id)), [rows]);
  const started = useMemo(() => new Set((rows ?? []).map((r) => r.lesson_id)), [rows]);
  const paths = useMemo(() => pathProgress(data.catalog, completed, started), [data.catalog, completed, started]);
  const current = useMemo(() => {
    const idx = (slug: string) => data.lessons[`semi:${slug}`] ?? data.lessons[`learn:${slug}`];
    return (rows ?? []).filter((r) => r.status !== "completed" && r.completion_percentage < 100).slice(0, 6).map((r) => ({ ...r, l: idx(r.lesson_id) })).filter((r) => r.l);
  }, [rows, data.lessons]);
  const recs = useMemo(
    () =>
      recommend({
        interests: picks(profile?.areas_of_interest),
        goals: picks(profile?.learning_goals),
        level: profile?.experience_level,
        stage: profile?.education_stage,
        weakCategories: Object.entries(quizPct).filter(([, v]) => v < 0.7).map(([k]) => k),
        completed,
        started,
        catalog: data.catalog,
        max: 8,
      }),
    [profile, quizPct, completed, started, data.catalog],
  );

  return (
    <Container className="space-y-6 py-10" data-testid="learning-page">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">My learning</h1>
        <p className="mt-1 text-sm text-muted-foreground">{rows ? `${completed.size} lessons completed, ${current.length} in progress.` : "Loading your progress…"}</p>
      </div>
      <WorkspaceNav current="learning" />
      {error && <Alert variant="warning">Your progress couldn&apos;t be loaded. Refresh the page to try again.</Alert>}
      {rows && (
        <>
          <section className="rounded-xl border border-border bg-card p-5 shadow-card" data-testid="learning-current">
            <h2 className="text-lg font-semibold">Current lessons</h2>
            {current.length === 0 ? (
              <p className="mt-2 text-sm text-muted-foreground">Open a lesson and it shows up here until you finish it.</p>
            ) : (
              <ul className="mt-3 space-y-2.5">
                {current.map((r) => (
                  <li key={`${r.module_id}:${r.lesson_id}`} className="text-sm">
                    <div className="flex items-center justify-between gap-2">
                      <Link href={r.l.href} className="truncate font-medium text-brand hover:underline" data-testid="current-lesson">{r.l.title}</Link>
                      <span className="text-xs text-muted-foreground">{r.completion_percentage}%</span>
                    </div>
                    <div className="mt-1 h-1.5 rounded-full bg-muted" aria-hidden="true"><div className="h-1.5 rounded-full bg-brand" style={{ width: `${r.completion_percentage}%` }} /></div>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="rounded-xl border border-border bg-card p-5 shadow-card" data-testid="learning-paths">
            <h2 className="text-lg font-semibold">Learning paths</h2>
            <ul className="mt-3 grid gap-4 md:grid-cols-2">
              {paths.map((p) => (
                <li key={p.id} className="rounded-lg border border-border p-3 text-sm" data-testid="path-row">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium">{p.title}</span>
                    <span className="text-xs text-muted-foreground" data-testid="path-count">{p.done} of {p.total} lessons</span>
                  </div>
                  <div className="mt-1.5 h-1.5 rounded-full bg-muted" aria-hidden="true"><div className="h-1.5 rounded-full bg-brand" style={{ width: `${p.pct}%` }} /></div>
                  {p.next && <Link href={p.next.href} className="mt-2 inline-block text-xs text-brand hover:underline">{p.done + p.started > 0 ? "Next" : "Start"}: {p.next.title}</Link>}
                </li>
              ))}
            </ul>
          </section>

          <section className="rounded-xl border border-border bg-card p-5 shadow-card" data-testid="learning-recommended">
            <h2 className="text-lg font-semibold">Recommended modules</h2>
            <ul className="mt-3 grid gap-3 sm:grid-cols-2">
              {recs.map((r) => (
                <li key={r.key} className="rounded-lg border border-border p-3 text-sm">
                  <Link href={r.href} className="font-medium text-brand hover:underline" data-testid="recommendation">{r.title}</Link>
                  <p className="mt-1 text-xs text-muted-foreground">{r.reason}</p>
                </li>
              ))}
            </ul>
          </section>
        </>
      )}
    </Container>
  );
}
