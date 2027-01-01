"use client";

import Link from "next/link";
import { ButtonLink } from "@/components/ui/Button";
import { Container } from "@/components/ui/Container";
import { EmptyState } from "@/components/ui/EmptyState";
import { ErrorState } from "@/components/ui/ErrorState";
import { PageSpinner, RequireAccount } from "@/components/auth/pages/shared";
import { useAuth } from "@/components/auth/context";
import { studentItems } from "@/lib/college/courses";
import { doneOf, myPerformance } from "@/lib/college/grades";
import { assignmentHref, COLLEGE, examHref, quizHref } from "@/lib/college/routes";
import { moment } from "@/lib/college/text";
import { Tiles } from "../quizzes/shared";
import { Panel, useLoad } from "../ui";
import { MyCourseMarks, MyFeedbackPanel } from "./MyMarks";

export function PerformancePage() {
  return (
    <RequireAccount>
      <Performance />
    </RequireAccount>
  );
}

/** A student's own marks in all their courses. Only what teachers have released; the database leaves out the rest. */
function Performance() {
  const { db, user } = useAuth();
  const { data, error, reload } = useLoad(
    db && user
      ? async () => {
          const [p, i] = await Promise.all([myPerformance(db), studentItems(db)]);
          const bad = p.error ?? i.error;
          return bad !== null ? { data: null, error: bad } : { data: { ...p.data!, upcoming: i.data!.upcoming }, error: null };
        }
      : null,
    user?.id ?? "",
  );
  if (!data) return error ? <Container className="py-12"><ErrorState title="Your marks couldn't be loaded" description={error} onRetry={() => void reload()} /></Container> : <PageSpinner label="Loading your marks" />;
  const active = data.courses.filter((c) => c.status === "active");
  const work = active.flatMap((c) => c.items);
  const tile = (kind: "assignment" | "quiz" | "exam") => {
    const d = doneOf(work, kind);
    return d.all ? `${d.done} of ${d.all}` : "–";
  };
  const code = new Map(data.courses.map((c) => [c.id, c.code]));
  return (
    <Container className="space-y-6 py-8 sm:py-10" data-testid="performance">
      <div>
        <p className="text-sm text-muted-foreground">
          <Link href={COLLEGE.courses} className="hover:text-foreground hover:underline">
            My courses
          </Link>
        </p>
        <h1 className="text-2xl font-bold tracking-tight">My marks</h1>
      </div>
      {data.courses.length === 0 ? (
        <EmptyState title="You aren't in a course yet" description="Your teacher adds you, or gives you a joining code." action={<ButtonLink href={COLLEGE.join}>Join with a code</ButtonLink>} />
      ) : (
        <>
          <Tiles
            rows={[
              ["Courses", active.length],
              ["Assignments", tile("assignment")],
              ["Quizzes", tile("quiz")],
              ["Examinations", tile("exam")],
              ["Waiting for marks", active.reduce((n, c) => n + c.so_far.pending, 0)],
              ["Not handed in", active.reduce((n, c) => n + c.so_far.missing, 0)],
            ]}
          />
          <div className="grid items-start gap-6 lg:grid-cols-[2fr_1fr]">
            <div className="min-w-0 space-y-6">
              {data.courses.map((c) => (
                <MyCourseMarks key={c.id} c={c} />
              ))}
            </div>
            <div className="space-y-6">
              <Panel title="Upcoming" testId="upcoming">
                {data.upcoming.length === 0 ? (
                  <p className="text-sm text-muted-foreground">No assignment, quiz or examination is coming up.</p>
                ) : (
                  <ul className="space-y-3 text-sm">
                    {data.upcoming.map((u) => (
                      <li key={u.id}>
                        <Link href={{ quiz: quizHref, exam: examHref, assignment: assignmentHref }[u.kind](u.id)} className="font-medium hover:underline">
                          {u.title}
                        </Link>
                        <p className="text-xs text-muted-foreground">
                          {code.get(u.course_id)}, {{ assignment: "due", quiz: "quiz,", exam: "examination," }[u.kind]} {moment(u.at)}
                        </p>
                      </li>
                    ))}
                  </ul>
                )}
              </Panel>
              <MyFeedbackPanel courses={data.courses} />
            </div>
          </div>
        </>
      )}
    </Container>
  );
}
