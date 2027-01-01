"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Alert } from "@/components/ui/Alert";
import { Button, ButtonLink } from "@/components/ui/Button";
import { Container } from "@/components/ui/Container";
import { useAuth } from "@/components/auth/context";
import type { Db } from "@/lib/college/api";
import { asCases, asFiles, deleteAssignment, readMaterials, setStatus, shownStatus } from "@/lib/college/assignments";
import { can, canSomewhere } from "@/lib/college/courses";
import { courseHref, editAssignmentHref, editExamHref, examHref } from "@/lib/college/routes";
import { moment } from "@/lib/college/text";
import { cn } from "@/lib/utils/cn";
import { ConfirmDialog, Panel, StatusBadge, useLoad } from "../ui";
import { SectionBadge } from "../courses/shared";
import type { StaffData } from "./AssignmentPage";
import { GradingPanel } from "./Grading";
import { ReviewPage } from "./ReviewPage";
import { Brief, Cases, Facts, FileViewer, rules } from "./shared";
import { SubmissionsPanel } from "./SubmissionsPanel";

type View = "details" | "submissions" | "private" | "grading";

export function StaffAssignment({ db, data, reload }: { db: Db; data: StaffData; reload: () => void }) {
  const router = useRouter();
  const { notify } = useAuth();
  const { assignment: a, opened, type } = data;
  const { course, rights, sections } = opened;
  /** A coding task of an examination: it is published, handed in and marked with it. Here are only the task and its tests. */
  const task = a.exam_id !== null;
  const back = task ? editExamHref(a.exam_id!) : courseHref(course.id, "assignments");
  const edits = can(rights, "manage_activities", a.section_id);
  const grades = a.section_id ? can(rights, "grade", a.section_id) : canSomewhere(rights, "grade");
  const [query, setQuery] = useState<{ view: string | null; student: string | null }>({ view: null, student: null });
  useEffect(() => {
    const read = () => {
      const q = new URLSearchParams(window.location.search);
      setQuery({ view: q.get("view"), student: q.get("student") });
    };
    read();
    window.addEventListener("popstate", read);
    return () => window.removeEventListener("popstate", read);
  }, []);
  const go = (view: View, student?: string) => {
    window.history.pushState(window.history.state, "", `${window.location.pathname}?${new URLSearchParams({ id: a.id, view, ...(student && { student }) })}`);
    setQuery({ view, student: student ?? null });
    window.scrollTo({ top: 0 });
  };
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const views: Array<[View, string]> = [["details", task ? "Coding task" : "Assignment"], ...(grades && a.status !== "draft" ? ([["submissions", "Submissions"]] as Array<[View, string]>) : []), ...(edits || grades ? ([["private", "Only for teachers"], ["grading", "Automatic grading"]] as Array<[View, string]>) : [])];
  const view = views.find(([v]) => v === query.view)?.[0] ?? (grades && a.status !== "draft" ? "submissions" : "details");
  const shown = shownStatus(a, Date.now());
  const to = async (status: string, said: string) => {
    setBusy(true);
    const r = await setStatus(db, a.id, status);
    setBusy(false);
    setError(r.error);
    if (r.error !== null) return;
    notify(said);
    reload();
  };
  return (
    <Container className="space-y-6 py-8 sm:py-10" data-testid="staff-assignment">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <p className="text-sm text-muted-foreground">
            <Link href={back} className="hover:text-foreground hover:underline">
              {task ? "Back to the examination" : `${course.code} ${course.title}`}
            </Link>
          </p>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <h1 className="text-xl font-bold tracking-tight sm:text-2xl">{a.title}</h1>
            {!task && <StatusBadge status={shown} />}
            {a.section_id && <SectionBadge name={sections.find((s) => s.id === a.section_id)?.name} />}
          </div>
          <p className="text-sm text-muted-foreground">{task ? `Coding task of an examination. ${type}` : type}</p>
        </div>
        {edits && (
          <div className="flex flex-wrap gap-2">
            {a.status === "draft" && !task && (
              <Button size="sm" disabled={busy || !a.instructions} title={a.instructions ? undefined : "Write the problem statement first."} onClick={() => void to(a.available_from && Date.parse(a.available_from) > Date.now() ? "scheduled" : "published", "The assignment is published.")} data-testid="publish">
                Publish
              </Button>
            )}
            {(a.status === "published" || a.status === "scheduled") && (
              <Button size="sm" variant="outline" disabled={busy} onClick={() => void to("closed", "The assignment is closed. Nothing more can be handed in.")} data-testid="close">
                Close
              </Button>
            )}
            {a.status === "closed" && (
              <Button size="sm" variant="outline" disabled={busy} onClick={() => void to("published", "The assignment is open again.")} data-testid="reopen">
                Open again
              </Button>
            )}
            {a.status === "closed" && (
              <Button size="sm" variant="outline" disabled={busy} onClick={() => void to("archived", "The assignment is archived.")} data-testid="archive">
                Archive
              </Button>
            )}
            {a.status === "archived" && (
              <Button size="sm" variant="outline" disabled={busy} onClick={() => void to("closed", "The assignment is back, closed.")}>
                Take out of the archive
              </Button>
            )}
            <ButtonLink size="sm" variant="outline" href={editAssignmentHref(a.id)} data-testid="edit">
              Edit
            </ButtonLink>
            <Button size="sm" variant="ghost" onClick={() => setDeleting(true)}>
              Delete
            </Button>
          </div>
        )}
      </div>
      {error && <Alert variant="danger">{error}</Alert>}
      {a.status === "draft" && !task && <Alert variant="info">Only teachers see this draft.</Alert>}
      {task && (
        <p className="text-sm text-muted-foreground">
          Students get the task when they take the examination. Their code is on <Link href={examHref(a.exam_id!)} className="font-medium text-brand hover:underline">the page of the examination</Link>.
        </p>
      )}
      {shown === "scheduled" && <Alert variant="info">Students see this assignment from {moment(a.available_from!)} on.</Alert>}
      {a.status === "archived" && <Alert variant="info">Archived. Students who worked on it can still read it, their work and their marks.</Alert>}
      {query.student && grades ? (
        <ReviewPage db={db} data={data} enrolment={query.student} back={() => go("submissions")} />
      ) : (
        <>
          {views.length > 1 && (
            <nav aria-label={task ? "Coding task" : "Assignment"} className="flex flex-wrap gap-1.5">
              {views.map(([v, label]) => (
                <button
                  key={v}
                  type="button"
                  aria-current={v === view ? "page" : undefined}
                  onClick={() => go(v)}
                  className={cn("rounded-full border px-3 py-1 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", v === view ? "border-brand bg-brand/10 font-medium text-brand" : "border-border text-muted-foreground hover:bg-muted")}
                  data-testid={`view-${v}`}
                >
                  {label}
                </button>
              ))}
            </nav>
          )}
          {view === "details" && (
            <div className="grid items-start gap-6 lg:grid-cols-[2fr_1fr]">
              <Brief a={a} />
              <Panel title="Rules">
                <Facts rows={task ? [["Marks", Number(a.max_marks)], ["Starter code", Object.keys(asFiles(a.starter_files)).length ? "Yes" : "An empty module with the ports"]] : [["Opens", a.available_from ? moment(a.available_from) : null], ...rules(a)]} />
              </Panel>
            </div>
          )}
          {view === "submissions" && <SubmissionsPanel db={db} data={data} open={(student) => go("submissions", student)} />}
          {view === "private" && <PrivatePart db={db} data={data} />}
          {view === "grading" && <GradingPanel db={db} data={data} edits={edits} />}
        </>
      )}
      <ConfirmDialog
        open={deleting}
        onClose={() => setDeleting(false)}
        title={`Delete ${a.title}?`}
        confirm="Delete it"
        danger
        run={async () => {
          const r = await deleteAssignment(db, a.id);
          if (r.error === null) router.push(back);
          return r.error;
        }}
      >
        This can&apos;t be undone. {task ? "After a student has started the examination its coding tasks can't be deleted." : "An assignment that a student has started can't be deleted, only closed and archived."}
      </ConfirmDialog>
    </Container>
  );
}

