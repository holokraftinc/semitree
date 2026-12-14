/**
 * The single list of URLs that Semitree wants in Google's index.
 *
 * Every entry is a public page that a logged-out visitor can read in full in
 * the static HTML. Entries are generated from the same content registries the
 * pages are built from (lessons, quizzes, tools, projects, labs, …), so a new
 * published lesson, quiz, tool or project lands in the sitemap automatically.
 *
 * Deliberately NOT listed (see SEO_EXCLUDED_ROUTES below and docs/SEO.md):
 * account, dashboard and profile pages, auth callbacks, alias routes whose
 * canonical is another URL, design previews, retired sections and anything
 * hidden by a feature flag. isHiddenHref() is applied last as a safety net.
 *
 * `sources` are the repo files a page is built from; their last git commit is
 * the page's lastmod (src/lib/seo-sitemap/lastmod.ts). Folders are fine.
 */
import { isHiddenHref, LAB_ENABLED } from "@/lib/features";
import { SEMI_LESSONS } from "@/lib/knowledge/semi-lessons";
import { CATEGORIES as LEARN_CATEGORIES, ALL_QUIZZES, STRUCTURED_LESSONS } from "@/lib/learn/curriculum";
import { SEMI_TOOLS } from "@/lib/data/semi-tools";
import { MFG_PROCESSES } from "@/lib/knowledge/manufacturing";
import { FAB_MODULES } from "@/lib/labs/fabModules";
import { SUPPLY_STAGES } from "@/lib/knowledge/supply-chain";
import { RESEARCH_TOPICS } from "@/lib/research/registry";
import { EQUIPMENT_TOPICS } from "@/lib/knowledge/equipment-topics";
import { MATERIAL_TOPICS } from "@/lib/knowledge/material-topics";
import { ARTICLES } from "@/lib/content/articles";
import { NEWSLETTER_ISSUES } from "@/lib/content/newsletter";
import { CMS_TYPES } from "@/lib/wordpress/config";
import { PROBLEMS } from "@/lib/opportunities/opportunities";
import { PROJECTS } from "@/lib/projects/projects";
import { BUILD_PROJECTS } from "@/lib/projects/build-projects";
import { canonicalPath } from "@/lib/seo";

export type SitemapRoute = {
  /** Site path; normalised to the trailing-slash canonical form. */
  path: string;
  /** Relative importance within the site (Google ignores it; other engines may not). */
  priority: number;
  /** Repo files/folders the page is built from (its lastmod comes from their git history). */
  sources: string[];
  /** A real content date (e.g. an article's updated date), used instead of git when present. */
  contentDate?: string;
};

const app = (route: string) => `src/app${route === "/" ? "" : route}`;
const LEARN = "src/content/learn";

/** A static page: its own route folder is its source. */
const page = (path: string, priority: number, extra: string[] = []): SitemapRoute => ({ path, priority, sources: [app(path), ...extra] });

function labRoutes(): SitemapRoute[] {
  if (!LAB_ENABLED) return [];
  return [
    page("/lab", 0.8, ["src/components/lab/catalog.ts"]),
    page("/lab/electronics", 0.6),
    page("/lab/packaging", 0.6, ["src/three/models/packaging"]),
    page("/labs/inside-a-chip", 0.8, ["src/app/lab/chip", "src/three/models/chip"]),
    page("/labs/transistor", 0.7, ["src/app/lab/electronics/Loaders.tsx", "src/three/models/transistor"]),
    page("/labs/transistor-simulator", 0.7),
    page("/labs/logic-gates", 0.7),
    page("/labs/circuit-builder", 0.7),
    page("/labs/cpu", 0.7),
    page("/labs/manufacturing", 0.8, ["src/lib/labs/fabModules.ts"]),
    page("/labs/manufacturing/wafer", 0.6, ["src/app/lab/manufacturing"]),
    page("/labs/manufacturing/process", 0.6, ["src/app/lab/manufacturing"]),
    page("/labs/manufacturing/cross-section", 0.6, ["src/app/lab/manufacturing"]),
    ...FAB_MODULES.map((m) => ({ path: `/labs/manufacturing/${m.id}`, priority: 0.6, sources: [app("/labs/manufacturing/[lesson]"), "src/lib/labs/fabModules.ts"] })),
  ];
}

