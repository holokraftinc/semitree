"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { useAuth } from "@/components/auth/context";
import { RequireAccount } from "@/components/auth/pages/shared";
import { ROUTES } from "@/lib/auth/routes";

/**
 * Every quiz page renders its quiz, list or history inside this. A signed-out visitor is sent to the site's sign-in
 * page (Google or email) with the page they asked for as `next`, and comes straight back to it after signing in;
 * an unfinished profile goes through onboarding first (same as the dashboard and Chip Lab).
 *
 * This only shapes what the browser shows. The questions, attempts and results are protected by the database
 * (migration 17): quizzes can only be read, started and submitted with a signed-in session.
 */
export function QuizAccess({ children }: { children: ReactNode }) {
  const { status } = useAuth();
  if (status === "disabled")
    return (
      <div className="rounded-xl border border-border bg-card p-6 text-sm" data-testid="quizzes-unavailable">
        <h2 className="text-lg font-semibold">Quizzes need an account</h2>
        <p className="mt-2 text-muted-foreground">Sign-in is switched off on this version of the site, so quizzes can&apos;t be taken here.</p>
      </div>
    );
  return <RequireAccount>{children}</RequireAccount>;
}

/** A short line under a quiz page heading for visitors who aren't signed in yet (shown before the redirect). */
export function QuizSignInNote() {
  const { status } = useAuth();
  if (status !== "signed-out") return null;
  return (
    <p className="text-sm text-muted-foreground" data-testid="quiz-sign-in-note">
      Quizzes need a free account.{" "}
      <Link href={ROUTES.signIn} className="text-brand hover:underline">
        Sign in
      </Link>{" "}
      to take them and keep your results.
    </p>
  );
}
