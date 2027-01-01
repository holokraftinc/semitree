"use client";

import Link from "next/link";
import { useState } from "react";
import { Badge } from "@/components/ui/Badge";
import { ButtonLink } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { ErrorState } from "@/components/ui/ErrorState";
import { LoadingState } from "@/components/ui/Loading";
import { listAssignments, shownStatus } from "@/lib/college/assignments";
import { assignmentHref, newAssignmentHref } from "@/lib/college/routes";
import { moment, statusLabel } from "@/lib/college/text";
import { FilterSelect, Panel, SearchBox, StatusBadge, useLoad } from "../ui";
import { count, SectionBadge, sectionOptions, type CourseProps } from "../courses/shared";

/** The assignments of a course, for its teachers. */
export function AssignmentsTab(props: CourseProps) {
  const { db, course, sections } = props;
  const { data, error, reload } = useLoad(() => listAssignments(db, course.id), course.id);
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("");
  const [section, setSection] = useState("");
  if (!data) return error ? <ErrorState title="The assignments couldn't be loaded" description={error} onRetry={() => void reload()} /> : <LoadingState label="Loading assignments…" />;
  const may = sectionOptions(props, "manage_activities", "x").length > 0 && course.status !== "archived";
  const now = Date.parse(data.now);
  const rows = data.rows.map((r) => ({ ...r, shown: shownStatus(r, now) }));
  const hits = rows.filter((r) => (status ? r.shown === status : r.shown !== "archived" || !!q) && (!section || r.section_id === section) && `${r.title} ${r.type} ${r.topic ?? ""}`.toLowerCase().includes(q.toLowerCase()));
  return (
    <Panel
      title="Assignments"
      testId="assignments"
      action={
        may && (
          <ButtonLink size="sm" href={newAssignmentHref(course.id)} data-testid="add-assignment">
            Write an assignment
          </ButtonLink>
        )
      }
    >
      {rows.length === 0 ? (
        <EmptyState title="No assignments yet" description={may ? "Give your students a module to write, a design to fix or a testbench to build. They work on it in Chip Lab." : undefined} />
      ) : (
        <>
          <div className="mb-4 flex flex-wrap gap-2">
            <SearchBox label="Search assignments" onSearch={setQ} />
            <FilterSelect label="Status" value={status} onChange={setStatus} options={["published", "scheduled", "draft", "ended", "closed", "archived"].map((s) => ({ value: s, label: statusLabel(s).label }))} />
            {sections.length > 0 && <FilterSelect label="Section" value={section} onChange={setSection} options={sections.map((s) => ({ value: s.id, label: s.name }))} />}
          </div>
          {hits.length === 0 && <EmptyState title="No assignments match" description="Archived ones are under Status: Archived." />}
          <ul className="space-y-3">
            {hits.map((r) => (
              <li key={r.id} className="relative rounded-lg border border-border p-4 text-sm focus-within:ring-2 focus-within:ring-ring hover:border-brand/50" data-testid="assignment">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="min-w-0 break-words text-base font-semibold">
                    <Link href={assignmentHref(r.id)} className="after:absolute after:inset-0 focus-visible:outline-none">
                      {r.title}
                    </Link>
                  </h3>
                  <StatusBadge status={r.shown} />
                  {r.section_id && <SectionBadge name={r.section ?? undefined} />}
                  {r.waiting > 0 && <Badge variant="brand">{r.waiting} to review</Badge>}
                </div>
                <p className="mt-1 text-muted-foreground">
                  {[r.type, r.topic, count(Number(r.max_marks), "mark"), r.shown === "scheduled" && r.available_from ? `opens ${moment(r.available_from)}` : r.due_at ? `due ${moment(r.due_at)}` : "no due date"].filter(Boolean).join(" · ")}
                </p>
                {r.can_grade && r.status !== "draft" && (
                  <p className="mt-1 text-muted-foreground" data-testid="handed-in">
                    {r.handed_in} of {count(r.students, "student")} handed in{r.released && ", marks released"}
                  </p>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
    </Panel>
  );
}
