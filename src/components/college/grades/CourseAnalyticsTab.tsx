"use client";

import Link from "next/link";
import { useState } from "react";
import { Alert } from "@/components/ui/Alert";
import { ErrorState } from "@/components/ui/ErrorState";
import { LoadingState } from "@/components/ui/Loading";
import { BANDS, courseAnalytics, n2, percent, share, studentName, supportReasons, type CourseAnalytics, type ItemStats, type WorkKind } from "@/lib/college/grades";
import { assignmentHref, examHref, quizHref } from "@/lib/college/routes";
import { kindLabel, subjectLabel } from "@/lib/college/quizzes";
import { moment } from "@/lib/college/text";
import { FilterSelect, Panel, useLoad } from "../ui";
import { count, type CourseProps } from "../courses/shared";
import { Tiles } from "../quizzes/shared";
import { Columns, Meter } from "./shared";

const KIND: Record<WorkKind, string> = { assignment: "Assignments handed in", quiz: "Quizzes taken", exam: "Examinations taken" };

/** How a class is doing, from the same numbers as the gradebook. */
export function CourseAnalyticsTab({ db, course, sections }: CourseProps) {
  const [section, setSection] = useState("");
  const { data: d, error, loading, reload } = useLoad(() => courseAnalytics(db, course.id, section), `${course.id}:${section}`);
  const active = sections.filter((s) => s.status === "active");
  if (!d) return error ? <ErrorState title="The analytics couldn't be loaded" description={error} onRetry={() => void reload()} /> : <LoadingState label="Counting…" />;
  return (
    <div className="space-y-6" data-testid="course-analytics">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">{loading ? "Counting again…" : `As of ${moment(d.now)}. Averages are of marks that are final, released or not.`}</p>
        {active.length > 1 && <FilterSelect label="Section" value={section} onChange={setSection} options={active.map((s) => ({ value: s.id, label: s.name }))} />}
      </div>
      {error && <Alert variant="danger">{error}</Alert>}
      {d.students === 0 ? (
        <p className="text-sm text-muted-foreground">There are no students here yet.</p>
      ) : (
        <>
          <Tiles
            rows={[
              ["Students", d.students],
              ["Taking part", `${share(d.taking_part, d.students)}%`],
              ["Average so far", percent(d.average)],
              ["To mark", d.submissions.pending],
              ["Missing", d.submissions.missing],
              ["Late", d.submissions.late],
            ]}
          />
          <div className="grid items-start gap-6 lg:grid-cols-2">
            <Panel title="Participation" testId="participation" intro="Of work that has started, without students who are excused.">
              <div className="space-y-4">
                <Meter label="Students who handed in at least one piece of work" value={share(d.taking_part, d.students)}>
                  {d.taking_part} of {d.students}
                </Meter>
                {(Object.keys(KIND) as WorkKind[]).map((k) => {
                  const x = d.kinds[k];
                  return (
                    x && (
                      <Meter key={k} label={KIND[k]} value={share(x.done, x.expected)}>
                        {x.expected ? `${x.done} of ${x.expected}` : "none started"}
                        {x.average !== null && `, average ${percent(x.average)}`}
                      </Meter>
                    )
                  );
                })}
                {Object.keys(d.kinds).length === 0 && <p className="text-sm text-muted-foreground">No assignment, quiz or examination is published yet.</p>}
              </div>
            </Panel>
            <Scores d={d} />
          </div>
          <Support d={d} />
          <Work items={d.items} />
          <div className="grid items-start gap-6 lg:grid-cols-2">
            <Panel title="Topics" testId="topics" intro="Marks reached, lowest first. From questions of quizzes and examinations, and from assignments with a topic.">
              {d.topics.length === 0 ? (
                <p className="text-sm text-muted-foreground">Nothing with a topic is marked yet.</p>
              ) : (
                <div className="space-y-3">
                  {d.topics.map((t) => (
                    <Meter key={t.name ?? t.subject} label={t.name ?? subjectLabel(t.subject ?? "other")} value={t.percent}>
                      {percent(t.percent)}, {count(t.answers, "answer")}
                    </Meter>
                  ))}
                </div>
              )}
            </Panel>
            <Panel title="Questions" testId="questions" intro="The hardest first. An empty answer counts 0. Answers that wait for you are left out.">
              {d.questions.length === 0 ? (
                <p className="text-sm text-muted-foreground">No question is marked yet.</p>
              ) : (
                <Questions rows={d.questions} exams={new Set(d.items.filter((i) => i.kind === "exam").map((i) => i.activity_id))} />
              )}
            </Panel>
          </div>
        </>
      )}
    </div>
  );
}

function Scores({ d }: { d: CourseAnalytics }) {
  const marked = d.items.filter((i) => i.marked > 0);
  const [id, setId] = useState("");
  const item = marked.find((i) => i.id === id);
  const n = item ? item.marked : d.with_marks;
  return (
    <Panel
      title="Distribution of scores"
      testId="distribution"
      action={marked.length > 0 && <FilterSelectAll items={marked} value={item ? id : ""} onChange={setId} />}
    >
      {n === 0 ? (
        <p className="text-sm text-muted-foreground">Nothing is marked yet.</p>
      ) : (
        <>
          <Columns values={item ? item.bands : d.bands} labels={BANDS} unit={["student", "students"]} caption={`Students by score, in per cent. ${item ? item.title : "Whole course so far"}, ${count(n, "student")}`} testId="bands" />
          {item && (
            <p className="mt-3 text-sm text-muted-foreground">
              Average {percent(item.average)}, highest {percent(item.best)}, lowest {percent(item.lowest)}.
            </p>
          )}
        </>
      )}
    </Panel>
  );
}
function FilterSelectAll({ items, value, onChange }: { items: ItemStats[]; value: string; onChange: (v: string) => void }) {
  return (
    <select aria-label="Scores of" value={value} onChange={(e) => onChange(e.target.value)} className="h-9 min-w-0 max-w-full rounded-md border border-input bg-background px-2 text-sm sm:max-w-56" data-testid="scores-of">
      <option value="">Whole course</option>
      {items.map((i) => (
        <option key={i.id} value={i.id}>
          {i.title}
        </option>
      ))}
    </select>
  );
}

