"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { useAuth } from "@/components/auth/context";
import { listDepartments, listTerms } from "@/lib/college/api";
import { savePicture } from "@/lib/college/course-files";
import { deleteCourse, saveCourse } from "@/lib/college/courses";
import { COLLEGE } from "@/lib/college/routes";
import { ConfirmDialog, Panel, StatusBadge, useLoad } from "../ui";
import { CourseForm } from "./CourseForm";
import { CoursePicture, type CourseProps } from "./shared";

const STATES = {
  draft: { text: "Only teachers see the course. Joining codes don't work.", to: "Turn back into a draft" },
  active: { text: "Its students see the course and what you publish in it.", to: "Publish the course" },
  archived: { text: "Students can still read it. Nobody can be added.", to: "Archive the course" },
} as const;

export function SettingsTab({ db, course, rights, reload }: CourseProps) {
  const { user, notify } = useAuth();
  const router = useRouter();
  const lists = useLoad(async () => {
    const [d, t] = await Promise.all([listDepartments(db, course.institution_id), listTerms(db, course.institution_id)]);
    if (d.error !== null) return d;
    if (t.error !== null) return t;
    return { data: { departments: d.data, terms: t.data }, error: null };
  }, course.institution_id);
  const [to, setTo] = useState<keyof typeof STATES | null>(null);
  const [deleting, setDeleting] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const own = course.status === "draft" && course.created_by === user?.id;
  const locked = rights.admin ? [] : own ? (["department"] as const) : (["code", "department", "term"] as const);
  const picture = async (file: File | null) => {
    setBusy(true);
    setError(await savePicture(db, course, file));
    setBusy(false);
    reload();
  };
  return (
    <div className="grid items-start gap-6 lg:grid-cols-2" data-testid="course-settings">
      <Panel title="Course details">
        {lists.data ? (
          <CourseForm
            key={course.updated_at}
            isNew={false}
            departments={lists.data.departments}
            terms={lists.data.terms}
            locked={[...locked]}
            start={{ code: course.code, title: course.title, description: course.description ?? "", department: course.department_id ?? "", term: course.term_id ?? "", starts_on: course.starts_on ?? "", ends_on: course.ends_on ?? "", status: course.status }}
            save={async (v) => {
              const can = (k: "code" | "department" | "term") => !(locked as readonly string[]).includes(k);
              const r = await saveCourse(db, course.id, {
                title: v.title.trim(),
                description: v.description.trim() || null,
                starts_on: v.starts_on || null,
                ends_on: v.ends_on || null,
                ...(can("code") && { code: v.code.trim() }),
                ...(can("department") && { department_id: v.department || null }),
                ...(can("term") && { term_id: v.term || null }),
              });
              if (r.error !== null) return r.error === "That already exists." ? "This code is already used by another course in that semester." : r.error;
              notify("Saved.");
              reload();
              return null;
            }}
          />
        ) : (
          <p className="text-sm text-muted-foreground">{lists.error ?? "Loading…"}</p>
        )}
      </Panel>
      <div className="space-y-6">
        <Panel title="Who can see it" testId="course-status">
          <div className="space-y-4 text-sm">
            <p className="flex flex-wrap items-center gap-2">
              <StatusBadge status={course.status} /> {STATES[course.status as keyof typeof STATES]?.text}
            </p>
            <div className="flex flex-wrap gap-2">
              {(Object.keys(STATES) as Array<keyof typeof STATES>)
                .filter((s) => s !== course.status)
                .map((s) => (
                  <Button key={s} size="sm" variant={s === "active" ? "primary" : "outline"} onClick={() => setTo(s)} data-testid={`set-${s}`}>
                    {STATES[s].to}
                  </Button>
                ))}
            </div>
          </div>
        </Panel>
        <Panel title="Picture">
          <div className="space-y-3">
            <CoursePicture db={db} path={course.thumbnail_path} code={course.code} className="h-32 w-full max-w-xs rounded-lg" />
            <input
              ref={input}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              className="sr-only"
              tabIndex={-1}
              aria-label="Course picture"
              data-testid="picture-input"
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = "";
                if (f) void picture(f);
              }}
            />
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="outline" disabled={busy} onClick={() => input.current?.click()}>
                {busy ? "Saving…" : course.thumbnail_path ? "Change the picture" : "Add a picture"}
              </Button>
              {course.thumbnail_path && (
                <Button size="sm" variant="ghost" disabled={busy} onClick={() => void picture(null)}>
                  Remove
                </Button>
              )}
            </div>
            {error && <Alert variant="danger">{error}</Alert>}
          </div>
        </Panel>
        {course.status === "draft" && (rights.admin || own) && (
          <Panel title="Delete the draft" intro="A course with students can't be deleted. Archive it instead.">
            <Button size="sm" variant="danger" onClick={() => setDeleting(true)} data-testid="delete-course">
              Delete the course
            </Button>
          </Panel>
        )}
      </div>
      <ConfirmDialog
        open={to !== null}
        onClose={() => setTo(null)}
        title={to ? `${STATES[to].to}?` : ""}
        confirm={to ? STATES[to].to : ""}
        run={async () => {
          const r = await saveCourse(db, course.id, { status: to! });
          if (r.error === null) reload();
          return r.error;
        }}
      >
        {to && STATES[to].text}
      </ConfirmDialog>
      <ConfirmDialog
        open={deleting}
        onClose={() => setDeleting(false)}
        title="Delete this course?"
        confirm="Delete it"
        danger
        run={async () => {
          const r = await deleteCourse(db, course.id);
          if (r.error !== null) return r.error === "It is still in use, so it can't be deleted." ? "This course has students. Archive it instead." : r.error;
          notify("The course was deleted.");
          router.push(COLLEGE.courses);
          return null;
        }}
      >
        Its sections, topics, materials and announcements are deleted with it. This can&apos;t be undone.
      </ConfirmDialog>
    </div>
  );
}
