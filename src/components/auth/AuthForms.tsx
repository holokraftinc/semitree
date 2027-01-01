"use client";

import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import type { SemitreeSupabase } from "@/lib/supabase/client";
import { cn } from "@/lib/utils/cn";
import { requestPasswordReset, resendConfirmation, signInWithGoogle, signInWithPassword, signUp, updatePassword } from "@/lib/auth/actions";
import { PASSWORD_MIN, passwordError } from "@/lib/auth/errors";
import { ROUTES, innerNext, isRoute, safeNext, withNext } from "@/lib/auth/routes";
import { useAuth } from "./context";

/** Where to go after signing in: onboarding first if the profile isn't finished. */
export async function destinationAfterSignIn(db: SemitreeSupabase, next: string | null | undefined): Promise<string> {
  const { data } = await db.auth.getUser();
  const id = data.user?.id;
  if (!id) return ROUTES.signIn;
  const { data: p } = await db.from("profiles").select("onboarding_completed").eq("id", id).maybeSingle();
  let dest = safeNext(next);
  // Never wrap onboarding in onboarding: unwrap a next that already goes there.
  if (isRoute(dest, ROUTES.onboarding)) dest = safeNext(innerNext(dest));
  return p?.onboarding_completed ? dest : withNext(ROUTES.onboarding, dest);
}

export const GoogleMark = () => (
  <svg viewBox="0 0 24 24" className="h-4 w-4" aria-hidden="true">
    <path fill="#4285F4" d="M23.5 12.3c0-.8-.1-1.6-.2-2.3H12v4.4h6.5a5.6 5.6 0 0 1-2.4 3.6v3h3.9c2.2-2 3.5-5 3.5-8.7z" />
    <path fill="#34A853" d="M12 24c3.2 0 6-1.1 7.9-2.9l-3.9-3c-1 .7-2.4 1.2-4 1.2-3.1 0-5.7-2.1-6.6-4.9h-4v3.1A12 12 0 0 0 12 24z" />
    <path fill="#FBBC05" d="M5.4 14.4a7.2 7.2 0 0 1 0-4.7V6.6h-4a12 12 0 0 0 0 10.9l4-3.1z" />
    <path fill="#EA4335" d="M12 4.8c1.8 0 3.3.6 4.6 1.8l3.4-3.4A12 12 0 0 0 1.4 6.6l4 3.1C6.3 6.9 8.9 4.8 12 4.8z" />
  </svg>
);

export function GoogleButton({
  next,
  label = "Continue with Google",
  className,
  testId = "google-sign-in",
  onStart,
}: {
  next?: string | null;
  label?: string;
  className?: string;
  testId?: string;
  /** Called when the button is pressed, before the browser leaves for Google. */
  onStart?: () => void;
}) {
  const { db } = useAuth();
  // In a page whose HTML already holds the button (the Chip Lab overview) it is disabled until the app runs. It has to
  // be enabled by a render after the first one: React doesn't correct attributes that differ while it starts.
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="space-y-2">
      <Button
        type="button"
        variant="outline"
        className={cn("w-full", className)}
        disabled={!ready || !db || busy}
        data-testid={testId}
        onClick={async () => {
          if (!db) return;
          onStart?.();
          setBusy(true);
          setError(null);
          const e = await signInWithGoogle(db, next);
          if (e) {
            setError(e);
            setBusy(false);
          }
        }}
      >
        <GoogleMark />
        {busy ? "Opening Google…" : label}
      </Button>
      {error && <Alert variant="danger">{error}</Alert>}
    </div>
  );
}

export function OrDivider() {
  return (
    <div className="flex items-center gap-3 text-xs text-muted-foreground" aria-hidden="true">
      <span className="h-px flex-1 bg-border" />
      or
      <span className="h-px flex-1 bg-border" />
    </div>
  );
}

/** Email and password sign-in. `onSignedIn` gets the destination (onboarding first when unfinished). */
export function SignInForm({ next, onSignedIn }: { next?: string | null; onSignedIn: (destination: string) => void }) {
  const { db } = useAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [unconfirmed, setUnconfirmed] = useState(false);
  const [resent, setResent] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!db) return;
    setBusy(true);
    setError(null);
    setUnconfirmed(false);
    const err = await signInWithPassword(db, email, password);
    if (err) {
      setError(err);
      setUnconfirmed(err.startsWith("Please confirm your email"));
      setBusy(false);
      return;
    }
    onSignedIn(await destinationAfterSignIn(db, next));
  };

  return (
    <form onSubmit={submit} className="space-y-4" data-testid="sign-in-form" noValidate>
      <Input label="Email" type="email" name="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
      <Input label="Password" type="password" name="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
      <div className="flex justify-end text-sm">
        <Link href={ROUTES.forgot} className="text-brand hover:underline">
          Forgot your password?
        </Link>
      </div>
      {error && (
        <Alert variant="danger">
          {error}
          {unconfirmed && db && (
            <button
              type="button"
              className="ml-1 font-semibold text-brand underline"
              onClick={async () => {
                const e2 = await resendConfirmation(db, email, next);
                if (e2) setError(e2);
                else setResent(true);
              }}
            >
              Send the link again
            </button>
          )}
        </Alert>
      )}
      {resent && <Alert variant="success">We sent a new confirmation link to {email.trim()}.</Alert>}
      <Button type="submit" className="w-full" disabled={busy || !email.trim() || !password} data-testid="sign-in-submit">
        {busy ? "Signing in…" : "Sign in"}
      </Button>
    </form>
  );
}

