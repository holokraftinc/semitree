"use client";

import { useState, type FormEvent } from "react";
import { Alert } from "@/components/ui/Alert";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { Input } from "@/components/ui/Input";
import { Select } from "@/components/ui/Select";
import { deleteTerm, saveTerm, type Term } from "@/lib/college/api";
import { academicYear, plainDay } from "@/lib/college/text";
import type { College } from "../ManagePage";
import { ConfirmDialog, Dialog, Panel } from "../ui";

type Draft = { id?: string; academic_year: string; name: string; starts_on: string; ends_on: string; status: string };
const STATUS = [
  { value: "planned", label: "Planned" },
  { value: "active", label: "Active" },
  { value: "closed", label: "Closed" },
];
const YEAR = /^20\d\d(-\d\d)?$/;

export function TermsTab({ db, institution, terms, reload }: College) {
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState<Term | null>(null);
  const years = [...new Set(terms.map((t) => t.academic_year))].sort().reverse();
  const open = (d: Draft) => {
    setError(null);
    setDraft(d);
  };
  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (!draft) return;
    const v = { id: draft.id, academic_year: draft.academic_year.trim(), name: draft.name.trim(), starts_on: draft.starts_on, ends_on: draft.ends_on, status: draft.status };
    if (!YEAR.test(v.academic_year)) return setError("Write the academic year like 2026-27.");
    if (!v.name) return setError("Enter a name, such as Odd semester.");
    if (!v.starts_on || !v.ends_on) return setError("Choose the first and the last day.");
    if (v.ends_on <= v.starts_on) return setError("The last day has to be after the first day.");
    if (Date.parse(v.ends_on) - Date.parse(v.starts_on) > 731 * 86400000) return setError("A term can't be longer than two years.");
    setBusy(true);
    const r = await saveTerm(db, institution.id, v);
    setBusy(false);
    if (r.error !== null) return setError(r.error === "That already exists." ? `${v.academic_year} already has a term called ${v.name}.` : r.error);
    setDraft(null);
    reload();
  };
  const blank = (year: string): Draft => ({ academic_year: year, name: "", starts_on: "", ends_on: "", status: "active" });
  const add = (
    <Button size="sm" onClick={() => open(blank(years[0] ?? academicYear()))} data-testid="add-term">
      Add a semester
    </Button>
  );
  return (
    <Panel title="Academic years and semesters" action={terms.length > 0 && add} testId="terms" intro="A new academic year starts with its first semester.">
      {terms.length === 0 ? (
        <EmptyState title="No academic year yet" description="Add the semester that runs now. Courses take place in a semester." action={add} />
      ) : (
        <div className="space-y-6">
          {years.map((y) => (
            <section key={y} aria-label={`Academic year ${y}`}>
              <h3 className="text-sm font-semibold">{y}</h3>
              <ul className="mt-2 divide-y divide-border">
                {terms
                  .filter((t) => t.academic_year === y)
                  .map((t) => (
                    <li key={t.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm">
                      <div className="min-w-0">
                        <p className="flex flex-wrap items-center gap-2 font-medium">
                          {t.name}
                          <Badge variant={t.status === "active" ? "success" : "neutral"}>{STATUS.find((s) => s.value === t.status)?.label}</Badge>
                        </p>
                        <p className="text-muted-foreground">
                          {plainDay(t.starts_on)} to {plainDay(t.ends_on)}
                        </p>
                      </div>
                      <div className="flex gap-2">
                        <Button size="sm" variant="outline" onClick={() => open(t)} aria-label={`Edit ${t.name}, ${y}`}>
                          Edit
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => setRemoving(t)} aria-label={`Delete ${t.name}, ${y}`}>
                          Delete
                        </Button>
                      </div>
                    </li>
                  ))}
              </ul>
            </section>
          ))}
        </div>
      )}
      <Dialog open={!!draft} onClose={() => setDraft(null)} title={draft?.id ? "Edit the semester" : "Add a semester"} testId="term-dialog">
        {draft && (
          <form onSubmit={save} noValidate className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <Input label="Academic year" name="academic_year" required placeholder="2026-27" maxLength={7} value={draft.academic_year} onChange={(e) => setDraft({ ...draft, academic_year: e.target.value })} />
              <Input label="Semester" name="name" required placeholder="Odd semester" maxLength={80} value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
              <Input label="First day" name="starts_on" type="date" required value={draft.starts_on} onChange={(e) => setDraft({ ...draft, starts_on: e.target.value })} />
              <Input label="Last day" name="ends_on" type="date" required value={draft.ends_on} onChange={(e) => setDraft({ ...draft, ends_on: e.target.value })} />
            </div>
            <Select label="Status" name="status" options={STATUS} value={draft.status} onChange={(e) => setDraft({ ...draft, status: e.target.value })} />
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
        title={`Delete ${removing?.name ?? "the semester"}?`}
        confirm="Delete"
        danger
        run={async () => {
          const r = await deleteTerm(db, removing!.id);
          if (r.error !== null) return r.error.startsWith("It is still in use") ? "Courses take place in this semester, so it can't be deleted. Set it to closed instead (Edit)." : r.error;
          reload();
          return null;
        }}
      >
        Only a semester without courses can be deleted. Otherwise close it.
      </ConfirmDialog>
    </Panel>
  );
}
