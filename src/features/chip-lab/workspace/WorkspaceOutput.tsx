"use client";

/**
 * The workspace's bottom panel: problems (errors and warnings, each linked to its file and line), compile output,
 * simulation output (stdout and stderr apart, exit code, status, test result), the waveform, and run history with
 * every stored log.
 *
 * Words matter here: "Compiled successfully" only when the compiler succeeded, and a simulation that ran to the
 * end is reported as having run, with its test result beside it; PASS comes only from the testbench's own checks.
 */
import { lazy, Suspense, useState } from "react";
import { cn } from "@/lib/utils/cn";
import type { CompileResult } from "../compiler/compiler-types";
import { explain } from "../compiler/error-explainer";
import type { SimulationResult } from "../simulation/simulation-types";
import {
  COMPILE_CLASS_TEXT,
  simulationStatusText,
  type CompileClass,
  type ProjectDiagnostic,
} from "./project-build";
import type { SupportIssue } from "./sv-support";
import type { RunCoverageRow, RunListRow } from "./run-history";
import type { CoverageResult } from "./coverage";
import type { WaveSource } from "./wave-client";
import { CoveragePanel } from "./CoveragePanel";
import { runLabel } from "./ProjectExplorer";
import { ASSERTION_STATUS_TEXT, type AssertionResult } from "./assertions";
import { parseRunReport, reportMarkdown, type RunReport } from "./run-report";
import { saveToDevice } from "../projects/DesignStorage";

const WaveExplorer = lazy(() => import("./WaveExplorer"));

export type OutputTab =
  | "problems"
  | "compile"
  | "simulation"
  | "report"
  | "waveform"
  | "coverage"
  | "history";

export interface CompileShown {
  result: CompileResult;
  cls: CompileClass;
  diags: ProjectDiagnostic[];
  compiled: string[];
  top?: string;
  at: Date;
}

export interface SimShown {
  /** Null when the run was refused before it started (unsupported constructs). */
  result: SimulationResult | null;
  runId: number;
  blocked: SupportIssue[];
  warnings: SupportIssue[];
  compiled: string[];
  top?: string;
  at: Date;
  /** Phase 2: per-assertion results and the run's structured report. */
  assertions: AssertionResult[];
  report: RunReport;
  testbench: string | null;
}

export interface WorkspaceOutputProps {
  tab: OutputTab;
  onTab: (t: OutputTab) => void;
  phaseText: string | null;
  lastStatus: { text: string; tone: "ok" | "bad" | "warn" | "info" } | null;
  problems: ProjectDiagnostic[];
  support: SupportIssue[];
  files: () => Record<string, string>;
  compile: CompileShown | null;
  sim: SimShown | null;
  /** Phase 3: the waveform open in the Waveforms tab, and which run it belongs to. */
  waveSrc: WaveSource | null;
  waveState: { key: string | null; busy: boolean; error: string | null };
  onOpenWave: (run: RunListRow) => void;
  coverage: {
    runId: string;
    at: Date;
    results: CoverageResult[];
    note: string | null;
  } | null;
  covHistory: RunCoverageRow[] | null;
  loadRunCoverage: (runId: string) => Promise<CoverageResult[]>;
  onJump: (path: string, line: number) => void;
  runs: RunListRow[] | null;
  openRun: {
    run: RunListRow;
    text: string | null | "loading";
    assertions: AssertionResult[] | null;
  } | null;
  onOpenRun: (run: RunListRow) => void;
  onDeleteRun: (run: RunListRow) => void;
  onRerun: (run: RunListRow) => void;
  /** Files' SHA-256 now, to say when a past run used different code. */
  currentSha: string | null;
  testbenches: string[];
  historyFilter: string;
  onHistoryFilter: (tb: string) => void;
  notice: string | null;
}

const pre =
  "max-h-56 overflow-auto whitespace-pre-wrap break-words rounded-md border border-border bg-muted/30 p-2 font-mono text-xs leading-relaxed";
const toneCls = {
  ok: "text-success",
  bad: "text-danger",
  warn: "text-warning",
  info: "text-muted-foreground",
} as const;
const verdictCls = {
  PASS: "bg-success/15 text-success",
  FAIL: "bg-danger/15 text-danger",
  INCOMPLETE: "bg-warning/15 text-warning",
} as const;
const sevCls = (s: string) =>
  s === "warning"
    ? "text-warning"
    : s === "info"
      ? "text-muted-foreground"
      : "text-danger";
