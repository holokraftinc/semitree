// Supabase Edge Function: stores a signed-in student's approximate (IP-based) location, only with their consent.
// Logic and rules: ../_shared/capture.ts and ../_shared/geo.ts. Setup: docs/QUIZ_TRACKING_AND_LOCATION.md.
//
// Secrets (supabase secrets set …): GEO_PROVIDER (maxmind | ipinfo | ipinfo-lite | none, default maxmind),
// MAXMIND_ACCOUNT_ID + MAXMIND_LICENSE_KEY, or IPINFO_TOKEN; ALLOWED_ORIGINS (comma separated, default
// https://semitree.in,https://www.semitree.in). SUPABASE_URL, SUPABASE_ANON_KEY and SUPABASE_SERVICE_ROLE_KEY are
// provided by Supabase. The service role key never leaves this function.
import { createClient } from "npm:@supabase/supabase-js@2.119.0";
import { geoConfigFrom, handleCapture, lookup, originsFrom, type LocationRow } from "../_shared/capture.ts";

const env = (k: string) => Deno.env.get(k);
const url = env("SUPABASE_URL")!;
const admin = createClient(url, env("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false, autoRefreshToken: false } });
const geo = geoConfigFrom(env);

Deno.serve((req) =>
  handleCapture(req, {
    allowedOrigins: originsFrom(env),
    now: () => Date.now(),
    async userIdFor(token) {
      const { data, error } = await admin.auth.getUser(token);
      return error || !data.user ? null : data.user.id;
    },
    async locationRow(userId) {
      const { data } = await admin.from("student_locations").select("consent, location_collected_at, location_source").eq("user_id", userId).maybeSingle();
      return (data as LocationRow | null) ?? null;
    },
    async record(userId, outcome, refresh) {
      const l = outcome.location;
      const { data, error } = await admin.rpc("record_ip_location", {
        p_user: userId,
        p_status: outcome.status,
        p_country_code: l?.countryCode ?? null,
        p_country: l?.country ?? null,
        p_region: l?.region ?? null,
        p_city: l?.city ?? null,
        p_timezone: l?.timezone ?? null,
        p_refresh: refresh,
      });
      if (error) return { stored: false, reason: "failed" };
      return data as { stored: boolean; reason?: string };
    },
    lookup: (ip) => lookup(ip, geo, (u, init) => fetch(u, init)),
  }),
);
