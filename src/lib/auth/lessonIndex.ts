import { SEMI_LESSONS } from "@/lib/knowledge/semi-lessons";
import { QUIZZES, STRUCTURED_LESSONS, quizHref } from "@/lib/learn/curriculum";

/** Title and link for every lesson ref (and `quiz:<id>`), built at build time for account pages (so the browser doesn't load the lessons). */
export function lessonIndex(): Record<string, { title: string; href: string }> {
  const out: Record<string, { title: string; href: string }> = {};
  for (const l of SEMI_LESSONS) out[`semi:${l.slug}`] = { title: l.title, href: `/semiconductors/learn/${l.slug}/` };
  for (const l of STRUCTURED_LESSONS) out[`learn:${l.slug}`] = { title: l.title, href: `/semiconductors/learn/${l.slug}/` };
  for (const q of QUIZZES) out[`quiz:${q.id}`] = { title: q.title, href: quizHref(q.id) };
  return out;
}