const when = (d: Date | string) =>
  new Date(d).toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "medium",
  });

export function WorkspaceOutput(p: WorkspaceOutputProps) {
  const errors =
    p.problems.filter((d) => d.severity === "error" || d.severity === "sorry")
      .length + p.support.filter((s) => s.level === "block").length;
  const warnings =
    p.problems.filter((d) => d.severity === "warning").length +
    p.support.filter((s) => s.level === "warn").length;
  const tabs: { id: OutputTab; label: string }[] = [
    {
      id: "problems",
      label: `Problems${errors + warnings ? ` (${errors + warnings})` : ""}`,
    },
    { id: "compile", label: "Compile output" },
    { id: "simulation", label: "Simulation output" },
    { id: "report", label: "Report" },
    { id: "waveform", label: "Waveforms" },
    { id: "coverage", label: "Coverage" },
    { id: "history", label: "Run history" },
  ];

  return (
    <section
      className="rounded-xl border border-border bg-card shadow-card"
      aria-label="Output"
      data-testid="workspace-output"
    >
      <div className="flex flex-wrap items-center gap-1 border-b border-border px-2 pt-1.5">
        <div
          className="flex flex-wrap items-center gap-1"
          role="tablist"
          aria-label="Output panels"
        >
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={p.tab === t.id}
              className={cn(
                "rounded-t-md px-2.5 py-1.5 text-xs font-medium",
                p.tab === t.id
                  ? "border-b-2 border-brand text-foreground"
                  : "text-muted-foreground hover:text-foreground",
              )}
              onClick={() => p.onTab(t.id)}
              data-testid={`output-tab-${t.id}`}
            >
              {t.label}
            </button>
          ))}
        </div>
        <span
          className="ml-auto truncate px-2 pb-1 text-xs"
          role="status"
          aria-live="polite"
          data-testid="ws-status"
        >
          {p.phaseText ? (
            <span className="text-brand">{p.phaseText}</span>
          ) : p.lastStatus ? (
            <span className={toneCls[p.lastStatus.tone]}>
              {p.lastStatus.text}
            </span>
          ) : (
            <span className="text-muted-foreground">Ready</span>
          )}
        </span>
      </div>
      <div
        className={cn(
          "overflow-auto p-3 text-sm",
          p.tab === "waveform" || p.tab === "coverage"
            ? "max-h-none"
            : "max-h-[22rem]",
        )}
        role="tabpanel"
      >
        {p.notice && (
          <p
            className="mb-2 rounded-md bg-warning/10 px-2 py-1 text-xs text-warning"
            data-testid="ws-output-notice"
          >
            {p.notice}
          </p>
        )}
        {p.tab === "problems" && <Problems {...p} />}
        {p.tab === "compile" && <CompileOut c={p.compile} />}
        {p.tab === "simulation" && <SimOut s={p.sim} onJump={p.onJump} />}
        {p.tab === "waveform" && <Waves {...p} />}
        {p.tab === "coverage" && (
          <CoveragePanel
            current={p.coverage}
            history={p.covHistory}
            runs={p.runs}
            loadRunCoverage={p.loadRunCoverage}
          />
        )}
        {p.tab === "report" &&
          (p.sim ? (
            <ReportView report={p.sim.report} assertions={p.sim.assertions} />
          ) : (
            <p className="text-xs text-muted-foreground">
              Run a testbench to get its report.
            </p>
          ))}
        {p.tab === "history" && <History {...p} />}
      </div>
    </section>
  );
}

