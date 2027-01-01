"use client";

import { useState } from "react";
import { Alert } from "@/components/ui/Alert";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Select } from "@/components/ui/Select";
import { useAuth } from "@/components/auth/context";
import { listDepartments } from "@/lib/college/api";
import { enrolLines, sizeText } from "@/lib/college/course-files";
import { directory, enrolList, enrolStudents, type EnrolReport } from "@/lib/college/courses";
import { academicYear } from "@/lib/college/text";
import { cn } from "@/lib/utils/cn";
import { Dialog, FilterSelect, Pager, SearchBox, useLoad } from "../ui";
import { count, sectionOptions, Textarea, type CourseProps } from "./shared";

type Props = CourseProps & { onDone: () => void };

export function EnrolDialog({ open, onClose, ...props }: Props & { open: boolean; onClose: () => void }) {
  return (
    <Dialog open={open} onClose={onClose} title="Add students" wide testId="enrol-dialog">
      <Enrol {...props} close={onClose} />
    </Dialog>
  );
}

function Enrol(props: Props & { close: () => void }) {
  const options = sectionOptions(props, "manage_enrolments", "No section yet");
  const [section, setSection] = useState(options.find((o) => o.value)?.value ?? "");
  const [mode, setMode] = useState<"choose" | "list">("choose");
  return (
    <div className="space-y-4 text-sm">
      {props.sections.length > 0 && <Select label="Section" name="section" value={section} options={options} onChange={(e) => setSection(e.target.value)} />}
      <div className="flex flex-wrap gap-1.5" role="group" aria-label="How to add them">
        {(
          [
            ["choose", "Choose from the college's list"],
            ["list", "Paste roll numbers or emails"],
          ] as const
        ).map(([id, label]) => (
          <button key={id} type="button" aria-pressed={mode === id} onClick={() => setMode(id)} data-testid={`enrol-${id}`} className={cn("rounded-full border px-3 py-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", mode === id ? "border-brand bg-brand/10 font-medium text-brand" : "border-border text-muted-foreground hover:bg-muted")}>
            {label}
          </button>
        ))}
      </div>
      {mode === "choose" ? <Choose {...props} section={section || null} /> : <List {...props} key={section} section={section || null} />}
    </div>
  );
}

function Choose({ db, course, section, onDone, close }: Props & { section: string | null; close: () => void }) {
  const { notify } = useAuth();
  const [f, setF] = useState({ search: "", department: "", year: "" });
  const [page, setPage] = useState(0);
  const [picked, setPicked] = useState<Map<string, string>>(new Map());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [refused, setRefused] = useState<string[]>([]);
  const departments = useLoad(() => listDepartments(db, course.institution_id), course.institution_id);
  const list = useLoad(() => directory(db, course.id, "student", { ...f, section }, page), JSON.stringify([f, page, section]));
  const set = (k: keyof typeof f) => (v: string) => {
    setF({ ...f, [k]: v });
    setPage(0);
  };
  const y = Number(academicYear().slice(0, 4));
  const years = [y + 1, y, y - 1, y - 2, y - 3].map((n) => `${n}-${String((n + 1) % 100).padStart(2, "0")}`);
  const rows = list.data?.rows ?? [];
  const free = rows.filter((p) => p.enrolment !== "active");
  const all = free.length > 0 && free.every((p) => picked.has(p.id));
  const mark = (ids: Array<{ id: string; name: string }>, on: boolean) => {
    const m = new Map(picked);
    for (const p of ids) if (on) m.set(p.id, p.name);
    else m.delete(p.id);
    setPicked(m);
  };
  const add = async () => {
    setBusy(true);
    setError(null);
    const r = await enrolStudents(db, course.id, [...picked.keys()], section);
    setBusy(false);
    if (r.error !== null) return setError(r.error);
    if (r.data.enrolled) notify(`${count(r.data.enrolled, "student")} added.`);
    onDone();
    if (!r.data.refused.length) return close();
    setRefused(r.data.refused.map((x) => `${picked.get(x.id) ?? "A student"}: ${x.message}`));
    setPicked(new Map());
    void list.reload();
  };
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        <SearchBox label="Search name, roll number or whole email" onSearch={set("search")} />
        {(departments.data?.length ?? 0) > 1 && <FilterSelect label="Department" value={f.department} onChange={set("department")} options={departments.data!.map((d) => ({ value: d.id, label: d.name }))} />}
        <FilterSelect label="Year" value={f.year} onChange={set("year")} options={years.map((v) => ({ value: v, label: v }))} />
      </div>
      <label className="flex items-center gap-2">
        <input type="checkbox" className="h-4 w-4 accent-[rgb(var(--brand))]" checked={all} disabled={!free.length} onChange={(e) => mark(free.map((p) => ({ id: p.id, name: p.name ?? "A student" })), e.target.checked)} data-testid="choose-all" />
        Choose all on this page
      </label>
      <div className="max-h-72 divide-y divide-border overflow-y-auto rounded-md border border-border" data-testid="directory">
        {rows.map((p) => (
          <label key={p.id} className={cn("flex items-start gap-2.5 px-3 py-2", p.enrolment === "active" ? "opacity-70" : "cursor-pointer hover:bg-muted/60")}>
            <input type="checkbox" className="mt-0.5 h-4 w-4 accent-[rgb(var(--brand))]" disabled={p.enrolment === "active"} checked={picked.has(p.id)} onChange={(e) => mark([{ id: p.id, name: p.name ?? "A student" }], e.target.checked)} />
            <span className="min-w-0 flex-1">
              <span className="font-medium">{p.name ?? p.email}</span>
              <span className="block break-words text-muted-foreground">{[p.roll_number, p.department, p.academic_year, p.email].filter(Boolean).join(" · ")}</span>
            </span>
            {p.enrolment === "active" && <Badge variant="success">{p.section ? `In section ${p.section}` : "In the course"}</Badge>}
            {p.enrolment === "pending" && <Badge variant="info">Asked to join</Badge>}
          </label>
        ))}
        {!rows.length && <p className="px-3 py-3 text-muted-foreground">{list.error ?? (list.loading ? "Loading…" : "No student matches. The college's administrators invite students to the college first.")}</p>}
      </div>
      <Pager page={page} total={list.data?.total ?? 0} onPage={setPage} />
      {refused.length > 0 && (
        <Alert variant="warning">
          <p>These students weren&apos;t added:</p>
          <ul className="mt-1 list-disc pl-5">
            {refused.map((r) => (
              <li key={r}>{r}</li>
            ))}
          </ul>
        </Alert>
      )}
      {error && <Alert variant="danger">{error}</Alert>}
      <Button disabled={busy || !picked.size} onClick={() => void add()} data-testid="add-chosen">
        {busy ? "Adding…" : picked.size ? `Add ${count(picked.size, "student")}` : "Add"}
      </Button>
    </div>
  );
}