function PrivatePart({ db, data }: { db: Db; data: StaffData }) {
  const { data: m, error, loading } = useLoad(() => readMaterials(db, data.assignment.id), data.assignment.id);
  if (error) return <Alert variant="danger">{error}</Alert>;
  if (!m) return <p className="text-sm text-muted-foreground">{loading ? "Loading…" : "Nothing private is saved for this assignment."}</p>;
  const cases = asCases(m.test_cases);
  const hidden = asFiles(m.hidden_files);
  const solution = asFiles(m.solution_files);
  const empty = !cases.length && !Object.keys(hidden).length && !Object.keys(solution).length && !m.answer_key && !m.marking_notes;
  return (
    <div className="space-y-6" data-testid="private-view">
      <Alert variant="info">Students never get anything on this page.</Alert>
      {empty && <p className="text-sm text-muted-foreground">Nothing private is saved for this assignment.</p>}
      {cases.length > 0 && <Panel title="Private test cases"><Cases cases={cases} /></Panel>}
      {Object.keys(hidden).length > 0 && <Panel title="Private testbenches"><FileViewer files={hidden} name="private testbenches" short /></Panel>}
      {Object.keys(solution).length > 0 && <Panel title="Solution"><FileViewer files={solution} name="solution" short /></Panel>}
      {m.answer_key && <Panel title="Answer key"><p className="whitespace-pre-wrap break-words font-mono text-sm">{m.answer_key}</p></Panel>}
      {m.marking_notes && <Panel title="Notes for marking"><p className="whitespace-pre-wrap break-words text-sm">{m.marking_notes}</p></Panel>}
    </div>
  );
}
