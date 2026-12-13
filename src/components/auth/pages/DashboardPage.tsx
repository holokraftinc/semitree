"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Alert } from "@/components/ui/Alert";
import { Badge } from "@/components/ui/Badge";
import { ButtonLink } from "@/components/ui/Button";
import { Container } from "@/components/ui/Container";
import { listExplorations, shareExploration } from "@/lib/supabase/explorations";
import { EXPERIENCE_LEVELS, INTERESTS, USER_TYPE_LABEL, displayName } from "@/lib/auth/profile";
import { ROUTES } from "@/lib/auth/routes";
import { recommend } from "@/lib/auth/recommend";
import type { WorkspaceData } from "@/lib/auth/lessonIndex";
import { mergeActivity, resolveBookmark, type ActivityItem } from "@/lib/auth/workspace";
import { useProjects } from "@/components/projects/useProjects";
import { WorkspaceNav } from "./WorkspaceNav";
import { useAuth } from "../context";
import { Avatar } from "../ProfileFields";
import { RequireAccount } from "./shared";

/** Titles and links for lesson refs ("semi:…", "learn:…"), built at build time by the page. */
export type LessonIndex = Record<string, { title: string; href: string }>;

export function DashboardPage({ data: ws }: { data: WorkspaceData }) {
  return (
    <RequireAccount>
      <Dashboard ws={ws} />
    </RequireAccount>
  );
}

interface Data {
  explorations: Array<{ id: string; title: string; model_id: string; exploration_level: string | null; selected_component_id: string | null; updated_at: string }>;
  shares: Array<{ id: string; exploration_id: string; share_slug: string; visibility: string; revoked_at: string | null }>;
  bookmarks: Array<{ id: string; resource_type: string; resource_id: string; created_at: string }>;
  progress: Array<{ module_id: string; lesson_id: string; completion_percentage: number; status: string; last_accessed_at: string }>;
  notes: Array<{ id: string; learning_module_id: string | null; title: string | null; content: string; updated_at: string }>;
  quizzes: Array<{ id: string; resource_id: string; metadata: unknown; created_at: string }>;
}

const date = (s: string) => new Date(s).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });

/** Explorations are opened in the chip explorer; other models get the general engine lab. */
export const savedHref = (id: string) => `/labs/inside-a-chip/?saved=${encodeURIComponent(id)}`;
export const shareHref = (slug: string) => `/labs/inside-a-chip/?share=${encodeURIComponent(slug)}`;

function lessonFor(lessons: LessonIndex, module: string, lesson: string) {
  if (module === "semiconductors") return lessons[`semi:${lesson}`] ?? lessons[`learn:${lesson}`] ?? { title: lesson.replace(/-/g, " "), href: `/semiconductors/learn/${lesson}/` };
  // Progress rows saved for the removed Microfluidics module (2026-12-13) stay in the database
  // but link nowhere, like any unknown module.
  return { title: lesson.replace(/-/g, " "), href: "#" };
}

function Section({ title, children, action, testid }: { title: string; children: React.ReactNode; action?: React.ReactNode; testid: string }) {
  return (
    <section className="rounded-xl border border-border bg-card p-5 shadow-card" data-testid={testid}>
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <h2 className="text-lg font-semibold">{title}</h2>
        {action}
      </div>
      <div className="mt-3">{children}</div>
    </section>
  );
}

function Empty({ children }: { children: React.ReactNode }) {
  return <p className="text-sm text-muted-foreground">{children}</p>;
}

