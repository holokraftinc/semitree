/**
 * One simulation, from a built job to a finished record. Run testbench, Simulation Studio and Rerun all go through
 * here, so a run means the same thing wherever it was started:
 *
 *   validate the project, collect the design and testbench files, resolve includes, validate the settings   (build-simulation.ts)
 *   check for constructs this simulator would run wrongly, add assertion counters
 *   compile, elaborate, execute, capture the output                                                         (the adapter)
 *   read the results, decide the state and the functional status                                            (sim-outcome.ts)
 *
 * Storing the record and its files is the caller's step (workspace/run-history.ts). Nothing here touches the page.
 */
import { assertionLog, assertionResults, instrumentAssertions, withAssertions, type AssertionResult } from "../workspace/assertions";
import { classifyCompile, filesSha256, projectDiagnostics, runLogText, type CompileClass, type ProjectDiagnostic } from "../workspace/project-build";
import { buildRunReport, type RunReport } from "../workspace/run-report";
import { checkProject, type SupportIssue } from "../workspace/sv-support";
import { emptyResult } from "../simulation/simulation-service";
import type { SimulationResult } from "../simulation/simulation-types";
import type { SimulationJob } from "./build-simulation";
import { functionalOutcome, headline, jobOutcome } from "./sim-outcome";
import { FUNCTIONAL_LABEL, SIM_STAGE_LABEL, type OutputLine, type SimPhase, type SimulationRecord, type SimulatorAdapter } from "./sim-types";

export interface SimulationInput {
  runId: string;
  projectId: string;
  projectName: string;
  userId: string;
  /** The saved revision the editor was based on. The files can be newer: the hashes say exactly what ran. */
  revision: number;
  build: SimulationJob;
  rerunOf?: string | null;
  note?: string;
}

export interface SimulationRun {
  record: SimulationRecord;
  /** The engine's own result; `outcome` is "rejected" when nothing was started. */
  result: SimulationResult;
  /** Why nothing was started, if so. */
  refused: "invalid" | "unsupported" | null;
  compileClass: CompileClass | null;
  diagnostics: ProjectDiagnostic[];
  blocked: SupportIssue[];
  warnings: SupportIssue[];
  /** What buildSimulation() warned about in the configuration. */
  setupWarnings: string[];
  assertions: AssertionResult[];
  report: RunReport;
  log: string;
}

export interface SimulationHooks {
  onPhase?: (phase: SimPhase) => void;
  onOutput?: (lines: OutputLine[]) => void;
}

const isError = (d: { severity: string }) => d.severity === "error" || d.severity === "sorry";
const place = (x: { file: string; line: number; construct: string; message: string }) => `${x.file}:${x.line} ${x.construct}: ${x.message}`;

