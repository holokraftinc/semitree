"use client";

import { createBrowserClient } from "@supabase/ssr";
import type { SupabaseClient } from "@supabase/supabase-js";
import { ACCOUNTS_ENABLED } from "@/lib/features";
import type { Database } from "./database.types";

export type SemitreeSupabase = SupabaseClient<Database>;

let client: SemitreeSupabase | null = null;

/**
 * The browser Supabase client, or null while accounts are switched off.
 *
 * The site is a static export (GitHub Pages), so there is no server to hold a
 * session: @supabase/ssr's browser client keeps the session in cookies on
 * semitree.in and refreshes it. Only the public URL and anon key are used here;
 * every read and write is limited by Row Level Security to the signed-in user.
 */
export function getSupabase(): SemitreeSupabase | null {
  if (!ACCOUNTS_ENABLED || typeof window === "undefined") return null;
  client ??= createBrowserClient<Database>(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    // Security review 2026-12-14: session cookies are only sent over HTTPS on the live site and never on
    // cross-site requests. (They can't be HttpOnly: without a server, the browser code itself must read them.)
    cookieOptions: { path: "/", sameSite: "lax", secure: window.location.protocol === "https:" },
  });
  return client;
}
