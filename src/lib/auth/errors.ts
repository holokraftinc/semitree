/** Plain-language messages for Supabase Auth errors. Unknown errors get a general message, never raw internals. */
export interface AuthErrorLike {
  message?: string;
  code?: string;
  status?: number;
}

const BY_CODE: Record<string, string> = {
  invalid_credentials: "That email and password don't match. Check them, or reset your password.",
  email_not_confirmed: "Please confirm your email first. We sent you a link when you signed up.",
  user_already_exists: "An account with this email already exists. Sign in instead, or reset your password.",
  email_exists: "An account with this email already exists. Sign in instead, or reset your password.",
  weak_password: "Choose a stronger password: at least 8 characters, mixing letters and numbers.",
  same_password: "The new password must be different from the current one.",
  over_email_send_rate_limit: "Too many emails were sent just now. Please wait a few minutes and try again.",
  over_request_rate_limit: "Too many attempts. Please wait a minute and try again.",
  signup_disabled: "New sign-ups are switched off at the moment.",
  email_provider_disabled: "Email sign-in is switched off at the moment. Try Google.",
  provider_disabled: "This sign-in method is switched off at the moment.",
  otp_expired: "This link has expired or was already used. Ask for a new one.",
  flow_state_expired: "This sign-in took too long. Please start again.",
  flow_state_not_found: "This link was opened in a different browser from the one you started in, or was already used. If you were confirming your email, it is confirmed: just sign in.",
  bad_code_verifier: "This link was opened in a different browser from the one you started in. If you were confirming your email, it is confirmed: just sign in.",
  session_not_found: "Your session has ended. Please sign in again.",
  reauthentication_needed: "For your security, sign in again before changing your password.",
  identity_already_exists: "This Google account is already linked to another Semitree account.",
};

export function authMessage(err: AuthErrorLike | null | undefined, fallback = "Something went wrong. Please try again."): string {
  if (!err) return fallback;
  if (err.code && BY_CODE[err.code]) return BY_CODE[err.code];
  const m = (err.message ?? "").toLowerCase();
  if (m.includes("invalid login credentials")) return BY_CODE.invalid_credentials;
  if (m.includes("email not confirmed")) return BY_CODE.email_not_confirmed;
  if (m.includes("already registered")) return BY_CODE.user_already_exists;
  if (m.includes("password should be") || m.includes("password is too")) return BY_CODE.weak_password;
  if (m.includes("rate limit")) return BY_CODE.over_request_rate_limit;
  if (m.includes("code verifier")) return BY_CODE.bad_code_verifier;
  if (m.includes("expired")) return BY_CODE.otp_expired;
  if (m.includes("failed to fetch") || m.includes("network")) return "Couldn't reach the sign-in service. Check your connection and try again.";
  return fallback;
}

/** Errors that come back in the callback URL (?error=…&error_description=…), e.g. a cancelled Google sign-in. */
export function callbackErrorMessage(code: string | null, description: string | null): string {
  if (code === "access_denied") return description?.toLowerCase().includes("expired") ? BY_CODE.otp_expired : "Sign-in was cancelled.";
  if (code && BY_CODE[code]) return BY_CODE[code];
  return "Sign-in didn't complete. Please try again.";
}

export const PASSWORD_MIN = 8;

export function passwordError(pw: string): string | null {
  if (pw.length < PASSWORD_MIN) return `At least ${PASSWORD_MIN} characters.`;
  if (pw.length > 72) return "At most 72 characters.";
  if (!/[A-Za-z]/.test(pw) || !/[0-9]/.test(pw)) return "Use both letters and numbers.";
  return null;
}
