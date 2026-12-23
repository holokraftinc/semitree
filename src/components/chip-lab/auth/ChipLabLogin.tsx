"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { useAuth } from "@/components/auth/context";
import { GoogleButton, OrDivider, destinationAfterSignIn } from "@/components/auth/AuthForms";
import { AuthCard, PageSpinner, useQueryParam } from "@/components/auth/pages/shared";
import { DesktopAppsNotice } from "@/components/chip-lab/DesktopAppsNotice";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { availableMethods, emailError, maskPhone, normalizePhone, sendEmailCode, sendPhoneCode, verifyEmailCode, verifyPhoneCode } from "@/lib/auth/provider";
import { ROUTES, safeNext, withNext } from "@/lib/auth/routes";
import { trackChipLabSignInStarted } from "@/lib/chip-lab/discovery";
import { reasonText } from "@/lib/chip-lab/session";

const RESEND_AFTER_S = 60;

function useCountdown(): [number, () => void] {
  const [left, setLeft] = useState(0);
  useEffect(() => {
    if (left <= 0) return;
    const t = setTimeout(() => setLeft((n) => n - 1), 1000);
    return () => clearTimeout(t);
  }, [left]);
  return [left, () => setLeft(RESEND_AFTER_S)];
}

/**
 * One-time code sign-in, by email or (when switched on) by phone. Step 1 sends the code; step 2 checks it and
 * starts the session. New addresses get an account, as with Google. `onSignedIn` is called after the session starts.
 */
function CodeForm({ channel, next, onSignedIn }: { channel: "email" | "phone"; next: string; onSignedIn: () => void }) {
  const { db } = useAuth();
  const [target, setTarget] = useState("");
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [left, restart] = useCountdown();
  const isEmail = channel === "email";

  const send = async (e?: FormEvent) => {
    e?.preventDefault();
    if (!db) return;
    const value = isEmail ? target.trim() : normalizePhone(target);
    const bad = isEmail ? emailError(target) : value ? null : "Enter a mobile number, with the country code if it isn't Indian.";
    if (bad || !value) return setError(bad);
    setBusy(true);
    setError(null);
    const err = isEmail ? await sendEmailCode(db, value, next) : await sendPhoneCode(db, value);
    setBusy(false);
    if (err) return setError(err);
    setSentTo(value);
    setCode("");
    restart();
  };

  const verify = async (e: FormEvent) => {
    e.preventDefault();
    if (!db || !sentTo) return;
    setBusy(true);
    setError(null);
    trackChipLabSignInStarted(isEmail ? "email_code" : "phone_code");
    const err = isEmail ? await verifyEmailCode(db, sentTo, code) : await verifyPhoneCode(db, sentTo, code);
    if (err) {
      setBusy(false);
      return setError(err);
    }
    onSignedIn();
  };

  if (!sentTo)
    return (
      <form onSubmit={send} noValidate className="space-y-3" data-testid={`${channel}-code-form`}>
        {isEmail ? (
          <Input label="Email" type="email" autoComplete="email" inputMode="email" value={target} onChange={(e) => setTarget(e.target.value)} data-testid="code-email" />
        ) : (
          <Input label="Mobile number" type="tel" autoComplete="tel" inputMode="tel" placeholder="98765 43210" value={target} onChange={(e) => setTarget(e.target.value)} data-testid="code-phone" />
        )}
        {error && <Alert variant="danger">{error}</Alert>}
        <Button type="submit" variant="outline" className="w-full" disabled={busy || !db} data-testid={`${channel}-send-code`}>
          {busy ? "Sending…" : isEmail ? "Email me a sign-in code" : "Text me a sign-in code"}
        </Button>
      </form>
    );

  return (
    <form onSubmit={verify} noValidate className="space-y-3" data-testid={`${channel}-verify-form`}>
      <p className="text-sm text-muted-foreground">
        We sent a code to <strong className="text-foreground">{isEmail ? sentTo : maskPhone(sentTo)}</strong>.{isEmail ? " The email also has a sign-in link; either works, in this browser." : ""} It expires soon, so use it now.
      </p>
      <Input label="Code" inputMode="numeric" autoComplete="one-time-code" maxLength={12} value={code} onChange={(e) => setCode(e.target.value)} data-testid="code-input" autoFocus />
      {error && <Alert variant="danger">{error}</Alert>}
      <Button type="submit" className="w-full" disabled={busy || code.trim().length < 6} data-testid={`${channel}-verify`}>
        {busy ? "Checking…" : "Sign in"}
      </Button>
      <div className="flex flex-wrap justify-between gap-2 text-sm">
        <button type="button" className="text-brand hover:underline disabled:text-muted-foreground disabled:no-underline" disabled={left > 0 || busy} onClick={() => void send()} data-testid="code-resend">
          {left > 0 ? `Send a new code in ${left}s` : "Send a new code"}
        </button>
        <button
          type="button"
          className="text-muted-foreground hover:underline"
          onClick={() => {
            setSentTo(null);
            setError(null);
          }}
        >
          {isEmail ? "Use a different email" : "Use a different number"}
        </button>
      </div>
    </form>
  );
}

