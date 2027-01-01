"use client";

import { useEffect, useState, type FormEvent } from "react";
import { GoogleMark, OrDivider } from "@/components/auth/AuthForms";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { Container } from "@/components/ui/Container";
import { Input } from "@/components/ui/Input";
import { emailError } from "@/lib/auth/provider";
import { useDesktop } from "../../components/Shell";
import { callAccount, failureMessage } from "../../lib/account";
import { goTo } from "../../lib/bridge";

const RESEND_AFTER_S = 60;

/** Signs in to the person's Semitree account, the one they use on the website: with Google in their browser, or a code by email. */
export default function SignIn() {
  const { account } = useDesktop();
  const [waiting, setWaiting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const current = account?.account;
  const switching = !!current && account.state !== "expired";

  const google = async () => {
    setWaiting(true);
    setError(null);
    const { failure } = await callAccount("sign_in_google");
    // With another account's projects to open, this window has closed by now.
    if (!failure) return goTo("/");
    setWaiting(false);
    if (failure.code !== "cancelled") setError(failureMessage(failure));
  };

  if (!account) return null;
  return (
    <Container className="py-12">
      <div className="mx-auto max-w-md rounded-xl border border-border bg-card p-6 shadow-card sm:p-8">
        <h1 className="text-2xl font-bold tracking-tight">{switching ? "Use another account" : "Sign in to Semitree"}</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          {switching ? `${current.email} is signed out when the other account signs in. Its projects stay on this Mac, closed, and are not mixed with the other account's.` : "Use the same account as on semitree.in. Signing in needs the internet; working on your projects afterwards doesn't."}
        </p>
        <div className="mt-6 space-y-5" data-testid="sign-in">
          {!account.available && <Alert variant="warning">This build of the app has no sign-in. Your projects on this Mac work without it.</Alert>}
          {error && <Alert variant="danger" data-testid="sign-in-error">{error}</Alert>}
          {waiting ? (
            <div className="space-y-3 text-center" data-testid="google-waiting">
              <p className="text-sm">Finish signing in to Google in your browser. This window goes on by itself.</p>
              <Button variant="outline" onClick={() => void callAccount("cancel_sign_in")} data-testid="google-cancel">
                Cancel
              </Button>
            </div>
          ) : (
            <>
              <Button variant="outline" className="w-full" disabled={!account.available} onClick={() => void google()} data-testid="google-sign-in">
                <GoogleMark />
                Continue with Google
              </Button>
              <OrDivider />
              <EmailCode available={account.available} />
            </>
          )}
        </div>
      </div>
    </Container>
  );
}

function EmailCode({ available }: { available: boolean }) {
  const [email, setEmail] = useState("");
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [unknown, setUnknown] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [left, setLeft] = useState(0);
  useEffect(() => {
    if (left <= 0) return;
    const t = setTimeout(() => setLeft(left - 1), 1000);
    return () => clearTimeout(t);
  }, [left]);

  const send = async (to: string, create: boolean) => {
    const bad = emailError(to);
    if (bad) return setError(bad);
    setBusy(true);
    setError(null);
    setUnknown(null);
    const { failure } = await callAccount("send_code", { email: to, create });
    setBusy(false);
    // Supabase's answer for an address without an account, when it may not make one.
    if (failure?.code === "otp_disabled" && !create) return setUnknown(to.trim());
    if (failure) return setError(failureMessage(failure));
    setSentTo(to.trim());
    setCode("");
    setLeft(RESEND_AFTER_S);
  };
  const verify = async (e: FormEvent) => {
    e.preventDefault();
    if (!sentTo) return;
    setBusy(true);
    setError(null);
    const { failure } = await callAccount("verify_code", { email: sentTo, code });
    if (!failure) return goTo("/");
    setBusy(false);
    setError(failureMessage(failure));
  };

  if (!sentTo)
    return (
      <form
        className="space-y-3"
        noValidate
        data-testid="email-code-form"
        onSubmit={(e) => {
          e.preventDefault();
          void send(email, false);
        }}
      >
        <Input
          label="Email"
          type="email"
          autoComplete="email"
          value={email}
          onChange={(e) => {
            setEmail(e.target.value);
            setUnknown(null);
          }}
          data-testid="code-email"
        />
        {error && <Alert variant="danger" data-testid="code-error">{error}</Alert>}
        {unknown ? (
          <Alert variant="info" data-testid="code-unknown">
            <p>There is no Semitree account for {unknown}. Check the address, or create an account with it.</p>
            <Button type="button" size="sm" className="mt-2" disabled={busy} onClick={() => void send(unknown, true)} data-testid="code-create">
              Create an account
            </Button>
          </Alert>
        ) : (
          <Button type="submit" variant="outline" className="w-full" disabled={busy || !available} data-testid="email-send-code">
            {busy ? "Sending…" : "Email me a sign-in code"}
          </Button>
        )}
      </form>
    );
  return (
    <form className="space-y-3" noValidate onSubmit={(e) => void verify(e)} data-testid="email-verify-form">
      <p className="text-sm text-muted-foreground">
        We sent a code to <strong className="text-foreground">{sentTo}</strong>. Type it here; the link in the email is for the website and doesn&apos;t sign in this app.
      </p>
      <Input label="Code" inputMode="numeric" autoComplete="one-time-code" maxLength={12} value={code} onChange={(e) => setCode(e.target.value)} data-testid="code-input" autoFocus />
      {error && <Alert variant="danger" data-testid="code-error">{error}</Alert>}
      <Button type="submit" className="w-full" disabled={busy || code.trim().length < 6} data-testid="email-verify">
        {busy ? "Checking…" : "Sign in"}
      </Button>
      <div className="flex justify-between gap-2 text-sm">
        <button type="button" className="text-brand hover:underline disabled:text-muted-foreground disabled:no-underline" disabled={left > 0 || busy} onClick={() => void send(sentTo, false)} data-testid="code-resend">
          {left > 0 ? `Send a new code in ${left} s` : "Send a new code"}
        </button>
        <button
          type="button"
          className="text-brand hover:underline"
          onClick={() => {
            setSentTo(null);
            setError(null);
          }}
        >
          Use another address
        </button>
      </div>
    </form>
  );
}
