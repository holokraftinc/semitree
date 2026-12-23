/**
 * Personalised learning recommendations for the dashboard. Pure: it takes the profile's interests, goals and
 * level, the lessons already finished, and a catalogue of categories built at build time (see
 * recommendationCatalog in lessonIndex.ts). No data leaves the browser.
 */
import { OPPORTUNITIES_ENABLED } from "@/lib/features";

export interface CatalogLesson {
  slug: string;
  title: string;
  href: string;
}
export interface CatalogCategory {
  id: string;
  title: string;
  lessons: CatalogLesson[];
}
export type Catalog = CatalogCategory[];

export interface Recommendation {
  key: string;
  title: string;
  href: string;
  reason: string;
}

/** Interest id → learning categories (ids from src/content/learn/categories.json). */
const INTEREST_CATEGORY: Record<string, string[]> = {
  fundamentals: ["fundamentals"],
  electronics: ["fundamentals", "transistors"],
  vlsi: ["vlsi-design"],
  "rtl-verilog": ["vlsi-design"],
  "chip-architecture": ["chip-architecture"],
  manufacturing: ["manufacturing"],
  transistors: ["transistors"],
  packaging: ["packaging"],
  testing: ["testing"],
  materials: ["materials"],
  "supply-chain": ["supply-chain"],
  // earlier choices
  "chip-design": ["vlsi-design", "chip-architecture"],
  "ai-chips": ["ai-chips"],
};

/** Goal id → categories, and fixed pages worth showing for that goal. */
const GOAL_CATEGORY: Record<string, string[]> = {
  "semiconductor-basics": ["fundamentals"],
  "vlsi-career": ["vlsi-design"],
  "learn-chip-design": ["vlsi-design", "chip-architecture"],
  "understand-manufacturing": ["manufacturing"],
  "india-careers": ["india"],
  "how-chips-work": ["fundamentals"],
  "learn-manufacturing": ["manufacturing"],
  "transistor-technology": ["transistors"],
  "learn-vlsi": ["vlsi-design"],
  "explore-packaging": ["packaging"],
  "enter-industry": ["india", "supply-chain"],
  "professional-knowledge": ["chip-architecture"],
  research: ["materials"],
};
const GOAL_PAGE: Record<string, { title: string; href: string; reason: string }> = {
  // The Projects and 3D Labs sections were removed on 2026-12-15; these goals now point at pages that remain.
  "build-projects": { title: "Calculators and tools", href: "/semiconductors/tools/", reason: "Work through real numbers for practical problems" },
  "interview-prep": { title: "Practice quizzes", href: "/quizzes/", reason: "You are preparing for interviews" },
  // The careers page is part of Opportunities; while that is hidden (docs/OPPORTUNITIES_HIDDEN.md) the India careers lesson stands in.
  "india-careers": OPPORTUNITIES_ENABLED
    ? { title: "Semiconductor careers in India", href: "/opportunities/careers/", reason: "You want to explore careers in India" }
    : { title: "Equipment, skills and careers in India", href: "/semiconductors/learn/india-equipment-and-skills/", reason: "You want to explore careers in India" },
  "vlsi-career": { title: "How a chip is designed", href: "/semiconductors/design/", reason: "The design flow is the core of VLSI careers" },
};

const BEGINNER_START: Recommendation = { key: "start", title: "How chips are made", href: "/semiconductors/learn/journey/", reason: "A good first look at how a chip is built" };

export function recommend(input: {
  interests: string[];
  goals: string[];
  level?: string | null;
  /** school, diploma or college (students only). */
  stage?: string | null;
  /** Categories whose quiz accuracy is under 70 %: their lessons are suggested for revision first. */
  weakCategories?: string[];
  /** Lesson slugs the learner has finished. */
  completed: Set<string>;
  /** Lesson slugs the learner has started. */
  started: Set<string>;
  catalog: Catalog;
  max?: number;
}): Recommendation[] {
  const max = input.max ?? 6;
  const out: Recommendation[] = [];
  const seen = new Set<string>();
  const add = (r: Recommendation) => {
    if (!seen.has(r.href) && out.length < max) {
      seen.add(r.href);
      out.push(r);
    }
  };
  const byId = new Map(input.catalog.map((c) => [c.id, c]));

  // 1. Pick up where they left off: a started lesson that is not finished.
  for (const c of input.catalog) {
    const l = c.lessons.find((x) => input.started.has(x.slug) && !input.completed.has(x.slug));
    if (l && (categoriesWanted(input).includes(c.id) || out.length === 0)) add({ key: `resume:${l.slug}`, title: l.title, href: l.href, reason: "Continue where you left off" });
  }

  // 1b. Revise topics the quizzes showed to be weak.
  for (const id of input.weakCategories ?? []) {
    const c = byId.get(id);
    const l = c?.lessons.find((x) => !input.completed.has(x.slug));
    if (c && l) add({ key: `revise:${id}`, title: l.title, href: l.href, reason: `Revise ${c.title}: your quiz scores there are under 70%` });
  }

  // 1c. A school student starts with the basics whatever else they chose.
  if (input.stage === "school") {
    const f = byId.get("fundamentals")?.lessons.find((x) => !input.completed.has(x.slug));
    if (f) add({ key: "school:fundamentals", title: f.title, href: f.href, reason: "A good place to start before the advanced topics" });
  }

  // 2. The next unfinished lesson in each category they asked about, interests first, then goals.
  const wanted = categoriesWanted(input);
  for (const id of wanted) {
    const c = byId.get(id);
    if (!c) continue;
    const l = c.lessons.find((x) => !input.completed.has(x.slug));
    if (!l) continue;
    const viaInterest = input.interests.some((i) => INTEREST_CATEGORY[i]?.includes(id));
    add({ key: `next:${id}`, title: l.title, href: l.href, reason: viaInterest ? `Because you chose ${c.title}` : `For your goal: ${c.title}` });
  }

  // 3. Pages that match a goal.
  for (const g of input.goals) {
    const p = GOAL_PAGE[g];
    if (p) add({ key: `goal:${g}`, ...p });
  }

  // 4. Nothing chosen yet, or everything done: a sensible start.
  if (out.length === 0) {
    add(BEGINNER_START);
    const f = byId.get("fundamentals")?.lessons.find((x) => !input.completed.has(x.slug));
    if (f) add({ key: "next:fundamentals", title: f.title, href: f.href, reason: "Semiconductor basics are where most people begin" });
    add({ key: "quizzes", title: "Try a quiz", href: "/quizzes/", reason: "See what you already know" });
  }
  return out;
}

function categoriesWanted(i: { interests: string[]; goals: string[] }): string[] {
  const ids: string[] = [];
  for (const x of i.interests) for (const c of INTEREST_CATEGORY[x] ?? []) if (!ids.includes(c)) ids.push(c);
  for (const x of i.goals) for (const c of GOAL_CATEGORY[x] ?? []) if (!ids.includes(c)) ids.push(c);
  return ids;
}
