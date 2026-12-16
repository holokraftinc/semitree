/**
 * The capture-location request handler, with its outside world passed in (so it is unit tested without Deno or a
 * Supabase project: capture.test.ts). index.ts wires it to Deno.serve, Supabase Auth and the database.
 *
 * Flow: the student has already chosen "Allow" (public.set_location_consent('granted'), from the browser). The
 * browser then calls this function with its session token. The function
 *   1. checks the token with Supabase Auth (the user id comes from Auth, never from the request);
 *   2. reads the student's consent row; without consent it stores nothing;
 *   3. keeps the first location as a registration snapshot, unless the student asked for an update (`refresh`),
 *      which is allowed at most once a day;
 *   4. takes the IP from the edge network's headers, looks it up, and stores only country, region, city and time
 *      zone through public.record_ip_location (service role). The IP is not stored, returned or logged.
 */
import { clientIp, lookup, type GeoConfig, type LookupOutcome } from "./geo.ts";

export interface LocationRow {
  consent: "granted" | "declined";
  location_collected_at: string | null;
  location_source: string | null;
}

export interface CaptureDeps {
  /** Verifies the access token with Supabase Auth; returns the user id or null. */
  userIdFor(token: string): Promise<string | null>;
  locationRow(userId: string): Promise<LocationRow | null>;
  record(userId: string, outcome: LookupOutcome, refresh: boolean): Promise<{ stored: boolean; reason?: string }>;
  lookup(ip: string): Promise<LookupOutcome>;
  allowedOrigins: string[];
  now(): number;
}

const REFRESH_EVERY_MS = 24 * 3600 * 1000;

function cors(origin: string | null, allowed: string[]): Record<string, string> {
  const ok = origin && allowed.includes(origin) ? origin : allowed[0] ?? "";
  return {
    "access-control-allow-origin": ok,
    "access-control-allow-headers": "authorization, x-client-info, apikey, content-type",
    "access-control-allow-methods": "POST, OPTIONS",
    vary: "origin",
  };
}

export async function handleCapture(req: Request, deps: CaptureDeps): Promise<Response> {
  const origin = req.headers.get("origin");
  const h = { ...cors(origin, deps.allowedOrigins), "content-type": "application/json", "cache-control": "no-store" };
  const reply = (status: number, body: Record<string, unknown>) => new Response(JSON.stringify(body), { status, headers: h });

  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: h });
  if (req.method !== "POST") return reply(405, { error: "method_not_allowed" });
  if (origin && !deps.allowedOrigins.includes(origin)) return reply(403, { error: "origin_not_allowed" });

  const auth = req.headers.get("authorization") ?? "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
  const userId = token ? await deps.userIdFor(token) : null;
  if (!userId) return reply(401, { error: "sign_in_required" });

  let refresh = false;
  try {
    const body = (await req.json()) as { refresh?: unknown };
    refresh = body?.refresh === true;
  } catch {
    /* empty body: a first capture */
  }

  const row = await deps.locationRow(userId);
  if (!row || row.consent !== "granted") return reply(409, { stored: false, reason: "no_consent" });
  if (row.location_collected_at && !refresh) return reply(200, { stored: false, reason: "already_collected" });
  if (refresh && row.location_collected_at && row.location_source === "ip_geolocation" && deps.now() - Date.parse(row.location_collected_at) < REFRESH_EVERY_MS) {
    return reply(429, { stored: false, reason: "too_soon" });
  }

  const ip = clientIp(req.headers);
  const outcome: LookupOutcome = ip ? await deps.lookup(ip) : { status: "not_found", location: null };
  const saved = await deps.record(userId, outcome, refresh);
  return reply(200, {
    stored: saved.stored,
    reason: saved.reason ?? (saved.stored ? undefined : outcome.status),
    location: saved.stored && outcome.location ? { country: outcome.location.country, region: outcome.location.region, city: outcome.location.city, timezone: outcome.location.timezone } : null,
  });
}

/** Provider settings from the function's secrets. */
export function geoConfigFrom(env: (k: string) => string | undefined): GeoConfig {
  return {
    provider: (env("GEO_PROVIDER") ?? "maxmind").toLowerCase(),
    maxmindAccountId: env("MAXMIND_ACCOUNT_ID"),
    maxmindLicenseKey: env("MAXMIND_LICENSE_KEY"),
    ipinfoToken: env("IPINFO_TOKEN"),
  };
}

export const DEFAULT_ORIGINS = ["https://semitree.in", "https://www.semitree.in"];

export function originsFrom(env: (k: string) => string | undefined): string[] {
  const v = env("ALLOWED_ORIGINS");
  return v ? v.split(",").map((s) => s.trim()).filter(Boolean) : DEFAULT_ORIGINS;
}

export { lookup };
