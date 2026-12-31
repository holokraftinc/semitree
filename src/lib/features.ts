/**
 * Site feature flags (build-time, so they work with the static export).
 *
 * Insights (articles, news, explainers, research, analysis) and the newsletter
 * are temporarily hidden. Nothing is deleted: the routes, components, content
 * and CMS integration all stay in the codebase. Hidden means:
 *   - nav, footer, homepage and in-page links to them are dropped,
 *   - their routes render the 404 page,
 *   - they are left out of the sitemap and the search index.
 *
 * To bring them back, set the env var(s) to "true" at build time (for the live
 * site, add them to the build step in .github/workflows/deploy.yml):
 *   NEXT_PUBLIC_INSIGHTS_ENABLED=true
 *   NEXT_PUBLIC_NEWSLETTER_ENABLED=true
 *
 * Opportunities (/opportunities, careers, student opportunities, problems) is
 * hidden the same way since 2026-12-23, temporarily. Its pages are also taken
 * out of the build, so old URLs answer with a real 404 (scripts/prune-hidden-pages.mjs).
 * To bring it back: NEXT_PUBLIC_OPPORTUNITIES_ENABLED=true. See docs/OPPORTUNITIES_HIDDEN.md.
 */

export const INSIGHTS_ENABLED = process.env.NEXT_PUBLIC_INSIGHTS_ENABLED === "true";
export const NEWSLETTER_ENABLED = process.env.NEXT_PUBLIC_NEWSLETTER_ENABLED === "true";
export const OPPORTUNITIES_ENABLED = process.env.NEXT_PUBLIC_OPPORTUNITIES_ENABLED === "true";

/**
 * Accounts (Supabase Auth and saving to the database) are off until the project
 * is set up. On only when NEXT_PUBLIC_ACCOUNTS_ENABLED=true and the Supabase URL
 * and anon key are present (see docs/SUPABASE.md).
 */
export const ACCOUNTS_ENABLED =
  process.env.NEXT_PUBLIC_ACCOUNTS_ENABLED === "true" && !!process.env.NEXT_PUBLIC_SUPABASE_URL && !!process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

/**
 * Chip Lab (/chip-lab, Phase 1 of the Chip Lab brief, 2026-12-13): the RTL design workspace (editor, compiler,
 * simulator, synthesis, saved designs). It always needs a signed-in account; the rest of the site stays public.
 * Off by default: /chip-lab renders 404 until NEXT_PUBLIC_CHIP_LAB_ENABLED=true and accounts are on.
 * Access is enforced by the database (migration 14, Row Level Security), not by these flags.
 */
export const CHIP_LAB_ENABLED = process.env.NEXT_PUBLIC_CHIP_LAB_ENABLED === "true" && ACCOUNTS_ENABLED;

/**
 * Chip Lab source control (Phase 4 of the design and verification environment, 2026-12-20): linking a design to a
 * GitHub repository. It needs the chip-lab-git Edge Function and a GitHub App (docs/CHIP_LAB_GIT.md), so it is off
 * until NEXT_PUBLIC_CHIP_LAB_GIT_ENABLED=true. Off, the Source control button is not shown; nothing else changes.
 */
export const CHIP_LAB_GIT_ENABLED = process.env.NEXT_PUBLIC_CHIP_LAB_GIT_ENABLED === "true" && CHIP_LAB_ENABLED;

/**
 * The academic platform for colleges (/college, 2026-12-31): registering a college, its administration and invitations.
 * Off by default: the pages are 404 and left out of the build until NEXT_PUBLIC_ACADEMIC_ENABLED=true, accounts are on
 * and migrations 26 to 29 are applied (docs/COLLEGE_ONBOARDING.md). The database decides who may do what, not this flag.
 */
export const ACADEMIC_ENABLED = process.env.NEXT_PUBLIC_ACADEMIC_ENABLED === "true" && ACCOUNTS_ENABLED;

/**
 * Sign-in methods offered on the Chip Lab sign-in page (see src/lib/auth/provider.ts).
 * Email codes are on unless NEXT_PUBLIC_EMAIL_CODE_SIGNIN=false. Phone codes stay off until an SMS provider is
 * configured in Supabase and NEXT_PUBLIC_PHONE_OTP_ENABLED=true is set.
 */
export const EMAIL_CODE_SIGNIN_ENABLED = process.env.NEXT_PUBLIC_EMAIL_CODE_SIGNIN !== "false";
export const PHONE_OTP_ENABLED = process.env.NEXT_PUBLIC_PHONE_OTP_ENABLED === "true";

const CHIP_LAB_PREFIXES = ["/chip-lab"];
const ACADEMIC_PREFIXES = ["/college"];

const INSIGHTS_PREFIXES = ["/insights", "/articles", "/blog", "/cms"];
// /unsubscribe stays live so anyone already subscribed can still opt out.
const NEWSLETTER_PREFIXES = ["/newsletter"];
const OPPORTUNITIES_PREFIXES = ["/opportunities"];

function matches(href: string, prefixes: string[]): boolean {
  return prefixes.some(
    (p) => href === p || href.startsWith(p + "/") || href.startsWith(p + "?") || href.startsWith(p + "#"),
  );
}

