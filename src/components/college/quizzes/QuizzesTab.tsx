"use client";

import Link from "next/link";
import { useState } from "react";
import { Badge } from "@/components/ui/Badge";
import { ButtonLink } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { ErrorState } from "@/components/ui/ErrorState";
import { LoadingState } from "@/components/ui/Loading";
import { listQuizzes, shownQuizStatus } from "@/lib/college/quizzes";
import { examTypeLabel } from "@/lib/college/exams";
import { examHref, newExamHref, newQuizHref, quizHref } from "@/lib/college/routes";
import { moment, statusLabel } from "@/lib/college/text";
import { FilterSelect, Panel, SearchBox, StatusBadge, useLoad } from "../ui";
import { count, SectionBadge, sectionOptions, type CourseProps } from "../courses/shared";
import { number, Tiles } from "./shared";

/** The quizzes or the examinations of a course, for its teachers: what is running, who took part and how it went. */
export function QuizzesTab({ kind = "quiz", ...props }: CourseProps & { kind?: "quiz" | "exam" }) {
  const exams = kind === "exam";
  const many = exams ? "examinations" : "quizzes";
  const { db, course, sections } = props;
  const { data, error, reload } = useLoad(() => listQuizzes(db, course.id, kind), course.id);
  const [f, setF] = useState({ q: "", status: "", section: "" });
  if (!data) return error ? <ErrorState title={`The ${many} couldn't be loaded`} description={error} onRetry={() => void reload()} /> : <LoadingState label={`Loading ${many}…`} />;
  const may = sectionOptions(props, "manage_activities", "x").length > 0 && course.status !== "archived";
  const now = Date.parse(data.now);
  const rows = data.rows.map((r) => ({ ...r, shown: shownQuizStatus(r, now) }));
  const hits = rows.filter((r) => (f.status ? r.shown === f.status : r.shown !== "archived" || !!f.q) && (!f.section || r.section_id === f.section) && r.title.toLowerCase().includes(f.q.toLowerCase()));
  const marked = rows.filter((r) => r.can_grade && r.status !== "draft");
  const n = (s: string) => rows.filter((r) => r.shown === s).length;
  return (
    <div className="space-y-6">
      {rows.length > 0 && (
        <Tiles
          rows={[
            ["Open now", n("open")],
            ["Scheduled", n("scheduled")],
            ["Drafts", n("draft")],
            marked.length > 0 && ["Attempts", marked.reduce((a, r) => a + r.attempts, 0)],
            marked.length > 0 && ["To mark", marked.reduce((a, r) => a + r.waiting, 0)],
          ]}
        />
      )}
      <Panel
        title={exams ? "Examinations" : "Quizzes"}
        testId={exams ? "exams" : "quizzes"}
        action={
          may && (
            <ButtonLink size="sm" href={(exams ? newExamHref : newQuizHref)(course.id)} data-testid={`add-${kind}`}>
              Write {exams ? "an examination" : "a quiz"}
            </ButtonLink>
          )
        }
      >
        {rows.length === 0 ? (
          <EmptyState title={`No ${many} yet`} description={may ? exams ? "An examination has a fixed time, and sections with questions from your bank or coding tasks in Chip Lab." : "Write questions in the question bank first, then put them into a quiz or let each student draw their own." : undefined} />
        ) : (
          <>
            <div className="mb-4 flex flex-wrap gap-2">
              <SearchBox label={`Search ${many}`} onSearch={(q) => setF({ ...f, q })} />
              <FilterSelect label="Status" value={f.status} onChange={(status) => setF({ ...f, status })} options={["open", "scheduled", "draft", "over", "closed", "archived"].map((s) => ({ value: s, label: statusLabel(s).label }))} />
              {sections.length > 0 && <FilterSelect label="Section" value={f.section} onChange={(section) => setF({ ...f, section })} options={sections.map((s) => ({ value: s.id, label: s.name }))} />}
            </div>
            {hits.length === 0 && <EmptyState title={`No ${many} match`} description="Archived ones are under Status: Archived." />}
            <ul className="space-y-3">
              {hits.map((r) => (
                <li key={r.id} className="relative rounded-lg border border-border p-4 text-sm focus-within:ring-2 focus-within:ring-ring hover:border-brand/50" data-testid={kind}>
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="min-w-0 break-words text-base font-semibold">
                      <Link href={(exams ? examHref : quizHref)(r.id)} className="after:absolute after:inset-0 focus-visible:outline-none">
                        {r.title}
                      </Link>
                    </h3>
                    <StatusBadge status={r.shown} />
                    {r.section_id ? <SectionBadge name={r.section ?? undefined} /> : r.section && <Badge variant="info">Sections {r.section}</Badge>}
                    {r.can_grade && r.waiting > 0 && <Badge variant="brand">{r.waiting} to mark</Badge>}
                  </div>
                  <p className="mt-1 text-muted-foreground">
                    {[
                      exams && examTypeLabel(r.exam_type),
                      count(r.questions, "question"),
                      count(Number(r.total_marks), "mark"),
                      r.duration_minutes && `${r.duration_minutes} minutes`,
                      r.shown === "scheduled" && r.opens_at ? `opens ${moment(r.opens_at)}` : r.closes_at ? `${r.shown === "over" ? "ended" : "open until"} ${moment(r.closes_at)}` : r.shown === "open" && "no end",
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                  {r.can_grade && r.status !== "draft" && (
                    <p className="mt-1 text-muted-foreground" data-testid="participation">
                      {r.took_part} of {count(r.students, "student")} took part, {count(r.attempts, "attempt")}
                      {r.average !== null && `, average ${number(r.average)} of ${number(r.total_marks)}`}
                      {r.released && ", results released"}
                    </p>
                  )}
                </li>
              ))}
            </ul>
          </>
        )}
      </Panel>
    </div>
  );
}
