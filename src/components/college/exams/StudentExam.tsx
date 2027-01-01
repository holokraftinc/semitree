"use client";

import type { ReactNode } from "react";
import { Alert } from "@/components/ui/Alert";
import { Badge } from "@/components/ui/Badge";
import { testStatus } from "@/lib/college/evaluation";
import { examTypeLabel, type CodeFeedback, type PartResult } from "@/lib/college/exams";
import type { MyQuiz } from "@/lib/college/quizzes";
import { moment } from "@/lib/college/text";
import { FileViewer } from "../assignments/shared";
import { count } from "../courses/shared";
import { number } from "../quizzes/shared";
import { Panel } from "../ui";

/** What an examination says before the start, beyond what a quiz says: its sections, and what its teachers see of the student. */
export function AboutExam({ q }: { q: MyQuiz }) {
  const parts = q.parts ?? [];
  const coding = parts.some((p) => p.tasks > 0);
  return (
    <>
      <Panel title="Sections" testId="exam-parts">
        <ol className="divide-y divide-border text-sm">
          {parts.map((p) => (
            <li key={p.id} className="py-3 first:pt-0 last:pb-0">
              <p className="flex flex-wrap justify-between gap-2">
                <span className="font-medium">{p.title}</span>
                <span className="tabular-nums">{count(Number(p.marks), "mark")}</span>
              </p>
              <p className="text-muted-foreground">
                {[p.questions > p.tasks && count(p.questions - p.tasks, "question"), p.tasks > 0 && `${count(p.tasks, "coding task")} in Chip Lab`, p.minutes !== null && `${p.minutes} minutes of its own, from when you open it`].filter(Boolean).join(", ")}
              </p>
            </li>
          ))}
        </ol>
      </Panel>
      <Panel title="What is recorded" testId="exam-recorded">
        <div className="space-y-3 text-sm">
          <p>Your teachers see when you start, open a section or a coding task, come back after a break and submit, and how far you are.</p>
          <p>
            They also see when this page{coding && " or the Chip Lab editor"} is left for another tab or window and for how long, when the connection is lost, when you go on in another browser, and how many characters are pasted. What you paste isn&apos;t recorded, and nothing outside this page is: no camera,
            no microphone, no screen, no other tabs.
          </p>
          <p className="text-muted-foreground">None of this changes your marks by itself.</p>
        </div>
      </Panel>
    </>
  );
}
export const ExamRules = (q: MyQuiz): Array<[string, ReactNode]> => [
  ["Type", examTypeLabel(q.exam_type)],
  ["Start at the latest", q.late_until ? moment(q.late_until) : null],
];

export function SectionScores({ parts }: { parts: PartResult[] }) {
  return (
    <Panel title="By section" testId="section-scores">
      <ul className="divide-y divide-border text-sm">
        {parts.map((p) => (
          <li key={p.id} className="flex flex-wrap justify-between gap-2 py-2.5 first:pt-0 last:pb-0" data-testid="section-score">
            <span className="font-medium">{p.title}</span>
            <span className="flex items-center gap-2 tabular-nums">
              {p.waiting > 0 && <Badge variant="info">{p.waiting} to mark</Badge>}
              {number(p.score)} of {number(p.total)}
            </span>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

/** The student's own code with what the tests say of it, as far as the teacher shows that. */
export function CodeResult({ name, code: c }: { name: string; code: CodeFeedback | undefined }) {
  if (!c) return <p className="text-sm text-muted-foreground">No code was handed in.</p>;
  return (
    <div className="space-y-3 text-sm" data-testid="code-result" data-state={c.state}>
      {(c.state === "queued" || c.state === "running") && <Alert variant="info">The automatic tests are still running.</Alert>}
      {c.state === "delayed" && <Alert variant="info">The automatic tests couldn&apos;t be finished. That isn&apos;t a fault in your code and costs you no marks: your teacher marks it.</Alert>}
      {c.compiled !== null && <Badge variant={c.compiled ? "success" : "danger"}>{c.compiled ? "Compiled" : "Doesn't compile"}</Badge>}
      {c.message && (
        <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-muted/50 p-3 font-mono text-xs" tabIndex={0} aria-label="What the compiler says">
          {c.message}
        </pre>
      )}
      {!!c.tests?.length && (
        <ul className="divide-y divide-border">
          {c.tests.map((t) => (
            <li key={t.name} className="flex items-center justify-between gap-3 py-2" data-testid="my-test">
              <span className="min-w-0 break-words">{t.name}</span>
              <span className="flex shrink-0 items-center gap-2 tabular-nums">
                <Badge variant={testStatus(t.status).tone}>{testStatus(t.status).label}</Badge>
                {number(t.marks)} of {number(t.max)}
              </span>
            </li>
          ))}
        </ul>
      )}
      <details>
        <summary className="cursor-pointer font-medium">Your code, submitted {moment(c.submitted_at)}</summary>
        <div className="mt-2">
          <FileViewer files={c.files} name={name} short />
        </div>
      </details>
    </div>
  );
}
