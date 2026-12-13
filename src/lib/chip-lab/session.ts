/**
 * Chip Lab session rules (pure; the React hook is src/components/chip-lab/auth/ChipLabSession.ts).
 *
 * The session itself is the site's Supabase session (cookies, PKCE, background refresh). Chip Lab adds:
 *  - a check before the access token runs out, so a laptop that slept past the expiry refreshes at once instead
 *    of failing its next save;
 *  - a check with the auth server when the tab comes back into view (at most every few minutes), so a session
 *    that was ended elsewhere ("sign out everywhere", a deleted account, a revoked refresh token) is noticed;
 *  - an "expired" state: the workspace is hidden and the user signs in again, coming back to the same page.
 *
 * How long a session may last overall is set in Supabase (JWT expiry; on paid plans also time-boxed sessions and
 * an inactivity timeout). See docs/CHIP_LAB_AUTH.md.
 */

/** Refresh when the access token has less than this left. */
export const REFRESH_MARGIN_S = 5 * 60;
/** Ask the auth server whether the session is still valid at most this often (on focus or return to the tab). */
export const REVALIDATE_EVERY_MS = 5 * 60 * 1000;
/** How often the open page looks at the token's expiry. */
export const TICK_MS = 60 * 1000;

export type SessionHealth = "ok" | "refresh" | "expired" | "none";

/** `expiresAt` is the session's expires_at, in seconds since 1970, as Supabase gives it. */
export function sessionHealth(expiresAt: number | null | undefined, nowMs: number): SessionHealth {
  if (!expiresAt) return "none";
  const left = expiresAt - Math.floor(nowMs / 1000);
  if (left <= 0) return "expired";
  if (left <= REFRESH_MARGIN_S) return "refresh";
  return "ok";
}

export function shouldRevalidate(lastCheckMs: number | null, nowMs: number): boolean {
  return lastCheckMs === null || nowMs - lastCheckMs >= REVALIDATE_EVERY_MS;
}

/** True when an auth server answer means the session is no longer valid (not a network blip). */
export function isSessionGone(err: { status?: number; code?: string; name?: string } | null | undefined): boolean {
  if (!err) return false;
  if (err.code && ["session_not_found", "refresh_token_not_found", "refresh_token_already_used", "user_not_found", "bad_jwt", "session_expired"].includes(err.code)) return true;
  if (err.name === "AuthSessionMissingError") return true;
  return err.status === 401 || err.status === 403;
}

/** Why the user was sent to sign in, carried as ?reason= on the Chip Lab sign-in page. */
export type SignInReason = "required" | "expired" | "signed-out";

export function reasonText(reason: string | null | undefined): string {
  switch (reason) {
    case "expired":
      return "Your session has ended. Sign in again to carry on where you were.";
    case "signed-out":
      return "You signed out. Sign in again to open Chip Lab.";
    default:
      return "Chip Lab keeps your designs in your account, so it needs you to sign in. The rest of the site stays open without an account.";
  }
}
