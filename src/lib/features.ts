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
 */

export const INSIGHTS_ENABLED = process.env.NEXT_PUBLIC_INSIGHTS_ENABLED === "true";
export const NEWSLETTER_ENABLED = process.env.NEXT_PUBLIC_NEWSLETTER_ENABLED === "true";

/**
 * The interactive 3D lab (/lab, built on the engine in src/three) is under
 * construction and off by default. Off = /lab routes render 404 and are left
 * out of the sitemap. Turn on with NEXT_PUBLIC_LAB_ENABLED=true at build time.
 */
export const LAB_ENABLED = process.env.NEXT_PUBLIC_LAB_ENABLED === "true";
const LAB_PREFIXES = ["/lab"];

/**
 * Accounts (Supabase Auth and saving to the database) are off until the project
 * is set up. On only when NEXT_PUBLIC_ACCOUNTS_ENABLED=true and the Supabase URL
 * and anon key are present (see docs/SUPABASE.md).
 */
export const ACCOUNTS_ENABLED =
  process.env.NEXT_PUBLIC_ACCOUNTS_ENABLED === "true" && !!process.env.NEXT_PUBLIC_SUPABASE_URL && !!process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

const INSIGHTS_PREFIXES = ["/insights", "/articles", "/blog", "/cms"];
// /unsubscribe stays live so anyone already subscribed can still opt out.
const NEWSLETTER_PREFIXES = ["/newsletter"];

function matches(href: string, prefixes: string[]): boolean {
  return prefixes.some(
    (p) => href === p || href.startsWith(p + "/") || href.startsWith(p + "?") || href.startsWith(p + "#"),
  );
}

/** True when `href` points at a section that is currently hidden. */
export function isHiddenHref(href: string | undefined | null): boolean {
  if (!href) return false;
  if (!INSIGHTS_ENABLED && matches(href, INSIGHTS_PREFIXES)) return true;
  if (!NEWSLETTER_ENABLED && matches(href, NEWSLETTER_PREFIXES)) return true;
  if (!LAB_ENABLED && matches(href, LAB_PREFIXES)) return true;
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
