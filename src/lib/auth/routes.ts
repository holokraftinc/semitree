/**
 * Account routes and redirect safety.
 *
 * The site is a static export, so every account page is a client page and the
 * sign-in flows come back to /account/callback/. `next` values travel in URLs
 * and in browser storage, so they are always passed through `safeNext` before
 * use: only a path on this site, never another origin.
 */

export const ROUTES = {
  dashboard: "/dashboard/",
  /** The old address of the dashboard; it forwards to `dashboard`. */
  legacyDashboard: "/account/",
  signIn: "/account/sign-in/",
  signUp: "/account/sign-up/",
  forgot: "/account/forgot-password/",
  reset: "/account/reset-password/",
  callback: "/account/callback/",
  onboarding: "/account/onboarding/",
  settings: "/account/settings/",
  checkEmail: "/account/check-email/",
  profile: "/profile/",
  quizzes: "/dashboard/quizzes/",
  /** One finished quiz attempt (?id=<attempt id>), reopened from the history. */
  quizAttempt: "/dashboard/quizzes/attempt/",
  learning: "/dashboard/learning/",
  bookmarks: "/dashboard/bookmarks/",
  notes: "/dashboard/notes/",
  /** Review and import work saved in this browser before signing in. */
  importWork: "/account/import/",
  /** Chip Lab: a public introduction for visitors; the workspace needs an account. */
  chipLab: "/chip-lab/",
  chipLabSignIn: "/chip-lab/sign-in/",
  chipLabDesign: "/chip-lab/design/",
  chipLabProject: "/chip-lab/project/",
  /** A design shared by link (#t=<token>). The one Chip Lab page that works without signing in. */
  chipLabShared: "/chip-lab/shared/",
  /** Third-party licences and source offers for the Chip Lab engines. Public. */
  chipLabLicences: "/chip-lab/licences/",
  /** The Mac app and its installers. 404 until a release is approved (lib/features.ts). */
  chipLabMac: "/chip-lab/mac/",
} as const;

/** Pages a signed-in user should never be sent back to after signing in. */
const NOT_A_DESTINATION: string[] = [ROUTES.signIn, ROUTES.signUp, ROUTES.callback, ROUTES.checkEmail, ROUTES.forgot, ROUTES.chipLabSignIn];

/**
 * A same-site path to go to after signing in, or the fallback.
 * Refuses absolute URLs, protocol-relative `//host`, backslash tricks and
 * control characters, so a crafted link can't send someone to another site.
 */
export function safeNext(next: string | null | undefined, fallback: string = ROUTES.dashboard): string {
  if (!next || typeof next !== "string" || next.length > 500) return fallback;
  if (!next.startsWith("/") || next.startsWith("//") || next.includes("\\") || /[\u0000-\u001f]/.test(next)) return fallback;
  try {
    const u = new URL(next, "https://semitree.invalid");
    if (u.origin !== "https://semitree.invalid") return fallback;
    const path = u.pathname.endsWith("/") ? u.pathname : `${u.pathname}/`;
    if (NOT_A_DESTINATION.some((p) => path === p)) return fallback;
    return u.pathname + u.search + u.hash;
  } catch {
    return fallback;
  }
}

/** A link with `?next=` set, for sign-in, sign-up and onboarding. */
export function withNext(route: string, next: string | null | undefined): string {
  const n = safeNext(next, "");
  return n ? `${route}?next=${encodeURIComponent(n)}` : route;
}

/** Where an email or Google sign-in comes back to: the callback page, carrying `next`. */
export function callbackUrl(origin: string, next?: string | null): string {
  return `${origin}${withNext(ROUTES.callback, next)}`;
}

/** The current page as a `next` value. */
export function currentPath(): string {
  if (typeof window === "undefined") return "/";
  const { pathname, search, hash } = window.location;
  return pathname + search + hash;
}

/** True when `path` (which may carry a query) is the page `route`, with or without the trailing slash. */
export function isRoute(path: string, route: string): boolean {
  try {
    const p = new URL(path, "https://semitree.invalid").pathname.replace(/\/$/, "");
    return p === route.replace(/\/$/, "");
  } catch {
    return false;
  }
}

/** The `next` carried inside a path such as "/account/onboarding/?next=…". */
export function innerNext(path: string): string | null {
  try {
    return new URL(path, "https://semitree.invalid").searchParams.get("next");
  } catch {
    return null;
  }
}