export function sitemapRoutes(): SitemapRoute[] {
  const routes: SitemapRoute[] = [
    // Home and site-level pages.
    page("/", 1, ["src/components/home"]),
    page("/about", 0.6),
    page("/explore", 0.9),
    // Semiconductors: learning, concepts, topic hubs.
    page("/semiconductors/learn", 0.9, [`${LEARN}/categories.json`]),
    page("/semiconductors/learn/journey", 0.6),
    page("/semiconductors/glossary", 0.7, [`${LEARN}/glossary.json`]),
    page("/semiconductors/concepts", 0.8),
    page("/semiconductors/design", 0.8),
    page("/semiconductors/equipment", 0.8, ["src/lib/knowledge/equipment-topics.ts"]),
    page("/semiconductors/materials", 0.8, ["src/lib/knowledge/material-topics.ts"]),
    page("/semiconductors/ecosystem", 0.7),
    page("/semiconductors/packaging", 0.8),
    page("/semiconductors/testing", 0.8),
    page("/semiconductors/tools", 0.9, ["src/lib/data/semi-tools.ts"]),
    page("/manufacturing", 0.9, ["src/lib/knowledge/manufacturing.ts"]),
    page("/supply-chain", 0.9, ["src/lib/knowledge/supply-chain.ts"]),
    // Quizzes, projects, opportunities.
    page("/quizzes", 0.6, [`${LEARN}/quizzes`]),
    page("/semiconductors/learn/quiz", 0.5, [`${LEARN}/quizzes`]),
    page("/projects", 0.7, ["src/lib/projects/build-projects.ts"]),
    page("/projects/industry", 0.5, ["src/lib/projects/projects.ts"]),
    page("/opportunities", 0.7, ["src/lib/opportunities"]),
    page("/opportunities/careers", 0.6),
    page("/opportunities/student", 0.6, ["src/lib/opportunities/student.ts"]),
    page("/submit", 0.4),
    // Research and resources.
    page("/research", 0.7, ["src/lib/research/registry.ts"]),
    page("/research/topics", 0.7, ["src/lib/research/registry.ts"]),
    // Microfluidics (/tools, /concepts, /resources, /directory, /hub and its lessons) was
    // removed on 2026-12-13 and is intentionally absent; see SEO_EXCLUDED_ROUTES.
    page("/learn", 0.9, [`${LEARN}/categories.json`]),
    // Feature-flagged sections: dropped by isHiddenHref below while hidden.
    page("/insights", 0.7),
    ...CMS_TYPES.map((t) => ({ path: `/insights/${t.key}`, priority: 0.5, sources: [app("/insights/[type]")] })),
    page("/newsletter", 0.5),
    ...labRoutes(),

    // Generated from the content registries.
    ...SEMI_LESSONS.map((l) => ({
      path: `/semiconductors/learn/${l.slug}`,
      priority: 0.7,
      sources: [app("/semiconductors/learn/[slug]"), "src/lib/knowledge/semi-lessons.ts", `${LEARN}/lesson-extras.json`],
    })),
    ...STRUCTURED_LESSONS.map((l) => ({ path: `/semiconductors/learn/${l.slug}`, priority: 0.7, sources: [app("/semiconductors/learn/[slug]"), `${LEARN}/lessons/${l.slug}.json`] })),
    ...LEARN_CATEGORIES.map((c) => ({ path: `/semiconductors/learn/category/${c.id}`, priority: 0.7, sources: [app("/semiconductors/learn/category/[id]"), `${LEARN}/categories.json`] })),
    ...ALL_QUIZZES.map((q) => ({
      path: `/quizzes/${q.id}`,
      priority: 0.4,
      sources: [app("/quizzes/[id]"), q.id.startsWith("fab-") ? "src/lib/labs/fabModules.ts" : `${LEARN}/quizzes/${q.id}.json`],
    })),
    ...SEMI_TOOLS.map((t) => ({ path: `/semiconductors/tools/${t.slug}`, priority: 0.8, sources: [app(`/semiconductors/tools/${t.slug}`), "src/lib/data/semi-tools.ts"] })),
    ...MFG_PROCESSES.map((p) => ({ path: `/manufacturing/${p.slug}`, priority: 0.7, sources: [app("/manufacturing/[slug]"), "src/lib/knowledge/manufacturing.ts"] })),
    ...SUPPLY_STAGES.map((s) => ({
      path: `/supply-chain/${s.slug}`,
      priority: 0.7,
      sources: [app("/supply-chain/[slug]"), "src/lib/knowledge/supply-chain.ts", "src/lib/knowledge/supply-chain-detail.ts"],
    })),
    ...RESEARCH_TOPICS.map((t) => ({ path: `/research/topics/${t.slug}`, priority: 0.6, sources: [app("/research/topics/[slug]"), "src/lib/research/registry.ts"] })),
    ...EQUIPMENT_TOPICS.map((t) => ({ path: `/semiconductors/equipment/${t.slug}`, priority: 0.7, sources: [app("/semiconductors/equipment/[slug]"), "src/lib/knowledge/equipment-topics.ts"] })),
    ...MATERIAL_TOPICS.map((t) => ({ path: `/semiconductors/materials/${t.slug}`, priority: 0.7, sources: [app("/semiconductors/materials/[slug]"), "src/lib/knowledge/material-topics.ts"] })),
    ...ARTICLES.map((a) => ({ path: `/articles/${a.slug}`, priority: 0.7, sources: [app("/articles/[slug]")], contentDate: a.updatedDate ?? a.publishedDate })),
    ...NEWSLETTER_ISSUES.map((i) => ({ path: `/newsletter/${i.slug}`, priority: 0.5, sources: [app("/newsletter/[slug]")], contentDate: i.date })),
    ...PROBLEMS.map((p) => ({ path: `/opportunities/problems/${p.slug}`, priority: 0.6, sources: [app("/opportunities/problems/[slug]"), "src/lib/opportunities/opportunities.ts"] })),
    ...PROJECTS.map((p) => ({ path: `/projects/${p.slug}`, priority: 0.6, sources: [app("/projects/[slug]"), "src/lib/projects/projects.ts"] })),
    ...BUILD_PROJECTS.map((p) => ({ path: `/projects/build/${p.id}`, priority: 0.5, sources: [app("/projects/build/[id]"), "src/lib/projects/build-projects.ts"] })),
  ];

  // Normalise, drop hidden/retired sections, de-duplicate (first entry wins).
  const seen = new Set<string>();
  const out: SitemapRoute[] = [];
  for (const r of routes) {
    if (isHiddenHref(r.path)) continue;
    const path = canonicalPath(r.path);
    if (seen.has(path)) continue;
    seen.add(path);
    out.push({ ...r, path });
  }
  return out;
}

