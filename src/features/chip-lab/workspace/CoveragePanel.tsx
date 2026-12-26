"use client";

/**
 * Coverage tab of the HDL workspace (Phase 3).
 *
 * Shows each category on its own (code, functional, assertion) with only the metrics the browser engine really
 * measured, says plainly which metrics it can't measure, lists the items behind each number, compares a run with an
 * earlier one metric by metric, keeps a per-run history, and exports JSON or CSV. There is no combined percentage.
 */
import { place } from "@/features/chip-lab/platform/words";
import { useEffect, useMemo, useState } from "react";
import { cn } from "@/lib/utils/cn";
import { saveToDevice } from "../projects/DesignStorage";
import {
  CATEGORY_LABEL,
  compareCoverage,
  coverageCsv,
  METRIC_LABEL,
  NOT_MEASURED,
  pct,
  pctText,
  type AssertionCoverItem,
  type CoverageCategory,
  type CoverageResult,
  type ToggleItem,
} from "./coverage";
import { ASSERTION_STATUS_TEXT } from "./assertions";
import type { RunCoverageRow, RunListRow } from "./run-history";

export interface CoveragePanelProps {
  current: { runId: string; at: Date; results: CoverageResult[]; note: string | null } | null;
  history: RunCoverageRow[] | null;
  runs: RunListRow[] | null;
  loadRunCoverage: (runId: string) => Promise<CoverageResult[]>;
}

const CATS: CoverageCategory[] = ["code", "functional", "assertion"];
const when = (d: Date | string | number) => new Date(d).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
const bar = (v: number) => (
  <span className="inline-block h-1.5 w-24 overflow-hidden rounded bg-muted align-middle" aria-hidden="true">
    <span className={cn("block h-full", v >= 90 ? "bg-success" : v >= 50 ? "bg-warning" : "bg-danger")} style={{ width: `${Math.min(100, v)}%` }} />
  </span>
);

