/**
 * Loads the learning content from src/content/learn and resolves references
 * between lessons, labs, quizzes and the glossary. UI code reads content only
 * through these helpers.
 */
import { CATEGORY_FILE, EXTRAS_FILE, GLOSSARY_FILE, LESSON_FILES, QUIZ_FILES, REFERENCE_FILE } from "@/content/learn";
import { SEMI_LESSONS, getSemiLesson } from "@/lib/knowledge/semi-lessons";
import { MATERIAL_TOPICS } from "@/lib/knowledge/material-topics";
import { EQUIPMENT_TOPICS } from "@/lib/knowledge/equipment-topics";
import type { Activity, Category, CategoryId, GlossaryEntry, LessonExtras, LessonType, ModuleItem, Reference, StructuredLesson } from "./types";
import type { Quiz } from "./quiz";
import { FAB_MODULES } from "@/lib/labs/fabModules";

export const CATEGORIES = CATEGORY_FILE as Category[];
export const STRUCTURED_LESSONS = LESSON_FILES as StructuredLesson[];
export const QUIZZES = QUIZ_FILES as Quiz[];
export const GLOSSARY = (GLOSSARY_FILE as GlossaryEntry[]).slice().sort((a, b) => a.term.localeCompare(b.term));
export const REFERENCES = REFERENCE_FILE as Reference[];
const EXTRAS = EXTRAS_FILE as Record<string, LessonExtras>;

export const getCategory = (id: string) => CATEGORIES.find((c) => c.id === id);
export const getStructuredLesson = (slug: string) => STRUCTURED_LESSONS.find((l) => l.slug === slug);
/** Every quiz on /quizzes: the learning quizzes plus the module-end checks of the manufacturing lab lessons. */
export const ALL_QUIZZES: Quiz[] = [...QUIZZES, ...FAB_MODULES.map((m) => m.quiz)];
export const getQuiz = (id: string) => QUIZZES.find((q) => q.id === id);
export const getAnyQuiz = (id: string) => ALL_QUIZZES.find((q) => q.id === id);
export const getGlossaryEntry = (id: string) => GLOSSARY.find((g) => g.id === id);
export const getReference = (id: string) => REFERENCES.find((r) => r.id === id);
export const EXTRA_SLUGS = Object.keys(EXTRAS);
export const extrasFor = (semiSlug: string): LessonExtras => EXTRAS[semiSlug] ?? {};
export const quizHref = (id: string) => `/quizzes/${id}/`;
export const glossaryHref = (id?: string) => `/semiconductors/glossary/${id ? `#${id}` : ""}`;
export const categoryHref = (id: string) => `/semiconductors/learn/category/${id}/`;

export interface ResolvedLesson {
  ref: string;
  kind: "semi" | "learn" | "material" | "equipment";
  slug: string;
  title: string;
  summary: string;
  href: string;
  types: LessonType[];
}

function activityTypes(acts: Activity[]): LessonType[] {
  return acts.map((a) => a.kind);
}

function uniq<T>(xs: T[]): T[] {
  return [...new Set(xs)];
}