export function SignUpForm({ next, onDone }: { next?: string | null; onDone: (r: { email: string; needsConfirmation: boolean }) => void }) {
  const { db } = useAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [agree, setAgree] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [touched, setTouched] = useState(false);
  const pwError = touched ? passwordError(password) : null;
  const confirmError = touched && confirm !== password ? "The passwords don't match." : null;
  const emailError = touched && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) ? "Enter a valid email address." : null;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setTouched(true);
    if (!db || passwordError(password) || confirm !== password || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) || !agree) return;
    setBusy(true);
    setError(null);
    const r = await signUp(db, email, password, next);
    setBusy(false);
    if (r.error) setError(r.error);
    else onDone({ email: email.trim(), needsConfirmation: r.needsConfirmation });
  };

  return (
    <form onSubmit={submit} className="space-y-4" data-testid="sign-up-form" noValidate>
      <Input label="Email" type="email" name="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} error={emailError ?? undefined} />
      <Input
        label="Password"
        type="password"
        name="new-password"
        autoComplete="new-password"
        required
        value={password}
        onChange={(e) => setPassword(e.target.value)}
        help={`At least ${PASSWORD_MIN} characters, with letters and numbers.`}
        error={pwError ?? undefined}
      />
      <Input label="Confirm password" type="password" name="confirm-password" autoComplete="new-password" required value={confirm} onChange={(e) => setConfirm(e.target.value)} error={confirmError ?? undefined} />
      <label className="flex items-start gap-2 text-sm text-muted-foreground">
        <input type="checkbox" className="mt-1" checked={agree} onChange={(e) => setAgree(e.target.checked)} data-testid="sign-up-agree" />
        <span>
          I agree that Semitree stores my account details to run my account. My email is never shown to anyone. See the{" "}
          <Link href="/privacy/" className="text-brand hover:underline">
            privacy notice
          </Link>
          .
        </span>
      </label>
      {touched && !agree && <p className="text-xs font-medium text-danger">Please tick the box to continue.</p>}
      {error && <Alert variant="danger">{error}</Alert>}
      <Button type="submit" className="w-full" disabled={busy} data-testid="sign-up-submit">
        {busy ? "Creating your account…" : "Create account"}
      </Button>
    </form>
  );
}

export function ForgotPasswordForm() {
  const { db } = useAuth();
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (sent)
    return (
      <Alert variant="success">
        If an account exists for {email.trim()}, we sent it a link to choose a new password. The link works once and expires after an hour. Open it in this browser.
      </Alert>
    );
  return (
    <form
      className="space-y-4"
      data-testid="forgot-form"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!db || !email.trim()) return;
        setBusy(true);
        const err = await requestPasswordReset(db, email);
        setBusy(false);
        if (err) setError(err);
        else setSent(true);
      }}
    >
      <Input label="Email" type="email" name="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
      {error && <Alert variant="danger">{error}</Alert>}
      <Button type="submit" className="w-full" disabled={busy || !email.trim()} data-testid="forgot-submit">
        {busy ? "Sending…" : "Send reset link"}
      </Button>
    </form>
  );
}

/** New password: used by the reset page (after the emailed link) and by account settings. */
export function NewPasswordForm({ onDone, submitLabel = "Save new password" }: { onDone: () => void; submitLabel?: string }) {
  const { db } = useAuth();
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [touched, setTouched] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pwError = touched ? passwordError(password) : null;
  const confirmError = touched && confirm !== password ? "The passwords don't match." : null;
  return (
    <form
      className="space-y-4"
      data-testid="new-password-form"
      noValidate
      onSubmit={async (e) => {
        e.preventDefault();
        setTouched(true);
        if (!db || passwordError(password) || confirm !== password) return;
        setBusy(true);
        setError(null);
        const err = await updatePassword(db, password);
        setBusy(false);
        if (err) setError(err);
        else {
          setPassword("");
          setConfirm("");
          setTouched(false);
          onDone();
        }
      }}
    >
      <Input
        label="New password"
        type="password"
        name="new-password"
        autoComplete="new-password"
        value={password}
        onChange={(e) => setPassword(e.target.value)}
        help={`At least ${PASSWORD_MIN} characters, with letters and numbers.`}
        error={pwError ?? undefined}
      />
      <Input label="Confirm new password" type="password" name="confirm-password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} error={confirmError ?? undefined} />
      {error && <Alert variant="danger">{error}</Alert>}
      <Button type="submit" disabled={busy} data-testid="new-password-submit">
        {busy ? "Saving…" : submitLabel}
      </Button>
    </form>
  );
}