function Waves({ waveSrc, waveState, runs, onOpenWave }: WorkspaceOutputProps) {
  const stored = (runs ?? []).filter((r) => r.wave_path);
  const key = waveState.key;
  const choices = [
    ...(waveSrc && !stored.some((r) => `run:${r.id}` === waveSrc.key)
      ? [{ key: waveSrc.key, label: waveSrc.label }]
      : []),
    ...stored.map((r) => ({
      key: `run:${r.id}`,
      label: `${when(r.created_at)}${r.testbench ? ` · ${r.testbench}` : ""} · ${runLabel(r)}`,
    })),
  ];
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <label className="flex items-center gap-1">
          Waveform
          <select
            className="max-w-[22rem] rounded border border-border bg-background px-1.5 py-0.5"
            value={key ?? ""}
            onChange={(e) => {
              const r = stored.find((x) => `run:${x.id}` === e.target.value);
              if (r) onOpenWave(r);
            }}
            data-testid="ws-wave-pick"
          >
            {!key && <option value="">(none open)</option>}
            {choices.map((c) => (
              <option key={c.key} value={c.key}>
                {c.label}
              </option>
            ))}
          </select>
        </label>
        <span className="text-muted-foreground">
          {stored.length
            ? `${stored.length} stored waveform${stored.length === 1 ? "" : "s"} (the newest 20 of this design are kept)`
            : "Waveforms of your runs are stored here (the newest 20)."}
        </span>
      </div>
      {waveState.busy ? (
        <p
          className="text-xs text-muted-foreground"
          data-testid="ws-wave-loading"
        >
          Opening the waveform…
        </p>
      ) : waveState.error ? (
        <p className="text-xs text-danger" data-testid="ws-wave-error">
          {waveState.error}
        </p>
      ) : waveSrc ? (
        <Suspense
          fallback={
            <p className="text-xs text-muted-foreground">
              Loading the waveform viewer…
            </p>
          }
        >
          <WaveExplorer source={waveSrc} />
        </Suspense>
      ) : (
        <p className="text-xs text-muted-foreground" data-testid="ws-no-wave">
          No waveform yet. Add{" "}
          <code>$dumpfile(&quot;wave.vcd&quot;); $dumpvars;</code> to the
          testbench and run it. A run stopped with Stop or by the time limit has
          no waveform.
        </p>
      )}
    </div>
  );
}

function Problems({ problems, support, files, onJump }: WorkspaceOutputProps) {
  if (!problems.length && !support.length)
    return (
      <p className="text-xs text-muted-foreground">
        No problems reported by the last run.
      </p>
    );
  const all = problems;
  return (
    <ul className="space-y-1.5" data-testid="ws-problems">
      {support.map((s, i) => (
        <li
          key={`s${i}`}
          className="text-xs"
          data-testid="ws-problem"
          data-severity={s.level === "block" ? "unsupported" : "warning"}
        >
          <button
            type="button"
            className="text-left hover:underline"
            onClick={() => onJump(s.file, s.line)}
          >
            <span
              className={cn(
                "font-semibold",
                s.level === "block" ? "text-danger" : "text-warning",
              )}
            >
              {s.level === "block" ? "Not supported" : "Note"}
            </span>{" "}
            <span className="font-mono">
              {s.file}:{s.line}
            </span>{" "}
            {s.message}
          </button>
        </li>
      ))}
      {all.map((d, i) => {
        const ex = explain(d, d.path ? files()[d.path] : undefined, all);
        return (
          <li
            key={i}
            className="text-xs"
            data-testid="ws-problem"
            data-severity={d.severity}
            data-path={d.path ?? ""}
            data-line={d.line ?? ""}
          >
            <button
              type="button"
              disabled={!d.path || !d.line}
              className="text-left enabled:hover:underline"
              onClick={() => d.path && d.line && onJump(d.path, d.line)}
            >
              <span
                className={cn("font-semibold capitalize", sevCls(d.severity))}
              >
                {d.severity === "sorry" ? "unsupported" : d.severity}
              </span>{" "}
              {d.path && (
                <span className="font-mono">
                  {d.path}
                  {d.line ? `:${d.line}` : ""}
                </span>
              )}{" "}
              <span className="font-mono">{d.message}</span>
            </button>
            {ex && (
              <p className="ml-4 mt-0.5 text-muted-foreground">
                <span className="font-medium">What it means:</span> {ex.text}{" "}
                <span className="font-medium">Try:</span> {ex.fix}
              </p>
            )}
          </li>
        );
      })}
    </ul>
  );
}

