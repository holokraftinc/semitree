/**
 * Coverage for Chip Lab runs (Phase 3), limited to what the browser simulation engine really measures.
 *
 * Three categories, never added together:
 *   - Code coverage: only TOGGLE coverage, measured from the run's waveform (each bit of each dumped signal seen going
 *     0→1 and 1→0). Signals the testbench didn't dump aren't in it, so the number says "of the dumped signals".
 *     Line, branch, expression and FSM coverage need instrumentation this engine doesn't have: not measured.
 *   - Functional coverage: covergroups and cover properties can't run on this engine (they are refused before a run),
 *     so there is no functional coverage number at all.
 *   - Assertion coverage: of the immediate assertions the engine can count, how many were exercised at least once
 *     (passed or failed). Assertions it can't run or count are listed apart, not counted as covered or uncovered.
 */
import { place } from "@/features/chip-lab/platform/words";
import type { WaveData } from "../simulation/simulation-types";
import { BIT_0, BIT_1 } from "../simulation/simulation-types";
import type { AssertionResult } from "./assertions";

export type CoverageCategory = "code" | "functional" | "assertion";
export type CoverageMetric = "toggle" | "line" | "branch" | "expression" | "fsm" | "covergroup" | "cover-property" | "assertion";

export interface ToggleItem {
  /** Hierarchical signal path (the first name, when several names share one net). */
  path: string;
  width: number;
  /** Bits seen rising 0→1, falling 1→0, and both. */
  rose: number;
  fell: number;
  toggled: number;
  /** Bits that never toggled both ways, most significant first, e.g. "7,6,0" (cut at 64 bits). */
  missing: string;
}

export interface AssertionCoverItem {
  /** file:line, with the label if it has one. */
  path: string;
  status: AssertionResult["status"];
  hits: number;
}

export interface CoverageResult {
  category: CoverageCategory;
  metric: CoverageMetric;
  covered: number;
  total: number;
  /** How it was measured, shown with the number. */
  source: string;
  items: (ToggleItem | AssertionCoverItem)[];
  /** Items left out of `items` (the list is capped). */
  itemsCut?: number;
}

/** Metrics this engine can't measure, with the reason shown in the Coverage tab. */
export const NOT_MEASURED: { category: CoverageCategory; metric: CoverageMetric; label: string; reason: string }[] = [
  { category: "code", metric: "line", label: "Line (statement) coverage", reason: `Needs a simulator that instruments each statement. ${place.engineStart} doesn't.` },
  { category: "code", metric: "branch", label: "Branch coverage", reason: `Needs branch instrumentation, which ${place.engine} doesn't have.` },
  { category: "code", metric: "expression", label: "Expression / condition coverage", reason: `Needs expression instrumentation, which ${place.engine} doesn't have.` },
  { category: "code", metric: "fsm", label: "FSM coverage", reason: `Needs state-machine extraction and state/transition counting, which ${place.engine} doesn't have.` },
  { category: "functional", metric: "covergroup", label: "Covergroups (functional coverage)", reason: `${place.engineStart} can't run covergroup, coverpoint or bins. A design using them is refused before the run.` },
  { category: "functional", metric: "cover-property", label: "Cover properties", reason: `Concurrent cover property statements can't run on ${place.engine}.` },
];

export const METRIC_LABEL: Record<CoverageMetric, string> = {
  toggle: "Toggle coverage",
  line: "Line coverage",
  branch: "Branch coverage",
  expression: "Expression coverage",
  fsm: "FSM coverage",
  covergroup: "Covergroups",
  "cover-property": "Cover properties",
  assertion: "Assertion coverage",
};

export const CATEGORY_LABEL: Record<CoverageCategory, string> = {
  code: "Code coverage",
  functional: "Functional coverage",
  assertion: "Assertion coverage",
};

export const MAX_COVERAGE_ITEMS = 2000;

/** Kinds of VCD variable that aren't signals that can toggle. */
const NOT_TOGGLING = new Set(["parameter", "event", "real", "realtime", "string"]);

export interface ToggleOptions {
  /** Skip signals whose scope starts with one of these (none by default). */
  skipScopes?: string[];
}

/** Toggle coverage of every dumped signal in a waveform. Runs in a worker for big waveforms. */
export function toggleCoverage(wave: WaveData, opts: ToggleOptions = {}): CoverageResult | null {
  const seenTrack = new Set<number>();
  const items: ToggleItem[] = [];
  let covered = 0;
  let total = 0;
  for (const sig of wave.signals) {
    if (seenTrack.has(sig.track)) continue;
    if (NOT_TOGGLING.has(sig.kind)) continue;
    if (sig.name.startsWith("__sta_")) continue; // Chip Lab's assertion counters, not the learner's signals
    if (opts.skipScopes?.some((s) => sig.scope === s || sig.scope.startsWith(`${s}.`))) continue;
    const tr = wave.tracks[sig.track];
    if (!tr || tr.reals) continue;
    seenTrack.add(sig.track);
    const w = tr.width;
    const prev = new Uint8Array(w).fill(255);
    const rose = new Uint8Array(w);
    const fell = new Uint8Array(w);
    const n = tr.times.length;
    for (let i = 0; i < n; i++) {
      const base = i * w;
      for (let b = 0; b < w; b++) {
        const v = tr.values[base + b];
        const p = prev[b];
        if (p === BIT_0 && v === BIT_1) rose[b] = 1;
        else if (p === BIT_1 && v === BIT_0) fell[b] = 1;
        prev[b] = v;
      }
    }
    let r = 0;
    let f = 0;
    let t = 0;
    const missing: number[] = [];
    for (let b = 0; b < w; b++) {
      r += rose[b];
      f += fell[b];
      if (rose[b] && fell[b]) t++;
      else if (missing.length < 64) missing.push(w - 1 - b);
    }
    covered += t;
    total += w;
    items.push({ path: sig.path, width: w, rose: r, fell: f, toggled: t, missing: missing.join(",") });
  }
  if (!total) return null;
  // Least covered first, so a cut list keeps what needs attention.
  items.sort((a, b) => a.toggled / a.width - b.toggled / b.width || a.path.localeCompare(b.path));
  const cut = Math.max(0, items.length - MAX_COVERAGE_ITEMS);
  return {
    category: "code",
    metric: "toggle",
    covered,
    total,
    source: `From this run's waveform: each bit of the ${items.length.toLocaleString("en")} dumped signal${items.length === 1 ? "" : "s"} seen going 0→1 and 1→0. Signals not dumped by $dumpvars aren't included.${wave.truncated ? " The waveform was cut short, so later toggles are missing." : ""}`,
    items: items.slice(0, MAX_COVERAGE_ITEMS),
    ...(cut ? { itemsCut: cut } : {}),
  };
}

