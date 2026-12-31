"use client";

import { useLayoutEffect, useState, type FormEvent } from "react";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { ErrorState } from "@/components/ui/ErrorState";
import { Input } from "@/components/ui/Input";
import { LoadingState } from "@/components/ui/Loading";
import { Select } from "@/components/ui/Select";
import { useAuth } from "@/components/auth/context";
import { editMember, listCourses, listMembers, mailNotices, setMemberStatus, type Member } from "@/lib/college/api";
import { academicYear, day, roleLabel, statusLabel } from "@/lib/college/text";
import type { College } from "../ManagePage";
import { ConfirmDialog, Dialog, FilterSelect, Pager, Panel, SearchBox, StatusBadge, useLoad } from "../ui";
import { ImportDialog } from "./ImportDialog";
import { InviteDialog } from "./InviteDialog";

const STAFF_ROLES = ["faculty", "teaching_assistant", "department_admin", "institution_admin"];

export function PeopleTab({ kind, ...college }: College & { kind: "students" | "staff" }) {
  const { db, institution, departments, terms, whole } = college;
  const { notify } = useAuth();
  const students = kind === "students";
  const [f, setF] = useState({ status: "active", department: "", year: "", course: "", role: "", search: "" });
  const [page, setPage] = useState(0);
  const [inviting, setInviting] = useState(false);
  const [importing, setImporting] = useState(false);
  const [editing, setEditing] = useState<Member | null>(null);
  const [change, setChange] = useState<{ member: Member; to: "active" | "suspended" | "removed" } | null>(null);
  const roles = students ? ["student"] : f.role ? [f.role] : STAFF_ROLES;
  const { data, error, loading, reload } = useLoad(
    () => listMembers(db, institution.id, { roles, status: f.status, department: f.department, year: students ? f.year : "", course: f.course, search: f.search }, page),
    JSON.stringify([institution.id, kind, f, page]),
  );
  const courses = useLoad(() => listCourses(db, institution.id), institution.id);
  const set = (k: keyof typeof f) => (v: string) => {
    setF({ ...f, [k]: v });
    setPage(0);
  };
  const years = [...new Set([academicYear(), ...terms.map((t) => t.academic_year)])].sort().reverse();
  const filtered = f.department || f.year || f.course || f.role || f.search || f.status !== "active";
  const noun = students ? "students" : "teachers or staff";
  const actions = (
    <div className="flex flex-wrap gap-2">
      {students && (
        <Button size="sm" variant="outline" onClick={() => setImporting(true)} data-testid="import-students">
          Import a CSV file
        </Button>
      )}
      <Button size="sm" onClick={() => setInviting(true)} data-testid="invite-person">
        {students ? "Invite a student" : "Invite someone"}
      </Button>
    </div>
  );
  const verb = { active: "Reactivate", suspended: "Deactivate", removed: "Remove" } as const;

  return (
    <Panel title={students ? "Students" : "Teachers and staff"} action={actions} testId={kind}>
      <div className="mb-4 flex flex-wrap gap-2">
        <SearchBox label={students ? "Search name, email or roll number" : "Search name or email"} onSearch={set("search")} />
        <FilterSelect label="Status" value={f.status} onChange={set("status")} options={["active", "suspended", "removed"].map((s) => ({ value: s, label: statusLabel(s).label }))} />
        {!students && <FilterSelect label="Role" value={f.role} onChange={set("role")} options={(whole ? STAFF_ROLES : STAFF_ROLES.slice(0, 3)).map((r) => ({ value: r, label: roleLabel(r) }))} />}
        {departments.length > 1 && <FilterSelect label="Department" value={f.department} onChange={set("department")} options={departments.map((d) => ({ value: d.id, label: d.name }))} />}
        {students && <FilterSelect label="Academic year" value={f.year} onChange={set("year")} options={years.map((y) => ({ value: y, label: y }))} />}
        {!!courses.data?.length && <FilterSelect label="Course" value={f.course} onChange={set("course")} options={courses.data.map((c) => ({ value: c.id, label: `${c.code} ${c.title}` }))} />}
      </div>
      {!data ? (
        error ? <ErrorState title="The list couldn't be loaded" description={error} onRetry={() => void reload()} /> : <LoadingState label="Loading people…" />
      ) : (
        <>
          {error && (
            <Alert variant="danger" className="mb-4">
              {error}
            </Alert>
          )}
          {data.rows.length === 0 ? (
            filtered ? (
              <EmptyState title={`No ${noun} match`} description="Change the filters to see others." />
            ) : (
              <EmptyState title={`No ${noun} yet`} description={students ? "Invite students one by one, or a whole class from a CSV file. They appear here once they accept." : "Invite teachers by email. They appear here once they accept."} />
            )
          ) : (
            <>
              <p className="mb-2 text-sm text-muted-foreground" role="status">
                {data.total.toLocaleString("en-IN")} {data.total === 1 ? "person" : "people"}
              </p>
              <ul className="divide-y divide-border" aria-busy={loading}>
                {data.rows.map((m) => (
                  <li key={m.id} className="grid gap-x-4 gap-y-2 py-3 text-sm md:grid-cols-[minmax(0,2fr)_minmax(0,1.4fr)_minmax(0,1fr)_auto] md:items-center" data-testid="member-row">
                    <div className="min-w-0">
                      <p className="break-words font-medium">
                        {m.name ?? (m.account_deleted ? "Deleted account" : "No name")}
                        {m.is_me && <span className="font-normal text-muted-foreground"> (you)</span>}
                      </p>
                      {m.email && <p className="break-all text-muted-foreground">{m.email}</p>}
                    </div>
                    <div className="text-muted-foreground">
                      <p>{students ? (m.roll_number ? `Roll number ${m.roll_number}` : "No roll number") : roleLabel(m.role)}</p>
                      <p>{[m.department, m.academic_year, m.courses ? `${m.courses} ${m.courses === 1 ? "course" : "courses"}` : null].filter(Boolean).join(", ")}</p>
                    </div>
                    <div>
                      <StatusBadge status={m.status} />
                      <p className="mt-1 text-xs text-muted-foreground">Joined {day(m.joined_at)}</p>
                    </div>
                    <div className="flex flex-wrap gap-1 md:w-64 md:justify-end">
                      {!m.account_deleted && m.status !== "removed" && (
                        <>
                          <Button size="sm" variant="ghost" onClick={() => setEditing(m)} data-testid="edit-member">
                            Edit
                          </Button>
                          <Button size="sm" variant="ghost" onClick={() => setChange({ member: m, to: m.status === "active" ? "suspended" : "active" })} data-testid="toggle-member">
                            {m.status === "active" ? "Deactivate" : "Reactivate"}
                          </Button>
                          <Button size="sm" variant="ghost" onClick={() => setChange({ member: m, to: "removed" })} data-testid="remove-member">
                            Remove
                          </Button>
                        </>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
              <Pager page={page} total={data.total} onPage={setPage} />
            </>
          )}
        </>
      )}

      <InviteDialog kind={kind} open={inviting} onClose={() => setInviting(false)} college={college} onInvited={() => {}} />
      {students && <ImportDialog open={importing} onClose={() => setImporting(false)} college={college} />}
      <EditDialog member={editing} onClose={() => setEditing(null)} college={college} students={students} onSaved={() => void reload()} />
      <ConfirmDialog
        open={!!change}
        onClose={() => setChange(null)}
        title={change ? `${verb[change.to]} ${change.member.name ?? change.member.email ?? "this person"}?` : ""}
        confirm={change ? verb[change.to] : ""}
        danger={change?.to === "removed"}
        run={async () => {
          const r = await setMemberStatus(db, change!.member.id, change!.to);
          if (r.error !== null) return r.error;
          mailNotices(db);
          notify("Saved.");
          void reload();
          return null;
        }}
      >
        {change?.to === "suspended" && "They lose access to the college at once. Their work and marks stay, and you can reactivate them at any time."}
        {change?.to === "active" && "They get their access to the college back."}
        {change?.to === "removed" && "They lose access and leave the college's lists. Their work and marks stay on record. To bring them back, invite them again."}
        {change?.member.is_me && change.to !== "active" && <strong className="mt-2 block text-foreground">This is your own membership. You will lose access to this page.</strong>}
      </ConfirmDialog>
    </Panel>
  );
}

function EditDialog({ member, onClose, college, students, onSaved }: { member: Member | null; onClose: () => void; college: College; students: boolean; onSaved: () => void }) {
  const [v, setV] = useState({ name: "", roll: "", year: "", department: "" });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Before the first paint: what is typed into the open form must not be replaced by this.
  useLayoutEffect(() => {
    if (!member) return;
    setV({ name: member.name ?? "", roll: member.roll_number ?? "", year: member.academic_year ?? "", department: member.department_id ?? "" });
    setError(null);
  }, [member]);
  const set = (k: keyof typeof v) => (e: { target: { value: string } }) => setV({ ...v, [k]: e.target.value });
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!v.name.trim()) return setError("Enter the name.");
    if (v.year.trim() && !/^20\d\d(-\d\d)?$/.test(v.year.trim())) return setError("Write the academic year like 2026-27.");
    setBusy(true);
    const r = await editMember(college.db, member!.id, { name: v.name.trim(), roll: v.roll.trim(), year: v.year.trim(), department: v.department });
    setBusy(false);
    if (r.error !== null) return setError(r.error);
    onSaved();
    onClose();
  };
  const fixed = member?.role === "department_admin" || member?.role === "institution_admin";
  return (
    <Dialog open={!!member} onClose={onClose} title="Edit the college's record" testId="edit-dialog">
      <form onSubmit={submit} noValidate className="space-y-4">
        <p className="text-sm text-muted-foreground">This is what the college records. Their own Semitree profile doesn&apos;t change.</p>
        <Input label="Name" name="name" required maxLength={150} value={v.name} onChange={set("name")} />
        {!fixed && (
          <Select
            label="Department"
            name="department"
            value={v.department}
            onChange={set("department")}
            options={[...(member?.department_id ? [] : [{ value: "", label: "None" }]), ...college.departments.filter((d) => d.status === "active" || d.id === member?.department_id).map((d) => ({ value: d.id, label: d.name }))]}
          />
        )}
        {students && (
          <div className="grid gap-4 sm:grid-cols-2">
            <Input label="Roll number" name="roll" maxLength={60} value={v.roll} onChange={set("roll")} />
            <Input label="Academic year" name="year" maxLength={7} placeholder="2026-27" value={v.year} onChange={set("year")} />
          </div>
        )}
        {error && <Alert variant="danger">{error}</Alert>}
        <Button type="submit" disabled={busy}>
          {busy ? "Saving…" : "Save"}
        </Button>
      </form>
    </Dialog>
  );
}
