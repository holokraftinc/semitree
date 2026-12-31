"use client";

import Link from "next/link";
import { stateOf, type StudentRow } from "@/lib/college/assignments";
import { assignmentHref } from "@/lib/college/routes";
import { moment } from "@/lib/college/text";
import { Panel } from "../ui";
import { StateBadge } from "./shared";

/** A student's assignments: what is still open first, then the rest. */
export function StudentAssignments({ rows }: { rows: StudentRow[] }) {
  const sorted = [...rows].sort((a, b) => Number(b.open) - Number(a.open));
  return (
    <Panel title="Assignments" testId="assignments">
      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">No assignments yet.</p>
      ) : (
        <ul className="divide-y divide-border">
          {sorted.map((r) => {
            const state = stateOf(r);
            return (
              <li key={r.id} className="relative flex flex-wrap items-center justify-between gap-x-3 gap-y-1 py-3 text-sm first:pt-0 last:pb-0" data-testid="assignment">
                <div className="min-w-0">
                  <h3 className="break-words font-medium">
                    <Link href={assignmentHref(r.id)} className="after:absolute after:inset-0 hover:underline focus-visible:outline-none focus-visible:after:rounded focus-visible:after:ring-2 focus-visible:after:ring-ring">
                      {r.title}
                    </Link>
                  </h3>
                  <p className="text-muted-foreground">
                    {r.type}, {r.open ? (r.due_at ? `due ${moment(r.due_at)}` : "no due date") : "closed"}
                  </p>
                </div>
                <span className="flex items-center gap-2">
                  {r.marks !== null && (
                    <span className="font-medium tabular-nums" data-testid="marks">
                      {Number(r.marks)} of {Number(r.max_marks)}
                    </span>
                  )}
                  <StateBadge state={!r.open && r.versions === 0 ? "missed" : state} late={r.is_late} />
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </Panel>
  );
}
