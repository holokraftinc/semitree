/**
 * Chip Lab share links: their shape, how a link is built and how the page reads it back.
 *
 * - The token is made by the database (create_chip_lab_share): 32 random bytes, 43 URL-safe characters. The browser
 *   never makes tokens, so their randomness doesn't depend on the visitor's browser.
 * - The database keeps only the token's SHA-256 hash, so the link is shown once, when it is made.
 * - The token travels in the URL fragment (#t=…), not the query string: browsers never send the fragment to the
 *   web server or in the Referer header, so it doesn't end up in server logs or on other sites.
 * - A share link is unlisted, not private: anyone who has the link can view what it shows.
 */
import { ROUTES } from "@/lib/auth/routes";

export const SHARE_TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;

export const isShareToken = (t: unknown): t is string => typeof t === "string" && SHARE_TOKEN_RE.test(t);

/** The shared-design page's path, without the token. */
export const SHARED_PAGE_PATH = ROUTES.chipLabShared;

/** The full link for a token: https://<site>/chip-lab/shared/#t=<token>. */
export function shareUrl(origin: string, token: string): string {
  if (!isShareToken(token)) throw new Error("Not a share token");
  return `${origin.replace(/\/+$/, "")}${SHARED_PAGE_PATH}#t=${token}`;
}

/** The token from a location hash ("#t=<token>"), or null. Anything else in the hash is ignored. */
export function tokenFromHash(hash: string): string | null {
  const h = hash.startsWith("#") ? hash.slice(1) : hash;
  const t = new URLSearchParams(h).get("t");
  return isShareToken(t) ? t : null;
}

/** Expiry choices for a new link. null = no expiry. */
export const EXPIRY_OPTIONS: { value: string; label: string; days: number | null }[] = [
  { value: "never", label: "Never (until you turn it off)", days: null },
  { value: "1", label: "1 day", days: 1 },
  { value: "7", label: "7 days", days: 7 },
  { value: "30", label: "30 days", days: 30 },
  { value: "90", label: "90 days", days: 90 },
];

export const expiryDays = (value: string): number | null => EXPIRY_OPTIONS.find((o) => o.value === value)?.days ?? null;

/** The words every share UI uses. Unlisted links are never described as private or confidential. */
export const SHARE_VISIBILITY_TEXT =
  "Anyone who has this link can view what it shows, without signing in. It is unlisted (not searchable or listed anywhere), but it is not private: only share it with people you'd be happy to show your code to.";

/** Where a share stands, for the owner's list. */
export function shareState(s: { revoked_at: string | null; expires_at: string | null }, now = Date.now()): "live" | "revoked" | "expired" {
  if (s.revoked_at) return "revoked";
  if (s.expires_at && new Date(s.expires_at).getTime() <= now) return "expired";
  return "live";
}
