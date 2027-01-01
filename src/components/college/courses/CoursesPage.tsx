"use client";

import Link from "next/link";
import { useState } from "react";
import { ButtonLink } from "@/components/ui/Button";
import { Container } from "@/components/ui/Container";
import { EmptyState } from "@/components/ui/EmptyState";
import { ErrorState } from "@/components/ui/ErrorState";
import { PageSpinner, RequireAccount } from "@/components/auth/pages/shared";
import { useAuth } from "@/components/auth/context";
import { listDepartments, listTerms, myColleges, type Answer, type Db, type Department, type Institution, type Term } from "@/lib/college/api";
import { categoryLabel } from "@/lib/college/course-files";
import { studentCourses, studentItems, type StudentCourses, type StudentItems } from "@/lib/college/courses";
import { assignmentHref, COLLEGE, courseHref, examHref, newCourseHref, quizHref } from "@/lib/college/routes";
import { day, moment } from "@/lib/college/text";
import { cn } from "@/lib/utils/cn";
import { Panel, useLoad } from "../ui";
import { CourseList } from "./CourseList";
import { CourseCard, people, Progress } from "./shared";

export function CoursesPage() {
  return (
    <RequireAccount>
      <Courses />
    </RequireAccount>
  );
}

interface Loaded {
  teaches: Institution[];
  /** May add a course in at least one college. */
  create: boolean;
  departments: Department[];
  terms: Term[];
  student: StudentCourses | null;
  items: StudentItems | null;
}
async function load(db: Db, userId: string): Promise<Answer<Loaded>> {
  const mine = await myColleges(db, userId);
  if (mine.error !== null) return mine;
  const rows = mine.data.memberships.filter((m) => m.status === "active");
  const open = mine.data.institutions.filter((i) => i.status === "approved");
  const teaches = open.filter((i) => rows.some((m) => m.institution_id === i.id && m.role !== "student"));
  const studies = open.some((i) => rows.some((m) => m.institution_id === i.id && m.role === "student"));
  const [d, t, s, n] = await Promise.all([
    Promise.all(teaches.slice(0, 5).map((i) => listDepartments(db, i.id))),
    Promise.all(teaches.slice(0, 5).map((i) => listTerms(db, i.id))),
    studies ? studentCourses(db) : null,
    studies ? studentItems(db) : null,
  ]);
  if (s?.error || n?.error) return { data: null, error: (s?.error ?? n?.error)! };
  return {
    data: {
      teaches,
      create: teaches.some((i) => rows.some((m) => m.institution_id === i.id && (m.role === "institution_admin" || m.role === "department_admin" || (m.role === "faculty" && i.teachers_create_courses)))),
      departments: d.flatMap((x) => x.data ?? []),
      terms: t.flatMap((x) => x.data ?? []),
      student: s?.data ?? null,
      items: n?.data ?? null,
    },
    error: null,
  };
}

function Courses() {
  const { db, user } = useAuth();
  const { data, error, reload } = useLoad(db && user ? () => load(db, user.id) : null, user?.id ?? "");
  const [view, setView] = useState<"teach" | "study" | null>(null);
  if (!data || !db) return error ? <Container className="py-12"><ErrorState title="Your courses couldn't be loaded" description={error} onRetry={() => void reload()} /></Container> : <PageSpinner label="Loading your courses" />;
  const both = data.teaches.length > 0 && !!data.student;
  const now = view ?? (data.teaches.length ? "teach" : "study");
  return (
    <Container className="space-y-6 py-8 sm:py-10" data-testid="courses-page">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-sm text-muted-foreground">
            <Link href={COLLEGE.home} className="hover:text-foreground hover:underline">
              My colleges
            </Link>
          </p>
          <h1 className="text-2xl font-bold tracking-tight">My courses</h1>
        </div>
        <div className="flex flex-wrap gap-2">
          {now === "study" && !!data.student?.courses.length && (
            <ButtonLink href={COLLEGE.performance} variant="outline" size="sm" data-testid="my-marks-link">
              My marks
            </ButtonLink>
          )}
          {(now === "study" || both) && (
            <ButtonLink href={COLLEGE.join} variant="outline" size="sm" data-testid="join-course">
              Join with a code
            </ButtonLink>
          )}
          {data.create && now === "teach" && (
            <ButtonLink href={newCourseHref()} size="sm" data-testid="new-course">
              Add a course
            </ButtonLink>
          )}
        </div>
      </div>
      {both && (
        <nav aria-label="Teaching or studying" className="flex gap-1.5">
          {(["teach", "study"] as const).map((v) => (
            <button
              key={v}
              type="button"
              aria-current={v === now ? "page" : undefined}
              onClick={() => setView(v)}
              className={cn("rounded-full border px-3 py-1 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", v === now ? "border-brand bg-brand/10 font-medium text-brand" : "border-border text-muted-foreground hover:bg-muted")}
            >
              {v === "teach" ? "Teaching" : "Studying"}
            </button>
          ))}
        </nav>
      )}
      {now === "teach" ? (
        <CourseList db={db} colleges={data.teaches} departments={data.departments} terms={data.terms} create={data.create} />
      ) : (
        <Student db={db} data={data.student} items={data.items} />
      )}
    </Container>
  );
}

