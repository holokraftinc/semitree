/**
 * Approximate registration location (migration 17 + the capture-location Edge Function).
 *
 * Nothing is collected until the student chooses "Allow". The browser never sends a location: it records the
 * choice (set_location_consent) and then asks the Edge Function, which takes the IP from the edge network,
 * looks it up server-side and stores only country, region, city and time zone. No GPS, no browser location
 * permission, no IP address stored.
 */
import type { SemitreeSupabase } from "@/lib/supabase/client";

/** Bump when the wording below changes, so the stored consent says which text the student agreed to. */
export const LOCATION_CONSENT_VERSION = 1;

export const LOCATION_DISCLOSURE =
  "Semitree would like to collect your approximate city, region and country to understand where our student community is located and improve our learning platform. This information is approximate and is not your precise location.";

export interface MyLocation {
  consent: "granted" | "declined";
  consent_at: string;
  country: string | null;
  country_code: string | null;
  region: string | null;
  city: string | null;
  timezone: string | null;
  location_source: "ip_geolocation" | "user_corrected" | null;
  location_collected_at: string | null;
  lookup_status: "ok" | "not_found" | "failed" | null;
}

const COLUMNS = "consent, consent_at, country, country_code, region, city, timezone, location_source, location_collected_at, lookup_status";

/** The student's own row, null when they haven't answered yet, or undefined when it couldn't be read. */
export async function getMyLocation(db: SemitreeSupabase): Promise<MyLocation | null | undefined> {
  const { data, error } = await db.from("student_locations").select(COLUMNS).maybeSingle();
  if (error) return undefined;
  return (data as MyLocation | null) ?? null;
}

export async function setLocationConsent(db: SemitreeSupabase, choice: "granted" | "declined"): Promise<{ ok: boolean; error?: string }> {
  const { error } = await db.rpc("set_location_consent", { p_choice: choice, p_version: LOCATION_CONSENT_VERSION });
  return error ? { ok: false, error: error.message } : { ok: true };
}

export interface CaptureResult {
  stored: boolean;
  reason?: string;
  location?: { country: string | null; region: string | null; city: string | null } | null;
}

/** Asks the server to look up and store the approximate location (first time, or `refresh` from settings). */
export async function captureLocation(db: SemitreeSupabase, refresh = false): Promise<CaptureResult> {
  try {
    const { data, error } = await db.functions.invoke("capture-location", { body: { refresh } });
    if (error) {
      // A 4xx from the function still carries its JSON reason.
      const ctx = (error as { context?: Response }).context;
      const body = ctx && typeof ctx.json === "function" ? await ctx.json().catch(() => null) : null;
      return { stored: false, reason: (body as { reason?: string } | null)?.reason ?? "failed" };
    }
    return (data as CaptureResult) ?? { stored: false, reason: "failed" };
  } catch {
    return { stored: false, reason: "failed" };
  }
}

export async function correctMyLocation(db: SemitreeSupabase, v: { countryCode: string; region: string; city: string }): Promise<{ ok: boolean; error?: string }> {
  const { error } = await db.rpc("correct_my_location", { p_country_code: v.countryCode, p_country: countryName(v.countryCode) ?? "", p_region: v.region, p_city: v.city });
  return error ? { ok: false, error: error.message } : { ok: true };
}

export function countryName(code: string | null | undefined): string | null {
  if (!code || !/^[A-Z]{2}$/.test(code)) return null;
  try {
    return new Intl.DisplayNames(["en"], { type: "region" }).of(code) ?? null;
  } catch {
    return null;
  }
}

/** Region codes Intl knows that are not countries. */
const NOT_COUNTRIES = new Set(["EU", "EZ", "UN", "QO", "XA", "XB", "ZZ"]);

/** Country choices for the correction form (ISO 3166-1 alpha-2), India first. */
export function countryOptions(): Array<{ code: string; name: string }> {
  const codes: string[] = [];
  for (let a = 65; a <= 90; a++) for (let b = 65; b <= 90; b++) codes.push(String.fromCharCode(a, b));
  const names = new Map<string, string>();
  for (const c of codes) {
    const n = countryName(c);
    // Intl returns the code itself for codes it doesn't know.
    if (n && n !== c && !/unknown/i.test(n) && !NOT_COUNTRIES.has(c)) names.set(c, n);
  }
  const list = [...names.entries()].map(([code, name]) => ({ code, name })).sort((x, y) => x.name.localeCompare(y.name));
  const india = list.findIndex((x) => x.code === "IN");
  if (india > 0) list.unshift(...list.splice(india, 1));
  return list;
}

export function describeLocation(l: Pick<MyLocation, "city" | "region" | "country"> | null | undefined): string {
  if (!l) return "";
  return [l.city, l.region, l.country].filter(Boolean).join(", ");
}
