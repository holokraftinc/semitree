/**
 * The student workspace: bookmarks of every kind, quiz history, learning paths and the recent-activity feed.
 * Pure functions; the pages load the rows and pass them in.
 */
import { isHiddenHref } from "@/lib/features";
import type { Catalog } from "./recommend";

/* -------------------------------- bookmarks -------------------------------- */

export type BookmarkType = "lesson" | "lab" | "model_component" | "project" | "quiz" | "industry_resource";

export const BOOKMARK_KINDS: { type: BookmarkType; label: string; plural: string }[] = [
  { type: "lesson", label: "Lesson", plural: "Lessons" },
  { type: "lab", label: "Lab", plural: "Labs" },
  { type: "model_component", label: "Component", plural: "Components" },
  { type: "project", label: "Project", plural: "Projects" },
  { type: "quiz", label: "Quiz", plural: "Quizzes" },
  { type: "industry_resource", label: "Industry resource", plural: "Industry resources" },
];

const INDUSTRY_PREFIXES = ["/industry", "/supply-chain", "/india", "/companies", "/ecosystem", "/directory", "/suppliers", "/manufacturing", "/opportunities", "/research", "/resources", "/explore", "/events"];

export interface PageBookmark {
  type: BookmarkType;
  id: string;
  /** The label on the button, e.g. "lab". */
  noun: string;
}

/** What the page at `pathname` can be bookmarked as, if anything. Lessons have their own button. */
export function classifyPage(pathname: string): PageBookmark | null {
  const p = pathname.endsWith("/") ? pathname : `${pathname}/`;
  if (isHiddenHref(p)) return null; // a hidden section's URL is the 404 page
  const m = /^\/quizzes\/([a-z0-9-]{1,64})\/$/.exec(p);
  if (m) return { type: "quiz", id: m[1], noun: "quiz" };
  // Projects and 3D labs were removed on 2026-12-15: their pages no longer exist, so nothing new is
  // bookmarked as "project" or "lab". Old bookmarks of those kinds still resolve (to a title, no link).
  if (INDUSTRY_PREFIXES.some((x) => p === `${x}/` || p.startsWith(`${x}/`)) && p.length > 1) return { type: "industry_resource", id: p, noun: "page" };
  return null;
}

export interface ResolveContext {
  lessons: Record<string, { title: string; href: string }>;
  /** A way to name a part of a chip model (injected so this file stays pure). */
  component?: (modelId: string, componentId: string) => { title: string };
}

const humanize = (s: string) => s.replace(/[-_]/g, " ").replace(/^\w/, (c) => c.toUpperCase());

/** A bookmark's title and link. Unknown resources still resolve to something readable. */
export function resolveBookmark(type: string, id: string, ctx: ResolveContext): { title: string; href: string | null } {
  switch (type) {
    case "lesson": {
      const slug = id.split(":")[1] ?? id;
      const l = ctx.lessons[id] ?? ctx.lessons[`semi:${slug}`] ?? ctx.lessons[`learn:${slug}`];
      return l ? { title: l.title, href: l.href } : { title: humanize(slug), href: `/semiconductors/learn/${slug}/` };
    }
    case "quiz": {
      const l = ctx.lessons[`quiz:${id}`];
      return { title: l?.title ?? humanize(id), href: l?.href ?? `/quizzes/${id}/` };
    }
    // Removed sections (2026-12-15): the bookmark is kept, with a readable title and no link.
    case "project":
      return { title: humanize(id), href: null };
    case "lab": {
      const last = id.split("/").filter(Boolean).pop() ?? id;
      return { title: humanize(last), href: null };
    }
    case "model_component": {
      const [m, c] = id.split(":");
      if (m && c && ctx.component) return { title: ctx.component(m, c).title, href: null };
      return { title: humanize(c ?? id), href: null };
    }
    case "industry_resource": {
      const path = id.startsWith("/") ? id : null;
      const last = (path ?? id).split("/").filter(Boolean).pop() ?? id;
      // A page of a hidden section keeps its bookmark, without a link.
      return { title: humanize(last), href: isHiddenHref(path) ? null : path };
    }
    default:
      return { title: humanize(id), href: null };
  }
}

/* ------------------------------- quiz history ------------------------------- */

export interface QuizInfo {
  title: string;
  category: string;
  categoryTitle: string;
}

export interface QuizActivityRow {
  id: string;
  resource_id: string;
  metadata: unknown;
  created_at: string;
}

export interface AttemptView {
  id: string;
  quizId: string;
  title: string;
  category: string;
  score: number;
  total: number;
  accuracy: number;
  at: string;
  seconds: number | null;
  difficulty: string;
  correctIds: string[];
  wrongIds: string[];
}

