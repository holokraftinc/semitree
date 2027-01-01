"use client";

import { useState } from "react";
import { Alert } from "@/components/ui/Alert";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { ErrorState } from "@/components/ui/ErrorState";
import { LoadingState } from "@/components/ui/Loading";
import { Select } from "@/components/ui/Select";
import { useAuth } from "@/components/auth/context";
import { assignStaff, can, canSomewhere, directory, listStaff, removeStaff, type Person, type StaffRow } from "@/lib/college/courses";
import { ConfirmDialog, Dialog, Panel, SearchBox, useLoad } from "../ui";
import { Check, type CourseProps } from "./shared";

const RIGHTS = [
  { id: "view_students", label: "See the students" },
  { id: "manage_enrolments", label: "Add and remove students" },
  { id: "manage_resources", label: "Add and edit materials" },
  { id: "manage_announcements", label: "Write announcements" },
  { id: "manage_activities", label: "Write assignments and see their private tests" },
  { id: "grade", label: "Review and mark submissions" },
];

export function TeachersTab(props: CourseProps) {
  const { db, course, rights } = props;
  const { notify } = useAuth();
  const { data, error, reload } = useLoad(() => listStaff(db, course.id), course.id);
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<StaffRow | null>(null);
  const teachers = rights.course.includes("manage_staff");
  const assistants = canSomewhere(rights, "assign_assistants");
  const mayRemove = (s: StaffRow) => teachers || (s.role === "teaching_assistant" && can(rights, "assign_assistants", s.section_id));
  return (
    <Panel
      title="Teachers and assistants"
      intro="One person can teach several sections, and a course can have several teachers."
      testId="teachers"
      action={
        (teachers || assistants) &&
        course.status !== "archived" && (
          <Button size="sm" onClick={() => setAdding(true)} data-testid="add-teacher">
            Add someone
          </Button>
        )
      }
    >
      {!data ? (
        error ? <ErrorState title="The list couldn't be loaded" description={error} onRetry={() => void reload()} /> : <LoadingState label="Loading…" />
      ) : data.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nobody teaches this course yet.</p>
      ) : (
        <ul className="divide-y divide-border">
          {data.map((s) => (
            <li key={s.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm first:pt-0 last:pb-0" data-testid="staff-row">
              <div className="min-w-0">
                <p className="flex flex-wrap items-center gap-2 font-medium">
                  {s.name ?? s.email ?? "A deleted account"} {s.is_me && <span className="font-normal text-muted-foreground">(you)</span>}
                  <Badge variant={s.role === "instructor" ? "brand" : "neutral"}>{s.role === "instructor" ? "Teacher" : "Assistant"}</Badge>
                  {!s.member_active && <Badge variant="warning">Deactivated by the college</Badge>}
                </p>
                <p className="break-words text-muted-foreground">{[s.name && s.email, s.section ? `Section ${s.section}` : "Whole course"].filter(Boolean).join(" · ")}</p>
                {s.role === "teaching_assistant" && <p className="text-muted-foreground">May: {RIGHTS.filter((r) => s.permissions.includes(r.id)).map((r) => r.label.toLowerCase()).join(", ") || "look at the course"}</p>}
              </div>
              {mayRemove(s) && (
                <Button size="sm" variant="outline" onClick={() => setRemoving(s)}>
                  Remove
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      <Dialog open={adding} onClose={() => setAdding(false)} title="Add a teacher or an assistant" testId="teacher-dialog">
        <AddStaff
          {...props}
          teachers={teachers}
          assistants={assistants}
          done={(name) => {
            setAdding(false);
            notify(`${name} was added.`);
            void reload();
          }}
        />
      </Dialog>
      <ConfirmDialog
        open={removing !== null}
        onClose={() => setRemoving(null)}
        title={`Remove ${removing?.name ?? "this person"} from ${removing?.section ? `Section ${removing.section}` : "the course"}?`}
        confirm="Remove"
        danger
        run={async () => {
          const r = await removeStaff(db, removing!.id);
          if (r.error !== null) return r.error;
          // Whoever removes themselves can't read the list any more.
          if (removing!.is_me) props.reload();
          await reload();
          return null;
        }}
      >
        They lose access at once. What they added stays, and they keep their place at the college.
      </ConfirmDialog>
    </Panel>
  );
}

function AddStaff({ db, course, sections, rights, teachers, assistants, done }: CourseProps & { teachers: boolean; assistants: boolean; done: (name: string) => void }) {
  const [role, setRole] = useState(teachers ? "instructor" : "teaching_assistant");
  const [person, setPerson] = useState<Person | null>(null);
  const [q, setQ] = useState("");
  const ta = role === "teaching_assistant";
  const whole = ta ? rights.course.includes("assign_assistants") : true;
  const mine = sections.filter((s) => s.status === "active" && (whole || rights.sections[s.id]?.includes("assign_assistants")));
  const [chosen, setChosen] = useState<string[]>([]);
  const [allowed, setAllowed] = useState<string[]>(["view_students", "manage_resources"]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Somebody who may add assistants in one section only looks people up through that section.
  const via = whole ? null : (mine[0]?.id ?? null);
  const list = useLoad(() => directory(db, course.id, ta ? "teaching_assistant" : "faculty", { section: via, search: q }), JSON.stringify([role, q, via]));
  const toggle = (l: string[], id: string) => (l.includes(id) ? l.filter((x) => x !== id) : [...l, id]);
  const add = async () => {
    if (!person) return setError("Choose a person.");
    if (!whole && !chosen.length) return setError("Choose a section.");
    setBusy(true);
    setError(null);
    for (const s of chosen.length ? chosen : [null]) {
      const r = await assignStaff(db, course.id, person.id, role, s, ta ? allowed : []);
      if (r.error !== null) {
        setBusy(false);
        return setError(r.error);
      }
    }
    done(person.name ?? "The teacher");
  };
  return (
    <div className="space-y-4 text-sm">
      {teachers && assistants && (
        <Select
          label="Role"
          name="role"
          value={role}
          options={[
            { value: "instructor", label: "Teacher" },
            { value: "teaching_assistant", label: "Teaching assistant" },
          ]}
          onChange={(e) => {
            setRole(e.target.value);
            setPerson(null);
          }}
        />
      )}
      <fieldset className="space-y-2">
        <legend className="mb-1.5 font-medium">Person</legend>
        <SearchBox label="Search name or email" onSearch={setQ} />
        <div className="max-h-52 overflow-y-auto rounded-md border border-border" data-testid="people-choice">
          {list.data?.rows.map((p) => (
            <label key={p.id} className="flex cursor-pointer items-start gap-2.5 px-3 py-2 hover:bg-muted/60">
              <input type="radio" name="person" className="mt-0.5 h-4 w-4 accent-[rgb(var(--brand))]" checked={person?.id === p.id} onChange={() => setPerson(p)} />
              <span className="min-w-0">
                <span className="font-medium">{p.name ?? p.email}</span>
                <span className="block break-words text-muted-foreground">{[p.name && p.email, p.department].filter(Boolean).join(" · ")}</span>
              </span>
            </label>
          ))}
          {!list.data?.rows.length && <p className="px-3 py-2 text-muted-foreground">{list.error ?? (list.loading ? "Loading…" : `The college has no ${ta ? "teaching assistant" : "teacher"} like this. An administrator can invite one.`)}</p>}
        </div>
      </fieldset>
      {mine.length > 0 && (
        <fieldset className="space-y-2">
          <legend className="mb-1.5 font-medium">Where</legend>
          {whole && <Check label="The whole course" checked={!chosen.length} onChange={() => setChosen([])} />}
          {mine.map((s) => (
            <Check key={s.id} label={`Section ${s.name}`} checked={chosen.includes(s.id)} onChange={() => setChosen(toggle(chosen, s.id))} />
          ))}
        </fieldset>
      )}
      {ta && (
        <fieldset className="space-y-2">
          <legend className="mb-1.5 font-medium">What they may do</legend>
          {RIGHTS.map((r) => (
            <Check key={r.id} label={r.label} checked={allowed.includes(r.id)} onChange={() => setAllowed(toggle(allowed, r.id))} />
          ))}
        </fieldset>
      )}
      {error && <Alert variant="danger">{error}</Alert>}
      <Button disabled={busy} onClick={() => void add()} data-testid="save-teacher">
        {busy ? "Adding…" : "Add to the course"}
      </Button>
    </div>
  );
}
