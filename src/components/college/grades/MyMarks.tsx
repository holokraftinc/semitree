"use client";

import Link from "next/link";
import { useState } from "react";
import { Badge } from "@/components/ui/Badge";
import { activityHref, categoriesName, categoryName, doneOf, n2, percent, share, stateTone, studentState, WEIGHTED, type MyCourse, type MyItem, type WorkKind } from "@/lib/college/grades";
import { courseHref } from "@/lib/college/routes";
import { day, moment } from "@/lib/college/text";
import { Panel } from "../ui";
import { RulesWords } from "./RulesPanel";
import { FeedbackTag, Meter } from "./shared";

const KINDS: Array<[WorkKind, string]> = [
  ["assignment", "Assignments handed in"],
  ["quiz", "Quizzes taken"],
  ["exam", "Examinations taken"],
];

/** One course of a student: what is done, what the released marks add up to, and the final result once it is out. */
export function MyCourseMarks({ c, heading = true }: { c: MyCourse; heading?: boolean }) {
  const [all, setAll] = useState(false);
  const s = c.so_far;
  const r = c.result;
  const kinds = [...WEIGHTED, "bonus" as const].filter((k) => (s.categories[k]?.counted ?? 0) > 0);
  const items = all ? c.items : c.items.slice(0, 8);
  return (
    <Panel
      title={heading ? `${c.code} ${c.title}` : "My marks"}
      testId="my-marks"
      action={
        heading && (
          <Link href={courseHref(c.id)} className="text-sm font-medium text-brand hover:underline">
            Open the course
          </Link>
        )
      }
    >
      <div className="space-y-6">
        {r && (
          <div className="rounded-lg border border-brand/40 bg-brand/5 p-4" data-testid="final-result">
            <p className="text-sm text-muted-foreground">
              Final result, released {day(r.released_at!)}
              {c.corrected && " (corrected)"}
            </p>
            <p className="mt-1 text-2xl font-bold tabular-nums">
              {n2(r.total)} of {n2(r.total_marks)}
              {r.grade && <span className="ml-3">Grade {r.grade}</span>}
            </p>
            <p className="text-sm">
              {percent(r.percent)}
              {r.passed !== null && (r.passed ? ", passed" : ", not passed")}
            </p>
            {c.corrected && c.result_reason && <p className="mt-1 text-sm text-muted-foreground">Corrected: {c.result_reason}</p>}
          </div>
        )}
        <div className="grid gap-6 sm:grid-cols-2">
          <div className="space-y-3">
            <h3 className="text-sm font-semibold">Done</h3>
            {KINDS.map(([k, label]) => {
              const d = doneOf(c.items, k);
              return (
                d.all > 0 && (
                  <Meter key={k} label={label} value={share(d.done, d.all)}>
                    {d.done} of {d.all}
                  </Meter>
                )
              );
            })}
            {c.items.length === 0 && <p className="text-sm text-muted-foreground">Nothing to hand in yet.</p>}
            {s.pending > 0 && (
              <p className="text-sm text-muted-foreground" data-testid="waiting-marks">
                {s.pending === 1 ? "1 piece of work waits" : `${s.pending} pieces of work wait`} for marks, or for your teacher to release them.
              </p>
            )}
          </div>
          <div className="space-y-3">
            <h3 className="text-sm font-semibold">Released marks so far</h3>
            {s.percent === null ? (
              <p className="text-sm text-muted-foreground" data-testid="no-marks">
                Your teacher hasn&apos;t released any marks yet.
              </p>
            ) : (
              <>
                <p className="text-sm" data-testid="so-far">
                  <span className="text-2xl font-bold tabular-nums">{percent(s.percent)}</span>{" "}
                  <span className="text-muted-foreground">
                    {n2(s.marks)} of {n2(s.max)} raw marks{s.bonus > 0 && `, with ${n2(s.bonus)} bonus`}
                  </span>
                </p>
                {kinds.map((k) => {
                  const x = s.categories[k]!;
                  return k === "bonus" ? (
                    <p key={k} className="text-sm">
                      {n2(x.marks)} bonus marks
                    </p>
                  ) : (
                    <Meter key={k} label={`${categoriesName(k)}${x.weight !== null ? ` (${n2(x.weight)}% of the result)` : ""}`} value={x.percent ?? (x.max > 0 ? (x.marks / x.max) * 100 : null)}>
                      {n2(x.marks)} of {n2(x.max)}
                    </Meter>
                  );
                })}
                {s.coding && (
                  <Meter label="Coding, in all work" value={(s.coding.marks / s.coding.max) * 100}>
                    {n2(s.coding.marks)} of {n2(s.coding.max)}
                  </Meter>
                )}
              </>
            )}
          </div>
        </div>
        {c.items.length > 0 && (
          <div>
            <h3 className="mb-2 text-sm font-semibold">All work</h3>
            <ul className="divide-y divide-border text-sm" data-testid="my-items">
              {items.map((i) => (
                <Item key={i.id} i={i} />
              ))}
            </ul>
            {!all && c.items.length > 8 && (
              <button type="button" className="mt-2 text-sm font-medium text-brand hover:underline" onClick={() => setAll(true)}>
                Show all {c.items.length}
              </button>
            )}
          </div>
        )}
        <details className="text-sm">
          <summary className="cursor-pointer font-medium">How the result is made</summary>
          <div className="mt-2 text-muted-foreground">
            <RulesWords rules={c.rules} />
          </div>
        </details>
      </div>
    </Panel>
  );
}

