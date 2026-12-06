"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Badge } from "@/components/ui/Badge";
import { Card } from "@/components/ui/Card";
import { KINDS, OPPORTUNITIES, STATE_LABEL, opportunitiesOfKind, stateOf, type Opportunity } from "@/lib/opportunities/student";

const fmt = (iso: string) => {
  const [y, m, d] = iso.split("-");
  const month = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][Number(m) - 1];
  return d ? `${Number(d)} ${month} ${y}` : `${month} ${y}`;
};

function range(a?: string, b?: string) {
  if (!a) return null;
  return b && b !== a ? `${fmt(a)} to ${fmt(b)}` : fmt(a);
}

function Item({ o, now }: { o: Opportunity; now: number }) {
  const state = stateOf(o, now);
  const dates: [string, string | null][] = [
    ["Published", o.published ? fmt(o.published) : null],
    ["Applications", o.opens && o.deadline ? `${fmt(o.opens)} to ${fmt(o.deadline)}` : o.deadline ? `Deadline ${fmt(o.deadline)}` : null],
    ["Dates", range(o.starts, o.ends)],
  ];
  return (
    <li data-testid="opportunity" data-verified={o.verified} data-state={state}>
      <Card className="h-full p-5">
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant={o.verified ? "brand" : "neutral"}>{o.verified ? "Verified" : "Educational example"}</Badge>
          <Badge variant="neutral">{STATE_LABEL[state]}</Badge>
        </div>
        <h3 className="mt-2 text-base font-semibold tracking-tight">{o.title}</h3>
        <p className="text-xs text-muted-foreground">{o.organiser}</p>
        <p className="mt-2 text-sm text-muted-foreground">{o.summary}</p>
        <dl className="mt-3 space-y-1 text-sm">
          {dates.map(([k, v]) =>
            v ? (
              <div key={k} className="flex gap-2">
                <dt className="text-muted-foreground">{k}:</dt>
                <dd>{v}</dd>
              </div>
            ) : null,
          )}
        </dl>
        {o.verified && o.source && (
          <p className="mt-3 text-sm">
            <a href={o.source.url} target="_blank" rel="noopener noreferrer" className="font-medium text-brand hover:underline">
              {o.source.label} ↗
            </a>
            {o.lastVerified && <span className="text-muted-foreground"> · checked {fmt(o.lastVerified)}</span>}
          </p>
        )}
        {o.practise && (
          <p className="mt-3 text-sm">
            <Link href={o.practise.href} className="font-medium text-brand hover:underline">
              {o.practise.label} →
            </Link>
          </p>
        )}
      </Card>
    </li>
  );
}

/** Student opportunities by kind. States (open, closed, ended) are worked out in the browser, so a static page does not go stale. */
export function StudentOpportunities() {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => setNow(Date.now()), []);
  return (
    <div className="space-y-10" data-testid="student-opportunities" data-count={OPPORTUNITIES.length}>
      {KINDS.map((k) => {
        const items = opportunitiesOfKind(k.id);
        const verified = items.filter((i) => i.verified).length;
        return (
          <section key={k.id} id={k.id} aria-labelledby={`${k.id}-h`} className="scroll-mt-24 space-y-3" data-testid={`opps-${k.id}`}>
            <div>
              <h2 id={`${k.id}-h`} className="text-xl font-semibold tracking-tight">
                {k.label}
              </h2>
              <p className="text-sm text-muted-foreground">{k.blurb}</p>
              {verified === 0 && (
                <p className="mt-2 text-sm font-medium" data-testid={`opps-${k.id}-none`}>
                  No verified {k.label.toLowerCase()} are listed yet. We add one only when an official source confirms it. The example below shows what to look for.
                </p>
              )}
            </div>
            <ul className="grid gap-4 md:grid-cols-2">
              {items.map((o) => (
                <Item key={o.id} o={o} now={now} />
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}
