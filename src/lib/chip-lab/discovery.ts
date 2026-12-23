/**
 * Counting sign-ins that start from Chip Lab (docs/ANALYTICS.md).
 *
 * Google sign-in leaves the site and comes back to the callback page, often through onboarding, so the start is
 * remembered in this tab's session storage and matched when the account becomes signed in. Only the method and the
 * time are kept: no address, no name, no design.
 */
import { track, type ChipLabSignInMethod } from "@/lib/analytics";

const KEY = "semitree.chip-lab.signing-in";
const MAX_AGE_MS = 30 * 60 * 1000;
const METHODS: ChipLabSignInMethod[] = ["google", "email_code", "phone_code", "password"];

/** A sign-in was started from a Chip Lab page. */
export function trackChipLabSignInStarted(method: ChipLabSignInMethod): void {
  track("chip_lab_sign_in_started", { method });
  try {
    sessionStorage.setItem(KEY, JSON.stringify({ method, at: Date.now() }));
  } catch {
    // Storage blocked: the success just isn't counted.
  }
}

/** The method of a sign-in started here in the last half hour, forgotten as it is read. */
export function takeChipLabSignIn(raw: string | null, now: number): ChipLabSignInMethod | null {
  try {
    const v = JSON.parse(raw ?? "null") as { method?: ChipLabSignInMethod; at?: number } | null;
    if (!v?.method || !METHODS.includes(v.method) || typeof v.at !== "number") return null;
    return now - v.at >= 0 && now - v.at < MAX_AGE_MS ? v.method : null;
  } catch {
    return null;
  }
}

/** The account is signed in: count it if the sign-in was started from Chip Lab. */
export function trackChipLabSignedIn(): void {
  let raw: string | null = null;
  try {
    raw = sessionStorage.getItem(KEY);
    if (raw) sessionStorage.removeItem(KEY);
  } catch {
    return;
  }
  const method = takeChipLabSignIn(raw, Date.now());
  if (method) track("chip_lab_signed_in", { method });
}

/** True when this is the account's first time in Chip Lab: the database sets both times together on the first visit only. */
export function isFirstVisit(p: { created_at: string; last_seen_at: string }): boolean {
  return p.created_at === p.last_seen_at;
}