function CompileOut({ c }: { c: CompileShown | null }) {
  if (!c)
    return (
      <p className="text-xs text-muted-foreground">
        Press Compile to check the whole project.
      </p>
    );
  const r = c.result;
  return (
    <div className="space-y-2" data-testid="ws-compile-output">
      <p className="text-sm">
        <span
          className={cn(
            "font-semibold",
            c.cls === "success"
              ? "text-success"
              : c.cls === "cancelled"
                ? "text-muted-foreground"
                : "text-danger",
          )}
          data-testid="ws-compile-class"
          data-class={c.cls}
        >
          {COMPILE_CLASS_TEXT[c.cls]}
        </span>
        <span className="text-xs text-muted-foreground">
          {" "}
          · top {c.top ?? "automatic"} · stage {r.stage} · exit code{" "}
          {r.exitCode ?? "–"} · {Math.round(r.durationMs)} ms · {when(c.at)}
        </span>
      </p>
      {c.cls === "success" && (
        <p className="text-xs text-muted-foreground">
          Compiling checks the code; it doesn&apos;t run it. Run the testbench
          to see what the design does.
        </p>
      )}
      {r.message && <p className="text-xs">{r.message}</p>}
      <p className="text-xs text-muted-foreground">
        Files: {c.compiled.join(", ") || "none"}
      </p>
      <h3 className="text-xs font-semibold">Compiler messages (stderr)</h3>
      <pre className={pre} data-testid="ws-compile-stderr">
        {r.stderr.trim() || "(none)"}
      </pre>
      {r.stdout.trim() && (
        <>
          <h3 className="text-xs font-semibold">stdout</h3>
          <pre className={pre}>{r.stdout}</pre>
        </>
      )}
    </div>
  );
}

