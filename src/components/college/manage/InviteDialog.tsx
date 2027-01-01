"use client";

import { useLayoutEffect, useState, type FormEvent } from "react";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Select } from "@/components/ui/Select";
import { createInvitation, type NewLink } from "@/lib/college/api";
import { EMAIL } from "@/lib/college/application";
import { academicYear } from "@/lib/college/text";
import type { College } from "../ManagePage";
import { Dialog, LinkResult } from "../ui";

const STAFF = [
  { value: "faculty", label: "Teacher" },
  { value: "teaching_assistant", label: "Teaching assistant" },
];
const ADMINS = [
  { value: "department_admin", label: "Department administrator" },
  { value: "institution_admin", label: "College administrator" },
];
const EXPLAIN: Record<string, string> = {
  faculty: "Teaches the courses you assign, with their students, assignments and marks.",
  teaching_assistant: "Helps in the courses a teacher assigns, with the rights the teacher gives.",
  department_admin: "Manages the people and courses of one department.",
  institution_admin: "Can do everything you can, for the whole college.",
};

/** Invites one person. The email goes out if email is set up; the link is shown either way. */
export function InviteDialog({ kind, open, onClose, college, onInvited }: { kind: "staff" | "students"; open: boolean; onClose: () => void; college: College; onInvited: () => void }) {
  const student = kind === "students";
  const { db, institution, whole } = college;
  const departments = college.departments.filter((d) => d.status === "active");
  const only = !whole && departments.length === 1 ? departments[0].id : "";
  const blank = { email: "", name: "", role: student ? "student" : "faculty", department: only, roll: "", year: student ? academicYear() : "" };
  const [v, setV] = useState(blank);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [link, setLink] = useState<NewLink | null>(null);
  // Before the first paint: what is typed into the open form must not be replaced by this.
  useLayoutEffect(() => {
    if (!open) return;
    setV(blank);
    setError(null);
    setLink(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- a fresh form each time it opens
  }, [open]);
  const needsDepartment = v.role === "department_admin" || !whole;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!EMAIL.test(v.email.trim())) return setError("Enter an email address like name@college.edu.");
    if (student && !v.name.trim()) return setError("Enter the student's name.");
    if (needsDepartment && !v.department) return setError("Choose the department.");
    if (v.year.trim() && !/^20\d\d(-\d\d)?$/.test(v.year.trim())) return setError("Write the academic year like 2026-27.");
    setBusy(true);
    setError(null);
    const r = await createInvitation(db, institution.id, { ...v, email: v.email.trim(), name: v.name.trim(), roll: v.roll.trim(), year: v.year.trim(), department: v.role === "institution_admin" ? "" : v.department });
    setBusy(false);
    if (r.error !== null) return setError(r.error);
    setLink(r.data);
    onInvited();
  };
  const set = (k: keyof typeof v) => (e: { target: { value: string } }) => setV({ ...v, [k]: e.target.value });

  return (
    <Dialog open={open} onClose={onClose} title={link ? "Invitation created" : student ? "Invite a student" : "Invite a teacher or administrator"} testId="invite-dialog">
      {link ? (
        <div className="space-y-5">
          <LinkResult db={db} link={link} />
          <div className="flex flex-wrap gap-2">
            <Button
              onClick={() => {
                setLink(null);
                setV({ ...v, email: "", name: "", roll: "" });
              }}
            >
              Invite another
            </Button>
            <Button variant="outline" onClick={onClose}>
              Done
            </Button>
          </div>
        </div>
      ) : (
        <form onSubmit={submit} noValidate className="space-y-4">
          <Input label="Email address" name="email" type="email" required value={v.email} onChange={set("email")} help="They join with the Semitree account of this address, or create one." />
          <Input label={student ? "Name" : "Name (optional)"} name="name" required={student} maxLength={150} value={v.name} onChange={set("name")} />
          {!student && <Select label="Role" name="role" options={whole ? [...STAFF, ...ADMINS] : STAFF} value={v.role} onChange={set("role")} help={EXPLAIN[v.role]} />}
          {v.role !== "institution_admin" && (
            <Select
              label={needsDepartment ? "Department" : "Department (optional)"}
              name="department"
              required={needsDepartment}
              value={v.department}
              onChange={set("department")}
              options={[{ value: "", label: departments.length ? "None" : "No departments yet" }, ...departments.map((d) => ({ value: d.id, label: `${d.name} (${d.code})` }))]}
            />
          )}
          {student && (
            <div className="grid gap-4 sm:grid-cols-2">
              <Input label="Roll number (optional)" name="roll" maxLength={60} value={v.roll} onChange={set("roll")} />
              <Input label="Academic year (optional)" name="year" maxLength={7} placeholder="2026-27" value={v.year} onChange={set("year")} />
            </div>
          )}
          {error && <Alert variant="danger">{error}</Alert>}
          <Button type="submit" disabled={busy} data-testid="send-invitation">
            {busy ? "Inviting…" : "Send the invitation"}
          </Button>
        </form>
      )}
    </Dialog>
  );
}
