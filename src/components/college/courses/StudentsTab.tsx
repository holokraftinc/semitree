"use client";

import { useState } from "react";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { ErrorState } from "@/components/ui/ErrorState";
import { LoadingState } from "@/components/ui/Loading";
import { fieldBase } from "@/components/ui/Input";
import { useAuth } from "@/components/auth/context";
import { can, canSomewhere, listEnrolments, updateEnrolments, type Enrolment } from "@/lib/college/courses";
import { day, statusLabel } from "@/lib/college/text";
import { cn } from "@/lib/utils/cn";
import { ConfirmDialog, FilterSelect, Pager, Panel, SearchBox, StatusBadge, useLoad } from "../ui";
import { CodesPanel } from "./CodesPanel";
import { EnrolDialog } from "./EnrolDialog";
import { count, sectionOptions, type CourseProps } from "./shared";

export function StudentsTab(props: CourseProps) {
  const { db, course, sections, rights } = props;
  const { notify } = useAuth();
  const manage = canSomewhere(rights, "manage_enrolments");
  const [f, setF] = useState({ section: "", status: "active", search: "" });
  const [page, setPage] = useState(0);
  const [picked, setPicked] = useState<string[]>([]);
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const list = useLoad(() => listEnrolments(db, course.id, f, page), JSON.stringify([course.id, f, page]));
  const waiting = useLoad(manage ? () => listEnrolments(db, course.id, { status: "pending" }) : null, course.id);
  const set = (k: keyof typeof f) => (v: string) => {
    setF({ ...f, [k]: v });
    setPage(0);
    setPicked([]);
  };
  const reload = () => {
    setPicked([]);
    void list.reload();
    void waiting.reload();
  };
  const change = async (ids: string[], v: { status?: string; section?: string }, said: string) => {
    setBusy(true);
    setError(null);
    const r = await updateEnrolments(db, ids, v);
    setBusy(false);
    if (r.error !== null) return setError(r.error);
    notify(said);
    reload();
  };
  const rows = list.data?.rows ?? [];
  const mine = (e: Enrolment) => can(rights, "manage_enrolments", e.section_id);
  const choosable = rows.filter(mine).map((e) => e.id);
  const targets = sectionOptions(props, "manage_enrolments", "").filter((o) => o.value);
  const requests = (waiting.data?.rows ?? []).filter(mine);
  return (
    <div className="space-y-6">
      {error && <Alert variant="danger">{error}</Alert>}
      {requests.length > 0 && (
        <Panel
          title={count(requests.length, "request")}
          intro="These students used a joining code and wait for you."
          testId="requests"
          action={
            requests.length > 1 && (
              <Button size="sm" disabled={busy} onClick={() => void change(requests.map((r) => r.id), { status: "active" }, "All of them are in the course now.")}>
                Accept all
              </Button>
            )
          }
        >
          <ul className="divide-y divide-border">
            {requests.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm first:pt-0 last:pb-0">
                <div className="min-w-0">
                  <p className="font-medium">{r.name ?? r.email}</p>
                  <p className="break-words text-muted-foreground">{[r.email, r.roll_number, r.section && `Section ${r.section}`].filter(Boolean).join(" · ")}</p>
                </div>
                <div className="flex gap-2">
                  <Button size="sm" disabled={busy} onClick={() => void change([r.id], { status: "active" }, `${r.name ?? "The student"} is in the course now.`)} data-testid="accept-request">
                    Accept
                  </Button>
                  <Button size="sm" variant="outline" disabled={busy} onClick={() => setRemoving([r.id])}>
                    Decline
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        </Panel>
      )}
      <Panel
        title="Students"
        testId="students"
        action={
          manage &&
          course.status !== "archived" && (
            <Button size="sm" onClick={() => setAdding(true)} data-testid="enrol">
              Add students
            </Button>
          )
        }
      >
        <div className="mb-4 flex flex-wrap gap-2">
          <SearchBox label="Search name, email or roll number" onSearch={set("search")} />
          {sections.length > 0 && <FilterSelect label="Section" value={f.section} onChange={set("section")} options={sections.map((s) => ({ value: s.id, label: s.name }))} />}
          <FilterSelect label="Status" value={f.status} onChange={set("status")} options={["active", "completed", "withdrawn", "removed"].map((s) => ({ value: s, label: statusLabel(s).label }))} />
        </div>
        {!list.data ? (
          list.error ? <ErrorState title="The list couldn't be loaded" description={list.error} onRetry={() => void list.reload()} /> : <LoadingState label="Loading students…" />
        ) : rows.length === 0 ? (
          f.search || f.section || f.status !== "active" ? <EmptyState title="No students match" description="Change the search or the filters to see others." /> : <EmptyState title="No students yet" description={manage ? "Add them from the college's list, or give them a joining code." : "The course's teachers add them."} />
        ) : (
          <>
            {manage && (
              <div className="mb-3 flex min-h-8 flex-wrap items-center gap-2 text-sm">
                <label className="flex items-center gap-2">
                  <input type="checkbox" className="h-4 w-4 accent-[rgb(var(--brand))]" checked={choosable.length > 0 && picked.length === choosable.length} onChange={(e) => setPicked(e.target.checked ? choosable : [])} />
                  {picked.length ? `${picked.length} chosen` : "Choose all on this page"}
                </label>
                {picked.length > 0 && (
                  <>
                    {targets.length > 0 && (
                      <select
                        aria-label="Move to a section"
                        className={cn(fieldBase, "h-8 py-0.5")}
                        value=""
                        disabled={busy}
                        onChange={(e) => void change(picked, { section: e.target.value }, `${count(picked.length, "student")} moved.`)}
                        data-testid="move-students"
                      >
                        <option value="">Move to…</option>
                        {targets.map((t) => (
                          <option key={t.value} value={t.value}>
                            {t.label}
                          </option>
                        ))}
                      </select>
                    )}
                    {f.status === "active" || f.status === "" ? (
                      <Button size="sm" variant="outline" disabled={busy} onClick={() => setRemoving(picked)} data-testid="remove-students">
                        Remove
                      </Button>
                    ) : (
                      <Button size="sm" variant="outline" disabled={busy} onClick={() => void change(picked, { status: "active" }, `${count(picked.length, "student")} back in the course.`)} data-testid="restore-students">
                        Put back
                      </Button>
                    )}
                  </>
                )}
              </div>
            )}
            <ul className="divide-y divide-border border-y border-border" data-testid="student-list">
              {rows.map((e) => (
                <li key={e.id} className="flex items-start gap-3 py-3 text-sm" data-testid="student-row">
                  {manage && <input type="checkbox" aria-label={`Choose ${e.name ?? e.email ?? "student"}`} disabled={!mine(e)} className="mt-0.5 h-4 w-4 accent-[rgb(var(--brand))]" checked={picked.includes(e.id)} onChange={(x) => setPicked(x.target.checked ? [...picked, e.id] : picked.filter((p) => p !== e.id))} />}
                  <div className="grid min-w-0 flex-1 gap-x-4 gap-y-0.5 sm:grid-cols-[2fr_1fr_1fr]">
                    <div className="min-w-0">
                      <p className="font-medium">{e.name ?? e.email ?? "A deleted account"}</p>
                      <p className="break-words text-muted-foreground">{[e.roll_number, e.name && e.email].filter(Boolean).join(" · ")}</p>
                    </div>
                    <p className="text-muted-foreground">{e.section ? `Section ${e.section}` : sections.length > 0 ? "No section" : `Since ${day(e.enrolled_at)}`}</p>
                    <div className="flex flex-wrap items-center gap-2 text-muted-foreground sm:justify-end">
                      <span>{count(e.done, "material")} done</span>
                      {e.status !== "active" && <StatusBadge status={e.status} />}
                      {!e.member_active && <StatusBadge status="suspended" />}
                    </div>
                  </div>
                </li>
              ))}
            </ul>
            <Pager
              page={page}
              total={list.data.total}
              onPage={(p) => {
                setPage(p);
                setPicked([]);
              }}
            />
          </>
        )}
      </Panel>
      {manage && course.status !== "archived" && <CodesPanel {...props} />}
      <EnrolDialog {...props} open={adding} onClose={() => setAdding(false)} onDone={reload} />
      <ConfirmDialog
        open={removing !== null}
        onClose={() => setRemoving(null)}
        title={`Remove ${count(removing?.length ?? 0, "student")}?`}
        confirm="Remove"
        danger
        run={async () => {
          const r = await updateEnrolments(db, removing!, { status: "removed" });
          if (r.error !== null) return r.error;
          reload();
          return null;
        }}
      >
        They no longer see the course, and a joining code doesn&apos;t let them back in. Their record stays, and you can put them back under Status: Removed.
      </ConfirmDialog>
    </div>
  );
}
