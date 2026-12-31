"use client";

import { useState, type FormEvent } from "react";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { Input } from "@/components/ui/Input";
import { Select } from "@/components/ui/Select";
import { useAuth } from "@/components/auth/context";
import { deleteSection, listStaff, saveSection, type Section } from "@/lib/college/courses";
import { plainDay } from "@/lib/college/text";
import { ConfirmDialog, Dialog, FilterSelect, Panel, SearchBox, StatusBadge, useLoad } from "../ui";
import { type CourseProps } from "./shared";

export function SectionsTab(props: CourseProps) {
  const { db, course, sections, rights, reload } = props;
  const { notify } = useAuth();
  const runs = rights.course.includes("manage_course");
  const staff = useLoad(() => listStaff(db, course.id), course.id);
  const [editing, setEditing] = useState<Section | "new" | null>(null);
  const [deleting, setDeleting] = useState<Section | null>(null);
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("");
  const names = (id: string, role: string) =>
    (staff.data ?? [])
      .filter((s) => s.role === role && (s.section_id === id || s.section_id === null))
      .map((s) => s.name ?? s.email)
      .join(", ");
  const shown = sections.filter((s) => (!status || s.status === status) && [s.name, s.room, s.schedule, names(s.id, "instructor")].join(" ").toLowerCase().includes(q.toLowerCase()));
  return (
    <Panel
      title="Sections"
      intro="A section is one class of the course, with its own students, teachers and timetable."
      testId="sections"
      action={
        runs && (
          <Button size="sm" onClick={() => setEditing("new")} data-testid="add-section">
            Add a section
          </Button>
        )
      }
    >
      {sections.length === 0 ? (
        <EmptyState title="No sections yet" description="Add one for each class, such as Section A. A small course can also do without sections." />
      ) : (
        <>
          <div className="mb-4 flex flex-wrap gap-2">
            <SearchBox label="Search sections" onSearch={setQ} />
            <FilterSelect label="Status" value={status} onChange={setStatus} options={[{ value: "active", label: "Active" }, { value: "archived", label: "Archived" }]} />
          </div>
          {shown.length === 0 && <EmptyState title="No sections match" />}
          <ul className="grid gap-4 md:grid-cols-2">
            {shown.map((s) => (
              <li key={s.id} className="rounded-lg border border-border p-4 text-sm" data-testid="section-card">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-base font-semibold">Section {s.name}</h3>
                  <StatusBadge status={s.status} />
                </div>
                <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
                  {(
                    [
                      ["Teachers", names(s.id, "instructor") || "None yet"],
                      ["Assistants", names(s.id, "teaching_assistant")],
                      ["Timetable", s.schedule],
                      ["Room", s.room],
                      ["Dates", s.starts_on || s.ends_on ? [s.starts_on && `from ${plainDay(s.starts_on)}`, s.ends_on && `to ${plainDay(s.ends_on)}`].filter(Boolean).join(" ") : null],
                      ["Places", s.capacity],
                    ] as Array<[string, string | number | null]>
                  )
                    .filter(([, v]) => v)
                    .map(([k, v]) => (
                      <div key={k} className="contents">
                        <dt className="text-muted-foreground">{k}</dt>
                        <dd className="min-w-0 break-words">{v}</dd>
                      </div>
                    ))}
                </dl>
                {runs && (
                  <div className="mt-3 flex gap-2">
                    <Button size="sm" variant="outline" onClick={() => setEditing(s)}>
                      Edit
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => setDeleting(s)}>
                      Delete
                    </Button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
      <Dialog open={editing !== null} onClose={() => setEditing(null)} title={editing === "new" ? "Add a section" : "Edit the section"} testId="section-dialog">
        {editing && (
          <SectionForm
            {...props}
            section={editing === "new" ? null : editing}
            done={() => {
              setEditing(null);
              notify("Saved.");
              reload();
            }}
          />
        )}
      </Dialog>
      <ConfirmDialog
        open={deleting !== null}
        onClose={() => setDeleting(null)}
        title={`Delete Section ${deleting?.name ?? ""}?`}
        confirm="Delete it"
        danger
        run={async () => {
          const r = await deleteSection(db, deleting!.id);
          if (r.error !== null) return r.error === "It is still in use, so it can't be deleted." ? "This section has students. Move them first, or archive the section." : r.error;
          reload();
          return null;
        }}
      >
        Announcements and materials that were only for this section, and its joining codes, are deleted with it.
      </ConfirmDialog>
    </Panel>
  );
}

function SectionForm({ db, course, section, done }: CourseProps & { section: Section | null; done: () => void }) {
  const [v, setV] = useState({
    name: section?.name ?? "",
    schedule: section?.schedule ?? "",
    room: section?.room ?? "",
    capacity: section?.capacity ? String(section.capacity) : "",
    starts_on: section?.starts_on ?? course.starts_on ?? "",
    ends_on: section?.ends_on ?? course.ends_on ?? "",
    status: section?.status ?? "active",
  });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const field = (k: keyof typeof v) => ({ name: k, value: v[k], onChange: (e: { target: { value: string } }) => setV({ ...v, [k]: e.target.value }) });
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const places = v.capacity ? Number(v.capacity) : null;
    if (!v.name.trim()) return setError("Enter a name, such as A.");
    if (places !== null && (!Number.isInteger(places) || places < 1 || places > 2000)) return setError("Places: a number from 1 to 2,000, or nothing.");
    if (v.starts_on && v.ends_on && v.ends_on < v.starts_on) return setError("The section can't end before it starts.");
    setBusy(true);
    const r = await saveSection(db, course, section?.id ?? null, { name: v.name.trim().replace(/^section\s+/i, ""), schedule: v.schedule.trim() || null, room: v.room.trim() || null, capacity: places, starts_on: v.starts_on || null, ends_on: v.ends_on || null, status: v.status });
    setBusy(false);
    if (r.error !== null) return setError(r.error === "That already exists." ? "This course already has a section with this name." : r.error);
    done();
  };
  return (
    <form onSubmit={submit} noValidate className="space-y-4">
      <Input label="Name" required maxLength={80} placeholder="A" {...field("name")} />
      <Input label="Timetable" maxLength={300} placeholder="Mon and Wed, 9:00 to 10:00" {...field("schedule")} help="Students see it on their dashboard. Optional." />
      <div className="grid gap-4 sm:grid-cols-2">
        <Input label="Room" maxLength={120} {...field("room")} />
        <Input label="Places" type="number" min={1} max={2000} {...field("capacity")} help="Nobody can be added once they are taken." />
        <Input label="Starts on" type="date" {...field("starts_on")} />
        <Input label="Ends on" type="date" {...field("ends_on")} />
      </div>
      <Select label="Status" options={[{ value: "active", label: "Active" }, { value: "archived", label: "Archived: nobody can be added" }]} {...field("status")} />
      {error && <Alert variant="danger">{error}</Alert>}
      <Button type="submit" disabled={busy} data-testid="save-section">
        {busy ? "Saving…" : "Save the section"}
      </Button>
    </form>
  );
}
