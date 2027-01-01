"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Alert } from "@/components/ui/Alert";
import { ButtonLink } from "@/components/ui/Button";
import { resendConfirmation } from "@/lib/auth/actions";
import { authMessage, callbackErrorMessage } from "@/lib/auth/errors";
import { ROUTES, isRoute, safeNext, withNext } from "@/lib/auth/routes";
import { useAuth } from "../context";
import { ForgotPasswordForm, GoogleButton, NewPasswordForm, OrDivider, SignInForm, SignUpForm, destinationAfterSignIn } from "../AuthForms";
import { AuthCard, PageSpinner, useQueryParam } from "./shared";

/** Already signed in: go on to `next` (or onboarding first). */
function useSkipIfSignedIn(next: string | null | undefined) {
  const { status, db } = useAuth();
  const router = useRouter();
  useEffect(() => {
    if (status === "signed-in" && db && next !== undefined) void destinationAfterSignIn(db, next).then((d) => router.replace(d));
  }, [status, db, next, router]);
  return status === "signed-in" || status === "loading";
}

export function SignInPage() {
  const next = useQueryParam("next");
  const router = useRouter();
  const waiting = useSkipIfSignedIn(next);
  if (waiting || next === undefined) return <PageSpinner />;
  return (
    <AuthCard title="Sign in" intro="Save explorations, notes, bookmarks and your learning progress. Everything else on Semitree works without an account.">
      <div className="space-y-4">
        <GoogleButton next={next} />
        <OrDivider />
        <SignInForm next={next} onSignedIn={(d) => router.replace(d)} />
        <p className="text-center text-sm text-muted-foreground">
          New to Semitree?{" "}
          <Link href={withNext(ROUTES.signUp, next)} className="font-medium text-brand hover:underline">
            Create an account
          </Link>
        </p>
        {/* Students who came through Chip Lab may have no password, and need the way back into an examination. */}
        {next?.startsWith("/college/") && (
          <p className="text-center text-sm text-muted-foreground">
            No password?{" "}
            <Link href={withNext(ROUTES.chipLabSignIn, next)} className="font-medium text-brand hover:underline" data-testid="sign-in-with-code">
              Sign in with a code by email
            </Link>
          </p>
        )}
      </div>
    </AuthCard>
  );
}

export function SignUpPage() {
  const next = useQueryParam("next");
  const router = useRouter();
  const { db } = useAuth();
  const waiting = useSkipIfSignedIn(next);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [resent, setResent] = useState<string | null>(null);
  if (sentTo)
    return (
      <AuthCard title="Check your email">
        <div className="space-y-4 text-sm" data-testid="check-email">
          <p>
            We sent a confirmation link to <strong>{sentTo}</strong>. Open it in this browser to finish creating your account. Then you&apos;ll set up your profile.
          </p>
          <p className="text-muted-foreground">No email after a few minutes? Check your spam folder, or send it again.</p>
          {resent && <Alert variant={resent === "sent" ? "success" : "danger"}>{resent === "sent" ? "We sent the link again." : resent}</Alert>}
          <button
            type="button"
            className="font-medium text-brand hover:underline"
            onClick={async () => {
              if (!db) return;
              const e = await resendConfirmation(db, sentTo, next);
              setResent(e ?? "sent");
            }}
          >
            Send the link again
          </button>
        </div>
      </AuthCard>
    );
  if (waiting || next === undefined) return <PageSpinner />;
  return (
    <AuthCard title="Create your account" intro="Free. You can read the lessons and take quizzes without one; an account saves your work and progress.">
      <div className="space-y-4">
        <GoogleButton next={next} label="Sign up with Google" />
        <OrDivider />
        <SignUpForm next={next} onDone={(r) => (r.needsConfirmation ? setSentTo(r.email) : router.replace(withNext(ROUTES.onboarding, next)))} />
        <p className="text-center text-sm text-muted-foreground">
          Already have an account?{" "}
          <Link href={withNext(ROUTES.signIn, next)} className="font-medium text-brand hover:underline">
            Sign in
          </Link>
        </p>
      </div>
    </AuthCard>
  );
}

export function ForgotPasswordPage() {
  return (
    <AuthCard title="Reset your password" intro="Enter the email you signed up with. We'll send a link to choose a new password.">
      <div className="space-y-4">
        <ForgotPasswordForm />
        <p className="text-center text-sm">
          <Link href={ROUTES.signIn} className="text-brand hover:underline">
            Back to sign in
          </Link>
        </p>
      </div>
    </AuthCard>
  );
}

/** Reached from the emailed reset link, through the callback page, with a short recovery session. */
export function ResetPasswordPage() {
  const { status, notify } = useAuth();
  const router = useRouter();
  if (status === "loading") return <PageSpinner />;
  if (status !== "signed-in")
    return (
      <AuthCard title="Choose a new password">
        <Alert variant="warning">This reset link has expired or was already used. Ask for a new one.</Alert>
        <ButtonLink href={ROUTES.forgot} className="mt-4">
          Send a new link
        </ButtonLink>
      </AuthCard>
    );
  return (
    <AuthCard title="Choose a new password">
      <NewPasswordForm
        onDone={() => {
          notify("Your password is changed.");
          router.replace(ROUTES.dashboard);
        }}
      />
    </AuthCard>
  );
}

/**
 * Where Google sign-in, email confirmation and password-reset links land.
 * The browser client exchanges the one-time `?code=` for a session (PKCE: it
 * only works in the browser that started the sign-in), then this page moves on
 * to a safe `next`, via onboarding when the profile is not finished.
 */
export function CallbackPage() {
  const { db } = useAuth();
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const started = useRef(false);

  useEffect(() => {
    if (!db || started.current) return;
    started.current = true;
    const q = new URLSearchParams(window.location.search);
    const h = new URLSearchParams(window.location.hash.slice(1));
    const errCode = q.get("error_code") ?? q.get("error") ?? h.get("error_code") ?? h.get("error");
    if (errCode) {
      setError(callbackErrorMessage(errCode, q.get("error_description") ?? h.get("error_description")));
      return;
    }
    const next = q.get("next");
    void (async () => {
      // initialize() resolves once the client has handled the code in the URL (or found none).
      const { error: initError } = await db.auth.initialize();
      const { data } = await db.auth.getSession();
      if (!data.session) {
        // Most often a link opened in another browser than the one that asked for it (PKCE needs the same browser).
        // For a sign-up confirmation the email is confirmed anyway, so signing in works.
        setError(initError ? authMessage(initError, "This sign-in link didn't work. Please try again.") : "This sign-in link didn't work. Please try again.");
        return;
      }
      const dest = isRoute(safeNext(next, ""), ROUTES.reset) ? ROUTES.reset : await destinationAfterSignIn(db, next);
      router.replace(dest);
    })();
  }, [db, router]);

  if (!error) return <PageSpinner label="Signing you in" />;
  return (
    <AuthCard title="Sign-in didn't finish">
      <div className="space-y-4" data-testid="callback-error">
        <Alert variant="warning">{error}</Alert>
        <ButtonLink href={ROUTES.signIn}>Go to sign in</ButtonLink>
      </div>
    </AuthCard>
  );
}
