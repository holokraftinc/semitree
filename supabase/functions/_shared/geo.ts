/**
 * Approximate location from an IP address, for the capture-location Edge Function.
 *
 * Plain TypeScript with no Deno or Node APIs, so the same code runs in the Edge Function and in the unit tests
 * (supabase/functions/_shared/geo.test.ts). Rules:
 *  - The IP comes only from the request headers set by Supabase's edge network, never from the request body.
 *  - Only country, region (state), city and time zone are kept. Coordinates, postal codes and the IP itself are
 *    dropped here and never stored or logged.
 */

export interface ApproxLocation {
  countryCode: string | null;
  country: string | null;
  region: string | null;
  city: string | null;
  timezone: string | null;
}

export type LookupOutcome = { status: "ok"; location: ApproxLocation } | { status: "not_found" | "failed"; location: null };

/**
 * The caller's public IP. Supabase's edge network (Cloudflare in front of Deno Deploy) sets cf-connecting-ip to the
 * address that connected to it. In x-forwarded-for a client can put anything at the start; the address the proxy
 * saw is the last entry, so only that one is used as a fallback.
 */
export function clientIp(headers: { get(name: string): string | null }): string | null {
  const cf = headers.get("cf-connecting-ip")?.trim();
  if (cf && isIp(cf)) return cf;
  const xff = headers.get("x-forwarded-for");
  if (xff) {
    const last = xff.split(",").map((s) => s.trim()).filter(Boolean).pop();
    if (last && isIp(last)) return last;
  }
  const real = headers.get("x-real-ip")?.trim();
  if (real && isIp(real)) return real;
  return null;
}

const V4 = /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/;
export function isIp(s: string): boolean {
  if (V4.test(s)) return true;
  return s.includes(":") && /^[0-9a-fA-F:.]{2,45}$/.test(s);
}

/** False for private, loopback, link-local, CGNAT and other addresses no geolocation database can place. */
export function isPublicIp(ip: string): boolean {
  if (V4.test(ip)) {
    const [a, b] = ip.split(".").map(Number);
    if (a === 10 || a === 127 || a === 0 || a >= 224) return false;
    if (a === 169 && b === 254) return false;
    if (a === 172 && b >= 16 && b <= 31) return false;
    if (a === 192 && b === 168) return false;
    if (a === 100 && b >= 64 && b <= 127) return false;
    return true;
  }
  const v = ip.toLowerCase();
  if (v === "::1" || v === "::") return false;
  if (v.startsWith("fc") || v.startsWith("fd") || v.startsWith("fe80")) return false;
  if (v.startsWith("::ffff:")) return isPublicIp(v.slice(7));
  return isIp(ip);
}

const clean = (v: unknown, max: number): string | null => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);

export function countryName(code: string | null): string | null {
  if (!code || !/^[A-Z]{2}$/.test(code)) return null;
  try {
    return new Intl.DisplayNames(["en"], { type: "region" }).of(code) ?? null;
  } catch {
    return null;
  }
}

/** MaxMind GeoLite2 / GeoIP2 City web service response → approximate location (location.latitude etc. ignored). */
export function fromMaxMind(j: unknown): ApproxLocation | null {
  if (!j || typeof j !== "object") return null;
  const o = j as {
    country?: { iso_code?: string; names?: Record<string, string> };
    subdivisions?: Array<{ names?: Record<string, string> }>;
    city?: { names?: Record<string, string> };
    location?: { time_zone?: string };
  };
  const code = clean(o.country?.iso_code, 2)?.toUpperCase() ?? null;
  if (!code) return null;
  return {
    countryCode: code,
    country: clean(o.country?.names?.en, 80) ?? countryName(code),
    region: clean(o.subdivisions?.[0]?.names?.en, 120),
    city: clean(o.city?.names?.en, 120),
    timezone: clean(o.location?.time_zone, 64),
  };
}

/** IPinfo API response (https://ipinfo.io/<ip>/json, or the Lite API with country only) → approximate location. */
export function fromIpinfo(j: unknown): ApproxLocation | null {
  if (!j || typeof j !== "object") return null;
  const o = j as { country?: string; country_code?: string; region?: string; city?: string; timezone?: string; bogon?: boolean };
  if (o.bogon) return null;
  // Core API: country is the code. Lite API: country_code is the code and country the name.
  const code = (clean(o.country_code, 2) ?? (o.country && o.country.length === 2 ? o.country : null))?.toUpperCase() ?? null;
  if (!code) return null;
  return {
    countryCode: code,
    country: o.country_code ? clean(o.country, 80) : countryName(code),
    region: clean(o.region, 120),
    city: clean(o.city, 120),
    timezone: clean(o.timezone, 64),
  };
}

export interface GeoConfig {
  /** "maxmind" (GeoLite2 City web service, the default), "ipinfo" (core API), "ipinfo-lite" (country only) or "none". */
  provider: string;
  maxmindAccountId?: string;
  maxmindLicenseKey?: string;
  ipinfoToken?: string;
  timeoutMs?: number;
}

type Fetch = (url: string, init: { headers: Record<string, string>; signal: AbortSignal }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

/** Base64 without Node's Buffer or Deno-only APIs (btoa exists in both). */
const basic = (user: string, pass: string) => `Basic ${btoa(`${user}:${pass}`)}`;

/** Looks up one IP with the configured provider. Never throws; a missing key, an error or a timeout is "failed". */
export async function lookup(ip: string, cfg: GeoConfig, fetchFn: Fetch): Promise<LookupOutcome> {
  if (!isPublicIp(ip)) return { status: "not_found", location: null };
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), cfg.timeoutMs ?? 4000);
  try {
    let url: string;
    let headers: Record<string, string> = { accept: "application/json" };
    let parse: (j: unknown) => ApproxLocation | null;
    if (cfg.provider === "maxmind") {
      if (!cfg.maxmindAccountId || !cfg.maxmindLicenseKey) return { status: "failed", location: null };
      url = `https://geolite.info/geoip/v2.1/city/${encodeURIComponent(ip)}`;
      headers = { ...headers, authorization: basic(cfg.maxmindAccountId, cfg.maxmindLicenseKey) };
      parse = fromMaxMind;
    } else if (cfg.provider === "ipinfo" || cfg.provider === "ipinfo-lite") {
      if (!cfg.ipinfoToken) return { status: "failed", location: null };
      url = cfg.provider === "ipinfo" ? `https://ipinfo.io/${encodeURIComponent(ip)}/json` : `https://api.ipinfo.io/lite/${encodeURIComponent(ip)}`;
      headers = { ...headers, authorization: `Bearer ${cfg.ipinfoToken}` };
      parse = fromIpinfo;
    } else {
      return { status: "failed", location: null };
    }
    const r = await fetchFn(url, { headers, signal: ctl.signal });
    if (r.status === 404) return { status: "not_found", location: null };
    if (!r.ok) return { status: "failed", location: null };
    const loc = parse(await r.json());
    return loc ? { status: "ok", location: loc } : { status: "not_found", location: null };
  } catch {
    return { status: "failed", location: null };
  } finally {
    clearTimeout(timer);
  }
}
