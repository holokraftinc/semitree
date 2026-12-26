/**
 * The structured report of one testbench run (Chip Lab verification, Phase 2), kept with the run and exportable
 * as JSON or Markdown.
 *
 * Totals are given per source and only where the source is reliable:
 *   - self-check lines: `$display("PASS: ...")` / `$display("FAIL: ...")`, the testbench's own convention;
 *   - @expect comments: checked against the waveform after the run;
 *   - assertions: counted by the engine-side counters described in assertions.ts.
 * There is no single "tests passed" number made up from mixed sources or from free text.
 */
import { place } from "@/features/chip-lab/platform/words";
import type { SimulationResult } from "../simulation/simulation-types";
import type { CompileClass } from "./project-build";
import { simulationStatusText } from "./project-build";
import { ASSERTION_STATUS_TEXT, summarizeAssertions, type AssertionResult } from "./assertions";

export interface RunReport {
  version: 1;
  project: string;
  designId: string;
  designTop: string | null;
  testbench: string | null;
  testbenchTop: string | null;
  runId: string | null;
  at: string;
  engine: string;
  engineVersion: string;
  compileStatus: CompileClass | null;
  simulationStatus: string;
  statusText: string;
  endReason: string | null;
  exitCode: number | null;
  durationMs: number;
  simulatedTime: string | null;
  verdict: "PASS" | "FAIL" | "INCOMPLETE" | null;
  verdictReason: string;
  totals: {
    selfCheck: { passed: number; failed: number } | null;
    expect: { passed: number; failed: number; notEvaluated: number } | null;
    assertions: ReturnType<typeof summarizeAssertions> | null;
  };
  errors: string[];
  logPath: string | null;
}

const timeText = (steps: string | null, precision: number | null) => {
  if (!steps || !precision) return null;
  const s = Number(steps) * precision;
  if (!Number.isFinite(s)) return `${steps} steps`;
  if (s < 1e-6) return `${+(s * 1e9).toPrecision(4)} ns`;
  if (s < 1e-3) return `${+(s * 1e6).toPrecision(4)} µs`;
  return `${+(s * 1e3).toPrecision(4)} ms`;
};

export function buildRunReport(o: {
  project: string;
  designId: string;
  designTop: string | null;
  testbench: string | null;
  testbenchTop: string | null;
  runId: string | null;
  at: Date;
  engine: string;
  engineVersion: string;
  compileStatus: CompileClass | null;
  result: SimulationResult | null;
  refusedStatus?: string;
  assertions: AssertionResult[];
  errors: string[];
  logPath: string | null;
}): RunReport {
  const r = o.result;
  const ran = !!r && (r.outcome === "completed" || r.outcome === "limit");
  const checks = r?.verdict.checks ?? [];
  const self = checks.filter((c) => c.source === "output");
  const exp = checks.filter((c) => c.source === "expect");
  return {
    version: 1,
    project: o.project,
    designId: o.designId,
    designTop: o.designTop,
    testbench: o.testbench,
    testbenchTop: o.testbenchTop,
    runId: o.runId,
    at: o.at.toISOString(),
    engine: o.engine,
    engineVersion: o.engineVersion,
    compileStatus: o.compileStatus,
    simulationStatus: r?.outcome ?? o.refusedStatus ?? "unsupported",
    statusText: r ? simulationStatusText(r) : `Not run: the project uses constructs ${place.simulator} can't run correctly`,
    endReason: r?.endReason ?? null,
    exitCode: r?.exitCode ?? null,
    durationMs: Math.round(r?.durationMs ?? 0),
    simulatedTime: r ? timeText(r.simTime, r.precisionSeconds) : null,
    verdict: ran ? r!.verdict.verdict : null,
    verdictReason: r ? r.verdict.reason : "Nothing was simulated, so there is no test result.",
    totals: {
      selfCheck: ran && self.length ? { passed: self.filter((c) => c.status === "pass").length, failed: self.filter((c) => c.status === "fail").length } : null,
      expect: ran && exp.length ? { passed: exp.filter((c) => c.status === "pass").length, failed: exp.filter((c) => c.status === "fail").length, notEvaluated: exp.filter((c) => c.status === "error").length } : null,
      assertions: o.assertions.length ? summarizeAssertions(o.assertions) : null,
    },
    errors: o.errors.slice(0, 10).map((e) => e.slice(0, 300)),
    logPath: o.logPath,
  };
}

/** Reads a report stored in a run's summary (older runs have none). */
export function parseRunReport(v: unknown): RunReport | null {
  if (!v || typeof v !== "object") return null;
  const r = v as Partial<RunReport>;
  return r.version === 1 && typeof r.project === "string" && typeof r.simulationStatus === "string" ? (r as RunReport) : null;
}

export function reportMarkdown(r: RunReport, assertions: AssertionResult[]): string {
  const row = (k: string, v: string | number | null | undefined) => `| ${k} | ${v === null || v === undefined || v === "" ? "–" : String(v).replace(/\|/g, "\\|")} |`;
  const out = [
    `# Simulation report: ${r.project}`,
    "",
    "| Field | Value |",
    "| --- | --- |",
    row("Design top", r.designTop),
    row("Testbench", r.testbench),
    row("Testbench top", r.testbenchTop),
    row("Run id", r.runId),
    row("Date", r.at),
    row("Simulator", `${r.engine} (${r.engineVersion})`),
    row("Compile status", r.compileStatus),
    row("Simulation status", r.statusText),
    row("Exit code", r.exitCode),
    row("Runtime", `${r.durationMs} ms`),
    row("Simulated time", r.simulatedTime),
    row("Test result", r.verdict ?? "none (not run)"),
    "",
    r.verdictReason,
    "",
    "## Totals (by source)",
    "",
    r.totals.selfCheck ? `- Self-check lines (PASS:/FAIL:): ${r.totals.selfCheck.passed} passed, ${r.totals.selfCheck.failed} failed` : "- Self-check lines (PASS:/FAIL:): none printed",
    r.totals.expect ? `- @expect checks: ${r.totals.expect.passed} passed, ${r.totals.expect.failed} failed, ${r.totals.expect.notEvaluated} not evaluated` : "- @expect checks: none",
    r.totals.assertions
      ? `- Assertions: ${r.totals.assertions.total} found · ${r.totals.assertions.passed} passed · ${r.totals.assertions.failed} failed · ${r.totals.assertions.notExecuted} not executed · ${r.totals.assertions.unsupported} not supported · ${r.totals.assertions.unobservable} not countable · ${r.totals.assertions.disabled} disabled`
      : "- Assertions: none found",
  ];
  if (assertions.length) {
    out.push("", "## Assertions", "", "| Assertion | Kind | Status | Passed | Failed | Note |", "| --- | --- | --- | --- | --- | --- |");
    for (const a of assertions)
      out.push(`| ${a.label ? `${a.label} ` : ""}${a.file}:${a.line} | ${a.kind} | ${ASSERTION_STATUS_TEXT[a.status]} | ${a.pass_count} | ${a.fail_count} | ${(a.message ?? "").replace(/\|/g, "\\|")} |`);
  }
  if (r.errors.length) out.push("", "## Errors", "", ...r.errors.map((e) => `- ${e}`));
  out.push("", `Assertion counts come from counters Chip Lab adds to the copy of the code it simulates; your files are unchanged. Concurrent and deferred assertions can't run on ${place.engine} and are listed as not supported, never as passed.`, "");
  return out.join("\n");
}
