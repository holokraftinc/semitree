// Supabase Edge Function: Chip Lab's link to GitHub (a GitHub App). Logic and rules: ../_shared/git/handler.ts.
// Setup, step by step: docs/CHIP_LAB_GIT.md.
//
// Secrets (supabase secrets set …): GITHUB_APP_ID, GITHUB_APP_SLUG, GITHUB_APP_PRIVATE_KEY (the App's .pem),
// GITHUB_APP_CLIENT_ID, GITHUB_APP_CLIENT_SECRET, GITHUB_WEBHOOK_SECRET, CHIP_LAB_GIT_STATE_SECRET (32+ random
// characters), ALLOWED_ORIGINS (comma separated, default https://semitree.in,https://www.semitree.in).
// SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY are provided by Supabase. No GitHub token is ever stored: installation tokens
// are minted per request and dropped. The service role key and the App's private key never leave this function.
//
// Deploy with --no-verify-jwt: GitHub's callback and webhook carry no Supabase session. Every other request is
// checked here against Supabase Auth.
import { createClient } from "npm:@supabase/supabase-js@2.119.0";
import { configFrom, handleGit } from "../_shared/git/handler.ts";

const env = (k: string) => Deno.env.get(k);
const admin = createClient(env("SUPABASE_URL")!, env("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false, autoRefreshToken: false } });
const config = configFrom(env);

Deno.serve((req) =>
  handleGit(req, {
    config,
    fetch: (u, init) => fetch(u, init),
    now: () => Date.now(),
    async userIdFor(token) {
      const { data, error } = await admin.auth.getUser(token);
      return error || !data.user ? null : data.user.id;
    },
    async rpc(fn, args) {
      const { data, error } = await admin.rpc(fn, args);
      if (error) throw new Error(`database function ${fn} failed`);
      return data;
    },
  }),
);