function Dashboard({ ws }: { ws: WorkspaceData }) {
  const { lessons, catalog } = ws;
  const { store: projectStore } = useProjects();
  const { db, profile, user } = useAuth();
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);

  useEffect(() => {
    if (!db) return;
    let live = true;
    void (async () => {
      const [e, s, b, p, n, q] = await Promise.all([
        listExplorations(db, 20),
        db.from("exploration_shares").select("id, exploration_id, share_slug, visibility, revoked_at").is("revoked_at", null),
        db.from("bookmarks").select("id, resource_type, resource_id, created_at").order("created_at", { ascending: false }).limit(50),
        db.from("learning_progress").select("module_id, lesson_id, completion_percentage, status, last_accessed_at").neq("module_id", "microfluidics").order("last_accessed_at", { ascending: false }).limit(200),
        db.from("exploration_notes").select("id, learning_module_id, title, content, updated_at").order("updated_at", { ascending: false }).limit(10),
        db.from("learning_activity").select("id, resource_id, metadata, created_at").eq("activity_type", "quiz_attempt").order("created_at", { ascending: false }).limit(10),
      ]);
      if (!live) return;
      if (e.error || b.error || p.error) setError(true);
      setData({ explorations: e.data ?? [], shares: s.data ?? [], bookmarks: b.data ?? [], progress: p.data ?? [], notes: n.data ?? [], quizzes: q.data ?? [] });
    })();
    return () => {
      live = false;
    };
  }, [db]);

  const share = async (explorationId: string) => {
    if (!db || !data) return;
    const existing = data.shares.find((x) => x.exploration_id === explorationId);
    let slug = existing?.share_slug;
    if (!slug) {
      const { data: row } = await shareExploration(db, explorationId, "unlisted");
      if (!row) return;
      slug = row.share_slug;
      setData({ ...data, shares: [...data.shares, row] });
    }
    const url = `${window.location.origin}${shareHref(slug)}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopied(explorationId);
    } catch {
      window.prompt("Copy this link:", url);
    }
  };

  const unshare = async (explorationId: string) => {
    if (!db || !data) return;
    const s = data.shares.find((x) => x.exploration_id === explorationId);
    if (!s) return;
    await db.rpc("revoke_exploration_share", { p_share_id: s.id });
    setData({ ...data, shares: data.shares.filter((x) => x.id !== s.id) });
  };

  const removeBookmark = async (id: string) => {
    if (!db || !data) return;
    await db.from("bookmarks").delete().eq("id", id);
    setData({ ...data, bookmarks: data.bookmarks.filter((b) => b.id !== id) });
  };

  const name = displayName(profile);
  const level = EXPERIENCE_LEVELS.find((l) => l.id === profile?.experience_level)?.label;
  const picks = (v: unknown) => (Array.isArray(v) ? (v as unknown[]).filter((x): x is string => typeof x === "string") : []);
  const recs = data
    ? recommend({
        interests: picks(profile?.areas_of_interest),
        goals: picks(profile?.learning_goals),
        level: profile?.experience_level,
        stage: profile?.education_stage,
        completed: new Set(data.progress.filter((p) => p.status === "completed" || p.completion_percentage >= 100).map((p) => p.lesson_id)),
        started: new Set(data.progress.map((p) => p.lesson_id)),
        catalog,
      })
    : [];
  const copies = projectStore?.copies ?? [];
  const inProgress = copies.filter((c) => c.status !== "completed").sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const finished = copies.filter((c) => c.status === "completed");
  const quizPercents = (data?.quizzes ?? []).map((q) => {
    const m = (q.metadata ?? {}) as { score?: number; total?: number };
    return m.total ? (m.score ?? 0) / m.total : null;
  }).filter((x): x is number => x !== null);
  const avgQuiz = quizPercents.length ? Math.round((quizPercents.reduce((a, b) => a + b, 0) / quizPercents.length) * 100) : null;
  const activity = data
    ? (() => {
        const items: ActivityItem[] = [];
        for (const p of data.progress.slice(0, 8)) {
          const l = lessonFor(lessons, p.module_id, p.lesson_id);
          items.push({ key: `p:${p.lesson_id}`, at: p.last_accessed_at, text: `${p.status === "completed" ? "Completed" : "Studied"} ${l.title}`, href: l.href });
        }
        for (const e of data.explorations.slice(0, 5)) items.push({ key: `e:${e.id}`, at: e.updated_at, text: `Saved exploration ${e.title}`, href: savedHref(e.id) });
        for (const n of data.notes.slice(0, 5)) items.push({ key: `n:${n.id}`, at: n.updated_at, text: `Wrote a note${n.title ? `: ${n.title}` : ""}`, href: ROUTES.notes });
        for (const b of data.bookmarks.slice(0, 5)) {
          const r = resolveBookmark(b.resource_type, b.resource_id, { lessons });
          items.push({ key: `b:${b.id}`, at: b.created_at, text: `Bookmarked ${r.title}`, href: r.href ?? undefined });
        }
        for (const q of data.quizzes.slice(0, 5)) {
          const m = (q.metadata ?? {}) as { score?: number; total?: number };
          items.push({ key: `q:${q.id}`, at: q.created_at, text: `Quiz ${ws.quizzes[q.resource_id]?.title ?? q.resource_id}: ${m.score ?? "?"} of ${m.total ?? "?"}`, href: `/quizzes/${q.resource_id}/` });
        }
        for (const c of copies.slice(0, 8)) items.push({ key: `c:${c.copyId}`, at: c.updatedAt, text: `${c.status === "completed" ? "Submitted" : "Worked on"} ${c.name}`, href: ws.projects[c.projectId]?.href });
        return mergeActivity(items, 10);
      })()
    : [];
  const interests = (Array.isArray(profile?.areas_of_interest) ? (profile.areas_of_interest as string[]) : []).map((id) => INTERESTS.find((i) => i.id === id)?.label).filter(Boolean);

  return (
    <Container className="space-y-6 py-10" data-testid="dashboard">
      <WorkspaceNav current="overview" />
      <div className="flex flex-wrap items-center gap-4">
        <Avatar url={profile?.avatar_url} name={name} size={72} />
        <div className="min-w-0 flex-1">
          <h1 className="text-2xl font-bold tracking-tight">Welcome, {profile?.first_name || name}</h1>
          <p className="text-sm text-muted-foreground">
            @{profile?.username}
            {profile?.user_type ? ` · ${USER_TYPE_LABEL[profile.user_type]}` : ""}
            {level ? ` · ${level}` : ""} · Profile is {profile?.profile_visibility === "public" ? "public" : "private"}
          </p>
          {interests.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-1">
              {interests.map((i) => (
                <Badge key={i} variant="neutral" className="text-[11px]">
                  {i}
                </Badge>
              ))}
            </div>
          )}
        </div>
        <div className="flex gap-2">
          {profile?.profile_visibility === "public" && profile.username && (
            <ButtonLink href={`${ROUTES.profile}?u=${profile.username}`} variant="outline" size="sm">
              View public profile
            </ButtonLink>
          )}
          <ButtonLink href={ROUTES.settings} variant="outline" size="sm" data-testid="open-settings">
            Account settings
          </ButtonLink>
        </div>
      </div>
      {error && <Alert variant="warning">Some of your data couldn&apos;t be loaded. Refresh the page to try again.</Alert>}
      {!data ? (
        <p className="text-sm text-muted-foreground">Loading your work…</p>
      ) : (
        <div className="grid gap-6 lg:grid-cols-2">
          <div className="min-w-0 lg:col-span-2">
            <Section title="Recommended for you" testid="dash-recommendations" action={<Link href={ROUTES.settings} className="text-sm text-brand hover:underline">Change interests →</Link>}>
              <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {recs.map((r) => (
                  <li key={r.key} className="rounded-lg border border-border p-3 text-sm">
                    <Link href={r.href} className="font-medium text-brand hover:underline" data-testid="recommendation">
                      {r.title}
                    </Link>
                    <p className="mt-1 text-xs text-muted-foreground">{r.reason}</p>
                  </li>
                ))}
              </ul>
            </Section>
          </div>
          <Section title="Projects in progress" testid="dash-projects" action={<Link href={ROUTES.projects} className="text-sm text-brand hover:underline">My projects →</Link>}>
            {inProgress.length === 0 ? (
              <Empty>No projects in progress. <Link href="/projects/build/" className="text-brand hover:underline">Start one</Link>.</Empty>
            ) : (
              <ul className="divide-y divide-border">
                {inProgress.slice(0, 5).map((c) => (
                  <li key={c.copyId} className="flex items-center justify-between gap-2 py-2.5 text-sm">
                    <Link href={`${ws.projects[c.projectId]?.href ?? "/projects/build/"}?copy=${encodeURIComponent(c.copyId)}`} className="min-w-0 truncate font-medium text-brand hover:underline">{c.name}</Link>
                    <span className="shrink-0 text-xs text-muted-foreground">{c.steps.length} of {ws.projects[c.projectId]?.steps ?? "?"} steps</span>
                  </li>
                ))}
              </ul>
            )}
          </Section>

          <Section title="Completed projects" testid="dash-projects-done" action={<span className="text-sm text-muted-foreground" data-testid="dash-projects-done-count">{finished.length}</span>}>
            {finished.length === 0 ? (
              <Empty>Submit a finished project and it appears here.</Empty>
            ) : (
              <ul className="divide-y divide-border">
                {finished.slice(0, 5).map((c) => (
                  <li key={c.copyId} className="flex items-center justify-between gap-2 py-2.5 text-sm">
                    <Link href={`${ws.projects[c.projectId]?.href ?? "/projects/build/"}?copy=${encodeURIComponent(c.copyId)}`} className="min-w-0 truncate font-medium text-brand hover:underline">{c.name}</Link>
                    <span className="shrink-0 text-xs text-muted-foreground">{date(c.submittedAt ?? c.updatedAt)}</span>
                  </li>
                ))}
              </ul>
            )}
          </Section>

          <Section
            title="Saved explorations"
            testid="dash-explorations"
            action={
              <Link href={ROUTES.library} className="text-sm text-brand hover:underline" data-testid="dash-library-link">
                My chip library →
              </Link>
            }
          >
            {data.explorations.length === 0 ? (
              <Empty>
                Nothing saved yet. In the <Link href="/labs/inside-a-chip/" className="text-brand hover:underline">chip explorer</Link>, press Save to keep a view here.
              </Empty>
            ) : (
              <ul className="divide-y divide-border">
                {data.explorations.map((e) => {
                  const shared = data.shares.some((s) => s.exploration_id === e.id);
                  return (
                    <li key={e.id} className="flex flex-wrap items-center gap-2 py-2.5">
                      <Link href={savedHref(e.id)} className="min-w-0 flex-1 truncate font-medium text-brand hover:underline">
                        {e.title}
                      </Link>
                      <span className="text-xs text-muted-foreground">{date(e.updated_at)}</span>
                      <button type="button" className="text-xs font-medium text-brand hover:underline" onClick={() => void share(e.id)} data-testid="share-exploration">
                        {copied === e.id ? "Link copied" : shared ? "Copy link" : "Share"}
                      </button>
                      {shared && (
                        <button type="button" className="text-xs text-muted-foreground hover:underline" onClick={() => void unshare(e.id)}>
                          Stop sharing
                        </button>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </Section>

          <Section title="Learning progress" testid="dash-progress" action={<Link href={ROUTES.learning} className="text-sm text-brand hover:underline">My learning →</Link>}>
            {data.progress.length === 0 ? (
              <Empty>Open a lesson and your progress appears here, on every device you sign in on.</Empty>
            ) : (
              <ul className="space-y-2.5">
                {data.progress.slice(0, 12).map((p) => {
                  const l = lessonFor(lessons, p.module_id, p.lesson_id);
                  const pct = p.status === "completed" ? 100 : p.completion_percentage;
                  return (
                    <li key={`${p.module_id}:${p.lesson_id}`} className="text-sm">
                      <div className="flex items-center justify-between gap-2">
                        <Link href={l.href} className="truncate font-medium text-brand hover:underline">
                          {l.title}
                        </Link>
                        <span className="shrink-0 text-xs text-muted-foreground">{p.status === "completed" ? "Completed" : `${pct}%`}</span>
                      </div>
                      <div className="mt-1 h-1.5 rounded-full bg-muted" aria-hidden="true">
                        <div className="h-1.5 rounded-full bg-brand" style={{ width: `${pct}%` }} />
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </Section>

          <Section title="Bookmarks" testid="dash-bookmarks" action={<Link href={ROUTES.bookmarks} className="text-sm text-brand hover:underline">All bookmarks →</Link>}>
            {data.bookmarks.length === 0 ? (
              <Empty>Bookmark a lesson with the ☆ Bookmark button at the top of the lesson.</Empty>
            ) : (
              <ul className="divide-y divide-border">
                {data.bookmarks.slice(0, 8).map((b) => {
                  const r = resolveBookmark(b.resource_type, b.resource_id, { lessons });
                  return (
                    <li key={b.id} className="flex items-center gap-2 py-2.5 text-sm">
                      {r.href ? (
                        <Link href={r.href} className="min-w-0 flex-1 truncate font-medium text-brand hover:underline">
                          {r.title}
                        </Link>
                      ) : (
                        <span className="min-w-0 flex-1 truncate text-muted-foreground">{r.title}</span>
                      )}
                      <button type="button" className="text-xs text-muted-foreground hover:underline" onClick={() => void removeBookmark(b.id)} aria-label={`Remove bookmark ${r.title}`}>
                        Remove
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </Section>

          <Section
            title="Notes"
            testid="dash-notes"
            action={
              <Link href={ROUTES.notes} className="text-sm text-brand hover:underline" data-testid="dash-notes-link">
                All my notes →
              </Link>
            }
          >
            {data.notes.length === 0 ? (
              <Empty>Write notes at the end of any lesson, or press Notes in the chip explorer. They are private to you.</Empty>
            ) : (
              <ul className="space-y-3">
                {data.notes.map((n) => {
                  const l = n.learning_module_id ? lessons[n.learning_module_id] : undefined;
                  return (
                    <li key={n.id} className="text-sm">
                      {l ? (
                        <Link href={`${l.href}#my-notes`} className="font-medium text-brand hover:underline">
                          {l.title}
                        </Link>
                      ) : (
                        <span className="font-medium">{n.title ?? "Note"}</span>
                      )}
                      <p className="line-clamp-2 text-muted-foreground">{n.content}</p>
                    </li>
                  );
                })}
              </ul>
            )}
          </Section>

          <Section title="Quiz scores" testid="dash-quizzes" action={<Link href={ROUTES.quizzes} className="text-sm text-brand hover:underline">{avgQuiz !== null ? `Average ${avgQuiz}% · ` : ""}My quizzes →</Link>}>
            {data.quizzes.length === 0 ? (
              <Empty>Take a quiz and your results are kept here.</Empty>
            ) : (
              <ul className="divide-y divide-border">
                {data.quizzes.map((q) => {
                  const m = (q.metadata ?? {}) as { score?: number; total?: number };
                  return (
                    <li key={q.id} className="flex items-center justify-between gap-2 py-2.5 text-sm">
                      <Link href={lessons[`quiz:${q.resource_id}`]?.href ?? `/quizzes/${q.resource_id}/`} className="truncate font-medium text-brand hover:underline">
                        {lessons[`quiz:${q.resource_id}`]?.title ?? q.resource_id.replace(/-/g, " ")}
                      </Link>
                      <span className="shrink-0 text-xs text-muted-foreground">
                        {m.score ?? "?"} of {m.total ?? "?"} · {date(q.created_at)}
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
          </Section>
          <div className="min-w-0 lg:col-span-2">
            <Section title="Recent activity" testid="dash-activity">
              {activity.length === 0 ? (
                <Empty>Your recent lessons, notes, saves and quizzes will be listed here.</Empty>
              ) : (
                <ul className="divide-y divide-border">
                  {activity.map((a) => (
                    <li key={a.key} className="flex items-center justify-between gap-2 py-2 text-sm" data-testid="activity-item">
                      {a.href ? <Link href={a.href} className="min-w-0 truncate text-brand hover:underline">{a.text}</Link> : <span className="min-w-0 truncate">{a.text}</span>}
                      <span className="shrink-0 text-xs text-muted-foreground">{date(a.at)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </Section>
          </div>
        </div>
      )}
      <p className="text-xs text-muted-foreground">Signed in as {user?.email}. Your email is never shown to anyone.</p>
    </Container>
  );
}
