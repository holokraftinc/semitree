"use client";

import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Select } from "@/components/ui/Select";
import type { Department, Term } from "@/lib/college/api";
import { pictureError } from "@/lib/college/course-files";
import type { CourseInput } from "@/lib/college/courses";
import { Textarea } from "./shared";

export const EMPTY_COURSE: CourseInput = { code: "", title: "", description: "", department: "", term: "", starts_on: "", ends_on: "", status: "draft" };

/** The form for a new course and for the settings of one. What a person may not change is shown, but switched off. */
export function CourseForm({
  start,
  departments,
  terms,
  locked = [],
  isNew,
  save,
}: {
  start: CourseInput;
  departments: Department[];
  terms: Term[];
  locked?: Array<"code" | "department" | "term">;
  isNew: boolean;
  /** Returns what went wrong. */
  save: (v: CourseInput, picture: File | null) => Promise<string | null>;
}) {
  const [v, setV] = useState(start);
  const [picture, setPicture] = useState<File | null>(null);
  const [bad, setBad] = useState<Partial<Record<keyof CourseInput | "picture", string>>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const thisTerm = terms.find((t) => t.id === v.term);
  const [year, setYear] = useState(thisTerm?.academic_year ?? "");
  const years = useMemo(() => [...new Set(terms.filter((t) => t.status !== "closed" || t.id === start.term).map((t) => t.academic_year))].sort().reverse(), [terms, start.term]);
  useEffect(() => {
    if (!year && years.length === 1 && isNew) setYear(years[0]);
  }, [year, years, isNew]);
  const set = (k: keyof CourseInput, value: string) => {
    setV((x) => ({ ...x, [k]: value }));
    setBad((b) => ({ ...b, [k]: undefined }));
  };
  const field = (k: keyof CourseInput) => ({ name: k, value: v[k], error: bad[k], onChange: (e: { target: { value: string } }) => set(k, e.target.value) });
  const pickTerm = (id: string) => {
    const t = terms.find((x) => x.id === id);
    // The dates of the semester are a good start. Ones already typed stay.
    setV((x) => ({ ...x, term: id, starts_on: x.starts_on || t?.starts_on || "", ends_on: x.ends_on || t?.ends_on || "" }));
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const b: typeof bad = {};
    if (v.title.trim().length < 2) b.title = "Enter the name of the course.";
    if (!/^[A-Za-z0-9][A-Za-z0-9 ./&_-]{0,29}$/.test(v.code.trim())) b.code = "Enter a code of up to 30 letters and digits, such as EC301.";
    if (v.starts_on && v.ends_on && v.ends_on < v.starts_on) b.ends_on = "The course can't end before it starts.";
    if (picture) b.picture = pictureError(picture) ?? undefined;
    setBad(b);
    setError(null);
    const first = Object.entries(b).find(([, m]) => m)?.[0];
    if (first) return document.querySelector<HTMLElement>(`[name="${first}"]`)?.focus();
    setBusy(true);
    const r = await save(v, picture);
    setBusy(false);
    if (r) setError(r);
  };
  return (
    <form onSubmit={submit} noValidate className="space-y-4" data-testid="course-form">
      <Input label="Course name" required maxLength={200} placeholder="Digital Design" {...field("title")} />
      <Input label="Course code" required maxLength={30} placeholder="EC301" disabled={locked.includes("code")} {...field("code")} help={locked.includes("code") ? "An administrator can change it." : undefined} />
      <Textarea label="Description" rows={4} maxLength={5000} {...field("description")} help="What the course is about, for students. Optional." />
      <Select
        label="Department"
        disabled={locked.includes("department")}
        options={[{ value: "", label: "The whole college" }, ...departments.filter((d) => d.status === "active" || d.id === v.department).map((d) => ({ value: d.id, label: d.name }))]}
        {...field("department")}
      />
      {terms.length > 0 ? (
        <div className="grid gap-4 sm:grid-cols-2">
          <Select
            label="Academic year"
            name="year"
            disabled={locked.includes("term")}
            value={year}
            options={[{ value: "", label: "None" }, ...years.map((y) => ({ value: y, label: y }))]}
            onChange={(e) => {
              setYear(e.target.value);
              set("term", "");
            }}
          />
          <Select
            label="Semester"
            name="term"
            disabled={locked.includes("term") || !year}
            value={v.term}
            options={[{ value: "", label: year ? "Choose a semester" : "Choose the year first" }, ...terms.filter((t) => t.academic_year === year && (t.status !== "closed" || t.id === v.term)).map((t) => ({ value: t.id, label: t.name }))]}
            onChange={(e) => pickTerm(e.target.value)}
          />
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">Your college has not added its academic years yet. An administrator can do it under Academic years. You can add the course without one.</p>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        <Input label="Starts on" type="date" {...field("starts_on")} />
        <Input label="Ends on" type="date" {...field("ends_on")} />
      </div>
      {isNew && (
        <>
          <Input label="Picture" name="picture" type="file" accept="image/png,image/jpeg,image/webp" help="Shown on the course's card. Optional." error={bad.picture} onChange={(e) => setPicture(e.target.files?.[0] ?? null)} />
          <Select
            label="Who can see it"
            options={[
              { value: "draft", label: "Draft: only teachers, until you publish it" },
              { value: "active", label: "Active: its students see it straight away" },
            ]}
            {...field("status")}
          />
        </>
      )}
      {error && <Alert variant="danger">{error}</Alert>}
      <Button type="submit" disabled={busy} data-testid="save-course">
        {busy ? "Saving…" : isNew ? "Add the course" : "Save the course"}
      </Button>
    </form>
  );
}