/**
 * Retired sections (2026-12-08): "Explore India" and "Industry" are no longer
 * part of the website. Their old URLs (listed here) render a redirect to the
 * homepage, are left out of the sitemap and search index, and every link that
 * goes through visibleLink/isHiddenHref is dropped. Unlike the flags above this
 * is not a toggle: the pages were removed. The data behind them (src/lib/india,
 * src/lib/industry, src/lib/events) stays because Opportunities, Projects, the
 * labs and the admin/database layer still use it.
 */
export const RETIRED_PREFIXES = [
  "/india",
  "/industry",
  "/companies",
  "/suppliers",
  "/ecosystem",
  "/events",
  "/semiconductors/testing/india",
];

/**
 * Microfluidics was removed from Semitree on 2026-12-13 (see
 * docs/MICROFLUIDICS_REMOVAL.md): its curriculum, lessons, concepts glossary,
 * calculators, resources, directory and hub. The pages were deleted, so these
 * URLs return the 404 page, except /tools, /tools/unit-converter and /concepts,
 * which forward to their semiconductor replacements (components/layout/MovedPage).
 * Listing them here keeps any remaining link (CMS content, saved history, old
 * learning-progress rows) out of the UI, the sitemap and the search index.
 * /learn itself is the semiconductor Learn hub and stays.
 */
export const MICROFLUIDICS_REMOVED_PREFIXES = [
  "/learn/microfluidics",
  "/concepts",
  "/tools",
  "/resources",
  "/directory",
  "/hub",
  "/files",
];

/** Slugs of the removed Microfluidics lessons, which lived at /learn/<slug>. */
export const MICROFLUIDICS_REMOVED_LESSONS = [
  "what-is-microfluidics",
  "why-microscale-is-different",
  "major-applications",
  "laminar-flow",
  "reynolds-number",
  "flow-pressure-resistance",
  "surface-tension-wetting-capillarity",
  "diffusion",
  "dimensionless-numbers",
  "pdms-soft-lithography",
];

/** True when `href` points at a removed Microfluidics page. */
export function isMicrofluidicsHref(href: string | undefined | null): boolean {
  if (!href) return false;
  if (matches(href, MICROFLUIDICS_REMOVED_PREFIXES)) return true;
  return matches(href, MICROFLUIDICS_REMOVED_LESSONS.map((s) => `/learn/${s}`));
}

/**
 * The 3D Labs and Projects sections were removed from Semitree on 2026-12-15
 * (see docs/LABS_AND_PROJECTS_REMOVAL.md). This replaces the old
 * NEXT_PUBLIC_LAB_ENABLED switch: there is no flag to turn them back on. The
 * pages were deleted, so these URLs return the 404 page, except a few that
 * forward to a genuine replacement (components/layout/MovedPage):
 * /labs/manufacturing and /lab/manufacturing (and their /process pages) to
 * /manufacturing, /lab/packaging to /semiconductors/packaging,
 * /projects/supply-chain-explorer to /supply-chain,
 * /projects/manufacturing-tracker to /manufacturing and /projects/industry to
 * /opportunities (404 while Opportunities is hidden). Listing them here keeps any remaining link (lesson content,
 * CMS posts, saved bookmarks and history) out of the UI, the sitemap and the
 * search index. /chip-lab is a different prefix and is not affected.
 */
export const LABS_AND_PROJECTS_REMOVED_PREFIXES = [
  "/lab",
  "/labs",
  "/projects",
  "/dashboard/projects",
  "/dashboard/explorations",
  "/dashboard/library",
];

/** True when `href` points at a page of the removed 3D Labs or Projects sections. */
export function isLabsOrProjectsHref(href: string | undefined | null): boolean {
  return !!href && matches(href, LABS_AND_PROJECTS_REMOVED_PREFIXES);
}

/** True when `href` points at a retired section (see RETIRED_PREFIXES). */
export function isRetiredHref(href: string | undefined | null): boolean {
  return !!href && matches(href, RETIRED_PREFIXES);
}

/** True when `href` points at a section that is currently hidden or retired. */
export function isHiddenHref(href: string | undefined | null): boolean {
  if (!href) return false;
  if (isRetiredHref(href)) return true;
  if (isMicrofluidicsHref(href)) return true;
  if (isLabsOrProjectsHref(href)) return true;
  if (!INSIGHTS_ENABLED && matches(href, INSIGHTS_PREFIXES)) return true;
  if (!NEWSLETTER_ENABLED && matches(href, NEWSLETTER_PREFIXES)) return true;
  if (!OPPORTUNITIES_ENABLED && matches(href, OPPORTUNITIES_PREFIXES)) return true;
  if (!CHIP_LAB_ENABLED && matches(href, CHIP_LAB_PREFIXES)) return true;
  if (!ACADEMIC_ENABLED && matches(href, ACADEMIC_PREFIXES)) return true;
  return false;
}

/** Array filter helper: keeps items whose `href` is not hidden. */
export function visibleLink<T extends { href?: string | null }>(item: T): boolean {
  return !isHiddenHref(item.href);
}

/**
 * Placeholder param for dynamic routes whose list is empty while hidden:
 * `output: "export"` refuses an empty generateStaticParams, so we emit one
 * placeholder page that renders the 404.
 */
export const HIDDEN_PARAM = "_hidden";
