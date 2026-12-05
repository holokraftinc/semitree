"use client";

import { useMemo } from "react";
import type { Quiz } from "@/lib/learn/quiz";
import { LearningRecorderProvider, QuizPlayer, useLearningRecorder } from "@/components/learn/platform/QuizPlayer";
import { withLocalRecord } from "@/lib/labs/quizRecords";
import { useLocalAttempts } from "./useAttempts";

const pct = (a: { score: number; total: number }) => Math.round((a.score / Math.max(1, a.total)) * 100);

/** A quiz with every finished attempt also kept in this browser, and the attempt history below it. */
export function QuizRunner({ quiz, sources }: { quiz: Quiz; sources: Record<string, string> }) {
  const site = useLearningRecorder();
  const recorder = useMemo(() => withLocalRecord(site), [site]);
  const attempts = useLocalAttempts();
  const mine = (attempts ?? []).filter((a) => a.quizId === quiz.id).reverse();
  return (
    <div className="space-y-8">
      <LearningRecorderProvider recorder={recorder}>
        <QuizPlayer quiz={quiz} sources={sources} />
      </LearningRecorderProvider>
      <section aria-labelledby="history-h" className="space-y-2" data-testid="attempt-history">
        <h2 id="history-h" className="text-lg font-semibold tracking-tight">
          Your attempts
        </h2>
        {mine.length === 0 ? (
          <p className="text-sm text-muted-foreground">No attempts on this device yet. Finish the quiz to see your score here.</p>
        ) : (
          <ul className="divide-y divide-border rounded-lg border border-border text-sm">
            {mine.slice(0, 10).map((a) => (
              <li key={a.finishedAt} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-3 py-2" data-testid="attempt-row">
                <span className="font-semibold">
                  {a.score} / {a.total}
                </span>
                <span className="text-muted-foreground">{pct(a)} %</span>
                {a.timed && <span className="text-muted-foreground">timed{a.timedOut ? ", time ran out" : ""}{a.seconds !== undefined ? `, ${a.seconds} s` : ""}</span>}
                <time className="ml-auto text-xs text-muted-foreground" dateTime={a.finishedAt}>
                  {new Date(a.finishedAt).toLocaleString()}
                </time>
              </li>
            ))}
          </ul>
        )}
        <p className="text-xs text-muted-foreground">{site.canSave ? "Results are also saved to your account." : "Attempts are kept in this browser. Sign in to keep them on your account."}</p>
      </section>
    </div>
  );
}
