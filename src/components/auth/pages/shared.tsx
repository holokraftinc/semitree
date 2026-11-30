"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { Container } from "@/components/ui/Container";
import { Spinner } from "@/components/ui/Loading";
import { ROUTES, currentPath, withNext } from "@/lib/auth/routes";
import { useAuth } from "../context";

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
 */
export function RequireAccount({ children, allowIncomplete = false }: { children: ReactNode; allowIncomplete?: boolean }) {
  const { status, profile } = useAuth();
  const router = useRouter();
  const needsOnboarding = status === "signed-in" && !allowIncomplete && !profile?.onboarding_completed;
  useEffect(() => {
    if (leaving) return;
    if (status === "signed-out") router.replace(withNext(ROUTES.signIn, currentPath()));
    else if (needsOnboarding) router.replace(withNext(ROUTES.onboarding, currentPath()));
  }, [status, needsOnboarding, router]);
  if (status !== "signed-in" || needsOnboarding) return <PageSpinner />;
  return <>{children}</>;
}
