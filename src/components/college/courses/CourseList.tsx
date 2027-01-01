"use client";

import { useState } from "react";
import { ButtonLink } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { ErrorState } from "@/components/ui/ErrorState";
import { LoadingState } from "@/components/ui/Loading";
import type { Db, Department, Term } from "@/lib/college/api";
import { listMyCourses, type CourseFilter } from "@/lib/college/courses";
import { newCourseHref } from "@/lib/college/routes";
import { statusLabel } from "@/lib/college/text";
import { FilterSelect, Pager, SearchBox, useLoad } from "../ui";
import { count, CourseCard, people } from "./shared";

/** The courses a person teaches or administers, with search and filters. In one college, or in all of theirs. */
export function CourseList({ db, institution, colleges = [], departments, terms, create }: { db: Db; institution?: string; colleges?: Array<{ id: string; name: string }>; departments: Department[]; terms: Term[]; create: boolean }) {
  const [f, setF] = useState<CourseFilter>({});
  const [page, setPage] = useState(0);
  const { data, error, reload } = useLoad(() => listMyCourses(db, { ...f, institution: institution ?? f.institution }, page), JSON.stringify([institution, f, page]));
  const set = (k: keyof CourseFilter) => (v: string) => {
    setF({ ...f, [k]: v });
    setPage(0);
  };
  const filtered = Object.values(f).some(Boolean);
  if (!data) return error ? <ErrorState title="The courses couldn't be loaded" description={error} onRetry={() => void reload()} /> : <LoadingState label="Loading courses…" />;
  if (!data.total && !filtered)
    return (
      <EmptyState
        title="No courses yet"
        description={create ? "Add a course, then its sections, its students and its materials." : "You aren't a teacher of a course yet. The college's administrators add courses and choose their teachers."}
        action={create && <ButtonLink href={newCourseHref(institution)}>Add a course</ButtonLink>}
      />
    );
  return (
    <div data-testid="course-list">
      <div className="mb-4 flex flex-wrap gap-2">
        <SearchBox label="Search name or code" onSearch={set("search")} />
        <FilterSelect label="Status" value={f.status ?? ""} onChange={set("status")} options={["draft", "active", "archived"].map((s) => ({ value: s, label: statusLabel(s).label }))} />
        {!institution && colleges.length > 1 && <FilterSelect label="College" value={f.institution ?? ""} onChange={set("institution")} options={colleges.map((c) => ({ value: c.id, label: c.name }))} />}
        {terms.length > 0 && <FilterSelect label="Semester" value={f.term ?? ""} onChange={set("term")} options={terms.map((t) => ({ value: t.id, label: `${t.name}, ${t.academic_year}` }))} />}
        {departments.length > 1 && <FilterSelect label="Department" value={f.department ?? ""} onChange={set("department")} options={departments.map((d) => ({ value: d.id, label: d.name }))} />}
      </div>
      {data.rows.length === 0 ? (
        <EmptyState title="No courses match" description="Change the search or the filters to see others." />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {data.rows.map((c) => (
            <CourseCard
              key={c.id}
              db={db}
              id={c.id}
              code={c.code}
              title={c.title}
              status={c.status}
              picture={c.thumbnail_path}
              lines={[c.term && `${c.term}, ${c.academic_year}`, institution ? c.department : colleges.length > 1 ? c.institution : c.department, people(c.teachers) || "No teacher yet"]}
            >
              <p className="text-sm">
                {count(c.students, "student")}, {count(c.sections, "section")}
                {c.requests > 0 && <span className="block font-medium text-brand">{count(c.requests, "student waits", "students wait")} for your approval</span>}
              </p>
            </CourseCard>
          ))}
        </div>
      )}
      <Pager page={page} total={data.total} onPage={setPage} />
    </div>
  );
}