const RESULT = { ready: ["Ready", "success"], enrolled: ["Added", "success"], duplicate: ["Skipped", "neutral"], error: ["Problem", "danger"] } as const;

function List({ db, course, section, onDone }: Props & { section: string | null }) {
  const [text, setText] = useState("");
  const [report, setReport] = useState<EnrolReport | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (commit: boolean) => {
    const lines = enrolLines(text);
    if (!lines.length) return setError("Paste at least one roll number or email address.");
    if (lines.length > 1000) return setError("Add at most 1,000 students at a time.");
    setBusy(true);
    setError(null);
    const r = await enrolList(db, course.id, lines, section, commit);
    setBusy(false);
    if (r.error !== null) return setError(r.error);
    setReport(r.data);
    if (commit) onDone();
  };
  return (
    <div className="space-y-3">
      <Textarea
        label="Roll numbers or email addresses"
        name="lines"
        rows={6}
        value={text}
        placeholder={"24EC001\n24EC002\nstudent@college.edu"}
        help="One in a line. You can also paste a column from a spreadsheet, or open a CSV file. Only students who belong to the college are found."
        className="font-mono"
        onChange={(e) => {
          setText(e.target.value);
          setReport(null);
        }}
      />
      <input
        type="file"
        accept=".csv,.txt"
        aria-label="Open a CSV file"
        className="block w-full text-sm text-muted-foreground file:mr-3 file:rounded-md file:border file:border-border file:bg-transparent file:px-3 file:py-1.5 file:text-sm file:text-foreground"
        onChange={async (e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (!f) return;
          if (f.size > 1024 * 1024) return setError(`This file has ${sizeText(f.size)}. Open one of up to 1 MB.`);
          setText(enrolLines(await f.text()).join("\n"));
          setReport(null);
        }}
      />
      {report && (
        <div className="space-y-2" data-testid="enrol-report">
          <p className="font-medium">{report.committed ? `${count(report.ready, "student")} added.` : `${report.ready} of ${report.total} can be added. Nothing is saved yet.`}</p>
          <ul className="max-h-60 divide-y divide-border overflow-y-auto rounded-md border border-border">
            {report.rows.map((r) => (
              <li key={r.line} className="flex items-start justify-between gap-3 px-3 py-2">
                <span className="min-w-0">
                  <span className="break-all font-mono">{r.text}</span> {r.name && <span className="text-muted-foreground">{r.name}</span>}
                  {r.message && <span className="block text-muted-foreground">{r.message}</span>}
                </span>
                <Badge variant={RESULT[r.result][1]}>{RESULT[r.result][0]}</Badge>
              </li>
            ))}
          </ul>
        </div>
      )}
      {error && <Alert variant="danger">{error}</Alert>}
      {report && !report.committed && report.ready > 0 ? (
        <Button disabled={busy} onClick={() => void run(true)} data-testid="commit-list">
          {busy ? "Adding…" : `Add ${count(report.ready, "student")}`}
        </Button>
      ) : (
        !report?.committed && (
          <Button disabled={busy} variant="outline" onClick={() => void run(false)} data-testid="check-list">
            {busy ? "Checking…" : "Check the list"}
          </Button>
        )
      )}
    </div>
  );
}
