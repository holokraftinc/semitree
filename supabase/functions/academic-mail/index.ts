// Supabase Edge Function: emails of the academic platform (college invitations and notices), sent with Resend.
// Logic and rules: ../_shared/academic/mail.ts. Setup, step by step: docs/COLLEGE_ONBOARDING.md.
//
// Secrets (supabase secrets set …): RESEND_API_KEY, ACADEMIC_MAIL_FROM ("Semitree <colleges@semitree.in>", on a domain verified
// with Resend), and optionally ACADEMIC_MAIL_REPLY_TO, SITE_URL (default https://semitree.in), ALLOWED_ORIGINS (comma separated,
// default https://semitree.in,https://www.semitree.in). SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are provided by Supabase.
// Neither key ever leaves this function. Without the first two secrets nothing is sent and the site offers links to copy.
import { createClient } from "npm:@supabase/supabase-js@2.119.0";
import { handleMail, mailConfigFrom } from "../_shared/academic/mail.ts";

const env = (k: string) => Deno.env.get(k);
const admin = createClient(env("SUPABASE_URL")!, env("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false, autoRefreshToken: false } });
const config = mailConfigFrom(env);

Deno.serve((req) =>
  handleMail(req, {
    config,
    fetch: (u, init) => fetch(u, init),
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
