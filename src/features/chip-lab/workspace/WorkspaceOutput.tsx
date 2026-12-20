"use client";

/**
 * The workspace's bottom panel: problems (errors and warnings, each linked to its file and line), compile output,
 * simulation output (stdout and stderr apart, exit code, status, test result), the waveform, and run history with
 * every stored log.
 *
 * Words matter here: "Compiled successfully" only when the compiler succeeded, and a simulation that ran to the
 * end is reported as having run, with its test result beside it; PASS comes only from the testbench's own checks.
 */
import { lazy, Suspense } from "react";
import { cn } from "@/lib/utils/cn";
import type { CompileResult } from "../compiler/compiler-types";
import { explain } from "../compiler/error-explainer";
import type { SimulationResult, WaveData } from "../simulation/simulation-types";
import { COMPILE_CLASS_TEXT, simulationStatusText, type CompileClass, type ProjectDiagnostic } from "./project-build";
import type { SupportIssue } from "./sv-support";
import type { RunListRow } from "./run-history";
import { runLabel } from "./ProjectExplorer";

const WaveformViewer = lazy(() => import("../simulation/WaveformViewer"));

export type OutputTab = "problems" | "compile" | "simulation" | "waveform" | "history";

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
  wave: WaveData | null;
  onJump: (path: string, line: number) => void;
  runs: RunListRow[] | null;
  openRun: { run: RunListRow; text: string | null | "loading" } | null;
  onOpenRun: (run: RunListRow) => void;
  onDeleteRun: (run: RunListRow) => void;
  notice: string | null;
}

const pre = "max-h-56 overflow-auto whitespace-pre-wrap break-words rounded-md border border-border bg-muted/30 p-2 font-mono text-xs leading-relaxed";
const toneCls = { ok: "text-success", bad: "text-danger", warn: "text-warning", info: "text-muted-foreground" } as const;
const verdictCls = { PASS: "bg-success/15 text-success", FAIL: "bg-danger/15 text-danger", INCOMPLETE: "bg-warning/15 text-warning" } as const;
const sevCls = (s: string) => (s === "warning" ? "text-warning" : s === "info" ? "text-muted-foreground" : "text-danger");
const when = (d: Date | string) => new Date(d).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "medium" });

export function WorkspaceOutput(p: WorkspaceOutputProps) {
  const errors = p.problems.filter((d) => d.severity === "error" || d.severity === "sorry").length + p.support.filter((s) => s.level === "block").length;
  const warnings = p.problems.filter((d) => d.severity === "warning").length + p.support.filter((s) => s.level === "warn").length;
  const tabs: { id: OutputTab; label: string }[] = [
    { id: "problems", label: `Problems${errors + warnings ? ` (${errors + warnings})` : ""}` },
    { id: "compile", label: "Compile output" },
    { id: "simulation", label: "Simulation output" },
    { id: "waveform", label: "Waveform" },
    { id: "history", label: "Run history" },
  ];

  return (
    <section className="rounded-xl border border-border bg-card shadow-card" aria-label="Output" data-testid="workspace-output">
      <div className="flex flex-wrap items-center gap-1 border-b border-border px-2 pt-1.5" role="tablist" aria-label="Output panels">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={p.tab === t.id}
            className={cn("rounded-t-md px-2.5 py-1.5 text-xs font-medium", p.tab === t.id ? "border-b-2 border-brand text-foreground" : "text-muted-foreground hover:text-foreground")}
            onClick={() => p.onTab(t.id)}
            data-testid={`output-tab-${t.id}`}
          >
            {t.label}
          </button>
        ))}
        <span className="ml-auto truncate px-2 pb-1 text-xs" role="status" aria-live="polite" data-testid="ws-status">
          {p.phaseText ? <span className="text-brand">{p.phaseText}</span> : p.lastStatus ? <span className={toneCls[p.lastStatus.tone]}>{p.lastStatus.text}</span> : <span className="text-muted-foreground">Ready</span>}
        </span>
      </div>
      <div className="max-h-[22rem] overflow-auto p-3 text-sm" role="tabpanel">
        {p.notice && <p className="mb-2 rounded-md bg-warning/10 px-2 py-1 text-xs text-warning" data-testid="ws-output-notice">{p.notice}</p>}
        {p.tab === "problems" && <Problems {...p} />}
        {p.tab === "compile" && <CompileOut c={p.compile} />}
        {p.tab === "simulation" && <SimOut s={p.sim} onJump={p.onJump} />}
        {p.tab === "waveform" &&
          (p.wave && p.sim ? (
            <Suspense fallback={<p className="text-xs text-muted-foreground">Loading the waveform viewer…</p>}>
              <WaveformViewer wave={p.wave} runId={p.sim.runId} />
            </Suspense>
          ) : (
            <p className="text-xs text-muted-foreground" data-testid="ws-no-wave">
              No waveform yet. Add <code>$dumpfile(&quot;wave.vcd&quot;); $dumpvars;</code> to the testbench and run it.
            </p>
          ))}
        {p.tab === "history" && <History {...p} />}
      </div>
    </section>
  );
}