export function CoveragePanel({ current, history, runs, loadRunCoverage }: CoveragePanelProps) {
  // Runs that have coverage, newest first (from the history rows), plus the current run.
  const runIds = useMemo(() => {
    const ids: string[] = [];
    if (current) ids.push(current.runId);
    for (const h of history ?? []) if (!ids.includes(h.run_id)) ids.push(h.run_id);
    return ids;
  }, [current, history]);
  const runOf = (id: string) => runs?.find((r) => r.id === id) ?? null;
  const labelOf = (id: string) => {
    if (current?.runId === id) return `This run (${when(current.at)})`;
    const r = runOf(id);
    const h = history?.find((x) => x.run_id === id);
    return `${when(r?.created_at ?? h?.created_at ?? Date.now())}${r?.testbench ? ` · ${r.testbench}` : ""}`;
  };
  const [shownId, setShownId] = useState<string | null>(null);
  const [compareId, setCompareId] = useState<string>("");
  const [shown, setShown] = useState<CoverageResult[] | null>(null);
  const [other, setOther] = useState<CoverageResult[] | null>(null);
  const [onlyMissing, setOnlyMissing] = useState(false);
  const activeId = shownId ?? runIds[0] ?? null;

  useEffect(() => {
    let live = true;
    if (!activeId) {
      setShown(null);
      return;
    }
    if (current?.runId === activeId) setShown(current.results);
    else {
      setShown(null);
      void loadRunCoverage(activeId).then((r) => live && setShown(r));
    }
    return () => {
      live = false;
    };
  }, [activeId, current, loadRunCoverage]);
  useEffect(() => {
    let live = true;
    if (!compareId) {
      setOther(null);
      return;
    }
    void loadRunCoverage(compareId).then((r) => live && setOther(r));
    return () => {
      live = false;
    };
  }, [compareId, loadRunCoverage]);

  if (!activeId) {
    return (
      <div className="space-y-2 text-xs" data-testid="cov-empty">
        <p className="text-muted-foreground">No coverage yet. Run a testbench: toggle coverage is measured from its waveform (add $dumpfile and $dumpvars), and assertion coverage from its immediate assertions.</p>
        <NotMeasured />
      </div>
    );
  }
  const results = shown ?? [];
  const note = current?.runId === activeId ? current.note : null;
  const exportBase = `coverage-${(runOf(activeId)?.created_at ?? new Date().toISOString()).slice(0, 19).replace(/[:T]/g, "-")}`;
  const diffs = other ? compareCoverage(other, results) : null;

  return (
    <div className="space-y-3 text-xs" data-testid="cov-root" data-run={activeId}>
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-1">
          Run
          <select className="max-w-[16rem] rounded border border-border bg-background px-1.5 py-0.5" value={activeId} onChange={(e) => setShownId(e.target.value)} data-testid="cov-run">
            {runIds.map((id) => (
              <option key={id} value={id}>
                {labelOf(id)}
              </option>
            ))}
          </select>
        </label>
        <label className="flex items-center gap-1">
          Compare with
          <select className="max-w-[16rem] rounded border border-border bg-background px-1.5 py-0.5" value={compareId} onChange={(e) => setCompareId(e.target.value)} data-testid="cov-compare">
            <option value="">(none)</option>
            {runIds
              .filter((id) => id !== activeId)
              .map((id) => (
                <option key={id} value={id}>
                  {labelOf(id)}
                </option>
              ))}
          </select>
        </label>
        <span className="ml-auto flex gap-1">
          <button type="button" className="rounded border border-border px-2 py-0.5 hover:bg-muted disabled:opacity-40" disabled={!results.length} onClick={() => saveToDevice(`${exportBase}.json`, JSON.stringify({ run: activeId, results }, null, 2), "application/json")} data-testid="cov-export-json">
            Export JSON
          </button>
          <button type="button" className="rounded border border-border px-2 py-0.5 hover:bg-muted disabled:opacity-40" disabled={!results.length} onClick={() => saveToDevice(`${exportBase}.csv`, coverageCsv(results), "text/csv")} data-testid="cov-export-csv">
            Export CSV
          </button>
        </span>
      </div>
      {note && (
        <p className="rounded bg-warning/10 px-2 py-1 text-warning" data-testid="cov-note">
          {note}
        </p>
      )}
      {shown === null ? (
        <p className="text-muted-foreground">Loading coverage…</p>
      ) : (
        <div className="grid gap-2 md:grid-cols-3" data-testid="cov-summary">
          {CATS.map((cat) => {
            const rs = results.filter((r) => r.category === cat);
            return (
              <div key={cat} className="rounded-lg border border-border p-2" data-testid="cov-category" data-category={cat} data-measured={rs.length ? "true" : "false"}>
                <h4 className="mb-1 font-semibold">{CATEGORY_LABEL[cat]}</h4>
                {rs.length ? (
                  rs.map((r) => (
                    <div key={r.metric} className="space-y-0.5" data-testid="cov-metric" data-metric={r.metric} data-covered={r.covered} data-total={r.total}>
                      <div className="flex items-center gap-2">
                        <span>{METRIC_LABEL[r.metric]}</span>
                        <span className="ml-auto font-mono font-semibold">{pctText(r)}</span>
                        {bar(pct(r))}
                      </div>
                      <div className="text-muted-foreground">
                        {r.covered.toLocaleString("en")} of {r.total.toLocaleString("en")} {r.metric === "toggle" ? "bits toggled both ways" : "assertions exercised"}
                      </div>
                    </div>
                  ))
                ) : (
                  <p className="text-muted-foreground" data-testid="cov-not-measured">
                    {cat === "functional" ? `Not available on ${place.engine} (covergroups and cover properties can't run here).` : cat === "code" ? "Not measured for this run (no waveform)." : "No countable assertions in this run."}
                  </p>
                )}
              </div>
            );
          })}
        </div>
      )}
      <p className="text-[11px] text-muted-foreground">Each category is measured differently, so they are shown apart and never added together.</p>

      {diffs && (
        <div data-testid="cov-diff">
          <h4 className="mb-1 font-semibold">Compared with {labelOf(compareId)}</h4>
          <table className="w-full text-left">
            <thead className="text-muted-foreground">
              <tr>
                <th className="py-0.5 pr-2 font-medium">Metric</th>
                <th className="py-0.5 pr-2 font-medium">Before</th>
                <th className="py-0.5 pr-2 font-medium">This run</th>
                <th className="py-0.5 pr-2 font-medium">Change</th>
                <th className="py-0.5 font-medium">Items</th>
              </tr>
            </thead>
            <tbody>
              {diffs.map((d) => {
                const delta = d.before && d.after ? pct(d.after) - pct(d.before) : null;
                return (
                  <tr key={d.metric} className="border-t border-border" data-testid="cov-diff-row" data-metric={d.metric}>
                    <td className="py-0.5 pr-2">{METRIC_LABEL[d.metric]}</td>
                    <td className="py-0.5 pr-2 font-mono">{d.before ? `${pctText(d.before)} (${d.before.covered}/${d.before.total})` : "not measured"}</td>
                    <td className="py-0.5 pr-2 font-mono">{d.after ? `${pctText(d.after)} (${d.after.covered}/${d.after.total})` : "not measured"}</td>
                    <td className={cn("py-0.5 pr-2 font-mono", delta !== null && delta > 0 && "text-success", delta !== null && delta < 0 && "text-danger")} data-testid="cov-diff-delta">
                      {delta === null ? "–" : `${delta > 0 ? "+" : ""}${delta.toFixed(1)} pts`}
                    </td>
                    <td className="py-0.5 text-muted-foreground">
                      {d.gained.length ? `now covered: ${d.gained.slice(0, 4).join(", ")}${d.gained.length > 4 ? ` +${d.gained.length - 4}` : ""}` : ""}
                      {d.gained.length && d.lost.length ? "; " : ""}
                      {d.lost.length ? `no longer covered: ${d.lost.slice(0, 4).join(", ")}${d.lost.length > 4 ? ` +${d.lost.length - 4}` : ""}` : ""}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {results.map((r) => (
        <details key={r.metric} className="rounded-lg border border-border" open={r.metric === "toggle"} data-testid="cov-items" data-metric={r.metric}>
          <summary className="cursor-pointer px-2 py-1 font-semibold">
            {METRIC_LABEL[r.metric]}: items ({r.items.length.toLocaleString("en")}
            {r.itemsCut ? ` of ${(r.items.length + r.itemsCut).toLocaleString("en")}` : ""})
          </summary>
          <div className="space-y-1 px-2 pb-2">
            <p className="text-muted-foreground">{r.source}</p>
            <label className="flex items-center gap-1">
              <input type="checkbox" checked={onlyMissing} onChange={(e) => setOnlyMissing(e.target.checked)} data-testid="cov-only-missing" />
              Only items not fully covered
            </label>
            <ItemTable r={r} onlyMissing={onlyMissing} />
          </div>
        </details>
      ))}

      <NotMeasured />
      <History history={history} labelOf={labelOf} onPick={setShownId} activeId={activeId} />
    </div>
  );
}

function ItemTable({ r, onlyMissing }: { r: CoverageResult; onlyMissing: boolean }) {
  const LIMIT = 300;
  if (r.metric === "toggle") {
    const items = (r.items as ToggleItem[]).filter((it) => !onlyMissing || it.toggled < it.width);
    return (
      <div className="max-h-64 overflow-auto">
        <table className="w-full text-left" data-testid="cov-toggle-table">
          <thead className="sticky top-0 bg-card text-muted-foreground">
            <tr>
              <th className="py-0.5 pr-2 font-medium">Signal</th>
              <th className="py-0.5 pr-2 font-medium">Bits toggled</th>
              <th className="py-0.5 pr-2 font-medium">Rose / fell</th>
              <th className="py-0.5 font-medium">Never toggled both ways</th>
            </tr>
          </thead>
          <tbody>
            {items.slice(0, LIMIT).map((it) => (
              <tr key={it.path} className="border-t border-border" data-testid="cov-toggle-item" data-path={it.path} data-toggled={it.toggled} data-width={it.width}>
                <td className="py-0.5 pr-2 font-mono">{it.path}</td>
                <td className={cn("py-0.5 pr-2 font-mono", it.toggled === it.width ? "text-success" : "text-warning")}>
                  {it.toggled}/{it.width}
                </td>
                <td className="py-0.5 pr-2 font-mono">
                  {it.rose} / {it.fell}
                </td>
                <td className="py-0.5 font-mono text-muted-foreground">{it.missing ? `bit ${it.missing}` : ""}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {items.length > LIMIT && <p className="text-muted-foreground">First {LIMIT} of {items.length}; export for the rest.</p>}
      </div>
    );
  }
  const items = (r.items as AssertionCoverItem[]).filter((it) => !onlyMissing || it.hits === 0);
  return (
    <div className="max-h-64 overflow-auto">
      <table className="w-full text-left" data-testid="cov-assert-table">
        <thead className="sticky top-0 bg-card text-muted-foreground">
          <tr>
            <th className="py-0.5 pr-2 font-medium">Assertion</th>
            <th className="py-0.5 pr-2 font-medium">Status</th>
            <th className="py-0.5 font-medium">Times run</th>
          </tr>
        </thead>
        <tbody>
          {items.slice(0, LIMIT).map((it) => (
            <tr key={it.path} className="border-t border-border" data-testid="cov-assert-item" data-status={it.status}>
              <td className="py-0.5 pr-2 font-mono">{it.path}</td>
              <td className="py-0.5 pr-2">{ASSERTION_STATUS_TEXT[it.status]}</td>
              <td className="py-0.5 font-mono">{it.status === "unsupported" || it.status === "unobservable" ? "not counted" : it.hits}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function NotMeasured() {
  return (
    <details className="rounded-lg border border-border" data-testid="cov-unavailable">
      <summary className="cursor-pointer px-2 py-1 font-semibold">Not measured by {place.engine} ({NOT_MEASURED.length})</summary>
      <ul className="space-y-0.5 px-2 pb-2">
        {NOT_MEASURED.map((m) => (
          <li key={m.metric} data-testid="cov-unavailable-item" data-metric={m.metric}>
            <span className="font-medium">{m.label}</span> <span className="text-muted-foreground">({CATEGORY_LABEL[m.category]}): {m.reason}</span>
          </li>
        ))}
        <li className="pt-1 text-muted-foreground">These need a full SystemVerilog simulator running on a server, which Chip Lab doesn&apos;t have yet.</li>
      </ul>
    </details>
  );
}

function History({ history, labelOf, onPick, activeId }: { history: RunCoverageRow[] | null; labelOf: (id: string) => string; onPick: (id: string) => void; activeId: string }) {
  const byRun = useMemo(() => {
    const m = new Map<string, RunCoverageRow[]>();
    for (const h of history ?? []) m.set(h.run_id, [...(m.get(h.run_id) ?? []), h]);
    return Array.from(m.entries()).slice(0, 30);
  }, [history]);
  if (!byRun.length) return null;
  const cell = (rows: RunCoverageRow[], metric: string) => {
    const r = rows.find((x) => x.metric === metric);
    return r ? `${pctText(r)} (${r.covered}/${r.total})` : "–";
  };
  return (
    <div data-testid="cov-history">
      <h4 className="mb-1 font-semibold">Coverage history</h4>
      <table className="w-full text-left">
        <thead className="text-muted-foreground">
          <tr>
            <th className="py-0.5 pr-2 font-medium">Run</th>
            <th className="py-0.5 pr-2 font-medium">Toggle (code)</th>
            <th className="py-0.5 font-medium">Assertion</th>
          </tr>
        </thead>
        <tbody>
          {byRun.map(([id, rows]) => (
            <tr key={id} className={cn("border-t border-border", id === activeId && "bg-muted")} data-testid="cov-history-row" data-run={id}>
              <td className="py-0.5 pr-2">
                <button type="button" className="text-left hover:text-brand" onClick={() => onPick(id)}>
                  {labelOf(id)}
                </button>
              </td>
              <td className="py-0.5 pr-2 font-mono">{cell(rows, "toggle")}</td>
              <td className="py-0.5 font-mono">{cell(rows, "assertion")}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