/**
 * Route folders under src/app that are intentionally kept out of the sitemap,
 * with the reason. src/lib/seo-sitemap/routes.test.ts fails when a page.tsx
 * exists that is neither generated by sitemapRoutes() nor listed here, so a
 * new page has to be classified before it ships.
 */
export const SEO_EXCLUDED_ROUTES: Record<string, string> = {
  "/account": "private: sign-in, sign-up, onboarding, settings, password reset (noindex)",
  "/account/callback": "private: auth callback (noindex)",
  "/account/forgot-password": "private (noindex)",
  "/account/onboarding": "private (noindex)",
  "/account/reset-password": "private (noindex)",
  "/account/settings": "private (noindex)",
  "/account/sign-in": "private (noindex)",
  "/account/sign-up": "private (noindex)",
  "/account/import": "private: import work saved in this browser (noindex)",
  "/chip-lab": "Chip Lab: public introduction for visitors, private workspace once signed in (noindex while in development)",
  "/chip-lab/licences": "Chip Lab third-party licences and source offers (noindex)",
  "/chip-lab/design": "private: a saved Chip Lab design (noindex)",
  "/chip-lab/shared": "unlisted: a Chip Lab design shared by link, token in the URL fragment (noindex, no referrer)",
  "/chip-lab/sign-in": "Chip Lab sign-in (noindex)",
  "/dashboard": "private: student workspace (noindex)",
  "/dashboard/bookmarks": "private (noindex)",
  "/dashboard/explorations": "private: saved explorations (noindex)",
  "/dashboard/learning": "private: learning progress (noindex)",
  "/dashboard/library": "private (noindex)",
  "/dashboard/notes": "private: personal notes (noindex)",
  "/dashboard/projects": "private: project submissions (noindex)",
  "/dashboard/quizzes": "private: quiz results (noindex)",
  "/profile": "user profiles (noindex)",
  "/unsubscribe": "newsletter opt-out utility (noindex)",
  "/tools": "removed Microfluidics hub; forwards to /semiconductors/tools/ (noindex)",
  "/tools/unit-converter": "removed Microfluidics tool; forwards to the semiconductor unit converter (noindex)",
  "/concepts": "removed Microfluidics glossary; forwards to /semiconductors/glossary/ (noindex)",
  "/lab/engine": "internal 3D engine sandbox (noindex)",
  "/labs": "forwards to /lab/ (noindex, canonical /lab/)",
  "/lab/chip": "alias of /labs/inside-a-chip/ (noindex, canonical there)",
  "/lab/electronics/transistors": "alias of /labs/transistor/",
  "/lab/electronics/switching": "alias of /labs/transistor-simulator/",
  "/lab/electronics/logic": "alias of /labs/logic-gates/",
  "/lab/electronics/circuits": "alias of /labs/circuit-builder/",
  "/lab/electronics/cpu": "alias of /labs/cpu/",
  "/lab/manufacturing": "alias of /labs/manufacturing/ (canonical there)",
  "/lab/manufacturing/wafer": "alias of /labs/manufacturing/wafer/",
  "/lab/manufacturing/process": "alias of /labs/manufacturing/process/",
  "/lab/manufacturing/cross-section": "alias of /labs/manufacturing/cross-section/",
  "/semiconductors/learn/quiz/[id]": "alias of /quizzes/<id>/ (canonical there)",
  "/blog": "Insights alias, hidden by flag",
  "/cms": "Insights alias, hidden by flag",
  "/cms/[type]": "Insights alias, hidden by flag",
  "/india": "retired 2026-12-08",
  "/india/states/[slug]": "retired",
  "/industry": "retired",
  "/industry/companies": "retired",
  "/industry/companies/[slug]": "retired",
  "/industry/map": "retired",
  "/industry/map/india": "retired",
  "/companies": "retired",
  "/suppliers": "retired",
  "/ecosystem": "retired",
  "/events": "retired",
  "/events/semicon-india-2026": "retired",
  "/semiconductors/testing/india": "retired",
};