function Problems({ problems, support, files, onJump }: WorkspaceOutputProps) {
  if (!problems.length && !support.length) return <p className="text-xs text-muted-foreground">No problems reported by the last run.</p>;
  const all = problems;
  return (
    <ul className="space-y-1.5" data-testid="ws-problems">
      {support.map((s, i) => (
        <li key={`s${i}`} className="text-xs" data-testid="ws-problem" data-severity={s.level === "block" ? "unsupported" : "warning"}>
          <button type="button" className="text-left hover:underline" onClick={() => onJump(s.file, s.line)}>
            <span className={cn("font-semibold", s.level === "block" ? "text-danger" : "text-warning")}>{s.level === "block" ? "Not supported" : "Note"}</span>{" "}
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
          <li key={i} className="text-xs" data-testid="ws-problem" data-severity={d.severity} data-path={d.path ?? ""} data-line={d.line ?? ""}>
            <button type="button" disabled={!d.path || !d.line} className="text-left enabled:hover:underline" onClick={() => d.path && d.line && onJump(d.path, d.line)}>
              <span className={cn("font-semibold capitalize", sevCls(d.severity))}>{d.severity === "sorry" ? "unsupported" : d.severity}</span>{" "}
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
                <span className="font-medium">What it means:</span> {ex.text} <span className="font-medium">Try:</span> {ex.fix}
              </p>
            )}
          </li>
        );
      })}
    </ul>
  );
}

