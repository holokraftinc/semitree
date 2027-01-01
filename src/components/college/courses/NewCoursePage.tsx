"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { ButtonLink } from "@/components/ui/Button";
import { Container } from "@/components/ui/Container";
import { ErrorState } from "@/components/ui/ErrorState";
import { Select } from "@/components/ui/Select";
import { AuthCard, PageSpinner, RequireAccount } from "@/components/auth/pages/shared";
import { useAuth } from "@/components/auth/context";
import { listDepartments, listTerms, myColleges, type Answer, type Db, type Department, type Institution, type Term } from "@/lib/college/api";
import { savePicture } from "@/lib/college/course-files";
import { createCourse } from "@/lib/college/courses";
import { COLLEGE, courseHref } from "@/lib/college/routes";
import { Panel, useLoad } from "../ui";
import { CourseForm, EMPTY_COURSE } from "./CourseForm";

export function NewCoursePage() {
  return (
    <RequireAccount keep>
      <NewCourse />
    </RequireAccount>
  );
}

interface Choice {
  college: Institution;
  departments: Department[];
  terms: Term[];
  /** A teacher of one department adds courses to that one only. */
  fixed: boolean;
}
async function load(db: Db, userId: string): Promise<Answer<Choice[]>> {
  const mine = await myColleges(db, userId);
  if (mine.error !== null) return mine;
  const out: Choice[] = [];
  for (const college of mine.data.institutions.filter((i) => i.status === "approved")) {
    const rows = mine.data.memberships.filter((m) => m.institution_id === college.id && m.status === "active");
    const admin = rows.some((m) => m.role === "institution_admin");
    const teacher = college.teachers_create_courses ? rows.find((m) => m.role === "faculty") : undefined;
    const runs = rows.filter((m) => m.role === "department_admin").map((m) => m.department_id);
    if (!admin && !teacher && !runs.length) continue;
    const [d, t] = await Promise.all([listDepartments(db, college.id), listTerms(db, college.id)]);
    if (d.error !== null) return d;
    if (t.error !== null) return t;
    const all = admin || (teacher && !teacher.department_id);
    const allowed = d.data.filter((x) => x.status === "active" && (all || x.id === teacher?.department_id || runs.includes(x.id)));
    out.push({ college, departments: allowed, terms: t.data, fixed: !all });
  }
  return { data: out, error: null };
}

function NewCourse() {
  const { db, user, notify } = useAuth();
  const router = useRouter();
  const { data, error, reload } = useLoad(db && user ? () => load(db, user.id) : null, user?.id ?? "");
  const [id, setId] = useState("");
  useEffect(() => setId(new URLSearchParams(window.location.search).get("college") ?? ""), []);
  if (!data || !db) return error ? <Container className="py-12"><ErrorState title="The form couldn't be loaded" description={error} onRetry={() => void reload()} /></Container> : <PageSpinner label="Loading" />;
  const c = data.find((x) => x.college.id === id) ?? data[0];
  if (!c)
    return (
      <AuthCard title="You can't add courses">
        <div className="space-y-4 text-sm" data-testid="no-access">
          <p className="text-muted-foreground">Teachers and administrators of a college add courses. Some colleges leave it to their administrators.</p>
          <ButtonLink href={COLLEGE.courses}>My courses</ButtonLink>
        </div>
      </AuthCard>
    );
  return (
    <Container className="max-w-2xl space-y-6 py-8 sm:py-10">
      <h1 className="text-2xl font-bold tracking-tight">Add a course</h1>
      <Panel title={c.college.name} intro="You can change everything later, and add sections, students and materials next.">
        {data.length > 1 && (
          <div className="mb-4">
            <Select label="College" name="college" value={c.college.id} options={data.map((x) => ({ value: x.college.id, label: x.college.name }))} onChange={(e) => setId(e.target.value)} />
          </div>
        )}
        <CourseForm
          key={c.college.id}
          isNew
          start={{ ...EMPTY_COURSE, department: c.fixed ? (c.departments[0]?.id ?? "") : "" }}
          departments={c.departments}
          terms={c.terms}
          locked={c.fixed && c.departments.length < 2 ? ["department"] : []}
          save={async (v, picture) => {
            const r = await createCourse(db, c.college.id, v);
            if (r.error !== null) return r.error;
            if (picture) {
              const e = await savePicture(db, { id: r.data, thumbnail_path: null }, picture);
              if (e) notify(`The course is there, but not its picture. ${e}`);
            }
            router.push(courseHref(r.data));
            return null;
          }}
        />
      </Panel>
    </Container>
  );
}
