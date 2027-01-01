"use client";

import { Button } from "@/components/ui/Button";
import { ErrorState } from "@/components/ui/ErrorState";
import { LoadingState } from "@/components/ui/Loading";
import { getOverview } from "@/lib/college/api";
import { plainDay } from "@/lib/college/text";
import type { College, TabId } from "../ManagePage";
import { Panel, useLoad } from "../ui";
import { ActivityList } from "./ActivityList";

export function OverviewTab({ db, institution, go }: College) {
  const { data, error, reload } = useLoad(() => getOverview(db, institution.id), institution.id);
  if (!data) return error ? <ErrorState title="The numbers couldn't be loaded" description={error} onRetry={() => void reload()} /> : <LoadingState label="Counting…" />;
  const tiles: Array<[string, number, TabId | null, string]> = [
    ["Students", data.students, "students", "students"],
    ["Teachers", data.teachers, "staff", "teachers"],
    ["Departments", data.departments, "departments", "departments"],
    ["Courses", data.courses, "courses", "courses"],
    ["Pending invitations", data.pending_invitations, "invitations", "pending"],
  ];
  const start: Array<[string, string, TabId, boolean]> = [
    ["Add your departments", "Teachers, students and courses belong to them.", "departments", data.departments > 0],
    ["Add the academic year and its semesters", "Courses take place in a semester.", "terms", data.terms.length > 0],
    ["Invite your teachers", "They get a link by email and join with their own account.", "staff", data.teachers > 0],
    ["Add your courses", "Or leave it to your teachers, who can add their own.", "courses", data.courses > 0],
    ["Invite your students", "One by one, or a whole class from a CSV file.", "students", data.students > 0],
  ];
  const todo = start.filter((s) => !s[3]);
  return (
    <div className="space-y-6" data-testid="overview">
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        {tiles.map(([label, n, tab, id]) => (
          <div key={id} className="relative rounded-xl border border-border bg-card p-4 shadow-card">
            <dt className="text-sm text-muted-foreground">
              {tab ? (
                <button type="button" className="text-left after:absolute after:inset-0 after:rounded-xl hover:underline focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-ring" onClick={() => go(tab)}>
                  {label}
                </button>
              ) : (
                label
              )}
            </dt>
            <dd className="mt-1 text-2xl font-bold tabular-nums" data-testid={`count-${id}`}>
              {n.toLocaleString("en-IN")}
            </dd>
          </div>
        ))}
      </dl>
      {todo.length > 0 && (
        <Panel title="Set up the college" testId="setup">
          <ul className="divide-y divide-border">
            {todo.map(([title, why, tab]) => (
              <li key={tab} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm first:pt-0 last:pb-0">
                <div>
                  <p className="font-medium">{title}</p>
                  <p className="text-muted-foreground">{why}</p>
                </div>
                <Button size="sm" variant="outline" onClick={() => go(tab)}>
                  Open
                </Button>
              </li>
            ))}
          </ul>
        </Panel>
      )}
      <div className="grid items-start gap-6 lg:grid-cols-2">
        <Panel title="Active terms" testId="active-terms">
          {data.terms.length === 0 ? (
            <p className="text-sm text-muted-foreground">No term is active. Add one, or set one to active, under Academic years.</p>
          ) : (
            <ul className="space-y-3 text-sm">
              {data.terms.map((t) => (
                <li key={t.id}>
                  <p className="font-medium">
                    {t.name}, {t.academic_year}
                  </p>
                  <p className="text-muted-foreground">
                    {plainDay(t.starts_on)} to {plainDay(t.ends_on)}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </Panel>
        <Panel
          title="Recent activity"
          testId="recent-activity"
          action={
            data.activity.length > 0 && (
              <button type="button" className="text-sm font-medium text-brand hover:underline" onClick={() => go("activity")}>
                See all
              </button>
            )
          }
        >
          {data.activity.length === 0 ? <p className="text-sm text-muted-foreground">Nothing has happened yet.</p> : <ActivityList items={data.activity} />}
        </Panel>
      </div>
    </div>
  );
}