function CompileOut({ c }: { c: CompileShown | null }) {
  if (!c) return <p className="text-xs text-muted-foreground">Press Compile to check the whole project.</p>;
  const r = c.result;
  return (
    <div className="space-y-2" data-testid="ws-compile-output">
      <p className="text-sm">
        <span className={cn("font-semibold", c.cls === "success" ? "text-success" : c.cls === "cancelled" ? "text-muted-foreground" : "text-danger")} data-testid="ws-compile-class" data-class={c.cls}>
          {COMPILE_CLASS_TEXT[c.cls]}
        </span>
        <span className="text-xs text-muted-foreground">
          {" "}
          · top {c.top ?? "automatic"} · stage {r.stage} · exit code {r.exitCode ?? "–"} · {Math.round(r.durationMs)} ms · {when(c.at)}
        </span>
      </p>
      {c.cls === "success" && <p className="text-xs text-muted-foreground">Compiling checks the code; it doesn&apos;t run it. Run the testbench to see what the design does.</p>}
      {r.message && <p className="text-xs">{r.message}</p>}
      <p className="text-xs text-muted-foreground">Files: {c.compiled.join(", ") || "none"}</p>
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

function SimOut({ s, onJump }: { s: SimShown | null; onJump: (p: string, l: number) => void }) {
  if (!s) return <p className="text-xs text-muted-foreground">Press Run testbench to compile the project with the selected testbench and simulate it.</p>;
  if (!s.result)
    return (
      <div className="space-y-2" data-testid="ws-sim-output">
        <p className="font-semibold text-danger" data-testid="ws-sim-status" data-outcome="unsupported">
          Not run: the project uses constructs the browser simulator can&apos;t run correctly
        </p>
        <ul className="space-y-1 text-xs">
          {s.blocked.map((b, i) => (
            <li key={i}>
              <button type="button" className="text-left hover:underline" onClick={() => onJump(b.file, b.line)}>
                <span className="font-mono">
                  {b.file}:{b.line}
                </span>{" "}
                {b.message}
              </button>
            </li>
          ))}
        </ul>
        <p className="text-xs text-muted-foreground">Nothing was simulated, so there is no test result. Running it anyway could fail or, for some constructs, give wrong answers without an error.</p>
      </div>
    );
  const r = s.result;
  const v = r.verdict;
  const ran = r.outcome === "completed" || r.outcome === "limit";
  return (
    <div className="space-y-2" data-testid="ws-sim-output">
      <p className="flex flex-wrap items-center gap-2 text-sm">
        <span className={cn("font-semibold", ran ? "text-foreground" : r.outcome === "cancelled" ? "text-muted-foreground" : "text-danger")} data-testid="ws-sim-status" data-outcome={r.outcome}>
          {simulationStatusText(r)}
        </span>
        {ran && (
          <span className={cn("rounded px-1.5 py-0.5 text-xs font-bold", verdictCls[v.verdict])} data-testid="ws-sim-verdict" data-verdict={v.verdict}>
            {v.verdict}
          </span>
        )}
      </p>
      <p className="text-xs text-muted-foreground">
        top {s.top ?? "automatic"} · exit code <span data-testid="ws-sim-exit">{r.exitCode ?? "–"}</span> · {Math.round(r.durationMs)} ms
        {r.simTime && r.precisionSeconds ? ` · reached ${formatSimTime(r.simTime, r.precisionSeconds)} of simulated time` : ""} · {when(s.at)}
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
            <li key={i} className={n.level === "error" ? "text-danger" : n.level === "warning" ? "text-warning" : "text-muted-foreground"}>
              <span className="font-medium">{n.title}:</span> {n.text}
            </li>
          ))}
        </ul>
      )}
      {r.outcome === "compile-failed" ? (
        <p className="text-xs">The project didn&apos;t compile, so nothing was simulated. See Problems and Compile output.</p>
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
          {r.stdoutCut && <p className="text-xs text-warning">The output was cut at the Chip Lab limit.</p>}
        </>
      )}
      {v.checks.length > 0 && (
        <ul className="space-y-0.5 text-xs" data-testid="ws-sim-checks">
          {v.checks.map((ch, i) => (
            <li key={i} className={ch.status === "pass" ? "text-success" : "text-danger"}>
              <span aria-hidden>{ch.status === "pass" ? "✓" : "✗"}</span> {ch.label}
              {ch.status !== "pass" && ch.detail && ch.detail !== ch.label ? ` — ${ch.detail}` : ""}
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

function History({ runs, openRun, onOpenRun, onDeleteRun }: WorkspaceOutputProps) {
  if (runs === null) return <p className="text-xs text-muted-foreground">Loading run history…</p>;
  if (!runs.length) return <p className="text-xs text-muted-foreground">No runs yet. Each compile and simulation is kept here with its full log (the latest 100 per design).</p>;
  return (
    <div className="grid gap-3 md:grid-cols-[minmax(0,18rem)_minmax(0,1fr)]">
      <ul className="max-h-72 space-y-0.5 overflow-auto" data-testid="ws-history">
        {runs.map((r) => (
          <li key={r.id}>
            <button
              type="button"
              className={cn("w-full rounded px-2 py-1 text-left text-xs hover:bg-muted/60", openRun?.run.id === r.id && "bg-muted")}
              onClick={() => onOpenRun(r)}
              data-testid="ws-history-row"
              data-kind={r.kind}
              data-status={r.status}
            >
              <span className="font-medium">{r.kind === "compile" ? "Compile" : "Simulation"}</span> · {runLabel(r)}
              <span className="block text-muted-foreground">
                {when(r.created_at)} · {r.duration_ms} ms{r.errors ? ` · ${r.errors} error${r.errors === 1 ? "" : "s"}` : ""}
                {r.warnings ? ` · ${r.warnings} warning${r.warnings === 1 ? "" : "s"}` : ""}
              </span>
            </button>
          </li>
        ))}
      </ul>
      <div>
        {openRun ? (
          <div className="space-y-1.5">
            <div className="flex items-center gap-2 text-xs">
              <span className="font-medium">
                {openRun.run.kind === "compile" ? "Compile" : "Simulation"} log · {when(openRun.run.created_at)}
              </span>
              <button type="button" className="ml-auto rounded px-1.5 py-0.5 text-danger hover:bg-danger/10" onClick={() => onDeleteRun(openRun.run)} data-testid="ws-history-delete">
                Delete run
              </button>
            </div>
            <pre className={cn(pre, "max-h-72")} data-testid="ws-history-log">
              {openRun.text === "loading" ? "Loading the log…" : openRun.text ?? "This run's log isn't available."}
            </pre>
          </div>
        ) : (
          <p className="text-xs text-muted-foreground">Choose a run to read its log.</p>
        )}
      </div>
    </div>
  );
}
