"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { ENTRY_STATUS_LABEL, SEGMENTS, STATUS_FILTERS, countBy, filterEntries, type EntryStatus, type ExplorerEntry, type Segment } from "@/lib/india/explorer";
import { cn } from "@/lib/utils/cn";

const STATUS_STYLE: Record<EntryStatus, string> = {
  operational: "border-success/40 bg-success/10 text-success",
  "under-construction": "border-warning/40 bg-warning/10 text-warning",
  announced: "border-brand/40 bg-brand/10 text-brand",
  proposed: "border-border bg-muted text-muted-foreground",
  listed: "border-border bg-background text-muted-foreground",
};

const when = (s: string | null) => (s ? new Date(`${s}T00:00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : "Not recorded");

function Chip({ on, onClick, children, testid }: { on: boolean; onClick(): void; children: React.ReactNode; testid: string }) {
  return (
    <button type="button" aria-pressed={on} onClick={onClick} data-testid={testid} className={cn("rounded-full border px-3 py-1 text-sm", on ? "border-brand bg-brand/10 font-medium text-brand" : "border-border text-muted-foreground hover:bg-muted")}>
      {children}
    </button>
  );
}

/** The filterable list under the India map: segment, status and state, with source and last-verified date on every row. */
export function IndiaExplorer({ entries }: { entries: ExplorerEntry[] }) {
  const [segment, setSegment] = useState<Segment | "">("");
  const [status, setStatus] = useState<EntryStatus | "">("");
  const [state, setState] = useState("");
  const [query, setQuery] = useState("");

  // A link such as /industry/map/india/?segment=osat#explorer opens with that segment selected.
  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get("segment");
    if (id && SEGMENTS.some((x) => x.id === id)) setSegment(id as Segment);
  }, []);
  const shown = useMemo(() => filterEntries(entries, { segment, status, state, query }), [entries, segment, status, state, query]);
  const segCounts = useMemo(() => countBy(filterEntries(entries, { status, state, query }), (e) => e.segment), [entries, status, state, query]);
  const statusCounts = useMemo(() => countBy(filterEntries(entries, { segment, state, query }), (e) => e.status), [entries, segment, state, query]);
  const states = useMemo(() => [...new Set(entries.map((e) => e.state).filter(Boolean))].sort(), [entries]);
  const segInfo = SEGMENTS.find((s) => s.id === segment);

  return (
    <section id="explorer" aria-labelledby="explorer-h" className="scroll-mt-24 space-y-4" data-testid="india-explorer">
      <div>
        <h2 id="explorer-h" className="text-xl font-semibold tracking-tight">Explore by segment and status</h2>
        <p className="mt-1 max-w-3xl text-sm text-muted-foreground">
          Every row names its official source and the date it was last checked. A facility is only called operational when an official source says it is in commercial production.
        </p>
      </div>

      <div className="space-y-2" role="group" aria-label="Segment">
        <div className="flex flex-wrap gap-1.5">
          <Chip on={segment === ""} onClick={() => setSegment("")} testid="seg-all">All segments</Chip>
          {SEGMENTS.map((s) => (
            <Chip key={s.id} on={segment === s.id} onClick={() => setSegment(segment === s.id ? "" : s.id)} testid={`seg-${s.id}`}>
              {s.plural} ({segCounts[s.id] ?? 0})
            </Chip>
          ))}
        </div>
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Status">
          <Chip on={status === ""} onClick={() => setStatus("")} testid="status-all">Any status</Chip>
          {STATUS_FILTERS.map((s) => (
            <Chip key={s.id} on={status === s.id} onClick={() => setStatus(status === s.id ? "" : s.id)} testid={`status-${s.id}`}>
              <span title={s.hint}>{s.label} ({statusCounts[s.id] ?? 0})</span>
            </Chip>
          ))}
        </div>
        <div className="flex flex-wrap gap-2">
          <label className="text-sm">
            <span className="sr-only">State</span>
            <select value={state} onChange={(e) => setState(e.target.value)} className="rounded-md border border-input bg-background px-2 py-2 text-sm" data-testid="explorer-state">
              <option value="">All states</option>
              {states.map((s) => <option key={s}>{s}</option>)}
            </select>
          </label>
          <label className="min-w-[14rem] flex-1 text-sm">
            <span className="sr-only">Search</span>
            <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search company, facility or city" className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm" data-testid="explorer-search" />
          </label>
        </div>
      </div>

      <p className="text-sm text-muted-foreground" aria-live="polite" data-testid="explorer-count">{shown.length} of {entries.length} entries</p>

      {shown.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border p-6 text-sm text-muted-foreground" data-testid="explorer-empty">
          {segInfo ? `No verified ${segInfo.plural.toLowerCase()} match these filters yet.` : "Nothing matches these filters."} Semitree lists only entries it can source. Know one?{" "}
          <Link href="/submit" className="font-medium text-brand hover:underline">Tell us, with a link to the official source</Link>.
        </div>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-border">
          <table className="w-full min-w-[56rem] text-left text-sm" data-testid="explorer-table">
            <thead className="bg-muted/50 text-xs uppercase tracking-wide text-muted-foreground">
              <tr>
                <th className="px-3 py-2">Company</th>
                <th className="px-3 py-2">Facility</th>
                <th className="px-3 py-2">Segment</th>
                <th className="px-3 py-2">Location</th>
                <th className="px-3 py-2">Status</th>
                <th className="px-3 py-2">Official source</th>
                <th className="px-3 py-2">Last verified</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {shown.map((e) => (
                <tr key={e.id} data-testid="explorer-row" data-segment={e.segment} data-status={e.status}>
                  <td className="px-3 py-2 font-medium">{e.href ? <Link href={e.href} className="text-brand hover:underline">{e.company}</Link> : e.company}</td>
                  <td className="px-3 py-2">
                    {e.name}
                    {e.summary && <p className="mt-0.5 max-w-xs text-xs text-muted-foreground">{e.summary}</p>}
                  </td>
                  <td className="px-3 py-2">{SEGMENTS.find((s) => s.id === e.segment)?.label}</td>
                  <td className="px-3 py-2">{e.city}{e.state ? `, ${e.state}` : ""}</td>
                  <td className="px-3 py-2"><span className={cn("rounded-full border px-2 py-0.5 text-xs font-medium", STATUS_STYLE[e.status])}>{ENTRY_STATUS_LABEL[e.status]}</span></td>
                  <td className="px-3 py-2">{e.source ? <a href={e.source.url} target="_blank" rel="noopener noreferrer" className="text-brand hover:underline">{e.source.label}</a> : <span className="text-muted-foreground">No official link yet</span>}</td>
                  <td className="px-3 py-2 whitespace-nowrap">{when(e.lastVerified)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="text-xs text-muted-foreground">
        Markers on the map are placed at city level. &ldquo;Established site&rdquo; means a company site or institution in Semitree&rsquo;s verified directory, not a new facility project.
      </p>
    </section>
  );
}
