"use client";

import { useEffect, useState } from "react";
import { Alert } from "@/components/ui/Alert";
import { Button, ButtonLink } from "@/components/ui/Button";
import type { Db } from "@/lib/college/api";
import { asFiles, assignmentOfDesign, span, type Files, type MyAssignment } from "@/lib/college/assignments";
import { examOfDesign, type ExamOfDesign } from "@/lib/college/exams";
import { assignmentHref, COLLEGE } from "@/lib/college/routes";
import { moment } from "@/lib/college/text";
import { ExamBar } from "../exams/ExamBar";
import { useServerNow } from "./shared";

/**
 * Above the Chip Lab editor when the project is a student's working copy of an assignment: which one, how long it is open, the way back
 * and to handing in. The editor below is the ordinary one.
 */
export function AssignmentBar({ db, designId, save, reset, autosave }: { db: Db; designId: string; /** Saves what is in the editor. false: it couldn't. */ save: () => Promise<boolean>; reset: (starter: Files) => void; /** Turns the editor's autosave on, for an examination. */ autosave: () => void }) {
  const [data, setData] = useState<MyAssignment | null | undefined>(undefined);
  const [exam, setExam] = useState<ExamOfDesign | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    void (async () => {
      const r = await assignmentOfDesign(db, designId);
      // No assignment of theirs: then it may be the code of an examination, which isn't listed among the assignments.
      const e = r.data === null ? await examOfDesign(db, designId) : null;
      if (!live) return;
      if (e?.data) return setExam(e.data);
      if (e && e.error !== null) return setError(e.error);
      setData(r.data);
      setError(r.error);
    })();
    return () => {
      live = false;
    };
  }, [db, designId]);
  const now = useServerNow(data?.now ?? null);
  if (exam) return <ExamBar db={db} designId={designId} exam={exam} save={save} reset={reset} autosave={autosave} />;
  if (error) return <Alert variant="warning">The assignment&apos;s details couldn&apos;t be loaded. You can keep working; your code is saved as usual.</Alert>;
  if (data === undefined) return <p className="rounded-xl border border-border bg-card px-4 py-3 text-sm text-muted-foreground">Loading the assignment…</p>;
  if (data === null)
    return (
      <Alert variant="info" data-testid="assignment-bar">
        This is your working copy of an assignment that isn&apos;t open to you any more. <ButtonLink size="sm" variant="outline" href={COLLEGE.courses}>My courses</ButtonLink>
      </Alert>
    );
  const { assignment: a, submission } = data;
  const closes = data.closes_at ? Date.parse(data.closes_at) : Infinity;
  const open = data.open && now <= closes;
  const left = (submission?.allowed ?? a.max_versions) - (submission?.versions ?? 0);
  const starter = asFiles(a.starter_files);
  const leave = async (view?: string) => {
    setBusy(true);
    setError(null);
    const ok = await save();
    if (!ok) return setBusy(false);
    window.location.assign(assignmentHref(a.id, view));
  };
  return (
    <section aria-label="Assignment" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-brand/40 bg-brand/5 px-4 py-3 text-sm" data-testid="assignment-bar">
      <div className="min-w-0">
        <p className="font-medium">
          {data.course.code}: {a.title}
        </p>
        <p className="text-muted-foreground" data-testid="assignment-bar-time">
          {!open ? "Closed. You can still read and run your code." : !a.due_at ? "No due date" : now <= Date.parse(a.due_at) ? `Due ${moment(a.due_at)}, ${span(Date.parse(a.due_at) - now)} left` : `Late work is accepted for another ${span(closes - now)}`}
          {open && left <= 0 && ". You have used all your attempts."}
          {open && left > 0 && a.submission_files.length > 0 && `. Hand in: ${a.submission_files.join(", ")}`}
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" disabled={busy} onClick={() => void leave()} data-testid="back-to-assignment">
          Save and go back to the assignment
        </Button>
        {Object.keys(starter).length > 0 && (
          <Button size="sm" variant="outline" onClick={() => reset(starter)} data-testid="reset-starter" title="Puts the assignment's starter files back. Nothing is saved until you save.">
            Reset to starter files
          </Button>
        )}
        {open && left > 0 && (
          <Button size="sm" disabled={busy} onClick={() => void leave("submit")} data-testid="go-submit">
            Save and submit
          </Button>
        )}
      </div>
    </section>
  );
}
