/**
 * A protected action a visitor started before signing in, so it can run once
 * they are back. Kept in localStorage (not sessionStorage) because an email
 * confirmation link may open in a new tab. Expires after 30 minutes, and is
 * taken only by the page it was started on.
 */
import { safeNext } from "./routes";

const KEY = "semitree:pending-action:v1";
const TTL_MS = 30 * 60 * 1000;
const MAX_BYTES = 60_000;

export interface PendingAction {
  /** Which action, e.g. "chip:save", "lesson:bookmark". */
  action: string;
  /** The page to return to and run it on. */
  returnTo: string;
  /** Data the action needs (kept small). */
  payload?: unknown;
  at: number;
}

export function setPending(action: string, returnTo: string, payload?: unknown): void {
  try {
    const value = JSON.stringify({ action, returnTo: safeNext(returnTo, "/"), payload, at: Date.now() } satisfies PendingAction);
    if (value.length > MAX_BYTES) return;
    window.localStorage.setItem(KEY, value);
  } catch {
    // storage blocked: the visitor just does the action again after signing in
  }
}

export function peekPending(): PendingAction | null {
  try {
    const raw = window.localStorage.getItem(KEY);
    if (!raw) return null;
    const p = JSON.parse(raw) as PendingAction;
    if (!p || typeof p.action !== "string" || typeof p.returnTo !== "string" || typeof p.at !== "number" || Date.now() - p.at > TTL_MS) {
      clearPending();
      return null;
    }
    return p;
  } catch {
    return null;
  }
}

export function clearPending(): void {
  try {
    window.localStorage.removeItem(KEY);
  } catch {
    // ignore
  }
}

/** Same page, ignoring the hash and a trailing slash. */
export function samePage(a: string, b: string): boolean {
  const norm = (s: string) => {
    const u = new URL(s, "https://x.invalid");
    const p = u.pathname.endsWith("/") ? u.pathname : `${u.pathname}/`;
    return p + u.search;
  };
  try {
    return norm(a) === norm(b);
  } catch {
    return false;
  }
}

/** The pending action for `action` on the current page, removed so it runs once. */
export function takePending(action: string, here: string): PendingAction | null {
  const p = peekPending();
  if (!p || p.action !== action || !samePage(p.returnTo, here)) return null;
  clearPending();
  return p;
}
