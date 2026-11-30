/**
 * Sign-in, sign-up and password flows. Each returns a plain-language error, or
 * null on success. Redirects always come back to /account/callback/ on this
 * site, which finishes the PKCE exchange and then goes to a safe `next`.
 */
import type { SemitreeSupabase } from "@/lib/supabase/client";
import { authMessage } from "./errors";
import { ROUTES, callbackUrl } from "./routes";

const origin = () => window.location.origin;

export async function signInWithPassword(db: SemitreeSupabase, email: string, password: string): Promise<string | null> {
  const { error } = await db.auth.signInWithPassword({ email: email.trim(), password });
  return error ? authMessage(error) : null;
}

/** Starts Google sign-in. The browser leaves the site; on failure to start, returns the error. */
export async function signInWithGoogle(db: SemitreeSupabase, next?: string | null): Promise<string | null> {
  const { error } = await db.auth.signInWithOAuth({
    provider: "google",
    options: {
      redirectTo: callbackUrl(origin(), next),
      queryParams: { prompt: "select_account" },
    },
  });
  return error ? authMessage(error) : null;
}

export interface SignUpResult {
  error: string | null;
  /** True when Supabase wants the email confirmed before the first sign-in. */
  needsConfirmation: boolean;
}

export async function signUp(db: SemitreeSupabase, email: string, password: string, next?: string | null): Promise<SignUpResult> {
  const { data, error } = await db.auth.signUp({
    email: email.trim(),
    password,
    // The callback sends a new user to onboarding first, then on to `next`.
    options: { emailRedirectTo: callbackUrl(origin(), next) },
  });
  if (error) return { error: authMessage(error), needsConfirmation: false };
  // With "confirm email" on and an address that is already registered, Supabase returns a user with no identities
  // and sends no email, so as not to reveal which addresses have accounts. Treat it like a normal sign-up.
  return { error: null, needsConfirmation: !data.session };
}

export async function resendConfirmation(db: SemitreeSupabase, email: string, next?: string | null): Promise<string | null> {
  const { error } = await db.auth.resend({
    type: "signup",
    email: email.trim(),
    options: { emailRedirectTo: callbackUrl(origin(), next) },
  });
  return error ? authMessage(error) : null;
}

/** Sends a reset link. Always reports success for unknown addresses too, so it can't be used to find accounts. */
export async function requestPasswordReset(db: SemitreeSupabase, email: string): Promise<string | null> {
  const { error } = await db.auth.resetPasswordForEmail(email.trim(), { redirectTo: callbackUrl(origin(), ROUTES.reset) });
  if (error && (error.status === 429 || error.code?.startsWith("over_"))) return authMessage(error);
  return null;
}

export async function updatePassword(db: SemitreeSupabase, password: string): Promise<string | null> {
  const { error } = await db.auth.updateUser({ password });
  return error ? authMessage(error) : null;
}
