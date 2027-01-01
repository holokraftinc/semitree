"use client";

import { useState } from "react";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { useAuth } from "@/components/auth/context";
import { PAGE, type Answer, type Db } from "@/lib/college/api";
import { approveResults, getGradebook, n2, percent, releaseResults, studentName, waitsFor, type Gradebook, type Row } from "@/lib/college/grades";
import { day } from "@/lib/college/text";
import { ConfirmDialog, Panel } from "../ui";
import { count } from "../courses/shared";
import { Reason } from "./shared";

interface Filter {
  section?: string;
  search?: string;
}
/** Every student the filters match, not only those on this page. */
async function everybody(db: Db, course: string, f: Filter): Promise<Answer<Row[]>> {
  const rows: Row[] = [];
  for (let page = 0; ; page++) {
    const r = await getGradebook(db, course, f, page);
    if (r.error !== null) return r;
    rows.push(...r.data.rows);
    if (rows.length >= r.data.total || r.data.rows.length < PAGE) return { data: rows, error: null };
  }
}

const words = (r: NonNullable<Row["result"]>) => `${n2(r.total)} of ${n2(r.total_marks)}, ${percent(r.percent)}${r.grade ? `, ${r.grade}` : ""}${r.passed === null ? "" : r.passed ? ", passed" : ", not passed"}`;

/** Final results: a teacher approves what is complete, then releases it. What was approved never changes by itself. */
export function ResultsPanel({ db, course, book, filter, done }: { db: Db; course: string; book: Gradebook; filter: Filter; done: () => void }) {
  const { notify } = useAuth();
  const [job, setJob] = useState<{ what: "approve" | "release"; rows: Row[] | null } | null>(null);
  const [reason, setReason] = useState("");
  const may = book.rows.some((r) => r.can_approve);
  const close = () => {
    setJob(null);
    setReason("");
  };
  const run = async (): Promise<string | null> => {
    const all = job!.rows ? { data: job!.rows, error: null } : await everybody(db, course, filter);
    if (all.error !== null) return all.error;
    const ids = all.data!.filter((r) => r.can_approve && (job!.what === "approve" ? r.complete && (!r.result || r.outdated) : r.result && !r.result.released_at)).map((r) => r.id);
    if (!ids.length) return job!.what === "approve" ? "Nobody has complete marks without an up-to-date result." : "No approved result waits to be released.";
    const known = all.data!.some((r) => ids.includes(r.id) && (r.visible || r.result?.released_at));
    if (job!.what === "approve" && known && reason.trim().length < 3) return "Some of these students already have a released result. Give a reason for the correction.";
    let n = 0;
    for (let i = 0; i < ids.length; i += 500) {
      const part = ids.slice(i, i + 500);
      if (job!.what === "approve") {
        const r = await approveResults(db, course, part, reason);
        if (r.error !== null) return r.error;
        n += r.data.approved;
      } else {
        const r = await releaseResults(db, course, part);
        if (r.error !== null) return r.error;
        n += r.data;
      }
    }
    notify(job!.what === "approve" ? `${count(n, "result")} approved. Students see them when you release them.` : `${count(n, "result")} released.`);
    done();
    return null;
  };
  const correction = !!job?.rows?.some((r) => r.visible || r.result?.released_at);
  return (
    <Panel
      title="Final results"
      testId="results"
      intro="Approve a result when everything that counts is marked. Later marks or rules don't change it. A student sees it when you release it."
      action={
        may && (
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" onClick={() => setJob({ what: "approve", rows: null })} data-testid="approve-all">
              Approve all complete
            </Button>
            <Button size="sm" onClick={() => setJob({ what: "release", rows: null })} data-testid="release-all">
              Release all approved
            </Button>
          </div>
        )
      }
    >
      {book.rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">No students here.</p>
      ) : (
        <ul className="divide-y divide-border text-sm" data-testid="result-rows">
          {book.rows.map((r) => {
            const waits = waitsFor(r);
            return (
              <li key={r.id} className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 py-3 first:pt-0 last:pb-0" data-testid="result-row">
                <div className="min-w-0 space-y-0.5">
                  <p className="font-medium">
                    {studentName(r)} <span className="font-normal text-muted-foreground">{[r.name && r.roll_number, r.section && `Section ${r.section}`].filter(Boolean).join(", ")}</span>
                  </p>
                  {r.result ? (
                    <p>
                      {words(r.result)}{" "}
                      <span className="text-muted-foreground">
                        {r.result.revision > 1 ? `correction ${r.result.revision - 1}, ` : ""}approved {day(r.result.approved_at)}
                      </span>
                    </p>
                  ) : (
                    <p className="text-muted-foreground">{r.complete ? `Complete: ${n2(r.total!)} of ${n2(r.total_marks)}, ${percent(r.percent)}${r.grade ? `, ${r.grade}` : ""}` : `Not complete: ${waits}`}</p>
                  )}
                  {r.visible && <p className="text-muted-foreground">The student still sees {words(r.visible)}.</p>}
                  {r.result && r.outdated && <p className="text-warning">{r.complete ? `The marks or rules changed since. Now it would be ${n2(r.total!)} (${percent(r.percent)}).` : `The marks or rules changed since, and now it isn't complete: ${waits}.`}</p>}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {r.result && <Badge variant={r.result.released_at ? "success" : "info"}>{r.result.released_at ? "Released" : "Approved"}</Badge>}
                  {r.can_approve && r.complete && (!r.result || r.outdated) && (
                    <Button size="sm" variant="outline" onClick={() => setJob({ what: "approve", rows: [r] })} data-testid="approve">
                      {r.result ? "Approve again" : "Approve"}
                    </Button>
                  )}
                  {r.can_approve && r.result && !r.result.released_at && (
                    <Button size="sm" variant="outline" onClick={() => setJob({ what: "release", rows: [r] })} data-testid="release">
                      Release
                    </Button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      <ConfirmDialog
        open={job !== null}
        onClose={close}
        title={job?.what === "release" ? "Release the results?" : "Approve the results?"}
        confirm={job?.what === "release" ? "Release" : "Approve"}
        run={run}
      >
        <div className="space-y-3">
          {job?.what === "release" ? (
            <p>{job.rows ? `${studentName(job.rows[0])} sees the final result and gets a notification.` : "Every student with an approved result sees it and gets a notification."} A released result can&apos;t be taken back. It can only be corrected, with a reason.</p>
          ) : (
            <p>{job?.rows ? `The result of ${studentName(job.rows[0])} is fixed as it stands now.` : "The results of all students whose marks are complete are fixed as they stand now. The others are left out."} Students don&apos;t see it before you release it.</p>
          )}
          {job?.what === "approve" && (correction || job.rows === null) && <Reason value={reason} onChange={setReason} was={job.rows === null ? "a released result, if there is one" : "the released result"} />}
        </div>
      </ConfirmDialog>
    </Panel>
  );
}
