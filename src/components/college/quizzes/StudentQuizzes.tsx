"use client";

import Link from "next/link";
import { Badge } from "@/components/ui/Badge";
import { Alert } from "@/components/ui/Alert";
import type { Db } from "@/lib/college/api";
import { standing, studentQuizzes, type StudentQuizRow } from "@/lib/college/quizzes";
import { examHref, quizHref } from "@/lib/college/routes";
import { moment, type Tone } from "@/lib/college/text";
import { Panel, useLoad } from "../ui";
import { number } from "./shared";

const STATE: Record<ReturnType<typeof standing>, [string, Tone]> = { continue: ["In progress", "warning"], start: ["Open", "success"], upcoming: ["Not open yet", "info"], used: ["Handed in", "neutral"], closed: ["Closed", "neutral"] };

/** A student's quizzes: what can be taken first, then the past ones with released marks. */
export function StudentQuizzes({ rows, title = "Quizzes", courses = false, exams = false }: { rows: StudentQuizRow[]; title?: string; courses?: boolean; exams?: boolean }) {
  const order = ["continue", "start", "upcoming", "used", "closed"];
  const sorted = rows.map((r) => ({ ...r, state: standing(r) })).sort((a, b) => order.indexOf(a.state) - order.indexOf(b.state));
  return (
    <Panel title={title} testId={exams ? "exams" : "quizzes"}>
      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">No {exams ? "examinations" : "quizzes"} yet.</p>
      ) : (
        <ul className="divide-y divide-border">
          {sorted.map((r) => {
            const done = r.attempts.filter((a) => a.status === "submitted").length;
            const [label, tone] = r.state === "start" && done > 0 ? (["Another attempt left", "success"] as const) : r.state === "closed" && done > 0 ? STATE.used : r.state === "closed" ? (["Missed", "neutral"] as const) : STATE[r.state];
            return (
              <li key={r.id} className="relative flex flex-wrap items-center justify-between gap-x-3 gap-y-1 py-3 text-sm first:pt-0 last:pb-0" data-testid={exams ? "exam" : "quiz"} data-state={r.state}>
                <div className="min-w-0">
                  <h3 className="break-words font-medium">
                    <Link href={(exams ? examHref : quizHref)(r.id)} className="after:absolute after:inset-0 hover:underline focus-visible:outline-none focus-visible:after:rounded focus-visible:after:ring-2 focus-visible:after:ring-ring">
                      {r.title}
                    </Link>
                  </h3>
                  <p className="text-muted-foreground">
                    {[courses && r.course, `${r.questions} ${r.questions === 1 ? "question" : "questions"}`, r.duration_minutes && `${r.duration_minutes} minutes`, r.upcoming ? `opens ${moment(r.opens_at!)}` : r.closes_at && `${r.open ? "open until" : "ended"} ${moment(r.closes_at)}`].filter(Boolean).join(", ")}
                  </p>
                </div>
                <span className="flex items-center gap-2">
                  {r.marks !== null && (
                    <span className="font-medium tabular-nums" data-testid="marks">
                      {number(r.marks)} of {number(r.total_marks)}
                    </span>
                  )}
                  <Badge variant={tone}>{label}</Badge>
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </Panel>
  );
}

/** For the page "My quizzes", next to the public ones: nothing at all for somebody without a course. */
export function CourseQuizHistory({ db }: { db: Db }) {
  const { data, error } = useLoad(() => studentQuizzes(db), "mine");
  const { data: exams } = useLoad(() => studentQuizzes(db, undefined, "exam"), "exams");
  if (error) return <Alert variant="warning">The quizzes of your courses couldn&apos;t be loaded. {error}</Alert>;
  return (
    <>
      {!!data?.length && <StudentQuizzes rows={data} title="Quizzes of your courses" courses />}
      {!!exams?.length && <StudentQuizzes rows={exams} title="Examinations of your courses" courses exams />}
    </>
  );
}
