/**
 * The single list of URLs that Semitree wants in Google's index.
 *
 * Every entry is a public page that a logged-out visitor can read in full in
 * the static HTML. Entries are generated from the same content registries the
 * pages are built from (lessons, quizzes, tools, …), so a new published
 * lesson, quiz or tool lands in the sitemap automatically.
 *
 * Deliberately NOT listed (see SEO_EXCLUDED_ROUTES below and docs/SEO.md):
 * account, dashboard and profile pages, auth callbacks, alias routes whose
 * canonical is another URL, design previews, retired sections and anything
 * hidden by a feature flag. isHiddenHref() is applied last as a safety net.
 *
 * `sources` are the repo files a page is built from; their last git commit is
 * the page's lastmod (src/lib/seo-sitemap/lastmod.ts). Folders are fine.
 */
import { isHiddenHref } from "@/lib/features";
import { SEMI_LESSONS } from "@/lib/knowledge/semi-lessons";
import { CATEGORIES as LEARN_CATEGORIES, ALL_QUIZZES, STRUCTURED_LESSONS } from "@/lib/learn/curriculum";
import { SEMI_TOOLS } from "@/lib/data/semi-tools";
import { MFG_PROCESSES } from "@/lib/knowledge/manufacturing";
import { SUPPLY_STAGES } from "@/lib/knowledge/supply-chain";
import { RESEARCH_TOPICS } from "@/lib/research/registry";
import { EQUIPMENT_TOPICS } from "@/lib/knowledge/equipment-topics";
import { MATERIAL_TOPICS } from "@/lib/knowledge/material-topics";
import { ARTICLES } from "@/lib/content/articles";
import { NEWSLETTER_ISSUES } from "@/lib/content/newsletter";
import { CMS_TYPES } from "@/lib/wordpress/config";
import { PROBLEMS } from "@/lib/opportunities/opportunities";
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
    // Chip Lab: only the public introduction. Its workspace, designs, shared links and sign-in are in SEO_EXCLUDED_ROUTES.
    page("/chip-lab", 0.9, ["src/components/chip-lab/ChipLabIntro.tsx"]),
    page("/semiconductors/tools", 0.9, ["src/lib/data/semi-tools.ts"]),
    page("/manufacturing", 0.9, ["src/lib/knowledge/manufacturing.ts"]),
    page("/supply-chain", 0.9, ["src/lib/knowledge/supply-chain.ts"]),
    // Quizzes and opportunities. The 3D Labs (/lab, /labs) and Projects (/projects) sections were
    // removed on 2026-12-15 and are intentionally absent; see SEO_EXCLUDED_ROUTES.
    page("/quizzes", 0.6, [`${LEARN}/quizzes`]),
    page("/semiconductors/learn/quiz", 0.5, [`${LEARN}/quizzes`]),
    // Opportunities: dropped by isHiddenHref below while hidden (docs/OPPORTUNITIES_HIDDEN.md).
    page("/opportunities", 0.7, ["src/lib/opportunities"]),
    page("/opportunities/careers", 0.6),
    page("/opportunities/student", 0.6, ["src/lib/opportunities/student.ts"]),
    page("/submit", 0.4),
    page("/privacy", 0.3, ["src/app/privacy/page.tsx"]),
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
  "/chip-lab/licences": "Third-Party Notices: licences and source offers (noindex)",
  "/chip-lab/design": "private: a saved Chip Lab design (noindex)",
  "/chip-lab/project": "private: a Chip Lab project workspace, specs, files, results and reports (noindex)",
  "/chip-lab/shared": "unlisted: a Chip Lab design shared by link, token in the URL fragment (noindex, no referrer)",
  "/chip-lab/sign-in": "Chip Lab sign-in (noindex)",
  "/college": "private: a person's colleges (noindex); the whole section is 404 until the academic platform is switched on",
  "/college/register": "sign-in required: registering a college (noindex)",
  "/college/application": "private: status of a registration (noindex)",
  "/college/invitation": "private: an invitation link, token in the URL fragment (noindex)",
  "/college/manage": "private: college administration (noindex)",
  "/college/review": "private: Semitree's approval page (noindex)",
  "/college/courses": "private: a person's courses (noindex)",
  "/college/courses/new": "private: adding a course (noindex)",
  "/college/course": "private: one course, for its teachers and students (noindex)",
  "/college/assignment": "private: one assignment, for its students and teachers (noindex)",
  "/college/assignment/edit": "private: writing an assignment (noindex)",
  "/college/exam": "private: one examination, for its students and teachers (noindex)",
  "/college/exam/edit": "private: building an examination (noindex)",
  "/college/quiz": "private: one course quiz, for its students and teachers (noindex)",
  "/college/quiz/edit": "private: building a quiz (noindex)",
  "/college/question": "private: one question of a teachers' bank (noindex)",
  "/college/performance": "private: a student's own marks (noindex)",
  "/college/join": "private: joining a course with a code (noindex)",
  "/dashboard": "private: student workspace (noindex)",
  "/dashboard/bookmarks": "private (noindex)",
  "/dashboard/learning": "private: learning progress (noindex)",
  "/dashboard/notes": "private: personal notes (noindex)",
  "/dashboard/quizzes": "private: quiz results (noindex)",
  "/dashboard/quizzes/attempt": "private: one quiz result (noindex)",
  "/profile": "user profiles (noindex)",
  "/unsubscribe": "newsletter opt-out utility (noindex)",
  "/tools": "removed Microfluidics hub; forwards to /semiconductors/tools/ (noindex)",
  "/tools/unit-converter": "removed Microfluidics tool; forwards to the semiconductor unit converter (noindex)",
  "/concepts": "removed Microfluidics glossary; forwards to /semiconductors/glossary/ (noindex)",
  "/labs/manufacturing": "removed 3D Labs (2026-12-15); forwards to /manufacturing/ (noindex)",
  "/labs/manufacturing/process": "removed 3D Labs; forwards to /manufacturing/ (noindex)",
  "/labs/manufacturing/[lesson]": "removed 3D Labs lessons; each forwards to its /manufacturing/<step>/ (noindex)",
  "/lab/manufacturing": "removed 3D Labs; forwards to /manufacturing/ (noindex)",
  "/lab/manufacturing/process": "removed 3D Labs; forwards to /manufacturing/ (noindex)",
  "/lab/packaging": "removed 3D Labs; forwards to /semiconductors/packaging/ (noindex)",
  "/projects/industry": "removed Projects (2026-12-15); forwards to /opportunities/ (noindex), 404 while Opportunities is hidden",
  "/projects/supply-chain-explorer": "removed Projects; forwards to /supply-chain/ (noindex)",
  "/projects/manufacturing-tracker": "removed Projects; forwards to /manufacturing/ (noindex)",
  "/semiconductors/learn/quiz/[id]": "old address of /quizzes/<id>/; forwards there since quizzes need an account (noindex, canonical there)",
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
