"use client";

import Link from "next/link";
import { useState } from "react";
import { Alert } from "@/components/ui/Alert";
import { ErrorState } from "@/components/ui/ErrorState";
import { LoadingState } from "@/components/ui/Loading";
import { collegeAnalytics, collegeSheets, exportCollege, share, type WorkKind } from "@/lib/college/grades";
import { courseHref } from "@/lib/college/routes";
import { moment, plainDay } from "@/lib/college/text";
import type { College } from "../ManagePage";
import { Columns, ExportButtons, Meter } from "../grades/shared";
import { Tiles } from "../quizzes/shared";
import { FilterSelect, Panel, StatusBadge, useLoad } from "../ui";

const WORK: Array<[WorkKind, string, string]> = [
  ["assignment", "Assignments handed in", "Assignments"],
  ["quiz", "Quizzes taken", "Quizzes"],
  ["exam", "Examinations taken", "Examinations"],
];
const part = ([done, due]: [number, number]) => (due > 0 ? `${share(done, due)}%` : "–");
const short = (s: string) => plainDay(s).replace(/ \d{4}$/, "");

/** What goes on at the college, or in the departments somebody runs. Counts only: marks of students are in the courses and in the export. */
export function AnalyticsTab({ db, institution, terms, departments, whole }: College) {
  const [term, setTerm] = useState("");
  const { data: d, error, loading, reload } = useLoad(() => collegeAnalytics(db, institution.id, term), `${institution.id}:${term}`);
  if (!d) return error ? <ErrorState title="The analytics couldn't be loaded" description={error} onRetry={() => void reload()} /> : <LoadingState label="Counting…" />;
  const box = "whitespace-nowrap px-3 py-2 text-right tabular-nums";
  return (
    <div className="space-y-6" data-testid="college-analytics">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">
          {loading ? "Counting again…" : `As of ${moment(d.now)}.`}
          {!whole && ` Only ${departments.map((x) => x.name).join(", ")}.`}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          {terms.length > 0 && <FilterSelect label="Term" value={term} onChange={setTerm} options={terms.map((t) => ({ value: t.id, label: `${t.name}, ${t.academic_year}` }))} />}
          <ExportButtons name={`${institution.name} results`} load={() => exportCollege(db, institution.id, term)} sheets={collegeSheets} />
        </div>
      </div>
      {error && <Alert variant="danger">{error}</Alert>}
      <Tiles
        rows={[
          ["Students in courses", d.students.toLocaleString("en-IN")],
          ["Active teachers", d.teachers.toLocaleString("en-IN")],
          ["Active courses", d.courses.toLocaleString("en-IN")],
          ["Work to mark", d.work.pending.toLocaleString("en-IN")],
        ]}
      />
      <div className="grid items-start gap-6 lg:grid-cols-2">
        <Panel title="Participation" testId="college-participation" intro="Work that was handed in, of all that was due from every student so far.">
          <div className="space-y-4">
            {WORK.map(([k, label]) => (
              <Meter key={k} label={label} value={share(...d.work[k])}>
                {d.work[k][1] > 0 ? `${d.work[k][0].toLocaleString("en-IN")} of ${d.work[k][1].toLocaleString("en-IN")}` : "none started"}
              </Meter>
            ))}
          </div>
        </Panel>
        <Panel title="Activity" testId="college-weeks" intro="Everything that was handed in, in the last twelve weeks.">
          {d.weeks.every((w) => w.assignment + w.quiz + w.exam === 0) ? (
            <p className="text-sm text-muted-foreground">Nothing was handed in.</p>
          ) : (
            <div className="space-y-5">
              {WORK.filter(([k]) => d.weeks.some((w) => w[k] > 0)).map(([k, , label]) => (
                <Columns key={k} values={d.weeks.map((w) => w[k])} labels={d.weeks.map((w) => short(w.week))} every={3} unit={["hand-in", "hand-ins"]} caption={`${label}, by week from`} testId={`weeks-${k}`} />
              ))}
            </div>
          )}
        </Panel>
      </div>
      <Panel title="Departments" testId="by-department">
        {d.departments.length === 0 ? (
          <p className="text-sm text-muted-foreground">No course has started yet.</p>
        ) : (
          <div className="-mx-4 overflow-x-auto sm:-mx-5" tabIndex={0} role="region" aria-label="Activity of every department">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border text-right text-muted-foreground [&>th]:px-3 [&>th]:py-2 [&>th]:font-normal">
                  <th scope="col" className="!pl-4 text-left sm:!pl-5">
                    Department
                  </th>
                  <th scope="col">Active courses</th>
                  <th scope="col">Teachers</th>
                  <th scope="col">Students</th>
                  {WORK.map(([k, , label]) => (
                    <th key={k} scope="col">
                      {label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {d.departments.map((x) => (
                  <tr key={x.id ?? "none"} className="border-b border-border last:border-b-0" data-testid="department-row">
                    <th scope="row" className="py-2 pl-4 pr-3 text-left font-medium sm:pl-5">
                      {x.name ?? "No department"}
                    </th>
                    <td className={box}>{x.active}</td>
                    <td className={box}>{x.teachers}</td>
                    <td className={box}>{x.students}</td>
                    {WORK.map(([k]) => (
                      <td key={k} className={box}>
                        {part(x[k])}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
      {d.list.length > 0 && (
        <Panel title="Courses" testId="by-course" intro="Open a course for its gradebook and analytics.">
          <div className="-mx-4 overflow-x-auto sm:-mx-5" tabIndex={0} role="region" aria-label="Activity of every course">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border text-right text-muted-foreground [&>th]:px-3 [&>th]:py-2 [&>th]:font-normal">
                  <th scope="col" className="!pl-4 text-left sm:!pl-5">
                    Course
                  </th>
                  <th scope="col">Students</th>
                  {WORK.map(([k, , label]) => (
                    <th key={k} scope="col">
                      {label}
                    </th>
                  ))}
                  <th scope="col">To mark</th>
                  <th scope="col" className="!pr-4 sm:!pr-5">
                    Results released
                  </th>
                </tr>
              </thead>
              <tbody>
                {d.list.map((c) => (
                  <tr key={c.course_id} className="border-b border-border last:border-b-0" data-testid="course-row">
                    <th scope="row" className="min-w-44 py-2 pl-4 pr-3 text-left font-medium sm:pl-5">
                      <Link href={courseHref(c.course_id, "analytics")} className="hover:underline">
                        {c.code} {c.title}
                      </Link>{" "}
                      {c.status !== "active" && <StatusBadge status={c.status} />}
                    </th>
                    <td className={box}>{c.students}</td>
                    <td className={box}>{part([c.done_a, c.expected_a])}</td>
                    <td className={box}>{part([c.done_q, c.expected_q])}</td>
                    <td className={box}>{part([c.done_e, c.expected_e])}</td>
                    <td className={box}>{c.pending}</td>
                    <td className={`${box} pr-4 sm:pr-5`}>
                      {c.released} of {c.students}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>
      )}
    </div>
  );
}