function Support({ d }: { d: CourseAnalytics }) {
  const [all, setAll] = useState(false);
  const rows = all ? d.support : d.support.slice(0, 10);
  return (
    <Panel title="Students who may need support" testId="support" intro={`Below ${n2(d.pass_percent)}% so far${d.pass_set ? ", the pass mark" : ""}, or two or more pieces of work missing, or nothing handed in. A hint to talk to somebody, not a judgement.`}>
      {d.support.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nobody at the moment.</p>
      ) : (
        <ul className="divide-y divide-border text-sm">
          {rows.map((s) => (
            <li key={s.id} className="flex flex-wrap justify-between gap-x-4 gap-y-0.5 py-2 first:pt-0 last:pb-0">
              <span className="font-medium">
                {studentName(s)} <span className="font-normal text-muted-foreground">{[s.name && s.roll_number, s.section && `Section ${s.section}`].filter(Boolean).join(", ")}</span>
              </span>
              <span className="text-muted-foreground">{supportReasons(s, d.pass_percent).join(", ")}</span>
            </li>
          ))}
        </ul>
      )}
      {!all && d.support.length > 10 && (
        <button type="button" className="mt-3 text-sm font-medium text-brand hover:underline" onClick={() => setAll(true)}>
          Show all {d.support.length}
        </button>
      )}
    </Panel>
  );
}

const resultsHref = (i: ItemStats) => (!i.activity_id ? null : i.kind === "assignment" ? assignmentHref(i.activity_id, "submissions") : (i.kind === "exam" ? examHref : quizHref)(i.activity_id, { view: "results" }));
function Work({ items }: { items: ItemStats[] }) {
  const box = "whitespace-nowrap px-3 py-2 text-right tabular-nums";
  return (
    <Panel title="Work and what waits" testId="work" intro="One row for each piece of work.">
      {items.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nothing is published yet.</p>
      ) : (
        <div className="-mx-4 overflow-x-auto sm:-mx-5" tabIndex={0} role="region" aria-label="Status of every piece of work">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border text-right text-muted-foreground [&>th]:px-3 [&>th]:py-2 [&>th]:font-normal">
                <th scope="col" className="!pl-4 text-left sm:!pl-5">
                  Work
                </th>
                <th scope="col">Students</th>
                <th scope="col">Handed in</th>
                <th scope="col">Late</th>
                <th scope="col">Marked</th>
                <th scope="col">To mark</th>
                <th scope="col">Returned</th>
                <th scope="col">Missing</th>
                <th scope="col" className="!pr-4 sm:!pr-5">
                  Average
                </th>
              </tr>
            </thead>
            <tbody>
              {items.map((i) => {
                const href = resultsHref(i);
                return (
                  <tr key={i.id} className="border-b border-border last:border-b-0" data-testid="work-row">
                    <th scope="row" className="min-w-40 py-2 pl-4 pr-3 text-left font-medium sm:pl-5">
                      {href ? (
                        <Link href={href} className="hover:underline">
                          {i.title}
                        </Link>
                      ) : (
                        i.title
                      )}
                    </th>
                    <td className={box}>{i.students}</td>
                    <td className={box}>{i.own ? "–" : i.handed_in}</td>
                    <td className={box}>{i.own ? "–" : i.late}</td>
                    <td className={box}>{i.marked}</td>
                    <td className={box}>{i.pending}</td>
                    <td className={box}>{i.returned}</td>
                    <td className={box}>{i.missing}</td>
                    <td className={`${box} pr-4 sm:pr-5`}>{percent(i.average)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  );
}

function Questions({ rows, exams }: { rows: CourseAnalytics["questions"]; exams: Set<string | null> }) {
  const [all, setAll] = useState(false);
  return (
    <>
      <ol className="space-y-4">
        {(all ? rows : rows.slice(0, 8)).map((q) => (
          <li key={`${q.activity_id}:${q.question_id}`} className="space-y-1 text-sm" data-testid="question-row">
            <Meter label={q.prompt} value={q.percent}>
              {percent(q.percent)}
            </Meter>
            <p className="text-xs text-muted-foreground">
              <Link href={(exams.has(q.activity_id) ? examHref : quizHref)(q.activity_id)} className="hover:underline">
                {q.item}
              </Link>
              , {q.kind === "rtl" ? "RTL task" : kindLabel(q.kind)}: {count(q.answers, "answer")}, {q.full_marks} with full marks{q.blank > 0 && `, ${q.blank} empty`}
            </p>
          </li>
        ))}
      </ol>
      {!all && rows.length > 8 && (
        <button type="button" className="mt-3 text-sm font-medium text-brand hover:underline" onClick={() => setAll(true)}>
          Show all {rows.length}
        </button>
      )}
    </>
  );
}