function Item({ i }: { i: MyItem }) {
  const href = activityHref(i.kind, i.activity_id);
  return (
    <li className="flex items-start justify-between gap-3 py-2 first:pt-0 last:pb-0" data-testid="my-item">
      <div className="min-w-0">
        {href ? (
          <Link href={href} className="break-words font-medium hover:underline">
            {i.title}
          </Link>
        ) : (
          <p className="break-words font-medium">{i.title}</p>
        )}
        <p className="text-xs text-muted-foreground">{[categoryName(i.category), i.due && `${i.kind === "assignment" ? "due" : "until"} ${moment(i.due)}`, i.late && "handed in late", !i.counts && "doesn't count"].filter(Boolean).join(", ")}</p>
      </div>
      <div className="shrink-0 text-right">
        {i.marks !== null ? (
          <p className="font-medium tabular-nums">
            {n2(i.marks)} of {n2(i.max)}
            {i.state === "pending" && <span className="block text-xs font-normal text-muted-foreground">not final</span>}
          </p>
        ) : (
          <Badge variant={stateTone(i.state)}>{studentState(i.state, false)}</Badge>
        )}
      </div>
    </li>
  );
}

/** What teachers wrote, from all courses, newest first. */
export function MyFeedbackPanel({ courses }: { courses: MyCourse[] }) {
  const [all, setAll] = useState(false);
  const rows = courses.flatMap((c) => c.feedback.map((f) => ({ ...f, code: c.code }))).sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  return (
    <Panel title="Teacher feedback" testId="my-feedback">
      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">You read it here once your teacher releases the marks of the work.</p>
      ) : (
        <ul className="space-y-4 text-sm">
          {(all ? rows : rows.slice(0, 5)).map((f) => {
            const href = activityHref(f.item_kind ?? "column", f.activity_id, f.attempt_id);
            return (
              <li key={f.id} data-testid="feedback">
                <FeedbackTag f={f} />
                <p className="whitespace-pre-line break-words">{f.body}</p>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  {f.code},{" "}
                  {href ? (
                    <Link href={href} className="hover:underline">
                      {f.item}
                    </Link>
                  ) : (
                    f.item
                  )}
                  , {day(f.at)}
                </p>
              </li>
            );
          })}
        </ul>
      )}
      {!all && rows.length > 5 && (
        <button type="button" className="mt-3 text-sm font-medium text-brand hover:underline" onClick={() => setAll(true)}>
          Show all {rows.length}
        </button>
      )}
    </Panel>
  );
}