export async function runSimulation(adapter: SimulatorAdapter, input: SimulationInput, hooks: SimulationHooks = {}): Promise<SimulationRun> {
  const { build } = input;
  const { request, resolved } = build;
  const started = new Date();
  let reached: SimPhase = "preparing";
  const phase = (p: SimPhase) => {
    reached = p;
    hooks.onPhase?.(p);
  };
  phase("preparing");

  const sources = [...request.files, ...(request.headers ?? [])];
  const files = Object.fromEntries([...build.designFiles, ...build.testbenchFiles].map((f) => [f.name, f.text]));
  const [sourceHash, designHash, testbenchHash] = await Promise.all([filesSha256(sources), filesSha256(build.designFiles), filesSha256(build.testbenchFiles)]);
  const issues = checkProject(sources.map((f) => ({ path: f.name, text: f.text })));
  const blocked = issues.filter((i) => i.level === "block");
  const warnings = issues.filter((i) => i.level === "warn");
  const problems = build.issues.filter((i) => i.level === "error");
  const refused = problems.length ? "invalid" : blocked.length ? "unsupported" : null;

  // Assertion counters go only into the copy sent to the engine, and only for SystemVerilog (assert is an SV keyword).
  const ins = instrumentAssertions(request.files, { instrument: request.generation === "2012" && !refused });
  let sites = ins.sites;
  let raw: SimulationResult;
  if (refused) {
    raw = emptyResult("rejected", refused === "invalid" ? problems.map((i) => i.text).join(" ") : `The project uses constructs this simulator can't run correctly: ${[...new Set(blocked.map((b) => b.construct))].join(", ")}.`, 0);
  } else {
    const options = { runTimeoutMs: resolved.runTimeoutSec * 1000, onPhase: phase, onOutput: hooks.onOutput };
    raw = await adapter.run({ ...request, files: ins.files }, options);
    // A compile failure with counters added: run the learner's own code instead, so its messages are exactly theirs.
    if (raw.outcome === "compile-failed" && sites.some((x) => x.instrumented)) {
      raw = await adapter.run(request, options);
      sites = sites.map((x) => (x.instrumented ? { ...x, instrumented: false, reason: "Chip Lab couldn't add its counters to this code, so passes weren't counted." } : x));
    }
  }
  const assertions = assertionResults(sites, raw.stdout, { ranToEnd: raw.outcome === "completed", refused: !!refused, countsAvailable: !refused && !raw.stdoutCut });
  const result = withAssertions(raw, assertions);
  const diagnostics = projectDiagnostics(result.compile, files);
  const compileClass = result.compile ? classifyCompile(result.compile) : null;
  const outcome = jobOutcome(result, reached);
  const functional = functionalOutcome(result, outcome);
  const compileErrors = diagnostics.filter(isError);
  const runtimeErrors = result.notes.filter((n) => n.level === "error");
  const ended = new Date();

  const record: SimulationRecord = {
    runId: input.runId,
    projectId: input.projectId,
    userId: input.userId,
    configName: resolved.name,
    config: resolved,
    design: { files: build.designFiles.map((f) => f.name), sha256: designHash, top: resolved.designTop || null, revision: input.revision },
    testbench: { files: build.testbenchFiles.map((f) => f.name), sha256: testbenchHash, top: resolved.simTop || null },
    sourceHash,
    engine: { id: adapter.id, label: adapter.label, version: adapter.version },
    environment: adapter.environment(),
    startedAt: started.toISOString(),
    endedAt: ended.toISOString(),
    durationMs: Math.round(result.durationMs),
    exitCode: result.exitCode,
    ...outcome,
    ...functional,
    errorCount: refused === "invalid" ? problems.length : refused ? blocked.length : compileErrors.length + runtimeErrors.length,
    warningCount: diagnostics.filter((d) => d.severity === "warning").length + warnings.length + build.issues.filter((i) => i.level === "warning").length + result.notes.filter((n) => n.level === "warning").length,
    rerunOf: input.rerunOf ?? null,
  };

  const errors = refused === "invalid" ? problems.map((i) => i.text) : refused ? blocked.map(place) : [
    ...compileErrors.map((d) => `${d.path ?? d.file ?? ""}${d.line ? `:${d.line}` : ""} ${d.message}`.trim()),
    ...runtimeErrors.map((n) => `${n.title}: ${n.text}`),
    ...(result.message && result.outcome !== "completed" ? [result.message] : []),
  ];
  const report = buildRunReport({
    project: input.projectName,
    designId: input.projectId,
    designTop: record.design.top,
    testbench: resolved.testbenches[0] ?? null,
    testbenchTop: record.testbench.top,
    runId: input.runId,
    at: started,
    engine: adapter.label,
    engineVersion: adapter.version,
    compileStatus: compileClass,
    result: refused ? null : result,
    ...(refused ? { refusedStatus: refused === "invalid" ? "rejected" : "unsupported" } : {}),
    assertions,
    errors,
    logPath: null,
  });
  const body = runLogText({ kind: "simulate", project: input.projectName, when: started, engine: adapter.label, engineVersion: adapter.version, request, compile: result.compile, compileClass, sim: refused ? null : result, note: input.note });
  const log = [recordText(record), body.trimEnd(), ...(refused ? ["", "NOT RUN:", ...errors.map((e) => `  ${e}`)] : []), "", assertionLog(assertions), ""].join("\n");
  return { record, result, refused, compileClass, diagnostics, blocked, warnings, setupWarnings: build.issues.filter((i) => i.level === "warning").map((i) => i.text), assertions, report, log };
}

/** The record as text, at the top of a run's log. */
export function recordText(r: SimulationRecord): string {
  const c = r.config;
  return [
    `Run:             ${r.runId}`,
    `Configuration:   ${r.configName}`,
    `Result:          ${headline(r.state, r.functional)}`,
    `                 ${r.stateReason}`,
    `Checks:          ${FUNCTIONAL_LABEL[r.functional]}. ${r.functionalReason}`,
    `Stages:          preparation ${SIM_STAGE_LABEL[r.stages.preparation]}, compilation ${SIM_STAGE_LABEL[r.stages.compilation]}, elaboration ${SIM_STAGE_LABEL[r.stages.elaboration]}, simulation ${SIM_STAGE_LABEL[r.stages.execution]}`,
    `Exit status:     ${r.exitCode ?? "none"}`,
    `Started, ended:  ${r.startedAt}, ${r.endedAt} (${r.durationMs} ms)`,
    `Environment:     ${r.environment}`,
    `Design top:      ${r.design.top ?? "none"} (revision ${r.design.revision}, SHA-256 ${r.design.sha256})`,
    `Simulation top:  ${r.testbench.top ?? "none"} (SHA-256 ${r.testbench.sha256})`,
    `Seed:            ${c.seed ?? "none"}`,
    `Limits:          ${c.simTimeLimit ? `${c.simTimeLimit.value} ${c.simTimeLimit.unit} simulated, ` : ""}${c.runTimeoutSec} s of real time`,
    `Waveform:        ${c.waveform ? "on" : "off"}`,
    ...(r.rerunOf ? [`Rerun of:        ${r.rerunOf}, with that run's own files`] : []),
    "",
  ].join("\n");
}

/** Everything the engine printed, unchanged except for tool names, in the order the stages ran. */
export function rawOutput(r: SimulationResult): string {
  const c = r.compile;
  return [
    ...(c && (c.stderr.trim() || c.stdout.trim()) ? ["# Compilation and elaboration", c.stderr.trimEnd(), c.stdout.trimEnd()].filter(Boolean) : []),
    ...(r.outcome === "compile-failed" || !r.stdout ? [] : ["# Simulation", r.stdout.trimEnd()]),
  ].join("\n");
}
