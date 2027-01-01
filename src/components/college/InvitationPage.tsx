"use client";

import { useRouter } from "next/navigation";
import { useEffect, useLayoutEffect, useState } from "react";
import { Alert } from "@/components/ui/Alert";
import { Button, ButtonLink } from "@/components/ui/Button";
import { AuthCard, PageSpinner } from "@/components/auth/pages/shared";
import { useAuth } from "@/components/auth/context";
import { resendConfirmation } from "@/lib/auth/actions";
import { ROUTES, withNext } from "@/lib/auth/routes";
import { acceptInvitation, mailNotices, openInvitation, type InvitationAnswer, type OpenedInvitation } from "@/lib/college/api";
import { forgetToken, keepToken, keptToken, tokenFromHash } from "@/lib/college/invitation-token";
import { COLLEGE, manageHref } from "@/lib/college/routes";
import { aRole, day } from "@/lib/college/text";

// The token has to leave the address bar before anything reads it. On the server there is no layout effect to run.
const useBrowserLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

/** Where an invitation link leads. Works signed out: it says who invites, then signs in or up and comes back. */
export function InvitationPage() {
  const { status, db, user, signOut } = useAuth();
  const router = useRouter();
  const [token, setToken] = useState<string | null | undefined>(undefined);
  // Counts the links opened in this tab, so that opening the same one again asks the database again.
  const [opened, setOpened] = useState(0);
  const [view, setView] = useState<OpenedInvitation | null>(null);
  const [answer, setAnswer] = useState<InvitationAnswer | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [resent, setResent] = useState<string | null>(null);

  useBrowserLayoutEffect(() => {
    const read = () => {
      const t = tokenFromHash(window.location.hash);
      if (window.location.hash) window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search);
      if (t) keepToken(window.localStorage, t);
      setAnswer(null);
      setView(null);
      // A broken link is a broken link, even if another one is kept here.
      setToken(t ?? keptToken(window.localStorage));
      setOpened((n) => n + 1);
    };
    read();
    const again = () => window.location.hash && read();
    window.addEventListener("hashchange", again);
    return () => window.removeEventListener("hashchange", again);
  }, []);

  const uid = user?.id ?? null;
  useEffect(() => {
    if (!db || !token || status === "loading") return;
    let live = true;
    setError(null);
    void openInvitation(db, token).then((r) => {
      if (!live) return;
      if (r.error !== null) setError(r.error);
      else {
        setView(r.data);
        if (r.data.status !== "open" && r.data.status !== "expired") forgetToken(window.localStorage);
      }
    });
    return () => {
      live = false;
    };
  }, [db, token, opened, status, uid]);

  const reply = async (accept: boolean) => {
    if (!db || !token) return;
    setBusy(true);
    setError(null);
    const r = await acceptInvitation(db, token, accept);
    setBusy(false);
    if (r.error !== null) return setError(r.error);
    setAnswer(r.data);
    if (r.data.status === "joined" || r.data.status === "declined") {
      forgetToken(window.localStorage);
      mailNotices(db);
    }
  };

  const say = (title: string, body: React.ReactNode, state: string, actions?: React.ReactNode) => (
    <AuthCard title={title}>
      <div className="space-y-5 text-sm" data-testid="invitation" data-state={state}>
        <div className="space-y-2 text-muted-foreground">{body}</div>
        {error && <Alert variant="danger">{error}</Alert>}
        {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
      </div>
    </AuthCard>
  );
  const home = (
    <ButtonLink href={COLLEGE.home} variant="outline">
      My colleges
    </ButtonLink>
  );
  const college = view?.institution ?? "The college";

  if (token === undefined || status === "loading") return <PageSpinner label="Opening the invitation" />;
  if (!token)
    return say(
      "This invitation link isn't valid",
      <>
        <p>The link is incomplete, or a newer one replaced it. Open the latest email from your college again, or copy the whole link.</p>
        <p>If you already have a Semitree account with the invited address, open invitations are also listed under My colleges.</p>
      </>,
      "invalid",
      home,
    );
  if (error && !view) return say("The invitation couldn't be opened", <p>Try again in a moment.</p>, "error", <Button onClick={() => window.location.reload()}>Try again</Button>);
  if (!view) return <PageSpinner label="Opening the invitation" />;

  const state = answer?.status === "joined" ? "joined" : answer && answer.status !== "wrong_account" && answer.status !== "unconfirmed" ? answer.status : view.status;
  switch (state) {
    case "joined":
      return say(
        `You joined ${college}`,
        <p>
          You are now {aRole(view.role)}
          {view.department ? ` in ${view.department}` : ""}. The invitation is used up, and nobody else can use its link.
        </p>,
        "joined",
        <>
          {(view.role === "institution_admin" || view.role === "department_admin") && answer?.institution_id && <ButtonLink href={manageHref(answer.institution_id)}>Manage the college</ButtonLink>}
          {home}
          <ButtonLink href={ROUTES.chipLab} variant="outline">
            Open Chip Lab
          </ButtonLink>
        </>,
      );
    case "invalid":
      return say("This invitation link isn't valid", <p>It is incomplete, or a newer one replaced it. Open the latest email from your college, or ask the college to send the invitation again.</p>, "invalid", home);
    case "expired":
      return say(
        "This invitation has expired",
        <p>
          The invitation from {college} ended{view.expires_at ? ` on ${day(view.expires_at)}` : ""}. Ask the college to send it again.
        </p>,
        "expired",
        home,
      );
    case "accepted":
      return say("This invitation was already accepted", <p>An invitation works once. If you accepted it, {college} is listed under My colleges.</p>, "accepted", home);
    case "revoked":
      return say("This invitation was cancelled", <p>{college} cancelled it. If you think that is a mistake, ask the college for a new one.</p>, "revoked", home);
    case "declined":
      return say("You declined this invitation", <p>If you change your mind, ask {college} for a new one.</p>, "declined", home);
    case "closed":
      return say(`${college} isn't open at the moment`, <p>Nobody can join it right now. Try the link again later, or ask the college.</p>, "closed", home);
  }

  const what = (
    <p className="text-base text-foreground">
      <strong>{college}</strong> invited you to join as {aRole(view.role)}
      {view.department ? ` in ${view.department}` : ""}.
    </p>
  );
  if (status !== "signed-in" || view.account === "signed_out")
    return (
      <AuthCard title="You're invited">
        <div className="space-y-5 text-sm" data-testid="invitation" data-state="signed_out">
          {what}
          <p className="text-muted-foreground">
            The invitation is for <strong className="text-foreground">{view.email_hint}</strong>. Use that address, then you can accept it here.
          </p>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="rounded-lg border border-border p-4">
              <h2 className="font-semibold">I have a Semitree account</h2>
              <p className="mt-1 text-muted-foreground">Your designs and progress stay as they are.</p>
              <ButtonLink href={withNext(ROUTES.signIn, COLLEGE.invitation)} className="mt-3 w-full" data-testid="invitation-sign-in">
                Sign in
              </ButtonLink>
            </div>
            <div className="rounded-lg border border-border p-4">
              <h2 className="font-semibold">I&apos;m new to Semitree</h2>
              <p className="mt-1 text-muted-foreground">Create a free account with the invited address.</p>
              <ButtonLink href={withNext(ROUTES.signUp, COLLEGE.invitation)} variant="outline" className="mt-3 w-full" data-testid="invitation-sign-up">
                Sign up
              </ButtonLink>
            </div>
          </div>
          {view.expires_at && <p className="text-xs text-muted-foreground">Open until {day(view.expires_at)}.</p>}
        </div>
      </AuthCard>
    );
  if (view.account === "other" || answer?.status === "wrong_account")
    return say(
      "This invitation is for another account",
      <>
        {what}
        <p>
          It was sent to <strong className="text-foreground">{view.email_hint}</strong>. You are signed in as <strong className="text-foreground">{user?.email}</strong>.
        </p>
      </>,
      "wrong_account",
      <>
        <Button
          data-testid="switch-account"
          onClick={async () => {
            await signOut("local");
            router.replace(withNext(ROUTES.signIn, COLLEGE.invitation));
          }}
        >
          Use another account
        </Button>
        {home}
      </>,
    );
  if (view.account === "unconfirmed" || answer?.status === "unconfirmed")
    return say(
      "Confirm your email address first",
      <>
        {what}
        <p>We sent you a confirmation link when you signed up. Open it, then come back to this page.</p>
        {resent && <p>{resent}</p>}
      </>,
      "unconfirmed",
      <Button
        onClick={async () => {
          if (!db || !user?.email) return;
          const e = await resendConfirmation(db, user.email, COLLEGE.invitation);
          setResent(e ?? "We sent the link again.");
        }}
      >
        Send the link again
      </Button>,
    );
  return say(
    "You're invited",
    <>
      {what}
      <p>
        You are signed in as {user?.email}. If you accept, the college sees your name and email address, and what you do in its courses. It doesn&apos;t see your own Chip Lab designs.
      </p>
      {view.expires_at && <p className="text-xs">Open until {day(view.expires_at)}.</p>}
    </>,
    "ready",
    <>
      <Button disabled={busy} onClick={() => void reply(true)} data-testid="invitation-accept">
        {busy ? "Joining…" : "Accept and join"}
      </Button>
      <Button variant="outline" disabled={busy} onClick={() => void reply(false)} data-testid="invitation-decline">
        Decline
      </Button>
    </>,
  );
}

