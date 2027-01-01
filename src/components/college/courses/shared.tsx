"use client";

import Link from "next/link";
import { useEffect, useId, useState, type ReactNode, type TextareaHTMLAttributes } from "react";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Field, fieldBase } from "@/components/ui/Input";
import { useAuth } from "@/components/auth/context";
import type { Db } from "@/lib/college/api";
import { fileUrl, opensInBrowser } from "@/lib/college/course-files";
import type { Material, OpenedCourse } from "@/lib/college/courses";
import { courseHref } from "@/lib/college/routes";
import { cn } from "@/lib/utils/cn";
import { StatusBadge } from "../ui";

/** What every tab of a course gets. */
export interface CourseProps extends OpenedCourse {
  db: Db;
  reload: () => void;
  go: (tab: TabId) => void;
}
export type TabId = "overview" | "sections" | "teachers" | "students" | "materials" | "assignments" | "quizzes" | "exams" | "questions" | "gradebook" | "analytics" | "announcements" | "activity" | "settings";

export function Textarea({ label, help, error, className, ...props }: TextareaHTMLAttributes<HTMLTextAreaElement> & { label: string; help?: string; error?: string }) {
  const id = useId();
  return (
    <Field id={id} label={label} help={help} error={error} required={props.required}>
      {(aria) => <textarea {...aria} {...props} className={cn(fieldBase, "w-full", className)} />}
    </Field>
  );
}

export function Check({ label, help, ...props }: { label: ReactNode; help?: string } & React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <label className="flex items-start gap-2.5 text-sm">
      <input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0 accent-[rgb(var(--brand))]" {...props} />
      <span>
        {label}
        {help && <span className="block text-muted-foreground">{help}</span>}
      </span>
    </label>
  );
}

/** Pictures of courses are private files too. Without one: the first letters of the code on a plain band. */
export function CoursePicture({ db, path, code, className }: { db: Db | null; path: string | null; code: string; className?: string }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    setUrl(null);
    if (db && path) void fileUrl(db, { file_path: path, file_name: null }, false).then((u) => live && setUrl(u));
    return () => {
      live = false;
    };
  }, [db, path]);
  if (url)
    // eslint-disable-next-line @next/next/no-img-element -- static export, and a signed address
    return <img src={url} alt="" className={cn("bg-muted object-cover", className)} data-testid="course-picture" />;
  return (
    <span aria-hidden="true" className={cn("flex items-center justify-center bg-brand/10 text-xl font-bold tracking-wide text-brand", className)}>
      {code}
    </span>
  );
}

export function CourseCard({ db, id, code, title, status, picture, lines, children }: { db: Db; id: string; code: string; title: string; status?: string; picture: string | null; lines: Array<string | null | undefined | false>; children?: ReactNode }) {
  return (
    <section className="relative flex flex-col overflow-hidden rounded-xl border border-border bg-card shadow-card transition-colors focus-within:ring-2 focus-within:ring-ring hover:border-brand/50" data-testid="course-card">
      <CoursePicture db={db} path={picture} code={code} className="h-28 w-full" />
      <div className="flex flex-1 flex-col p-4">
        <div className="flex items-start justify-between gap-2">
          <p className="text-sm text-muted-foreground">{code}</p>
          {status && status !== "active" && <StatusBadge status={status} />}
        </div>
        <h3 className="font-semibold">
          <Link href={courseHref(id)} className="after:absolute after:inset-0 focus-visible:outline-none">
            {title}
          </Link>
        </h3>
        <div className="mt-1 space-y-0.5 text-sm text-muted-foreground">
          {lines.filter(Boolean).map((l, i) => (
            <p key={i}>{l}</p>
          ))}
        </div>
        {children && <div className="mt-auto pt-3">{children}</div>}
      </div>
    </section>
  );
}

export const people = (names: string[]) => (names.length > 3 ? `${names.slice(0, 3).join(", ")} and ${names.length - 3} more` : names.join(", "));
export const count = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-IN")} ${n === 1 ? one : many}`;

export function Progress({ done, total }: { done: number; total: number }) {
  if (total === 0) return <p className="text-sm text-muted-foreground">No materials yet</p>;
  const pct = Math.round((done / total) * 100);
  return (
    <div className="space-y-1 text-sm" data-testid="progress">
      <p className="flex justify-between gap-2">
        <span>
          {done} of {count(total, "material")} done
        </span>
        <span className="tabular-nums text-muted-foreground">{pct}%</span>
      </p>
      <div className="h-1.5 overflow-hidden rounded-full bg-muted" role="progressbar" aria-label="Materials marked as done" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
        <div className="h-full rounded-full bg-brand" style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

/** Opens or saves the file of a material. The address is made when it is asked for, and works for ten minutes. */
export function FileButtons({ db, material }: { db: Db; material: Pick<Material, "file_path" | "file_name"> }) {
  const { notify } = useAuth();
  const [busy, setBusy] = useState(false);
  const get = async (download: boolean) => {
    // The window has to open during the click, or the browser blocks it.
    const w = download ? null : window.open("", "_blank");
    if (w) w.opener = null;
    setBusy(true);
    const url = await fileUrl(db, material, download);
    setBusy(false);
    if (!url) {
      w?.close();
      notify("The file couldn't be opened. Reload the page and try again.");
      return;
    }
    if (w) w.location.href = url;
    else {
      const a = document.createElement("a");
      a.href = url;
      a.download = material.file_name ?? "";
      a.click();
    }
  };
  return (
    <>
      {opensInBrowser(material) && (
        <Button size="sm" variant="outline" disabled={busy} onClick={() => void get(false)} data-testid="open-file">
          Open
        </Button>
      )}
      <Button size="sm" variant="outline" disabled={busy} onClick={() => void get(true)} data-testid="download-file">
        Download
      </Button>
    </>
  );
}

export const SectionBadge = ({ name }: { name: string | undefined }) => <Badge variant="info">Section {name ?? "removed"}</Badge>;
/** A section for a form: only the ones the person may use, and the whole course only with a right in all of it. */
export function sectionOptions(c: Pick<OpenedCourse, "sections" | "rights">, cap: "manage_enrolments" | "manage_announcements" | "manage_resources" | "assign_assistants" | "manage_activities", whole: string) {
  const all = c.rights.course.includes(cap);
  return [...(all ? [{ value: "", label: whole }] : []), ...c.sections.filter((s) => s.status === "active" && (all || c.rights.sections[s.id]?.includes(cap))).map((s) => ({ value: s.id, label: `Section ${s.name}` }))];
}