interface Meta {
  score?: number;
  total?: number;
  finishedAt?: string;
  seconds?: number | null;
  difficulty?: string;
  answers?: Array<{ q: string; correct: boolean }>;
}

export function attemptsFromActivity(rows: QuizActivityRow[], quizzes: Record<string, QuizInfo>): AttemptView[] {
  return rows
    .map((r) => {
      const m = (r.metadata && typeof r.metadata === "object" ? r.metadata : {}) as Meta;
      const info = quizzes[r.resource_id];
      const score = typeof m.score === "number" ? m.score : 0;
      const total = typeof m.total === "number" && m.total > 0 ? m.total : 1;
      const answers = Array.isArray(m.answers) ? m.answers : [];
      return {
        id: r.id,
        quizId: r.resource_id,
        title: info?.title ?? humanize(r.resource_id),
        category: info?.category ?? "other",
        score,
        total,
        accuracy: Math.min(1, score / total),
        at: m.finishedAt ?? r.created_at,
        seconds: typeof m.seconds === "number" ? m.seconds : null,
        difficulty: m.difficulty ?? "medium",
        correctIds: answers.filter((a) => a.correct).map((a) => a.q),
        wrongIds: answers.filter((a) => !a.correct).map((a) => a.q),
      };
    })
    .sort((a, b) => b.at.localeCompare(a.at));
}

export interface TopicResult {
  category: string;
  title: string;
  correct: number;
  incorrect: number;
  accuracy: number;
  attempts: number;
}

/** Right and wrong answers per topic (a quiz's category), weakest first. */
export function topicResults(attempts: AttemptView[], quizzes: Record<string, QuizInfo>): TopicResult[] {
  const by = new Map<string, TopicResult>();
  for (const a of attempts) {
    let t = by.get(a.category);
    if (!t) by.set(a.category, (t = { category: a.category, title: Object.values(quizzes).find((q) => q.category === a.category)?.categoryTitle ?? humanize(a.category), correct: 0, incorrect: 0, accuracy: 0, attempts: 0 }));
    t.correct += a.correctIds.length || a.score;
    t.incorrect += a.wrongIds.length || a.total - a.score;
    t.attempts++;
  }
  for (const t of by.values()) t.accuracy = t.correct + t.incorrect ? t.correct / (t.correct + t.incorrect) : 0;
  return [...by.values()].sort((a, b) => a.accuracy - b.accuracy || a.title.localeCompare(b.title));
}

export const WEAK_TOPIC = 0.7;

/** Lessons to revisit: unfinished lessons in the topics scored under 70 %, weakest topic first. */
export function revisionLessons(topics: TopicResult[], catalog: Catalog, completed: Set<string>, max = 6): Array<{ slug: string; title: string; href: string; topic: string }> {
  const out: Array<{ slug: string; title: string; href: string; topic: string }> = [];
  for (const t of topics) {
    if (t.accuracy >= WEAK_TOPIC) continue;
    const c = catalog.find((x) => x.id === t.category);
    for (const l of c?.lessons ?? []) {
      if (out.length >= max) return out;
      if (!completed.has(l.slug) && !out.some((o) => o.slug === l.slug)) out.push({ ...l, topic: t.title });
    }
  }
  return out;
}

/* ------------------------------- learning paths ------------------------------ */

export interface PathProgress {
  id: string;
  title: string;
  total: number;
  done: number;
  started: number;
  pct: number;
  next?: { title: string; href: string };
}

/** Per category (learning path): lessons finished, started, and the next one to open. */
export function pathProgress(catalog: Catalog, completed: Set<string>, started: Set<string>): PathProgress[] {
  return catalog
    .filter((c) => c.lessons.length > 0)
    .map((c) => {
      const done = c.lessons.filter((l) => completed.has(l.slug)).length;
      const open = c.lessons.filter((l) => !completed.has(l.slug) && started.has(l.slug)).length;
      const next = c.lessons.find((l) => started.has(l.slug) && !completed.has(l.slug)) ?? c.lessons.find((l) => !completed.has(l.slug));
      return { id: c.id, title: c.title, total: c.lessons.length, done, started: open, pct: Math.round((done / c.lessons.length) * 100), next: next ? { title: next.title, href: next.href } : undefined };
    })
    .sort((a, b) => Number(b.done + b.started > 0) - Number(a.done + a.started > 0) || b.pct - a.pct || a.title.localeCompare(b.title));
}

/* ------------------------------ recent activity ------------------------------ */

export interface ActivityItem {
  key: string;
  at: string;
  text: string;
  href?: string;
}

/** Newest first, at most `max`. */
export function mergeActivity(items: ActivityItem[], max = 12): ActivityItem[] {
  return items
    .filter((i) => !Number.isNaN(Date.parse(i.at)))
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, max);
}