/** Resolve "semi:…", "learn:…", "material:…" or "equipment:…" to a lesson card. */
export function resolveLesson(ref: string): ResolvedLesson | undefined {
  const [kind, slug] = ref.split(":") as [ResolvedLesson["kind"], string];
  if (kind === "semi") {
    const l = getSemiLesson(slug);
    if (!l) return undefined;
    const x = extrasFor(slug);
    const types: LessonType[] = ["written"];
    if (l.visualKey) types.push("diagram");
    types.push(...activityTypes(x.activities ?? []));
    if (l.knowledgeCheck?.length) types.push("check");
    if (x.quiz) types.push("quiz");
    return { ref, kind, slug, title: l.title, summary: l.summary, href: `/semiconductors/learn/${slug}/`, types: uniq(types) };
  }
  if (kind === "learn") {
    const l = getStructuredLesson(slug);
    if (!l) return undefined;
    const types: LessonType[] = ["written"];
    for (const b of l.blocks) {
      if (b.type === "diagram") types.push("diagram");
      if (b.type === "activity") types.push(b.activity.kind);
      if (b.type === "check") types.push("check");
    }
    if (l.quiz) types.push("quiz");
    return { ref, kind, slug, title: l.title, summary: l.summary, href: `/semiconductors/learn/${slug}/`, types: uniq(types) };
  }
  if (kind === "material") {
    const t = MATERIAL_TOPICS.find((m) => m.slug === slug);
    if (!t) return undefined;
    return { ref, kind, slug, title: t.title, summary: t.summary, href: `/semiconductors/materials/${slug}/`, types: ["written"] };
  }
  if (kind === "equipment") {
    const t = EQUIPMENT_TOPICS.find((m) => m.slug === slug);
    if (!t) return undefined;
    return { ref, kind, slug, title: t.title, summary: t.summary, href: `/semiconductors/equipment/${slug}/`, types: ["written"] };
  }
  return undefined;
}

/** Every lesson ref in a category, in order (lessons can appear in more than one category). */
export function lessonRefsOf(c: Category): string[] {
  return c.paths.flatMap((p) => p.modules.flatMap((m) => m.items.filter((i): i is Extract<ModuleItem, { type: "lesson" }> => i.type === "lesson").map((i) => i.ref)));
}

/** The category that is a lesson's home: the declared one for structured lessons, else the first that lists it. */
export function homeCategory(ref: string): Category | undefined {
  const [kind, slug] = ref.split(":");
  if (kind === "learn") {
    const l = getStructuredLesson(slug);
    if (l) return getCategory(l.category);
  }
  return CATEGORIES.find((c) => lessonRefsOf(c).includes(ref));
}

/** Previous and next lesson within the home category (flattened across paths and modules). */
export function neighbours(ref: string): { prev?: ResolvedLesson; next?: ResolvedLesson; category?: Category } {
  const category = homeCategory(ref);
  if (!category) return {};
  const refs = lessonRefsOf(category);
  const i = refs.indexOf(ref);
  return { category, prev: i > 0 ? resolveLesson(refs[i - 1]) : undefined, next: i >= 0 && i < refs.length - 1 ? resolveLesson(refs[i + 1]) : undefined };
}

export function categoryCounts(c: Category) {
  let lessons = 0;
  let activities = 0;
  let quizzes = 0;
  for (const p of c.paths)
    for (const m of p.modules)
      for (const i of m.items) {
        if (i.type === "lesson") lessons++;
        if (i.type === "activity") activities++;
        if (i.type === "quiz") quizzes++;
      }
  return { lessons, activities, quizzes, modules: c.paths.reduce((a, p) => a + p.modules.length, 0) };
}

/** Glossary entries whose terms a lesson lists or which point at the lesson. */
export function glossaryFor(ref: string, keyTerms: string[] = []): GlossaryEntry[] {
  return GLOSSARY.filter((g) => keyTerms.includes(g.id) || g.lessons.includes(ref));
}

export const CATEGORY_IDS = CATEGORIES.map((c) => c.id) as CategoryId[];
export { SEMI_LESSONS };

/** Short citation, e.g. "Sze & Ng, Physics of Semiconductor Devices (Wiley, 2007)". */
export function citation(r: Reference): string {
  const pub = [r.publisher, r.year].filter(Boolean).join(", ");
  return `${r.author ? `${r.author}, ` : ""}${r.title}${r.edition ? `, ${r.edition}` : ""}${pub ? ` (${pub})` : ""}`;
}

/** Citations for the sources quiz questions use, by reference id (passed to client components). */
export function sourcesFor(questions: Quiz["questions"]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const q of questions) {
    const r = q.source ? getReference(q.source) : undefined;
    if (r) out[r.id] = citation(r);
  }
  return out;
}
