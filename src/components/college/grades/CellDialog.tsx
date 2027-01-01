"use client";

import Link from "next/link";
import { useState } from "react";
import { Alert } from "@/components/ui/Alert";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { useAuth } from "@/components/auth/context";
import type { Db } from "@/lib/college/api";
import { backToCalculated, gradeHistory, markReviewed, n2, recordGrade, stateTone, stateWords, studentName, workHref, type Column, type Row } from "@/lib/college/grades";
import { Dialog, useLoad } from "../ui";
import { Check } from "../courses/shared";
import { HistoryList, NEEDS_REASON, Reason } from "./shared";

/** One student, one column: the marks, where they come from, changing them, and everything that ever happened to them. */
export function CellDialog({ db, course, row, column: c, onClose, done }: { db: Db; course: string; row: Row; column: Column; onClose: () => void; done: () => void }) {
  const { notify } = useAuth();
  const cell = row.cells[c.id];
  const [marks, setMarks] = useState(cell?.m === undefined ? "" : n2(cell.m));
  const [excused, setExcused] = useState(cell?.s === "excused");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const history = useLoad(() => gradeHistory(db, course, { enrolment: row.id, item: c.id }), `${row.id}:${c.id}`);
  const number = marks.trim() === "" ? null : Number(marks);
  const fixed = (cell?.s === "final" || cell?.s === "excused") && (cell.m !== undefined || cell.s === "excused");
  const changed = excused !== (cell?.s === "excused") || (!excused && number !== (cell?.m ?? null));
  const why = fixed && changed;
  const href = workHref(c, cell, row.id);
  const after = (r: { error: string | null }, said: string) => {
    setBusy(false);
    setError(r.error);
    if (r.error !== null) return;
    notify(said);
    done();
  };
  return (
    <Dialog open onClose={() => !busy && onClose()} title={`${studentName(row)}: ${c.title}`} testId="cell-dialog">
      <div className="space-y-5 text-sm">
        <div className="flex flex-wrap items-center gap-2">
          {cell && <Badge variant={stateTone(cell.s)}>{stateWords(cell.s)}</Badge>}
          {cell?.late && <Badge variant="warning">Late</Badge>}
          <span className="text-muted-foreground">
            {[cell?.src === "automatic" ? "marked automatically" : cell?.src === "teacher" ? "marked by a teacher" : null, cell?.s === "final" && (cell.rev ? "reviewed" : "not reviewed"), c.released ? "released" : "not released"].filter(Boolean).join(", ")}
          </span>
        </div>
        {cell?.new && <Alert variant="info">The student handed in a newer version after these marks. Look at it before you approve the result.</Alert>}
        {href && cell?.w && (
          <Link href={href} className="font-medium text-brand hover:underline" data-testid="open-work">
            Open the work
          </Link>
        )}
        <form
          noValidate
          className="space-y-3"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!changed) return;
            if (!excused && (number === null || !(number >= 0 && number <= c.max))) return setError(`Enter marks from 0 to ${n2(c.max)}.`);
            if (why && reason.trim().length < 3) return setError(NEEDS_REASON);
            setBusy(true);
            after(await recordGrade(db, c.id, row.id, { marks: excused ? null : number, status: excused ? "excused" : "final", reason }), c.released ? "Saved. The student sees it now." : "Saved. The student sees it when the marks are released.");
          }}
        >
          {!excused && <Input label={`Marks, of ${n2(c.max)}`} name="marks" type="number" min={0} max={c.max} step="any" value={marks} onChange={(e) => setMarks(e.target.value)} help={c.kind === "quiz" || c.kind === "exam" ? "These replace the sum of the questions. To mark one question, open the work." : undefined} />}
          <Check label="Excused: this work doesn't count for the student" checked={excused} onChange={(e) => setExcused(e.target.checked)} data-testid="excused" />
          {why && <Reason value={reason} onChange={setReason} was={cell?.s === "excused" ? "the excuse" : `${n2(cell!.m!)} marks`} />}
          {error && <Alert variant="danger">{error}</Alert>}
          <div className="flex flex-wrap gap-2">
            <Button type="submit" size="sm" disabled={busy || !changed} data-testid="save-cell">
              {busy ? "Saving…" : "Save"}
            </Button>
            {cell?.s === "final" && !changed && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={busy}
                data-testid="mark-reviewed"
                onClick={async () => {
                  setBusy(true);
                  after(await markReviewed(db, c.id, [row.id], !cell.rev), cell.rev ? "It is on the list to review again." : "Marked as reviewed.");
                }}
              >
                {cell.rev ? "Not reviewed after all" : "Mark as reviewed"}
              </Button>
            )}
            {(c.kind === "quiz" || c.kind === "exam") && cell?.src === "teacher" && cell.w && !changed && <Calculated run={async (r) => after(await backToCalculated(db, c.id, row.id, r), "The questions count again.")} />}
          </div>
        </form>
        <section className="space-y-2">
          <h3 className="font-semibold">History</h3>
          {history.error && <Alert variant="danger">{history.error}</Alert>}
          {history.data && (history.data.length ? <HistoryList lines={history.data} /> : <p className="text-muted-foreground">Nothing yet.</p>)}
        </section>
      </div>
    </Dialog>
  );
}

function Calculated({ run }: { run: (reason: string) => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  if (!open)
    return (
      <Button type="button" size="sm" variant="outline" onClick={() => setOpen(true)} data-testid="use-calculated">
        Back to the sum of the questions
      </Button>
    );
  return (
    <div className="w-full space-y-2">
      <Reason value={reason} onChange={setReason} was="the marks a teacher gave" />
      <Button type="button" size="sm" disabled={reason.trim().length < 3} onClick={() => void run(reason)}>
        Use the sum of the questions
      </Button>
    </div>
  );
}
