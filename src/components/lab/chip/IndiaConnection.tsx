"use client";

import Link from "next/link";
import { CHECKED, indiaConnection } from "@/lib/india/chipConnections";

/** "India" tab of the Inside a Chip info panel: verified activity in India for the selected part's segment. */
export function IndiaConnection({ modelId, componentId }: { modelId: string; componentId: string }) {
  const c = indiaConnection(modelId, componentId);
  if (!c) {
    return (
      <p className="leading-relaxed text-muted-foreground" data-testid="india-none">
        No verified India connection is listed for this part yet. We only show companies and projects we can check against a public source.
      </p>
    );
  }
  return (
    <div className="space-y-3">
      {c.segments.map((s) => (
        <section key={s.id} className="space-y-1.5" data-testid={`india-${s.id}`}>
          <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{s.name}</p>
          <p className="leading-relaxed text-foreground/85">{s.about}</p>
          <ul className="space-y-2">
            {s.activities.map((a) => (
              <li key={a.id} className="rounded-md border border-border bg-muted/40 p-2">
                <p className="font-medium text-foreground">{a.name}</p>
                <p className="text-muted-foreground">
                  {a.place} · {a.status}
                </p>
                <p className="mt-1 leading-relaxed text-foreground/85">{a.what}</p>
                <a href={a.source.url} target="_blank" rel="noopener noreferrer" className="mt-1 inline-block text-[11px] text-brand underline-offset-2 hover:underline">
                  Source: {a.source.label}
                </a>
              </li>
            ))}
          </ul>
        </section>
      ))}
      {c.note && <p className="rounded-md border border-warning/40 bg-warning/10 p-2 leading-relaxed text-foreground/85">{c.note}</p>}
      <p className="text-[11px] text-muted-foreground">
        Checked {CHECKED}. More on the <Link href="/india/" className="text-brand underline-offset-2 hover:underline">Explore India</Link> pages.
      </p>
    </div>
  );
}