/**
 * The Chip Lab sign-in page (/chip-lab/sign-in/?next=…&reason=…). It uses the site's one account system: the
 * same Google sign-in, plus one-time codes by email (and by phone once SMS is set up). After signing in the user
 * goes to the Chip Lab page they asked for (only a page on this site), through onboarding first if new.
 */
export function ChipLabLogin() {
  const { status, db } = useAuth();
  const router = useRouter();
  const nextParam = useQueryParam("next");
  const reason = useQueryParam("reason");
  const next = safeNext(nextParam, ROUTES.chipLab);
  const [going, setGoing] = useState(false);
  const started = useRef(false);
  const methods = availableMethods();

  // Signed in (already, by a code just now, or back from Google): go on to the page asked for, once.
  useEffect(() => {
    if (status !== "signed-in" || !db || nextParam === undefined || started.current) return;
    started.current = true;
    setGoing(true);
    void destinationAfterSignIn(db, next).then((dest) => router.replace(dest));
  }, [status, db, nextParam, next, router]);
  const finish = () => setGoing(true);

  if (status === "disabled")
    return (
      <AuthCard title="Chip Lab is not available">
        <p className="text-sm text-muted-foreground">Chip Lab needs an account, and sign-in is switched off on this version of the site.</p>
      </AuthCard>
    );
  if (status === "loading" || status === "signed-in" || going || nextParam === undefined) return <PageSpinner label="Checking your sign-in" />;

  return (
    <AuthCard title="Sign in to Chip Lab" intro={<span data-testid="chip-lab-reason">{reasonText(reason)}</span>}>
      <div className="space-y-4" data-testid="chip-lab-login">
        <p className="text-sm text-muted-foreground">
          Write, compile and simulate Verilog in your browser.{" "}
          <Link href={ROUTES.chipLab} className="font-medium text-brand hover:underline" data-testid="chip-lab-learn-more">
            See what Chip Lab offers
          </Link>
        </p>
        <GoogleButton next={next} onStart={() => trackChipLabSignInStarted("google")} />
        {methods.includes("email-code") && (
          <>
            <OrDivider />
            <CodeForm channel="email" next={next} onSignedIn={finish} />
          </>
        )}
        {methods.includes("phone-code") && (
          <>
            <OrDivider />
            <CodeForm channel="phone" next={next} onSignedIn={finish} />
          </>
        )}
        <p className="text-center text-sm text-muted-foreground">
          Prefer a password?{" "}
          <Link href={withNext(ROUTES.signIn, next)} className="font-medium text-brand hover:underline" onClick={() => trackChipLabSignInStarted("password")} data-testid="chip-lab-password-link">
            Sign in with email and password
          </Link>
        </p>
        <p className="text-center text-xs text-muted-foreground">New here? Any of these creates your free account. Lessons stay open without one.</p>
        <DesktopAppsNotice className="border-t border-border pt-5" />
        <p className="text-center text-sm">
          <Link href="/" className="font-medium text-brand hover:underline" data-testid="back-to-semitree">
            ← Back to Semitree
          </Link>
        </p>
      </div>
    </AuthCard>
  );
}
