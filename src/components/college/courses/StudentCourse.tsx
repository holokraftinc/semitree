"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { Alert } from "@/components/ui/Alert";
import { Badge } from "@/components/ui/Badge";
import { EmptyState } from "@/components/ui/EmptyState";
import { ErrorState } from "@/components/ui/ErrorState";
import { LoadingState } from "@/components/ui/Loading";
import { studentAssignments } from "@/lib/college/assignments";
import { CATEGORIES, categoryLabel } from "@/lib/college/course-files";
import { listAnnouncements, listDone, markDone, studentCourses, studentItems } from "@/lib/college/courses";
import { myPerformance } from "@/lib/college/grades";
import { studentQuizzes } from "@/lib/college/quizzes";
import { assignmentHref, examHref, quizHref } from "@/lib/college/routes";
import { moment } from "@/lib/college/text";
import { StudentAssignments } from "../assignments/StudentAssignments";
import { StudentQuizzes } from "../quizzes/StudentQuizzes";
import { MyCourseMarks } from "../grades/MyMarks";
import { FilterSelect, Panel, SearchBox, useLoad } from "../ui";
import { MaterialBody, matches } from "./MaterialBody";
import { loadContents } from "./MaterialsTab";
import { people, Progress, type CourseProps } from "./shared";

