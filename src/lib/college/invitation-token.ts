/**
 * The secret of an invitation link. It is taken out of the address bar as soon as the page opens and kept in this browser
 * until the invitation is answered, so that it survives signing up and the confirmation email without travelling in a
 * "next" address. Opened on another device, the invitation is found by the confirmed address instead (academic_my_invitations).
 */
const KEY = "semitree:college-invitation:v1";
const TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const TOKEN = /^[0-9a-f]{64}$/;

export type TokenStore = Pick<Storage, "getItem" | "setItem" | "removeItem">;

/** The secret in a page fragment (#t=…); null when there is none, "" when there is one that can't be right. */
export function tokenFromHash(hash: string): string | null {
  const t = new URLSearchParams(hash.replace(/^#/, "")).get("t");
  return t === null ? null : TOKEN.test(t) ? t : "";
}

export function keepToken(store: TokenStore, token: string, now = Date.now()): void {
  try {
    store.setItem(KEY, JSON.stringify({ token, at: now }));
  } catch {
    // Storage is blocked: the link can be opened again after signing in.
  }
}

export function keptToken(store: TokenStore, now = Date.now()): string | null {
  try {
    const v = JSON.parse(store.getItem(KEY) ?? "null") as { token?: unknown; at?: unknown } | null;
    if (v && typeof v.token === "string" && TOKEN.test(v.token) && typeof v.at === "number" && now - v.at < TTL_MS) return v.token;
    store.removeItem(KEY);
  } catch {
    // Nothing kept.
  }
  return null;
}

export function forgetToken(store: TokenStore): void {
  try {
    store.removeItem(KEY);
  } catch {
    // Nothing kept.
  }
}
