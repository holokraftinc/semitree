"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { ButtonLink } from "@/components/ui/Button";
import { Container } from "@/components/ui/Container";
import { Spinner } from "@/components/ui/Loading";
import { ROUTES, currentPath, withNext } from "@/lib/auth/routes";
import { signedOutOnPurpose, useAuth } from "../context";

/** A query parameter, read after the page loads (the pages are static, so there is no server to read it). */
export function useQueryParam(name: string): string | null | undefined {
  const [v, setV] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    setV(new URLSearchParams(window.location.search).get(name));
  }, [name]);
  return v;
}

export function AuthCard({ title, intro, children, wide = false }: { title: string; intro?: ReactNode; children: ReactNode; wide?: boolean }) {
  return (
    <Container className="py-12">
      <div className={wide ? "mx-auto max-w-3xl" : "mx-auto max-w-md"}>
        <div className="rounded-xl border border-border bg-card p-6 shadow-card sm:p-8">
          <h1 className="text-2xl font-bold tracking-tight">{title}</h1>
          {intro && <div className="mt-2 text-sm text-muted-foreground">{intro}</div>}
          <div className="mt-6">{children}</div>
        </div>
      </div>
    </Container>
  );
}

export function PageSpinner({ label = "Loading your account" }: { label?: string }) {
  return (
    <Container className="flex justify-center py-24">
      <Spinner label={label} />
    </Container>
  );
}

/** Set just before signing out from an account page, so the page doesn't also send the user to sign in. */
let leaving = false;
export function leaveAccountPage(): void {
  leaving = true;
  setTimeout(() => (leaving = false), 5000);
}

/**
 * Account pages: send a signed-out visitor to sign in (and back here
 * afterwards), and a user with an unfinished profile to onboarding first.
 * This only shapes navigation; the data itself is protected by the database.
 *
 * `keep` is for pages with long forms. When the session ends while such a page is open, it isn't left: what was
 * typed stays, out of sight, until the same person has signed in again. Somebody else gets a fresh page.
 */
export function RequireAccount({ children, allowIncomplete = false, keep = false }: { children: ReactNode; allowIncomplete?: boolean; keep?: boolean }) {
  const { status, profile, user } = useAuth();
  const router = useRouter();
  const openedBy = useRef<string | null>(null);
  const needsOnboarding = status === "signed-in" && !allowIncomplete && !profile?.onboarding_completed;
  if (status === "signed-in" && !needsOnboarding && user) openedBy.current = user.id;
  const ended = keep && status === "signed-out" && openedBy.current !== null && !leaving && !signedOutOnPurpose.current;
  useEffect(() => {
    if (leaving || ended) return;
    if (status === "signed-out") router.replace(withNext(ROUTES.signIn, currentPath()));
    else if (needsOnboarding) router.replace(withNext(ROUTES.onboarding, currentPath()));
  }, [status, needsOnboarding, ended, router]);
  if (!ended && (status !== "signed-in" || needsOnboarding)) return <PageSpinner />;
  if (!keep) return <>{children}</>;
  return (
    <>
      {ended && (
        <div data-testid="session-ended">
          <AuthCard title="Your session has ended" intro="Sign in again in a new tab, then come back to this one. What you typed on this page is still here; it isn't saved yet.">
            <ButtonLink href={withNext(ROUTES.signIn, "/college/")} target="_blank" rel="opener" data-testid="sign-in-new-tab">
              Sign in in a new tab
            </ButtonLink>
          </AuthCard>
        </div>
      )}
      <div hidden={ended} key={openedBy.current}>
        {children}
      </div>
    </>
  );
}