/** A course as its students see it: what is new, what is due, and the materials by topic. */
export function StudentCourse({ db, course, tab }: CourseProps & { tab: string | null }) {
  const contents = useLoad(async () => {
    const [c, d, n, i, mine, work, quizzes, exams, marks] = await Promise.all([loadContents(db, course.id), listDone(db, course.id), listAnnouncements(db, course.id), studentItems(db, course.id), studentCourses(db), studentAssignments(db, course.id), studentQuizzes(db, course.id), studentQuizzes(db, course.id, "exam"), myPerformance(db, course.id)]);
    const bad = c.error ?? d.error ?? n.error ?? i.error ?? mine.error ?? work.error ?? quizzes.error ?? exams.error ?? marks.error;
    if (bad !== null) return { data: null, error: bad };
    return { data: { ...c.data!, done: d.data!.map((x) => x.resource_id), announcements: n.data!, items: i.data!, work: work.data!, quizzes: quizzes.data!, exams: exams.data!, marks: marks.data!.courses[0] ?? null, mine: mine.data!.courses.find((x) => x.id === course.id) ?? null }, error: null };
  }, course.id);
  const [done, setDone] = useState<Set<string>>(new Set());
  const [q, setQ] = useState("");
  const [type, setType] = useState("");
  const [all, setAll] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { data } = contents;
  useEffect(() => {
    if (data) setDone(new Set(data.done));
  }, [data]);
  const ready = !!data;
  useEffect(() => {
    if (ready && (tab === "announcements" || tab === "materials" || tab === "assignments" || tab === "quizzes" || tab === "exams" || tab === "marks")) document.getElementById(tab)?.scrollIntoView();
  }, [ready, tab]);
  const groups = useMemo(() => {
    if (!data) return [];
    const shown = data.materials.filter((m) => matches(m, q) && (!type || m.category === type));
    return [...data.topics.map((t) => ({ id: t.id, title: t.title, description: t.description, items: shown.filter((m) => m.topic_id === t.id) })), { id: "", title: data.topics.length ? "More materials" : "", description: null, items: shown.filter((m) => !m.topic_id) }].filter(
      (g) => g.items.length > 0 || (g.id && !q && !type),
    );
  }, [data, q, type]);
  if (!data) return contents.error ? <ErrorState title="The course couldn't be loaded" description={contents.error} onRetry={() => void contents.reload()} /> : <LoadingState label="Loading the course…" />;
  const mark = async (id: string, on: boolean) => {
    const flip = (to: boolean) =>
      setDone((s) => {
        const n = new Set(s);
        if (to) n.add(id);
        else n.delete(id);
        return n;
      });
    flip(on);
    const r = await markDone(db, id, on);
    setError(r.error);
    if (r.error !== null) flip(!on);
  };
  const news = all ? data.announcements : data.announcements.slice(0, 3);
  const mine = data.mine;
  return (
    <div className="grid items-start gap-6 lg:grid-cols-[2fr_1fr]" data-testid="student-course">
      <div className="space-y-6 lg:order-2">
        <Panel title="Your progress">
          <div className="space-y-3 text-sm">
            <Progress done={data.materials.filter((m) => done.has(m.id)).length} total={data.materials.length} />
            {mine && (
              <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
                {(
                  [
                    ["Teachers", people(mine.teachers)],
                    ["Section", mine.section],
                    ["Timetable", mine.schedule],
                    ["Room", mine.room],
                  ] as Array<[string, string | null]>
                )
                  .filter(([, v]) => v)
                  .map(([k, v]) => (
                    <div key={k} className="contents">
                      <dt className="text-muted-foreground">{k}</dt>
                      <dd className="min-w-0 break-words">{v}</dd>
                    </div>
                  ))}
              </dl>
            )}
          </div>
        </Panel>
        <Panel title="Upcoming" testId="upcoming">
          {data.items.upcoming.length === 0 ? (
            <p className="text-sm text-muted-foreground">No assignment, quiz or examination is coming up.</p>
          ) : (
            <ul className="space-y-3 text-sm">
              {data.items.upcoming.map((u) => (
                <li key={u.id}>
                  <Link href={{ quiz: quizHref, exam: examHref, assignment: assignmentHref }[u.kind](u.id)} className="font-medium hover:underline">
                    {u.title}
                  </Link>
                  <p className="text-xs text-muted-foreground">
                    {{ assignment: "Assignment, due", quiz: "Quiz,", exam: "Examination," }[u.kind]} {moment(u.at)}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </Panel>
        {course.description && (
          <Panel title="About the course">
            <p className="whitespace-pre-line break-words text-sm">{course.description}</p>
          </Panel>
        )}
      </div>
      <div className="min-w-0 space-y-6">
        <div id="announcements" className="scroll-mt-24">
          <Panel title="Announcements" testId="announcements">
            {data.announcements.length === 0 ? (
              <p className="text-sm text-muted-foreground">No announcements yet.</p>
            ) : (
              <ul className="space-y-4 text-sm">
                {news.map((a) => (
                  <li key={a.id} data-testid="announcement">
                    <h3 className="break-words font-semibold">{a.title}</h3>
                    <p className="text-xs text-muted-foreground">{moment(a.published_at ?? a.created_at)}</p>
                    {a.body && <p className="mt-1 whitespace-pre-line break-words">{a.body}</p>}
                  </li>
                ))}
              </ul>
            )}
            {data.announcements.length > 3 && (
              <button type="button" className="mt-3 text-sm font-medium text-brand hover:underline" onClick={() => setAll(!all)}>
                {all ? "Show fewer" : `Show all ${data.announcements.length}`}
              </button>
            )}
          </Panel>
        </div>
        <div id="assignments" className="scroll-mt-24">
          <StudentAssignments rows={data.work} />
        </div>
        <div id="quizzes" className="scroll-mt-24">
          <StudentQuizzes rows={data.quizzes} />
        </div>
        {data.exams.length > 0 && (
          <div id="exams" className="scroll-mt-24">
            <StudentQuizzes rows={data.exams} title="Examinations" exams />
          </div>
        )}
        {data.marks && (
          <div id="marks" className="scroll-mt-24">
            <MyCourseMarks c={data.marks} heading={false} />
          </div>
        )}
        <div id="materials" className="scroll-mt-24">
          <Panel title="Materials" testId="materials">
            {error && (
              <Alert variant="danger" className="mb-4">
                {error}
              </Alert>
            )}
            {data.materials.length === 0 && data.topics.length === 0 ? (
              <EmptyState title="No materials yet" description="Your teacher hasn't published any." />
            ) : (
              <>
                <div className="mb-4 flex flex-wrap gap-2">
                  <SearchBox label="Search materials" onSearch={setQ} />
                  <FilterSelect label="Type" value={type} onChange={setType} options={CATEGORIES.filter((c) => data.materials.some((m) => m.category === c.value))} />
                </div>
                {groups.length === 0 && <EmptyState title="No materials match" />}
                <div className="space-y-6">
                  {groups.map((g) => (
                    <section key={g.id} data-testid="topic">
                      {g.title && <h3 className="font-semibold">{g.title}</h3>}
                      {g.description && <p className="whitespace-pre-line break-words text-sm text-muted-foreground">{g.description}</p>}
                      <ul className="mt-2 divide-y divide-border rounded-lg border border-border">
                        {g.items.map((m) => (
                          <li key={m.id} className="space-y-2 px-4 py-3 text-sm" data-testid="material">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="flex min-w-0 flex-wrap items-center gap-2">
                                <span className="min-w-0 break-words font-medium">{m.title}</span>
                                <Badge>{categoryLabel(m)}</Badge>
                              </span>
                              <label className="flex cursor-pointer items-center gap-2 text-muted-foreground">
                                <input type="checkbox" className="h-4 w-4 accent-[rgb(var(--brand))]" checked={done.has(m.id)} onChange={(e) => void mark(m.id, e.target.checked)} data-testid="mark-done" /> Done
                              </label>
                            </div>
                            <MaterialBody db={db} material={m} />
                          </li>
                        ))}
                        {g.items.length === 0 && <li className="px-4 py-2.5 text-sm text-muted-foreground">Nothing here yet.</li>}
                      </ul>
                    </section>
                  ))}
                </div>
              </>
            )}
          </Panel>
        </div>
      </div>
    </div>
  );
}
