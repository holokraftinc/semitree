"use client";

import { useState, type FormEvent } from "react";
import { Alert } from "@/components/ui/Alert";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { Input } from "@/components/ui/Input";
import { Select } from "@/components/ui/Select";
import { deleteDepartment, saveDepartment, type Department } from "@/lib/college/api";
import type { College } from "../ManagePage";
import { ConfirmDialog, Dialog, Panel } from "../ui";

type Draft = { id?: string; name: string; code: string; status: string };

export function DepartmentsTab({ db, institution, departments, reload }: College) {
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState<Department | null>(null);
  const open = (d: Draft) => {
    setError(null);
    setDraft(d);
  };
  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (!draft) return;
    const v = { ...draft, name: draft.name.trim(), code: draft.code.trim().toUpperCase() };
    if (v.name.length < 2) return setError("Enter the department's name.");
    if (!/^[A-Z0-9][A-Z0-9&/_-]{0,19}$/.test(v.code)) return setError("Enter a short code such as ECE: letters, numbers, & / _ and -, without spaces.");
    setBusy(true);
    const r = await saveDepartment(db, institution.id, v);
    setBusy(false);
    if (r.error !== null) return setError(r.error === "That already exists." ? `Another department already has the code ${v.code}.` : r.error);
    setDraft(null);
    reload();
  };
  const add = (
    <Button size="sm" onClick={() => open({ name: "", code: "", status: "active" })} data-testid="add-department">
      Add a department
    </Button>
  );
  return (
    <Panel title="Departments" action={departments.length > 0 && add} testId="departments">
      {departments.length === 0 ? (
        <EmptyState title="No departments yet" description="Add the departments that teach with Semitree, such as Electronics and Communication." action={add} />
      ) : (
        <ul className="divide-y divide-border">
          {departments.map((d) => (
            <li key={d.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm first:pt-0 last:pb-0">
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <span className="font-medium">{d.name}</span>
                <Badge>{d.code}</Badge>
                {d.status === "archived" && <Badge variant="warning">Archived</Badge>}
              </div>
              <div className="flex gap-2">
                <Button size="sm" variant="outline" onClick={() => open(d)} aria-label={`Edit ${d.name}`}>
                  Edit
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setRemoving(d)} aria-label={`Delete ${d.name}`}>
                  Delete
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
      <Dialog open={!!draft} onClose={() => setDraft(null)} title={draft?.id ? "Edit the department" : "Add a department"} testId="department-dialog">
        {draft && (
          <form onSubmit={save} noValidate className="space-y-4">
            <Input label="Name" name="name" required maxLength={150} value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
            <Input label="Code" name="code" required maxLength={20} help="Short, such as ECE. CSV files name the department with it." value={draft.code} onChange={(e) => setDraft({ ...draft, code: e.target.value })} />
            {draft.id && (
              <Select
                label="Status"
                name="status"
                value={draft.status}
                onChange={(e) => setDraft({ ...draft, status: e.target.value })}
                options={[
                  { value: "active", label: "Active" },
                  { value: "archived", label: "Archived (nobody new can be added)" },
                ]}
              />
            )}
            {error && <Alert variant="danger">{error}</Alert>}
            <Button type="submit" disabled={busy}>
              {busy ? "Saving…" : "Save"}
            </Button>
          </form>
        )}
      </Dialog>
      <ConfirmDialog
        open={!!removing}
        onClose={() => setRemoving(null)}
        title={`Delete ${removing?.name ?? "the department"}?`}
        confirm="Delete"
        danger
        run={async () => {
          const r = await deleteDepartment(db, removing!.id);
          if (r.error !== null) return r.error.startsWith("It is still in use") ? "People, invitations or courses belong to this department, so it can't be deleted. Archive it instead (Edit)." : r.error;
          reload();
          return null;
        }}
      >
        Only a department that nobody and no course belongs to can be deleted. Otherwise archive it.
      </ConfirmDialog>
    </Panel>
  );
}
