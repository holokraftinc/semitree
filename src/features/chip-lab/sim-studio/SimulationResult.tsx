"use client";

/**
 * The simulation console: what is happening while a run is going, and what happened once it is over. The stages, the
 * job's state and the functional result are three separate things here, and none is shown before the engine reported it.
 */
import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils/cn";
import type { AssertionResult } from "../workspace/assertions";
import { ASSERTION_STATUS_TEXT } from "../workspace/assertions";
import type { SimulationRun } from "./run-simulation";
import { rawOutput } from "./run-simulation";
import { headline, outcomeTone } from "./sim-outcome";
import { FUNCTIONAL_LABEL, SIM_PHASE_LABEL, SIM_STAGE_LABEL, type FunctionalStatus, type OutputLine, type SimPhase, type SimStages, type SimStageStatus, type SimState } from "./sim-types";

export const TONE = { ok: "text-success", bad: "text-danger", warn: "text-warning", info: "text-muted-foreground" } as const;
const BOX = { ok: "border-success/40 bg-success/10", bad: "border-danger/40 bg-danger/10", warn: "border-warning/40 bg-warning/10", info: "border-border bg-muted/40" } as const;
export const pre = "overflow-auto whitespace-pre-wrap break-words rounded-md border border-border bg-muted/30 p-2 font-mono text-xs leading-relaxed";

const STAGES: { id: keyof SimStages; label: string }[] = [
  { id: "preparation", label: "Preparation" },
  { id: "compilation", label: "Compilation" },
  { id: "elaboration", label: "Elaboration" },
  { id: "execution", label: "Simulation" },
];
const MARK: Record<SimStageStatus | "running" | "waiting", string> = { succeeded: "✓", failed: "✕", unsupported: "✕", stopped: "■", "not-run": "–", running: "…", waiting: "○" };

/** Which stage a phase belongs to: 0 preparation … 3 execution, 4 when the simulator is done. */
const AT: Record<SimPhase, number> = { preparing: 0, loading: 0, compiling: 1, elaborating: 2, executing: 3, collecting: 4, saving: 4 };