const COUNTABLE: AssertionResult["status"][] = ["passed", "failed", "not-executed"];

/** Assertion coverage: countable immediate assertions exercised at least once. Null when there are none. */
export function assertionCoverage(assertions: AssertionResult[]): CoverageResult | null {
  const countable = assertions.filter((a) => COUNTABLE.includes(a.status));
  if (!countable.length) return null;
  const others = assertions.length - countable.length;
  const items: AssertionCoverItem[] = assertions.slice(0, MAX_COVERAGE_ITEMS).map((a) => ({
    path: `${a.label ? `${a.label} ` : ""}${a.file}:${a.line}`,
    status: a.status,
    hits: a.pass_count + a.fail_count,
  }));
  return {
    category: "assertion",
    metric: "assertion",
    covered: countable.filter((a) => a.pass_count + a.fail_count > 0).length,
    total: countable.length,
    source: `Immediate assertions counted by the engine that ran at least once (passed or failed).${others ? ` ${others} assertion${others === 1 ? "" : "s"} the engine can't run or count ${others === 1 ? "is" : "are"} listed but not included.` : ""}`,
    items,
  };
}

export const pct = (c: Pick<CoverageResult, "covered" | "total">) => (c.total ? (100 * c.covered) / c.total : 0);
export const pctText = (c: Pick<CoverageResult, "covered" | "total">) => `${pct(c).toFixed(1)}%`;

/** Rows for CSV export: one line per item, category and metric on every line. Never a combined total. */
export function coverageCsv(results: CoverageResult[]): string {
  const q = (s: unknown) => {
    const t = String(s ?? "");
    return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
  };
  const lines = ["category,metric,item,covered,total,detail"];
  for (const r of results) {
    lines.push([r.category, r.metric, "(summary)", r.covered, r.total, r.source].map(q).join(","));
    for (const it of r.items) {
      if ("width" in it) lines.push([r.category, r.metric, it.path, it.toggled, it.width, `rose ${it.rose}, fell ${it.fell}${it.missing ? `, not toggled: bits ${it.missing}` : ""}`].map(q).join(","));
      else lines.push([r.category, r.metric, it.path, it.hits > 0 ? 1 : 0, COUNTABLE.includes(it.status) ? 1 : 0, `${it.status}, ran ${it.hits} time(s)`].map(q).join(","));
    }
  }
  return `${lines.join("\n")}\n`;
}

/** Reads coverage rows stored with a run (chip_lab_run_coverage) back into results. */
export function coverageFromRows(rows: { category: string; metric: string; covered: number; total: number; source: string; items: unknown }[]): CoverageResult[] {
  return rows.map((r) => ({
    category: r.category as CoverageCategory,
    metric: r.metric as CoverageMetric,
    covered: r.covered,
    total: r.total,
    source: r.source,
    items: Array.isArray(r.items) ? (r.items as CoverageResult["items"]) : [],
  }));
}

export interface CoverageDiff {
  metric: CoverageMetric;
  before: CoverageResult | null;
  after: CoverageResult | null;
  /** Items covered now that weren't before, and the reverse. */
  gained: string[];
  lost: string[];
}

const itemCovered = (it: ToggleItem | AssertionCoverItem) => ("width" in it ? it.toggled === it.width : it.hits > 0);

/** Compares two runs' coverage metric by metric (never across metrics). */
export function compareCoverage(before: CoverageResult[], after: CoverageResult[]): CoverageDiff[] {
  const metrics = Array.from(new Set([...before, ...after].map((r) => r.metric)));
  return metrics.map((m) => {
    const b = before.find((r) => r.metric === m) ?? null;
    const a = after.find((r) => r.metric === m) ?? null;
    const bmap = new Map((b?.items ?? []).map((it) => [it.path, itemCovered(it)]));
    const amap = new Map((a?.items ?? []).map((it) => [it.path, itemCovered(it)]));
    const gained = [...amap].filter(([p, c]) => c && bmap.get(p) === false).map(([p]) => p);
    const lost = [...bmap].filter(([p, c]) => c && amap.get(p) === false).map(([p]) => p);
    return { metric: m, before: b, after: a, gained, lost };
  });
}
