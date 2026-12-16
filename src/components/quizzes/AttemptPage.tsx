"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useAuth } from "@/components/auth/context";
import { RequireAccount, useQueryParam } from "@/components/auth/pages/shared";
import { Alert } from "@/components/ui/Alert";
import { Container } from "@/components/ui/Container";
import { ROUTES } from "@/lib/auth/routes";
import { getAttemptResult } from "@/lib/learn/quizApi";
import type { AttemptResult, PublicQuestion } from "@/lib/learn/serverQuiz";
import { AttemptReview } from "./AttemptReview";

export function AttemptPage({ sources }: { sources: Record<string, string> }) {
  return (
    <RequireAccount>
      <Attempt sources={sources} />
    </RequireAccount>
  );
}

/** A finished attempt reopened from the history. Only the student who took it can open it (the database checks). */
function Attempt({ sources }: { sources: Record<string, string> }) {
  const { db } = useAuth();
  const id = useQueryParam("id");
  const [result, setResult] = useState<AttemptResult | null>(null);
  const [questions, setQuestions] = useState<PublicQuestion[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!db || id === undefined) return;
    if (!id) return setError("No attempt was given.");
    let live = true;
    void (async () => {
      const r = await getAttemptResult(db, id);
      if (!live) return;
      if (r.error) return setError(/unknown attempt/i.test(r.error.message) ? "This result doesn't exist or isn't yours." : r.error.message);
      setResult(r.data);
      const q = await db.from("quizzes").select("questions").eq("id", r.data.quiz_id).maybeSingle();
      if (live && q.data) setQuestions((q.data.questions ?? []) as unknown as PublicQuestion[]);
    })();
    return () => {
      live = false;
    };
  }, [db, id]);

  return (
    <Container size="prose" className="space-y-6 py-10" data-testid="attempt-page">
      <div className="space-y-1">
        <Link href={ROUTES.quizzes} className="text-sm text-brand hover:underline">
          ← My quizzes
        </Link>
        <h1 className="text-2xl font-bold tracking-tight">{result?.quiz_title ?? "Quiz result"}</h1>
      </div>
      {error && <Alert variant="warning">{error}</Alert>}
      {!result && !error && <p className="text-sm text-muted-foreground">Loading the result…</p>}
      {result && result.status !== "completed" && (
        <Alert variant="info">
          This attempt wasn&apos;t finished, so it has no result.{" "}
          <Link href={`/quizzes/${result.quiz_id}/`} className="font-medium text-brand hover:underline">
            Go to the quiz
          </Link>
        </Alert>
      )}
      {result && result.status === "completed" && (
        <>
          <AttemptReview result={result} questions={questions} sources={sources} />
          <div className="flex flex-wrap gap-3">
            <Link href={`/quizzes/${result.quiz_id}/`} className="rounded-lg bg-brand px-4 py-1.5 text-sm font-semibold text-brand-foreground hover:opacity-90" data-testid="attempt-retry">
              Try this quiz again
            </Link>
            <Link href={ROUTES.quizzes} className="rounded-lg border border-border px-4 py-1.5 text-sm font-medium text-brand hover:bg-muted">
              All my quizzes
            </Link>
          </div>
        </>
      )}
    </Container>
  );
}