function StageList({ status, text }: { status: (id: keyof SimStages, index: number) => keyof typeof MARK; text: (s: keyof typeof MARK) => string }) {
  return (
    <ol className="grid grid-cols-2 gap-1.5 sm:grid-cols-4" aria-label="Stages">
      {STAGES.map((s, i) => {
        const st = status(s.id, i);
        const cls = st === "succeeded" ? "text-success" : st === "failed" || st === "unsupported" ? "text-danger" : st === "stopped" ? "text-warning" : st === "running" ? "text-brand" : "text-muted-foreground";
        return (
          <li key={s.id} className="rounded-md border border-border px-2 py-1 text-xs" data-testid="sim-stage" data-stage={s.id} data-status={st}>
            <span className="block text-[11px] text-muted-foreground">{s.label}</span>
            <span className={cn("font-medium", cls)}>
              <span aria-hidden>{MARK[st]} </span>
              {text(st)}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

export const Stages = ({ stages }: { stages: SimStages }) => <StageList status={(id) => stages[id]} text={(s) => SIM_STAGE_LABEL[s as SimStageStatus]} />;

/** "0.4 s", "12 ms". */
export const duration = (ms: number) => (ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(ms < 10_000 ? 2 : 1)} s`);

export function Headline({ state, reason, functional, functionalReason }: { state: SimState; reason: string | null; functional: FunctionalStatus; functionalReason: string | null }) {
  const tone = outcomeTone(state, functional);
  return (
    <div className={cn("rounded-md border px-3 py-2 text-sm", BOX[tone])} role="status" data-testid="sim-result" data-state={state} data-functional={functional}>
      <p className="font-semibold" data-testid="sim-headline">
        {headline(state, functional)}
      </p>
      {reason && <p className="mt-0.5 text-xs" data-testid="sim-reason">{reason}</p>}
      <p className="mt-1 text-xs" data-testid="sim-functional">
        <span className="font-medium">Functional result: {FUNCTIONAL_LABEL[functional]}.</span> {functional !== "no-checks" && functionalReason}
        {functional === "no-checks" && "To get one, print lines that start with PASS or FAIL, or use $error, $fatal or an assertion."}
      </p>
    </div>
  );
}

/** Follows the end of the output unless the reader has scrolled up. */
function Output({ children, testId, className }: { children: string; testId: string; className?: string }) {
  const ref = useRef<HTMLPreElement>(null);
  const follow = useRef(true);
  useEffect(() => {
    const el = ref.current;
    if (el && follow.current) el.scrollTop = el.scrollHeight;
  }, [children]);
  return (
    <pre ref={ref} tabIndex={0} className={cn(pre, className)} onScroll={(e) => (follow.current = e.currentTarget.scrollHeight - e.currentTarget.scrollTop - e.currentTarget.clientHeight < 24)} data-testid={testId}>
      {children}
    </pre>
  );
}

export function LiveConsole({ name, at, phase, lines, cut }: { name: string; at: Date; phase: SimPhase; lines: OutputLine[]; cut: boolean }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(t);
  }, []);
  const n = AT[phase];
  return (
    <div className="space-y-2.5" data-testid="sim-live" data-phase={phase}>
      <p className="flex flex-wrap items-center gap-2 text-sm" role="status">
        <span className="h-3 w-3 animate-spin rounded-full border-2 border-brand border-t-transparent motion-reduce:animate-none" aria-hidden />
        <span className="font-medium" data-testid="sim-phase">{SIM_PHASE_LABEL[phase]}</span>
        <span className="text-xs text-muted-foreground">
          {name} · {duration(Math.max(0, Math.floor((now - at.getTime()) / 100) * 100))}
        </span>
      </p>
      <StageList status={(_, i) => (n > i ? "succeeded" : n === i ? "running" : "waiting")} text={(s) => (s === "running" ? "Running" : s === "waiting" ? "Waiting" : SIM_STAGE_LABEL.succeeded)} />
      <div>
        <h3 className="mb-1 text-xs font-semibold">Simulator output</h3>
        <Output testId="sim-live-output" className="h-64">
          {lines.length ? `${cut ? "[Earlier lines are in the full output when the run ends.]\n" : ""}${lines.map((l) => l.text).join("\n")}` : "Nothing printed yet."}
        </Output>
      </div>
    </div>
  );
}

const Row = ({ name, children, testId }: { name: string; children: React.ReactNode; testId?: string }) => (
  <div className="flex gap-2">
    <dt className="w-32 shrink-0 text-muted-foreground">{name}</dt>
    <dd className="min-w-0 break-words" data-testid={testId}>
      {children}
    </dd>
  </div>
);

export function Facts({ rows }: { rows: [string, React.ReactNode, string?][] }) {
  return (
    <dl className="space-y-0.5 text-xs">
      {rows
        .filter(([, v]) => v !== null && v !== undefined && v !== "")
        .map(([name, v, testId]) => (
          <Row key={name} name={name} testId={testId}>
            {v}
          </Row>
        ))}
    </dl>
  );
}

export function AssertionList({ assertions, onJump }: { assertions: AssertionResult[]; onJump?: (file: string, line: number) => void }) {
  if (!assertions.length) return null;
  return (
    <ul className="space-y-0.5 text-xs" data-testid="sim-assertions">
      {assertions.map((a) => (
        <li key={`${a.file}:${a.line}:${a.label ?? ""}`}>
          <span className={cn("font-medium", a.status === "passed" ? "text-success" : a.status === "failed" ? "text-danger" : "text-warning")}>{ASSERTION_STATUS_TEXT[a.status]}</span> assertion {a.label}{" "}
          <button type="button" className="font-mono underline disabled:no-underline" disabled={!onJump} onClick={() => onJump?.(a.file, a.line)}>
            {a.file}:{a.line}
          </button>{" "}
          · held {a.pass_count}, failed {a.fail_count}
        </li>
      ))}
    </ul>
  );
}

interface Message {
  text: string;
  file?: string;
  line?: number;
}

type View = "output" | "checks" | "errors" | "warnings" | "raw";

/** A run that finished on this page. */
export function FinishedConsole({ run, onJump }: { run: SimulationRun; onJump?: (file: string, line: number) => void }) {
  const { record: r, result, diagnostics, blocked, assertions } = run;
  const notes = result.notes.filter((n) => n.level !== "info");
  const problem = (d: { severity: string }) => d.severity === "error" || d.severity === "sorry";
  const errors: Message[] = [
    ...(run.refused === "invalid" ? run.report.errors.map((text) => ({ text })) : []),
    ...blocked.map((b) => ({ text: `${b.construct}: ${b.message}`, file: b.file, line: b.line })),
    ...diagnostics.filter(problem).map((d) => ({ text: d.message, file: d.path ?? undefined, line: d.line ?? undefined })),
    ...notes.filter((n) => n.level === "error").map((n) => ({ text: `${n.title}. ${n.raw ?? n.text}`, file: n.file, line: n.line })),
  ];
  const warnings: Message[] = [
    ...diagnostics.filter((d) => d.severity === "warning").map((d) => ({ text: d.message, file: d.path ?? undefined, line: d.line ?? undefined })),
    ...run.warnings.map((b) => ({ text: `${b.construct}: ${b.message}`, file: b.file, line: b.line })),
    ...run.setupWarnings.map((text) => ({ text })),
    ...notes.filter((n) => n.level === "warning").map((n) => ({ text: `${n.title}. ${n.raw ?? n.text}`, file: n.file, line: n.line })),
  ];
  const checks = result.verdict.checks;
  const first: View = r.stages.execution === "not-run" ? "errors" : "output";
  const [picked, setPicked] = useState<{ run: string; view: View } | null>(null);
  const view = picked?.run === r.runId ? picked.view : first;
  const tabs: { id: View; label: string }[] = [
    { id: "output", label: "Simulator output" },
    { id: "checks", label: `Checks (${checks.length})` },
    { id: "errors", label: `Errors (${errors.length})` },
    { id: "warnings", label: `Warnings (${warnings.length})` },
    { id: "raw", label: "Raw output" },
  ];
  const messages = view === "errors" ? errors : warnings;
  return (
    <div className="space-y-2.5" data-testid="sim-finished" data-run={r.runId}>
      <Headline state={r.state} reason={r.stateReason} functional={r.functional} functionalReason={r.functionalReason} />
      <Stages stages={r.stages} />
      <Facts
        rows={[
          ["Exit status", r.exitCode === null ? "None: the simulator didn't end by itself" : String(r.exitCode), "sim-exit"],
          ["Runtime", duration(r.durationMs), "sim-runtime"],
        ]}
      />
      <div>
        <div className="flex flex-wrap gap-1 border-b border-border" role="tablist" aria-label="Simulation console">
          {tabs.map((t) => (
            <button key={t.id} type="button" role="tab" aria-selected={view === t.id} className={cn("-mb-px border-b-2 px-2 py-1 text-xs", view === t.id ? "border-brand font-semibold" : "border-transparent text-muted-foreground hover:text-foreground")} onClick={() => setPicked({ run: r.runId, view: t.id })} data-testid={`sim-tab-${t.id}`}>
              {t.label}
            </button>
          ))}
        </div>
        <div className="pt-2" role="tabpanel">
          {view === "output" && (
            <>
              <Output testId="sim-output" className="max-h-80 min-h-[6rem]">
                {result.stdout.trimEnd() || (r.stages.execution === "not-run" ? "Nothing was simulated, so there is no output." : "The simulation printed nothing.")}
              </Output>
              {result.stdoutCut && <p className="mt-1 text-xs text-warning">The output was cut at Chip Lab&apos;s limit.</p>}
            </>
          )}
          {view === "checks" && (
            <div className="space-y-2">
              {checks.length ? (
                <ul className="max-h-80 space-y-0.5 overflow-auto text-xs" data-testid="sim-checks">
                  {checks.map((c, i) => (
                    <li key={i} data-status={c.status}>
                      <span className={cn("font-medium", c.status === "pass" ? "text-success" : c.status === "fail" ? "text-danger" : "text-warning")}>{c.status === "pass" ? "Passed" : c.status === "fail" ? "Failed" : "Not evaluated"}</span> {c.label}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-xs text-muted-foreground">The testbench reported no checks. A check is a printed line that starts with PASS or FAIL, a $error or $fatal, an assertion, or an @expect comment. Nothing else in the output is read as a result.</p>
              )}
              <AssertionList assertions={assertions} onJump={onJump} />
            </div>
          )}
          {(view === "errors" || view === "warnings") &&
            (messages.length ? (
              <ul className="max-h-80 space-y-1 overflow-auto text-xs" data-testid={`sim-${view}`}>
                {messages.map((m, i) => (
                  <li key={i}>
                    {m.file && m.line ? (
                      <button type="button" className="font-mono underline disabled:no-underline" disabled={!onJump} onClick={() => onJump?.(m.file!, m.line!)} data-testid="sim-message-place">
                        {m.file}:{m.line}
                      </button>
                    ) : null}{" "}
                    {m.text}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-xs text-muted-foreground">No {view}.</p>
            ))}
          {view === "raw" && (
            <Output testId="sim-raw" className="max-h-96">
              {rawOutput(result) || "The engine printed nothing."}
            </Output>
          )}
        </div>
      </div>
    </div>
  );
}