const DUE = { assignment: "Assignment, due", quiz: "Quiz,", exam: "Examination," } as const;

function Student({ db, data, items }: { db: Db; data: StudentCourses | null; items: StudentItems | null }) {
  if (!data || !items || (data.courses.length === 0 && data.waiting.length === 0))
    return <EmptyState title="You aren't in a course yet" description="Your teacher adds you, or gives you a joining code." action={<ButtonLink href={COLLEGE.join}>Join with a code</ButtonLink>} />;
  const code = new Map(data.courses.map((c) => [c.id, c.code]));
  return (
    <div className="space-y-6" data-testid="student-dashboard">
      {data.waiting.length > 0 && (
        <Panel title="Waiting for the teacher" testId="waiting">
          <ul className="space-y-2 text-sm">
            {data.waiting.map((w) => (
              <li key={w.id}>
                <span className="font-medium">
                  {w.code} {w.title}
                </span>{" "}
                <span className="text-muted-foreground">
                  at {w.institution}, asked on {day(w.asked_at)}
                </span>
              </li>
            ))}
          </ul>
        </Panel>
      )}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3" data-testid="my-courses">
        {data.courses.map((c) => (
          <CourseCard key={c.id} db={db} id={c.id} code={c.code} title={c.title} status={c.status} picture={c.thumbnail_path} lines={[people(c.teachers), c.section && `Section ${c.section}`, c.schedule, c.room && `Room: ${c.room}`]}>
            <Progress done={c.done} total={c.total} />
          </CourseCard>
        ))}
      </div>
      <div className="grid items-start gap-6 lg:grid-cols-3">
        <Panel title="Upcoming" testId="upcoming">
          <Items empty="No assignment, quiz or examination is coming up." rows={items.upcoming.map((u) => ({ id: u.id, title: u.title, under: `${code.get(u.course_id) ?? ""} · ${DUE[u.kind]} ${moment(u.at)}`, href: { assignment: assignmentHref, quiz: quizHref, exam: examHref }[u.kind](u.id) }))} />
        </Panel>
        <Panel title="Announcements" testId="recent-announcements">
          <Items empty="No announcements yet." rows={items.announcements.map((a) => ({ id: a.id, title: a.title, under: `${code.get(a.course_id) ?? ""} · ${day(a.at)}`, href: courseHref(a.course_id, "announcements") }))} />
        </Panel>
        <Panel title="New materials" testId="recent-materials">
          <Items empty="No materials yet." rows={items.materials.map((m) => ({ id: m.id, title: m.title, under: `${code.get(m.course_id) ?? ""} · ${categoryLabel(m)}, ${day(m.at)}`, href: courseHref(m.course_id, "materials") }))} />
        </Panel>
      </div>
    </div>
  );
}

function Items({ rows, empty }: { rows: Array<{ id: string; title: string; under: string; href?: string }>; empty: string }) {
  if (!rows.length) return <p className="text-sm text-muted-foreground">{empty}</p>;
  return (
    <ul className="space-y-3 text-sm">
      {rows.map((r) => (
        <li key={r.id}>
          {r.href ? (
            <Link href={r.href} className="font-medium hover:underline">
              {r.title}
            </Link>
          ) : (
            <p className="font-medium">{r.title}</p>
          )}
          <p className="text-xs text-muted-foreground">{r.under}</p>
        </li>
      ))}
    </ul>
  );
}
