"use client";

import Link from "next/link";
import { useMemo } from "react";
import { Card } from "@/components/ui/Card";
import { useLocalAttempts } from "@/components/quizzes/useAttempts";
import { ALL_QUIZZES, CATEGORIES, categoryHref } from "@/lib/learn/curriculum";
import { LIBRARY_PROJECTS } from "@/lib/projects/build-projects";
import { summarizeProgress } from "@/lib/projects/progress";
import { useProjects } from "./useProjects";

/** Projects started and completed, quiz attempts and scores, topics mastered and areas to work on. */
export function ProgressPanel() {
  const { store, signedIn } = useProjects();
  const attempts = useLocalAttempts();
  const summary = useMemo(() => (store && attempts ? summarizeProgress(store, attempts, (id) => ALL_QUIZZES.find((q) => q.id === id)?.category) : null), [store, attempts]);
  if (!summary) return null;
  const title = (id: string) => CATEGORIES.find((c) => c.id === id)?.title ?? id;
  const empty = !summary.projectsStarted && !summary.quizAttempts;
  return (
    <section aria-labelledby="progress-h" className="space-y-3" data-testid="progress-panel">
      <h2 id="progress-h" className="text-xl font-semibold tracking-tight">
        Your progress
      </h2>
      {empty ? (
        <p className="text-sm text-muted-foreground">Start a project or take a quiz and your progress will appear here.</p>
      ) : (
        <>
          <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {[
              ["Projects started", `${summary.projectsStarted} of ${LIBRARY_PROJECTS.length}`, "stat-started"],
              ["Projects completed", String(summary.projectsCompleted), "stat-completed"],
              ["Quiz attempts", String(summary.quizAttempts), "stat-attempts"],
              ["Average score", summary.averageAccuracy === undefined ? "–" : `${Math.round(summary.averageAccuracy * 100)} %`, "stat-average"],
            ].map(([k, v, id]) => (
              <Card key={id} className="p-4">
                <dt className="text-xs text-muted-foreground">{k}</dt>
                <dd className="text-2xl font-semibold" data-testid={id}>
                  {v}
                </dd>
              </Card>
            ))}
          </dl>
          <div className="grid gap-3 sm:grid-cols-2">
            <Card className="p-4">
              <h3 className="text-sm font-semibold">Topics mastered</h3>
              <p className="text-xs text-muted-foreground">Best quiz score of 80 % or more.</p>
              <ul className="mt-2 flex flex-wrap gap-2 text-sm" data-testid="mastered">
                {summary.mastered.length ? (
                  summary.mastered.map((c) => (
                    <li key={c}>
                      <Link href={categoryHref(c)} className="rounded-full bg-success/10 px-2 py-0.5 text-success hover:underline">
                        {title(c)}
                      </Link>
                    </li>
                  ))
                ) : (
                  <li className="text-muted-foreground">None yet.</li>
                )}
              </ul>
            </Card>
            <Card className="p-4">
              <h3 className="text-sm font-semibold">Areas to work on</h3>
              <p className="text-xs text-muted-foreground">Latest quiz score under 60 %.</p>
              <ul className="mt-2 flex flex-wrap gap-2 text-sm" data-testid="needs-work">
                {summary.needsWork.length ? (
                  summary.needsWork.map((c) => (
                    <li key={c}>
                      <Link href={categoryHref(c)} className="rounded-full bg-danger/10 px-2 py-0.5 text-danger hover:underline">
                        {title(c)}
                      </Link>
                    </li>
                  ))
                ) : (
                  <li className="text-muted-foreground">Nothing flagged.</li>
                )}
              </ul>
            </Card>
          </div>
        </>
      )}
      <p className="text-xs text-muted-foreground">
        {signedIn ? "Projects are saved to your account. Quiz scores shown here are the ones kept in this browser; your dashboard lists the ones saved to your account." : "Everything here is kept in this browser. Sign in to keep projects and quiz results on your account."}
      </p>
    </section>
  );
}
