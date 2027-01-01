"use client";

import { useEffect, useRef, useState } from "react";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { getDesign } from "@/features/chip-lab/projects/DesignRepository";
import type { Db } from "@/lib/college/api";
import type { Files } from "@/lib/college/assignments";
import { submitCode, warningAt, type ExamOfDesign } from "@/lib/college/exams";
import { clock, submitQuiz } from "@/lib/college/quizzes";
import { examHref } from "@/lib/college/routes";
import { moment } from "@/lib/college/text";
import { cn } from "@/lib/utils/cn";
import { ConfirmDialog } from "../ui";
import { TaskBrief, useNotices } from "./shared";

/** So long before the end the code is saved once more, and then once more at the very end. */
const LAST = [12, 4];

/**
 * Above the Chip Lab editor while a student works on a coding task of an examination: the time, the task and the way back. The editor
 * is the ordinary one and keeps saving by itself. When the time is over the database takes the code as it was saved last, whether this
 * page is open or not, and from then on the project can be read but not changed.
 */
export function ExamBar({ db, designId, exam: e, save, reset, autosave }: { db: Db; designId: string; exam: ExamOfDesign; save: () => Promise<boolean>; reset: (starter: Files) => void; autosave: () => void }) {
  const [submitted, setSubmitted] = useState(e.submitted_at);
  const [closed, setClosed] = useState(e.status !== "in_progress");
  const ahead = useRef(Date.parse(e.server_time) - Date.now());
  const ends = Date.parse(e.ends_at);
  const [left, setLeft] = useState((ends - Date.parse(e.server_time)) / 1000);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const fns = useRef({ save, autosave });
  fns.current = { save, autosave };
  const open = !closed && !submitted && left > 0;
  /** The whole examination ends with this section, or has no time of its own for it. */
  const all = e.ends_at === e.deadline_at;
  useNotices(db, e.attempt_id);
  useEffect(() => {
    if (closed || submitted) return;
    // Also for somebody who turned it off for their own designs. Only here, the setting stays.
    fns.current.autosave();
    let last = Infinity;
    const t = setInterval(() => {
      const s = (ends - (Date.now() + ahead.current)) / 1000;
      if (LAST.some((m) => last > m && s <= m)) void fns.current.save();
      last = s;
      setLeft(s);
    }, 500);
    return () => clearInterval(t);
  }, [ends, closed, submitted]);
  const over = !closed && left <= 0;
  const handing = useRef(false);
  useEffect(() => {
    if (!over || !all || handing.current) return;
    handing.current = true;
    // Twice is safe, and without a connection the database does it alone.
    const go = async () => {
      const r = await submitQuiz(db, e.attempt_id, {});
      if (r.error !== null) return void setTimeout(() => void go(), 5000);
      setClosed(true);
      window.location.assign(examHref(e.exam_id, { attempt: e.attempt_id }));
    };
    void go();
  }, [over, all, db, e.attempt_id, e.exam_id]);

  const back = async () => {
    setBusy(true);
    setError(null);
    const ok = !open || (await save());
    if (ok) return window.location.assign(examHref(e.exam_id, closed ? { attempt: e.attempt_id } : { view: "take" }));
    setBusy(false);
    setError("Your code couldn't be saved just now, so you are still here. Check your connection and try again.");
  };
  const warn = open ? warningAt(left, Infinity) : null;
  return (
    <section aria-label="Examination" className="sticky top-16 z-20 space-y-3 rounded-xl border border-brand/40 bg-card px-4 py-3 text-sm shadow-card" data-testid="exam-code-bar" data-open={open}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="font-medium">
            {e.title}: {e.task.prompt}
          </p>
          <p className="text-muted-foreground">
            {submitted ? `Code submitted ${moment(submitted)}. You can read and run it, but not change it.` : closed || left <= 0 ? "The time is over. The code as it was saved last is handed in." : "Saved as you go. What is saved when the time is over is handed in."}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {open && (
            <span className={cn("mr-1 font-mono text-base font-semibold tabular-nums", warn !== null && (warn === 1 ? "text-danger" : "text-warning"))} role="timer" aria-label={all ? "Time left" : "Time left for this section"} data-testid="code-time-left">
              {clock(left)}
            </span>
          )}
          <Button size="sm" variant="outline" disabled={busy} onClick={() => void back()} data-testid="back-to-exam">
            {open ? "Save and go back to the examination" : "Back to the examination"}
          </Button>
          {open && (
            <>
              <Button size="sm" variant="outline" onClick={() => reset(e.starter)} data-testid="reset-starter" title="Puts the starter code back. Nothing is saved until you save.">
                Reset to starter code
              </Button>
              <Button size="sm" disabled={busy} onClick={() => setAsking(true)} data-testid="submit-code">
                Submit this code
              </Button>
            </>
          )}
        </div>
      </div>
      {warn !== null && (
        <p key={warn} role="alert" className={cn("font-medium", warn === 1 ? "text-danger" : "text-warning")} data-testid="code-time-warning">
          Less than {warn === 1 ? "a minute" : `${warn} minutes`} left{all ? "" : " for this section"}.
        </p>
      )}
      {error && <Alert variant="danger">{error}</Alert>}
      <details data-testid="show-task">
        <summary className="cursor-pointer font-medium">Show the task</summary>
        <div className="mt-3 max-h-[50dvh] overflow-y-auto">
          <TaskBrief q={e.task} />
        </div>
      </details>
      <ConfirmDialog
        open={asking}
        onClose={() => setAsking(false)}
        title="Submit this code?"
        confirm="Submit the code"
        run={async () => {
          if (!(await save())) return "Your code couldn't be saved just now. Check your connection and try again.";
          const d = await getDesign(db, designId);
          if (d.error || !d.data) return "We can't reach Semitree just now. Try again.";
          const r = await submitCode(db, e.attempt_id, e.task.question_id, d.data.revision);
          if (r.error === null) setSubmitted(r.data.submitted_at);
          return r.error;
        }}
      >
        It is saved and frozen as it is now, and you can&apos;t change it any more. The rest of the examination stays open.
      </ConfirmDialog>
    </section>
  );
}