function SimOut({
  s,
  onJump,
}: {
  s: SimShown | null;
  onJump: (p: string, l: number) => void;
}) {
  if (!s)
    return (
      <p className="text-xs text-muted-foreground">
        Press Run testbench to compile the project with the selected testbench
        and simulate it.
      </p>
    );
  if (!s.result)
    return (
      <div className="space-y-2" data-testid="ws-sim-output">
        <p
          className="font-semibold text-danger"
          data-testid="ws-sim-status"
          data-outcome="unsupported"
        >
          Not run: the project uses constructs the browser simulator can&apos;t
          run correctly
        </p>
        <ul className="space-y-1 text-xs">
          {s.blocked.map((b, i) => (
            <li key={i}>
              <button
                type="button"
                className="text-left hover:underline"
                onClick={() => onJump(b.file, b.line)}
              >
                <span className="font-mono">
                  {b.file}:{b.line}
                </span>{" "}
                {b.message}
              </button>
            </li>
          ))}
        </ul>
        <p className="text-xs text-muted-foreground">
          Nothing was simulated, so there is no test result. Running it anyway
          could fail or, for some constructs, give wrong answers without an
          error.
        </p>
        {s.assertions.length > 0 && <AssertionTable rows={s.assertions} />}
      </div>
    );
  const r = s.result;
  const v = r.verdict;
  const ran = r.outcome === "completed" || r.outcome === "limit";
  return (
    <div className="space-y-2" data-testid="ws-sim-output">
      <p className="flex flex-wrap items-center gap-2 text-sm">
        <span
          className={cn(
            "font-semibold",
            ran
              ? "text-foreground"
              : r.outcome === "cancelled"
                ? "text-muted-foreground"
                : "text-danger",
          )}
          data-testid="ws-sim-status"
          data-outcome={r.outcome}
        >
          {simulationStatusText(r)}
        </span>
        {ran && (
          <span
            className={cn(
              "rounded px-1.5 py-0.5 text-xs font-bold",
              verdictCls[v.verdict],
            )}
            data-testid="ws-sim-verdict"
            data-verdict={v.verdict}
          >
            {v.verdict}
          </span>
        )}
      </p>
      <p className="text-xs text-muted-foreground">
        top {s.top ?? "automatic"} · exit code{" "}
        <span data-testid="ws-sim-exit">{r.exitCode ?? "–"}</span> ·{" "}
        {Math.round(r.durationMs)} ms
        {r.simTime && r.precisionSeconds
          ? ` · reached ${formatSimTime(r.simTime, r.precisionSeconds)} of simulated time`
          : ""}{" "}
        · {when(s.at)}
      </p>
      {ran && <p className="text-xs">{v.reason}</p>}
      {r.message && <p className="text-xs">{r.message}</p>}
      {s.warnings.length > 0 && (
        <ul className="text-xs text-warning">
          {s.warnings.map((w, i) => (
            <li key={i}>
              {w.file}:{w.line} {w.message}
            </li>
          ))}
        </ul>
      )}
      {r.notes.length > 0 && (
        <ul className="space-y-0.5 text-xs">
          {r.notes.map((n, i) => (
            <li
              key={i}
              className={
                n.level === "error"
                  ? "text-danger"
                  : n.level === "warning"
                    ? "text-warning"
                    : "text-muted-foreground"
              }
            >
              <span className="font-medium">{n.title}:</span> {n.text}
            </li>
          ))}
        </ul>
      )}
      {r.outcome === "compile-failed" ? (
        <p className="text-xs">
          The project didn&apos;t compile, so nothing was simulated. See
          Problems and Compile output.
        </p>
      ) : (
        <>
          <h3 className="text-xs font-semibold">stdout</h3>
          <pre className={pre} data-testid="ws-sim-stdout">
            {(r.streams?.stdout ?? r.stdout).trimEnd() || "(empty)"}
          </pre>
          <h3 className="text-xs font-semibold">stderr</h3>
          <pre className={pre} data-testid="ws-sim-stderr">
            {(r.streams?.stderr ?? "").trimEnd() || "(empty)"}
          </pre>
          {r.stdoutCut && (
            <p className="text-xs text-warning">
              The output was cut at the Chip Lab limit.
            </p>
          )}
        </>
      )}
      {s.assertions.length > 0 && (
        <div>
          <h3 className="mb-1 text-xs font-semibold">Assertions</h3>
          <AssertionTable rows={s.assertions} />
        </div>
      )}
      {v.checks.length > 0 && (
        <ul className="space-y-0.5 text-xs" data-testid="ws-sim-checks">
          {v.checks.map((ch, i) => (
            <li
              key={i}
              className={ch.status === "pass" ? "text-success" : "text-danger"}
            >
              <span aria-hidden>{ch.status === "pass" ? "✓" : "✗"}</span>{" "}
              {ch.label}
              {ch.status !== "pass" && ch.detail && ch.detail !== ch.label
                ? ` — ${ch.detail}`
                : ""}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function formatSimTime(steps: string, precision: number): string {
  const s = Number(steps) * precision;
  if (!Number.isFinite(s)) return `${steps} steps`;
  if (s === 0) return "0 ns";
  if (s < 1e-6) return `${+(s * 1e9).toPrecision(4)} ns`;
  if (s < 1e-3) return `${+(s * 1e6).toPrecision(4)} µs`;
  return `${+(s * 1e3).toPrecision(4)} ms`;
}

const assertionCls: Record<string, string> = {
  passed: "text-success",
  failed: "text-danger",
  "not-executed": "text-warning",
  unsupported: "text-danger",
  unobservable: "text-muted-foreground",
  disabled: "text-muted-foreground",
};

export function AssertionTable({ rows }: { rows: AssertionResult[] }) {
  if (!rows.length)
    return (
      <p className="text-xs text-muted-foreground">
        No assertions found in the files this run compiled.
      </p>
    );
  return (
    <table className="w-full text-left text-xs" data-testid="ws-assertions">
      <thead className="text-muted-foreground">
        <tr>
          <th className="py-1 pr-2 font-medium">Assertion</th>
          <th className="py-1 pr-2 font-medium">Status</th>
          <th className="py-1 pr-2 font-medium">Passed</th>
          <th className="py-1 pr-2 font-medium">Failed</th>
          <th className="py-1 font-medium">Note</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((a, i) => (
          <tr
            key={i}
            className="border-t border-border align-top"
            data-testid="ws-assertion"
            data-status={a.status}
            data-line={a.line}
            data-file={a.file}
          >
            <td className="py-1 pr-2 font-mono">
              {a.label ? `${a.label} ` : ""}
              {a.file}:{a.line}
              {a.kind !== "immediate" && (
                <span className="ml-1 text-muted-foreground">({a.kind})</span>
              )}
            </td>
            <td
              className={cn("py-1 pr-2 font-semibold", assertionCls[a.status])}
            >
              {ASSERTION_STATUS_TEXT[a.status]}
            </td>
            <td className="py-1 pr-2">
              {a.status === "unsupported" || a.status === "unobservable"
                ? "–"
                : a.pass_count}
            </td>
            <td className="py-1 pr-2">
              {a.status === "unsupported" ? "–" : a.fail_count}
            </td>
            <td className="py-1 text-muted-foreground">{a.message ?? ""}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

const shaOf = (r: RunListRow) => {
  const v = (r.summary as Record<string, unknown> | null)?.projectSha;
  return typeof v === "string" ? v : null;
};

const fileSafe = (s: string) =>
  s.replace(/[^A-Za-z0-9_-]+/g, "_").slice(0, 60) || "run";

export function ReportView({
  report,
  assertions,
}: {
  report: RunReport;
  assertions: AssertionResult[];
}) {
  const t = report.totals;
  const dl = (kind: "json" | "md") => {
    const base = `${fileSafe(report.project)}-${fileSafe(report.testbench ?? "run")}-${report.at.slice(0, 19).replace(/[:T]/g, "-")}`;
    if (kind === "json")
      saveToDevice(
        `${base}.json`,
        JSON.stringify({ ...report, assertions }, null, 2),
        "application/json",
      );
    else
      saveToDevice(
        `${base}.md`,
        reportMarkdown(report, assertions),
        "text/markdown",
      );
  };
  const row = (k: string, v: React.ReactNode, testId?: string) => (
    <>
      <dt className="text-muted-foreground">{k}</dt>
      <dd data-testid={testId}>{v ?? "–"}</dd>
    </>
  );
  return (
    <div className="space-y-3" data-testid="ws-report">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-sm font-semibold">Run report</h3>
        {report.verdict && (
          <span
            className={cn(
              "rounded px-1.5 py-0.5 text-xs font-bold",
              verdictCls[report.verdict],
            )}
            data-testid="ws-report-verdict"
          >
            {report.verdict}
          </span>
        )}
        <span className="ml-auto flex gap-1">
          <button
            type="button"
            className="rounded border border-border px-2 py-0.5 text-xs hover:bg-muted"
            onClick={() => dl("md")}
            data-testid="ws-report-md"
          >
            Export Markdown
          </button>
          <button
            type="button"
            className="rounded border border-border px-2 py-0.5 text-xs hover:bg-muted"
            onClick={() => dl("json")}
            data-testid="ws-report-json"
          >
            Export JSON
          </button>
        </span>
      </div>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-0.5 text-xs sm:grid-cols-[auto_1fr_auto_1fr]">
        {row("Project", report.project)}
        {row("Design top", report.designTop)}
        {row("Testbench", report.testbench, "ws-report-testbench")}
        {row("Testbench top", report.testbenchTop)}
        {row(
          "Run id",
          report.runId ? (
            <span className="font-mono">{report.runId.slice(0, 8)}</span>
          ) : null,
        )}
        {row("Date", new Date(report.at).toLocaleString())}
        {row("Simulator", `${report.engine} (${report.engineVersion})`)}
        {row(
          "Compile status",
          report.compileStatus
            ? COMPILE_CLASS_TEXT[report.compileStatus]
            : "not compiled",
        )}
        {row("Simulation status", report.statusText, "ws-report-status")}
        {row("Exit code", report.exitCode)}
        {row("Runtime", `${report.durationMs} ms`)}
        {row("Simulated time", report.simulatedTime)}
      </dl>
      <p className="text-xs">{report.verdictReason}</p>
      <div>
        <h4 className="mb-1 text-xs font-semibold">
          Totals, by where they come from
        </h4>
        <ul className="space-y-0.5 text-xs" data-testid="ws-report-totals">
          <li>
            Self-check lines (PASS:/FAIL:):{" "}
            {t.selfCheck
              ? `${t.selfCheck.passed} passed, ${t.selfCheck.failed} failed`
              : "none printed"}
          </li>
          <li>
            @expect checks:{" "}
            {t.expect
              ? `${t.expect.passed} passed, ${t.expect.failed} failed, ${t.expect.notEvaluated} not evaluated`
              : "none"}
          </li>
          <li data-testid="ws-report-assert-totals">
            Assertions:{" "}
            {t.assertions
              ? `${t.assertions.total} found · ${t.assertions.passed} passed · ${t.assertions.failed} failed · ${t.assertions.notExecuted} not executed · ${t.assertions.unsupported} not supported · ${t.assertions.unobservable} not countable · ${t.assertions.disabled} disabled`
              : "none found"}
          </li>
        </ul>
      </div>
      <AssertionTable rows={assertions} />
      {report.errors.length > 0 && (
        <div>
          <h4 className="mb-1 text-xs font-semibold">Errors</h4>
          <ul className="space-y-0.5 font-mono text-xs text-danger">
            {report.errors.map((e, i) => (
              <li key={i}>{e}</li>
            ))}
          </ul>
        </div>
      )}
      <p className="text-[11px] text-muted-foreground">
        Assertion counts come from counters added to the copy of the code that
        is simulated (your files are unchanged). Concurrent and deferred
        assertions can&apos;t run on the browser engine and are listed as not
        supported, never as passed. Disabling assertions ($assertoff) isn&apos;t
        available on this engine.
      </p>
    </div>
  );
}

function Compare({ a, b }: { a: RunListRow; b: RunListRow }) {
  const ra = parseRunReport(
    (a.summary as Record<string, unknown> | null)?.report,
  );
  const rb = parseRunReport(
    (b.summary as Record<string, unknown> | null)?.report,
  );
  const line = (k: string, x: React.ReactNode, y: React.ReactNode) => (
    <tr className="border-t border-border">
      <td className="py-0.5 pr-2 text-muted-foreground">{k}</td>
      <td
        className={cn(
          "py-0.5 pr-2",
          String(x) !== String(y) && "font-semibold",
        )}
      >
        {x ?? "–"}
      </td>
      <td className={cn("py-0.5", String(x) !== String(y) && "font-semibold")}>
        {y ?? "–"}
      </td>
    </tr>
  );
  const at = (r: RunReport | null) => r?.totals.assertions;
  return (
    <table className="w-full text-left text-xs" data-testid="ws-compare">
      <thead>
        <tr className="text-muted-foreground">
          <th className="py-0.5 pr-2 font-medium" />
          <th className="py-0.5 pr-2 font-medium">{when(a.created_at)}</th>
          <th className="py-0.5 font-medium">{when(b.created_at)}</th>
        </tr>
      </thead>
      <tbody>
        {line("Testbench", a.testbench, b.testbench)}
        {line("Status", runLabel(a), runLabel(b))}
        {line("Test result", a.verdict, b.verdict)}
        {line("Exit code", a.exit_code, b.exit_code)}
        {line("Runtime", `${a.duration_ms} ms`, `${b.duration_ms} ms`)}
        {line("Errors", a.errors, b.errors)}
        {line(
          "Self-check passed / failed",
          ra?.totals.selfCheck
            ? `${ra.totals.selfCheck.passed} / ${ra.totals.selfCheck.failed}`
            : null,
          rb?.totals.selfCheck
            ? `${rb.totals.selfCheck.passed} / ${rb.totals.selfCheck.failed}`
            : null,
        )}
        {line(
          "Assertions passed / failed",
          at(ra) ? `${at(ra)!.passed} / ${at(ra)!.failed}` : null,
          at(rb) ? `${at(rb)!.passed} / ${at(rb)!.failed}` : null,
        )}
        {line(
          "Code",
          a.files_sha256?.slice(0, 10),
          b.files_sha256?.slice(0, 10),
        )}
        {line("Source commit", gitLabel(a), gitLabel(b))}
      </tbody>
    </table>
  );
}

/** "main @ 1a2b3c4 (+ uncommitted changes)": the source revision a run used. */
function gitLabel(
  r: Pick<RunListRow, "git_branch" | "git_commit" | "git_dirty">,
): string | null {
  if (!r.git_commit) return null;
  return `${r.git_branch ?? "?"} @ ${r.git_commit.slice(0, 7)}${r.git_dirty ? " + uncommitted changes" : ""}`;
}

function History({
  runs,
  openRun,
  onOpenRun,
  onDeleteRun,
  onRerun,
  onOpenWave,
  currentSha,
  testbenches,
  historyFilter,
  onHistoryFilter,
}: WorkspaceOutputProps) {
  const [picked, setPicked] = useState<string[]>([]);
  if (runs === null)
    return (
      <p className="text-xs text-muted-foreground">Loading run history…</p>
    );
  if (!runs.length)
    return (
      <p className="text-xs text-muted-foreground">
        No runs yet. Each compile and simulation is kept here with its full log
        (the latest 100 per design).
      </p>
    );
  const shown =
    historyFilter === ""
      ? runs
      : historyFilter === "compile"
        ? runs.filter((r) => r.kind === "compile")
        : runs.filter((r) => r.testbench === historyFilter);
  const pair = picked
    .map((id) => runs.find((r) => r.id === id))
    .filter((r): r is RunListRow => !!r);
  const toggle = (id: string) =>
    setPicked((p) =>
      p.includes(id) ? p.filter((x) => x !== id) : [...p.slice(-1), id],
    );
  const report = openRun
    ? parseRunReport(
        (openRun.run.summary as Record<string, unknown> | null)?.report,
      )
    : null;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <label className="flex items-center gap-1">
          Show
          <select
            className="rounded border border-border bg-background px-1.5 py-0.5"
            value={historyFilter}
            onChange={(e) => onHistoryFilter(e.target.value)}
            data-testid="ws-history-filter"
          >
            <option value="">all runs</option>
            <option value="compile">compiles</option>
            {testbenches.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
        </label>
        <span className="text-muted-foreground">
          Tick two runs to compare them.
        </span>
      </div>
      {pair.length === 2 && <Compare a={pair[0]} b={pair[1]} />}
      <div className="grid gap-3 md:grid-cols-[minmax(0,20rem)_minmax(0,1fr)]">
        <ul
          className="max-h-80 space-y-0.5 overflow-auto"
          data-testid="ws-history"
        >
          {shown.map((r) => (
            <li
              key={r.id}
              className={cn(
                "flex items-start gap-1.5 rounded px-1 py-1 text-xs hover:bg-muted/60",
                openRun?.run.id === r.id && "bg-muted",
              )}
            >
              <input
                type="checkbox"
                className="mt-0.5"
                aria-label="Compare"
                checked={picked.includes(r.id)}
                onChange={() => toggle(r.id)}
                data-testid="ws-history-compare"
              />
              <button
                type="button"
                className="min-w-0 flex-1 text-left"
                onClick={() => onOpenRun(r)}
                data-testid="ws-history-row"
                data-kind={r.kind}
                data-status={r.status}
                data-verdict={r.verdict ?? ""}
                data-testbench={r.testbench ?? ""}
              >
                <span className="font-medium">
                  {r.kind === "compile" ? "Compile" : "Simulation"}
                </span>{" "}
                · {runLabel(r)}
                {r.testbench && (
                  <span className="text-muted-foreground">
                    {" "}
                    · {r.testbench}
                  </span>
                )}
                <span className="block text-muted-foreground">
                  {when(r.created_at)} · {r.duration_ms} ms
                  {r.errors
                    ? ` · ${r.errors} error${r.errors === 1 ? "" : "s"}`
                    : ""}
                  {r.warnings
                    ? ` · ${r.warnings} warning${r.warnings === 1 ? "" : "s"}`
                    : ""}
                  {currentSha && shaOf(r) && shaOf(r) !== currentSha
                    ? " · older code"
                    : ""}
                </span>
                {r.git_commit && (
                  <span
                    className="block font-mono text-[10px] text-muted-foreground"
                    data-testid="ws-history-git"
                    data-commit={r.git_commit}
                    data-dirty={r.git_dirty ? "true" : "false"}
                  >
                    {gitLabel(r)}
                  </span>
                )}
              </button>
            </li>
          ))}
        </ul>
        <div>
          {openRun ? (
            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="font-medium">
                  {openRun.run.kind === "compile" ? "Compile" : "Simulation"} ·{" "}
                  {when(openRun.run.created_at)}
                </span>
                <span className="ml-auto flex gap-1">
                  {openRun.run.wave_path && (
                    <button
                      type="button"
                      className="rounded border border-border px-2 py-0.5 hover:bg-muted"
                      onClick={() => onOpenWave(openRun.run)}
                      data-testid="ws-history-wave"
                    >
                      Open waveform
                    </button>
                  )}
                  <button
                    type="button"
                    className="rounded border border-border px-2 py-0.5 hover:bg-muted"
                    onClick={() => onRerun(openRun.run)}
                    data-testid="ws-history-rerun"
                    title="Run again with the settings this run used, on the code as it is now"
                  >
                    Rerun
                  </button>
                  <button
                    type="button"
                    className="rounded px-2 py-0.5 text-danger hover:bg-danger/10"
                    onClick={() => onDeleteRun(openRun.run)}
                    data-testid="ws-history-delete"
                  >
                    Delete run
                  </button>
                </span>
              </div>
              {report && (
                <ReportView
                  report={report}
                  assertions={openRun.assertions ?? []}
                />
              )}
              <h4 className="text-xs font-semibold">Log</h4>
              <pre className={cn(pre, "max-h-72")} data-testid="ws-history-log">
                {openRun.text === "loading"
                  ? "Loading the log…"
                  : (openRun.text ?? "This run's log isn't available.")}
              </pre>
            </div>
          ) : (
            <p className="text-xs text-muted-foreground">
              Choose a run to read its report and log.
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
