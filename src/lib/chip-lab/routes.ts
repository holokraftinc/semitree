/**
 * Who may open each Chip Lab page. The single list the route-protection tests check against (routes.test.ts checks
 * that every page under src/app/chip-lab is classified here; scripts/e2e/chip-lab-auth.e2e.cjs checks the behaviour
 * in a browser).
 *
 *  - "signed-in": the page renders only inside ChipLabAuthGuard. A visitor is sent to the Chip Lab sign-in page with
 *    ?next= set to the page they asked for, and comes back to it after signing in.
 *  - "intro": visitors see the public overview with its sign-in buttons (to sign-in, then back here); signed-in
 *    users get the workspace, through the same guard. The only Chip Lab page for search engines.
 *  - "share-link": a read-only design shared by link. The database returns nothing without a working token.
 *  - "public": sign-in and licence pages.
 *
 * The site is a static export (GitHub Pages), so these checks run in the browser. What enforces privacy is the
 * database: row-level security and security-definer functions refuse visitors and limit each user to their own
 * designs (supabase/migrations/*chip_lab*.sql, tests in supabase/tests/).
 */
export type ChipLabAccess = "signed-in" | "intro" | "share-link" | "public";

export const CHIP_LAB_ROUTES: Record<string, ChipLabAccess> = {
  "/chip-lab/": "intro",
  "/chip-lab/design/": "signed-in",
  "/chip-lab/project/": "signed-in",
  "/chip-lab/shared/": "share-link",
  "/chip-lab/sign-in/": "public",
  "/chip-lab/licences/": "public",
  "/chip-lab/mac/": "public",
};

/** How a Chip Lab path is protected, or null when it isn't a Chip Lab page. Query and fragment are ignored. */
export function chipLabAccess(path: string): ChipLabAccess | null {
  const p = path.split(/[?#]/)[0];
  const withSlash = p.endsWith("/") ? p : `${p}/`;
  return CHIP_LAB_ROUTES[withSlash] ?? null;
}
