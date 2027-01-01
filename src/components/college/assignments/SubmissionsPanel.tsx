"use client";

import { useState } from "react";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { ErrorState } from "@/components/ui/ErrorState";
import { LoadingState } from "@/components/ui/Loading";
import { useAuth } from "@/components/auth/context";
import type { Db } from "@/lib/college/api";
import { listSubmissions, releaseMarks, STATES } from "@/lib/college/assignments";
import { moment } from "@/lib/college/text";
import { cn } from "@/lib/utils/cn";
import { ConfirmDialog, FilterSelect, Pager, Panel, SearchBox, useLoad } from "../ui";
import type { StaffData } from "./AssignmentPage";
import { EvaluateAll, EvaluationState, useEvaluationList } from "./Grading";
import { StateBadge } from "./shared";

/** Everybody who can hand in this assignment, with where they are. */
export function SubmissionsPanel({ db, data: { assignment: a, opened }, open }: { db: Db; data: StaffData; open: (student: string) => void }) {
  const { notify } = useAuth();
  const [f, setF] = useState({ state: "", section: "", search: "" });
  const [page, setPage] = useState(0);
  const [asking, setAsking] = useState(false);
  const { data, error, loading, reload } = useLoad(() => listSubmissions(db, a.id, f, page), JSON.stringify([a.id, f, page]));
  const auto = useEvaluationList(db, a.id);
  if (!data) return error ? <ErrorState title="The submissions couldn't be loaded" description={error} onRetry={() => void reload()} /> : <LoadingState label="Loading submissions…" />;
  const filter = (v: Partial<typeof f>) => {
    setF({ ...f, ...v });
    setPage(0);
  };
  const c = data.counts;
  const handed = c.submitted + c.returned + c.reviewed;
  const tiles: Array<[string, number]> = [
    ["Students", c.all],
    ["Handed in", handed],
    ["To review", c.submitted],
    ["Late", c.late],
    ["Marked", c.marked],
  ];
  return (
    <div className="space-y-6" data-testid="submissions">
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-5">
        {tiles.map(([label, n]) => (
          <div key={label} className="rounded-xl border border-border bg-card p-4 shadow-card">
            <dt className="text-sm text-muted-foreground">{label}</dt>
            <dd className="mt-1 text-2xl font-bold tabular-nums" data-testid={`count-${label.toLowerCase().replace(/ /g, "-")}`}>
              {n}
            </dd>
          </div>
        ))}
      </dl>
      {data.can_release && (c.marked > 0 || data.released_at) && (
        <Alert variant={data.released_at ? "success" : "info"} data-testid="release">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span>{data.released_at ? `Students see their marks and feedback since ${moment(data.released_at)}.` : `Marks and feedback are hidden from students. ${c.marked} of ${handed} are marked.`}</span>
            <Button size="sm" variant={data.released_at ? "outline" : "primary"} onClick={() => setAsking(true)} data-testid="release-marks">
              {data.released_at ? "Hide them again" : "Release marks"}
            </Button>
          </div>
        </Alert>
      )}
      {auto.on && <EvaluateAll db={db} assignment={a.id} list={auto.list} reload={() => void auto.reload()} />}
      <Panel title="Submissions">
        <div className="mb-4 flex flex-wrap gap-2">
          <SearchBox label="Search by name or roll number" onSearch={(search) => filter({ search })} />
          <FilterSelect label="Status" value={f.state} onChange={(state) => filter({ state })} options={[...STATES, { value: "late", label: "Late" }]} />
          {!a.section_id && opened.sections.length > 0 && <FilterSelect label="Section" value={f.section} onChange={(section) => filter({ section })} options={opened.sections.map((s) => ({ value: s.id, label: s.name }))} />}
        </div>
        {error && <Alert variant="danger">{error}</Alert>}
        {data.rows.length === 0 ? (
          <EmptyState title={c.all === 0 ? "No students yet" : "No students match"} />
        ) : (
          <div className="relative overflow-x-auto" aria-busy={loading}>
            <table className="w-full text-left text-sm">
              <thead className="border-b border-border text-xs text-muted-foreground">
                <tr>
                  {["Student", "Status", "Versions", "Handed in", ...(auto.on ? ["Tests"] : []), "Marks", ""].map((h, i) => (
                    <th key={i} scope="col" className={cn("whitespace-nowrap px-2 py-2 font-medium", (h === "Versions" || h === "Handed in") && "hidden sm:table-cell")}>
                      {h || <span className="sr-only">Open</span>}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {data.rows.map((r) => (
                  <tr key={r.id} data-testid="submission">
                    <td className="px-2 py-2.5">
                      <span className="font-medium">{r.name ?? r.roll_number ?? "Former student"}</span>
                      <span className="block text-xs text-muted-foreground">{[r.name && r.roll_number, r.section && `Section ${r.section}`].filter(Boolean).join(", ")}</span>
                    </td>
                    <td className="px-2 py-2.5">
                      <StateBadge state={r.state} late={r.is_late} />
                    </td>
                    <td className="hidden px-2 py-2.5 tabular-nums sm:table-cell">{r.versions > 0 ? `${r.versions} of ${r.allowed}` : ""}</td>
                    <td className="hidden whitespace-nowrap px-2 py-2.5 sm:table-cell">{r.submitted_at ? moment(r.submitted_at) : ""}</td>
                    {auto.on && <td className="px-2 py-2.5"><EvaluationState e={auto.list[r.id]} /></td>}
                    <td className="whitespace-nowrap px-2 py-2.5 tabular-nums">{r.marks !== null ? `${Number(r.marks)} of ${Number(a.max_marks)}` : ""}</td>
                    <td className="px-2 py-2.5 text-right">
                      {r.versions > 0 && (
                        <Button size="sm" variant="outline" onClick={() => open(r.id)} data-testid="review" aria-label={`Review the work of ${r.name ?? r.roll_number ?? "this student"}`}>
                          Review
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <Pager page={page} total={data.total} onPage={setPage} />
      </Panel>
      <ConfirmDialog
        open={asking}
        onClose={() => setAsking(false)}
        title={data.released_at ? "Hide the marks again?" : "Release the marks?"}
        confirm={data.released_at ? "Hide them" : "Release them"}
        run={async () => {
          const r = await releaseMarks(db, data.grade_item_id, !data.released_at);
          if (r.error === null) {
            notify(data.released_at ? "Students don't see the marks any more." : "Students see their marks now.");
            void reload();
          }
          return r.error;
        }}
      >
        {data.released_at ? "Students stop seeing marks and feedback for this assignment. Some may have read them already." : `Every student with marks sees them at once, with your feedback. ${c.submitted > 0 ? `${c.submitted} still wait for a review; what you mark later shows straight away.` : ""}`}
      </ConfirmDialog>
    </div>
  );
}
