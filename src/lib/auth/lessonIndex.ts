import { SEMI_LESSONS } from "@/lib/knowledge/semi-lessons";
import { CATEGORIES, QUIZZES, STRUCTURED_LESSONS, lessonRefsOf, quizHref } from "@/lib/learn/curriculum";
import type { Catalog } from "./recommend";

/** Title and link for every lesson ref (and `quiz:<id>`), built at build time for account pages (so the browser doesn't load the lessons). */
export function lessonIndex(): Record<string, { title: string; href: string }> {
  const out: Record<string, { title: string; href: string }> = {};
  for (const l of SEMI_LESSONS) out[`semi:${l.slug}`] = { title: l.title, href: `/semiconductors/learn/${l.slug}/` };
  for (const l of STRUCTURED_LESSONS) out[`learn:${l.slug}`] = { title: l.title, href: `/semiconductors/learn/${l.slug}/` };
  for (const q of QUIZZES) out[`quiz:${q.id}`] = { title: q.title, href: quizHref(q.id) };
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
