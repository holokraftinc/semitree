import { SEMI_LESSONS } from "@/lib/knowledge/semi-lessons";
import { ALL_QUIZZES, CATEGORIES, STRUCTURED_LESSONS, lessonRefsOf, quizHref } from "@/lib/learn/curriculum";
import { BUILD_PROJECTS, projectHref } from "@/lib/projects/build-projects";
import type { Catalog } from "./recommend";
import type { QuizInfo } from "./workspace";

/** Title and link for every lesson ref (and `quiz:<id>`), built at build time for account pages (so the browser doesn't load the lessons). */
export function lessonIndex(): Record<string, { title: string; href: string }> {
  const out: Record<string, { title: string; href: string }> = {};
  for (const l of SEMI_LESSONS) out[`semi:${l.slug}`] = { title: l.title, href: `/semiconductors/learn/${l.slug}/` };
  for (const l of STRUCTURED_LESSONS) out[`learn:${l.slug}`] = { title: l.title, href: `/semiconductors/learn/${l.slug}/` };
  for (const q of ALL_QUIZZES) out[`quiz:${q.id}`] = { title: q.title, href: quizHref(q.id) };
  for (const p of BUILD_PROJECTS) out[`project:${p.id}`] = { title: p.title, href: projectHref(p.id) };
  return out;
}

/** Categories with their lessons in order, for the dashboard's recommendations (built at build time). */
export function recommendationCatalog(): Catalog {
  const idx = lessonIndex();
  return CATEGORIES.map((c) => {
    const seen = new Set<string>();
    const lessons: Catalog[number]["lessons"] = [];
    for (const ref of lessonRefsOf(c)) {
      const l = idx[ref];
      const slug = ref.slice(ref.indexOf(":") + 1);
      if (!l || seen.has(slug)) continue;
      seen.add(slug);
      lessons.push({ slug, title: l.title, href: l.href });
    }
    return { id: c.id, title: c.title, lessons };
  });
}

/** Quiz title and topic (learning category) by quiz id, for the quiz history. */
export function quizInfo(): Record<string, QuizInfo> {
  const title = (id: string) => CATEGORIES.find((c) => c.id === id)?.title ?? id;
  return Object.fromEntries(ALL_QUIZZES.map((q) => [q.id, { title: q.title, category: q.category, categoryTitle: title(q.category) }]));
}

/** Projects by id, for the My projects page (title, level, step count). */
export function projectInfo(): Record<string, { title: string; level: string; steps: number; href: string; category: string }> {
  return Object.fromEntries(BUILD_PROJECTS.map((p) => [p.id, { title: p.title, level: p.level, steps: p.steps.length, href: projectHref(p.id), category: p.category }]));
}

/** Everything the workspace pages need, built at build time so the browser doesn't load the course content. */
export function workspaceData() {
  return { lessons: lessonIndex(), catalog: recommendationCatalog(), quizzes: quizInfo(), projects: projectInfo() };
}
export type WorkspaceData = ReturnType<typeof workspaceData>;
