"use client";

import { useState } from "react";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { ErrorState } from "@/components/ui/ErrorState";
import { LoadingState } from "@/components/ui/Loading";
import { useAuth } from "@/components/auth/context";
import { canSomewhere, courseActivity, courseNumbers, saveCourse } from "@/lib/college/courses";
import { plainDay } from "@/lib/college/text";
import { ActivityList } from "../manage/ActivityList";
import { Panel, useLoad } from "../ui";
import type { CourseProps, TabId } from "./shared";

export function OverviewTab({ db, course, rights, go, reload }: CourseProps) {
  const { notify } = useAuth();
  const runs = rights.course.includes("manage_course");
  const numbers = useLoad(() => courseNumbers(db, course.id), course.id);
  const activity = useLoad(runs ? () => courseActivity(db, course.id, undefined, 8) : null, course.id);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const n = numbers.data;
  if (!n) return numbers.error ? <ErrorState title="The numbers couldn't be loaded" description={numbers.error} onRetry={() => void numbers.reload()} /> : <LoadingState label="Counting…" />;
  const people = canSomewhere(rights, "view_students");
  const tiles: Array<[string, number, TabId]> = [
    ...(people ? ([["Students", n.students, "students"]] as Array<[string, number, TabId]>) : []),
    ["Sections", n.sections, "sections"],
    ["Teachers and assistants", n.teachers, "teachers"],
    ["Published materials", n.materials, "materials"],
    ["Open and closed assignments", n.assignments, "assignments"],
    ["Open and closed quizzes", n.quizzes, "quizzes"],
    ["Open and closed examinations", n.exams, "exams"],
    ["Published announcements", n.announcements, "announcements"],
  ];
  const todo = (
    [
      ["Add a section", "Sections are your classes, with their own timetable and teachers. A small course can do without.", "sections", n.sections > 0],
      ["Add your students", "Choose them from the college's list, paste their roll numbers, or give them a joining code.", "students", n.students > 0],
      ["Add materials", "Notes, slides, Verilog files and links, sorted by topic.", "materials", n.materials > 0],
      ["Write an assignment", "Students solve it in Chip Lab and hand it in here.", "assignments", n.assignments > 0],
      ["Write a quiz", "Questions from your bank, marked by themselves where that is possible.", "quizzes", n.quizzes > 0],
    ] as Array<[string, string, TabId, boolean]>
  ).filter((t) => !t[3]);
  const publish = async () => {
    setBusy(true);
    const r = await saveCourse(db, course.id, { status: "active" });
    setBusy(false);
    if (r.error !== null) return setError(r.error);
    notify("The course is published.");
    reload();
  };
  return (
    <div className="space-y-6" data-testid="course-overview">
      {error && <Alert variant="danger">{error}</Alert>}
      {course.status === "draft" && (
        <Alert variant="warning">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span>This course is a draft. Its students don&apos;t see it yet, and joining codes don&apos;t work.</span>
            {runs && (
              <Button size="sm" disabled={busy} onClick={() => void publish()} data-testid="publish-course">
                {busy ? "Publishing…" : "Publish the course"}
              </Button>
            )}
          </div>
        </Alert>
      )}
      {course.status === "archived" && <Alert variant="info">This course is archived. Students can still read it, and nobody can be added.</Alert>}
      {n.requests > 0 && canSomewhere(rights, "manage_enrolments") && (
        <Alert variant="info">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span>{n.requests === 1 ? "1 student asks to join." : `${n.requests} students ask to join.`}</span>
            <Button size="sm" onClick={() => go("students")}>
              See the requests
            </Button>
          </div>
        </Alert>
      )}
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {tiles.map(([label, value, tab]) => (
          <div key={label} className="relative rounded-xl border border-border bg-card p-4 shadow-card">
            <dt className="text-sm text-muted-foreground">
              <button type="button" className="text-left after:absolute after:inset-0 after:rounded-xl hover:underline focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-ring" onClick={() => go(tab)}>
                {label}
              </button>
            </dt>
            <dd className="mt-1 text-2xl font-bold tabular-nums" data-testid={`count-${tab}`}>
              {value.toLocaleString("en-IN")}
            </dd>
          </div>
        ))}
      </dl>
      <div className="grid items-start gap-6 lg:grid-cols-2">
        <div className="space-y-6">
          {runs && todo.length > 0 && course.status !== "archived" && (
            <Panel title="Next steps" testId="next-steps">
              <ul className="divide-y divide-border">
                {todo.map(([title, why, tab]) => (
                  <li key={tab} className="flex items-center justify-between gap-3 py-3 text-sm first:pt-0 last:pb-0">
                    <div>
                      <p className="font-medium">{title}</p>
                      <p className="text-muted-foreground">{why}</p>
                    </div>
                    <Button size="sm" variant="outline" onClick={() => go(tab)}>
                      Open
                    </Button>
                  </li>
                ))}
              </ul>
            </Panel>
          )}
          <Panel title="About the course">
            <div className="space-y-2 text-sm">
              <p className="whitespace-pre-line break-words">{course.description ?? <span className="text-muted-foreground">No description yet.</span>}</p>
              {(course.starts_on || course.ends_on) && (
                <p className="text-muted-foreground">
                  {course.starts_on && `From ${plainDay(course.starts_on)}`} {course.ends_on && `${course.starts_on ? "to" : "Until"} ${plainDay(course.ends_on)}`}
                </p>
              )}
            </div>
          </Panel>
        </div>
        {runs && (
          <Panel
            title="Recent activity"
            testId="recent-activity"
            action={
              <button type="button" className="text-sm font-medium text-brand hover:underline" onClick={() => go("activity")}>
                See all
              </button>
            }
          >
            {activity.data ? <ActivityList items={activity.data} /> : <p className="text-sm text-muted-foreground">{activity.error ?? "Loading…"}</p>}
          </Panel>
        )}
      </div>
    </div>
  );
}
