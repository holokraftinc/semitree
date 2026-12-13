/**
 * Sign-in methods, on top of the site's one Supabase Auth (src/lib/supabase/client.ts).
 *
 * This is not a second user system: every method here signs in to the same Supabase project, so a person who
 * signs in with Google, an email code or (later) a phone code has one auth.users identity and one profile.
 * Supabase links a Google sign-in and an email code for the same verified address to the same user.
 *
 *  - Google: the existing PKCE redirect (signInWithGoogle in ./actions).
 *  - Email code: Supabase sends a one-time code; the user types it here and verifyOtp() starts the session.
 *    The same email also carries a sign-in link (to /account/callback/), so it works whichever the template shows.
 *  - Phone code: SMS one-time code. Off until an SMS provider is set up in Supabase and
 *    NEXT_PUBLIC_PHONE_OTP_ENABLED=true (see PHONE_OTP_ENABLED); the UI never offers it before that.
 */
import type { SemitreeSupabase } from "@/lib/supabase/client";
import { ACCOUNTS_ENABLED, EMAIL_CODE_SIGNIN_ENABLED, PHONE_OTP_ENABLED } from "@/lib/features";
import { authMessage } from "./errors";
import { callbackUrl } from "./routes";

export type SignInMethod = "google" | "email-code" | "phone-code" | "password";

/** The methods to offer, in order. Empty when accounts are off. */
export function availableMethods(flags = { accounts: ACCOUNTS_ENABLED, emailCode: EMAIL_CODE_SIGNIN_ENABLED, phone: PHONE_OTP_ENABLED }): SignInMethod[] {
  if (!flags.accounts) return [];
  const out: SignInMethod[] = ["google"];
  if (flags.emailCode) out.push("email-code");
  if (flags.phone) out.push("phone-code");
  out.push("password");
  return out;
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function emailError(email: string): string | null {
  const e = email.trim();
  if (!e) return "Enter your email address.";
  if (e.length > 254 || !EMAIL.test(e)) return "That doesn't look like an email address.";
  return null;
}

/** Supabase codes are 6 digits by default (configurable up to 10). Spaces and dashes typed by the user are ignored. */
export function normalizeCode(code: string): string | null {
  const c = code.replace(/[\s-]/g, "");
  return /^\d{6,10}$/.test(c) ? c : null;
}

/**
 * A phone number in E.164 form ("+919876543210"), or null. A 10-digit number without a country code is taken
 * as Indian (+91), since most learners are in India; anything else must start with "+".
 */
export function normalizePhone(input: string): string | null {
  const raw = input.trim().replace(/[\s().-]/g, "");
  if (!raw) return null;
  let digits: string;
  if (raw.startsWith("+")) digits = raw.slice(1);
  else if (raw.startsWith("00")) digits = raw.slice(2);
  else if (/^0?[6-9]\d{9}$/.test(raw)) digits = `91${raw.replace(/^0/, "")}`;
  else return null;
  return /^[1-9]\d{7,14}$/.test(digits) ? `+${digits}` : null;
}

/** Shows only the last digits of a phone number, e.g. "+91 ••••• •3210". */
export function maskPhone(e164: string): string {
  return e164.length > 6 ? `${e164.slice(0, 3)} ••••• •${e164.slice(-4)}` : e164;
}

const origin = () => window.location.origin;

/** Messages for a code that was typed in (Supabase reports a wrong code and an old one the same way). */
export function codeMessage(err: { code?: string; message?: string; status?: number } | null): string | null {
  if (!err) return null;
  if (err.code === "otp_expired" || err.code === "otp_disabled" || /token has expired|invalid/i.test(err.message ?? "")) return "That code is wrong or has expired. Check it, or send a new one.";
  if (err.code === "phone_provider_disabled" || err.code === "sms_send_failed") return "Phone sign-in isn't available at the moment. Use Google or an email code.";
  return authMessage(err);
}

/** Sends a one-time sign-in code (and link) to an email address. New addresses get an account, like Google sign-in. */
export async function sendEmailCode(db: SemitreeSupabase, email: string, next?: string | null): Promise<string | null> {
  const bad = emailError(email);
  if (bad) return bad;
  const { error } = await db.auth.signInWithOtp({
    email: email.trim(),
    options: { shouldCreateUser: true, emailRedirectTo: callbackUrl(origin(), next) },
  });
  return error ? authMessage(error) : null;
}

export async function verifyEmailCode(db: SemitreeSupabase, email: string, code: string): Promise<string | null> {
  const token = normalizeCode(code);
  if (!token) return "Enter the code from the email. It is 6 digits.";
  const { error } = await db.auth.verifyOtp({ email: email.trim(), token, type: "email" });
  return codeMessage(error);
}

export async function sendPhoneCode(db: SemitreeSupabase, phone: string): Promise<string | null> {
  if (!PHONE_OTP_ENABLED) return "Phone sign-in isn't available yet.";
  const p = normalizePhone(phone);
  if (!p) return "Enter a mobile number, with the country code if it isn't Indian.";
  const { error } = await db.auth.signInWithOtp({ phone: p, options: { shouldCreateUser: true, channel: "sms" } });
  return error ? codeMessage(error) : null;
}

export async function verifyPhoneCode(db: SemitreeSupabase, phone: string, code: string): Promise<string | null> {
  if (!PHONE_OTP_ENABLED) return "Phone sign-in isn't available yet.";
  const p = normalizePhone(phone);
  const token = normalizeCode(code);
  if (!p) return "Enter a mobile number, with the country code if it isn't Indian.";
  if (!token) return "Enter the code from the text message. It is 6 digits.";
  const { error } = await db.auth.verifyOtp({ phone: p, token, type: "sms" });
  return codeMessage(error);
}
