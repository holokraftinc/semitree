/**
 * What the run history keeps of a simulation, and how it is read back.
 *
 * The row's own columns hold what lists and filters need (state, functional status, tops, hashes, times). The full
 * record goes into `summary.simulation`, and the resolved settings into `config.simulation`, both capped by the
 * database; the complete settings are always in the run's stored inputs (snapshot.ts) and in its log. Runs made before
 * Simulation Studio have neither, and are read from what they do have.
 */
import type { RunListRow } from "../workspace/run-history";
import { parseSimConfig, type SimConfig } from "./sim-config";
import { FUNCTIONAL_LABEL, SIM_STAGE_LABEL, SIM_STATE_LABEL, type FunctionalStatus, type SimStages, type SimState, type SimulationRecord } from "./sim-types";

const MAX_PART = 6_000;
const size = (v: unknown) => new TextEncoder().encode(JSON.stringify(v)).length;
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown) => (typeof v === "string" ? v : null);
const num = (v: unknown) => (typeof v === "number" ? v : null);

/** For the row's `config`. `listsCut` marks a file list that didn't fit. */
export function configForRow(c: SimConfig): Record<string, unknown> {
  if (size(c) <= MAX_PART) return { ...c };
  const short = { ...c, sources: null, testbenches: c.testbenches.slice(0, 4), listsCut: true };
  return size(short) <= MAX_PART ? short : { ...short, defines: {}, parameters: {}, plusargs: [], includeDirs: [] };
}

/** For the row's `summary`. Files, settings and hashes are kept elsewhere in the row. */
export const recordForRow = (r: SimulationRecord): Record<string, unknown> => ({
  state: r.state,
  stateReason: r.stateReason.slice(0, 600),
  functional: r.functional,
  functionalReason: r.functionalReason.slice(0, 300),
  checks: r.checks,
  stages: r.stages,
  configName: r.configName,
  engineId: r.engine.id,
  environment: r.environment,
  startedAt: r.startedAt,
  endedAt: r.endedAt,
  designTop: r.design.top,
  designSha256: r.design.sha256,
  testbenchSha256: r.testbench.sha256,
  rerunOf: r.rerunOf,
});

/** The row's own columns (migration 23). An older database ignores them. */
export const columnsForRow = (r: SimulationRecord): Record<string, unknown> => ({
  started_at: r.startedAt,
  finished_at: r.endedAt,
  config_name: r.configName,
  design_top: r.design.top,
  design_sha256: r.design.sha256,
  testbench_sha256: r.testbench.sha256,
  sim_state: r.state,
  functional_status: r.functional,
  stages: r.stages,
  environment: r.environment,
  rerun_of: r.rerunOf,
});

export interface StoredSimulation {
  state: SimState;
  stateReason: string | null;
  functional: FunctionalStatus;
  functionalReason: string | null;
  checks: { passed: number; failed: number; notEvaluated: number } | null;
  /** Null for runs made before stages were recorded. */
  stages: SimStages | null;
  configName: string | null;
  config: SimConfig | null;
  listsCut: boolean;
  environment: string | null;
  startedAt: string | null;
  endedAt: string | null;
  designTop: string | null;
  simTop: string | null;
  designSha256: string | null;
  testbenchSha256: string | null;
  rerunOf: string | null;
}

/** The closest state for a run recorded before Simulation Studio. Its stages weren't kept, so none are claimed. */
function olderState(run: RunListRow): SimState {
  const s = isRecord(run.summary) ? run.summary : {};
  switch (run.status) {
    case "completed":
      return s.endReason === "fatal" || (run.exit_code ?? 0) !== 0 ? "simulation-failed" : "completed";
    case "compile-failed":
      return s.compileClass === "elaboration-error" ? "elaboration-failed" : "compile-failed";
    case "limit":
      return s.limit === "sim-time" ? "timed-out" : "simulation-failed";
    case "timeout":
      return "timed-out";
    case "cancelled":
      return "cancelled";
    case "crashed":
      return "simulation-failed";
    default:
      return "preparation-failed";
  }
}

export function readSimulation(run: RunListRow): StoredSimulation | null {
  if (run.kind !== "simulate") return null;
  const s = isRecord(run.summary) && isRecord(run.summary.simulation) ? run.summary.simulation : null;
  const conf = isRecord(run.config) && isRecord(run.config.simulation) ? run.config.simulation : null;
  if (s && typeof s.state === "string" && s.state in SIM_STATE_LABEL && typeof s.functional === "string" && s.functional in FUNCTIONAL_LABEL) {
    const st = isRecord(s.stages) ? s.stages : null;
    const stages = st && ["preparation", "compilation", "elaboration", "execution"].every((k) => typeof st[k] === "string" && (st[k] as string) in SIM_STAGE_LABEL) ? (st as unknown as SimStages) : null;
    const c = isRecord(s.checks) ? s.checks : {};
    return {
      state: s.state as SimState,
      stateReason: str(s.stateReason),
      functional: s.functional as FunctionalStatus,
      functionalReason: str(s.functionalReason),
      checks: { passed: num(c.passed) ?? 0, failed: num(c.failed) ?? 0, notEvaluated: num(c.notEvaluated) ?? 0 },
      stages,
      configName: str(s.configName),
      config: parseSimConfig(conf),
      listsCut: conf?.listsCut === true,
      environment: str(s.environment),
      startedAt: str(s.startedAt),
      endedAt: str(s.endedAt),
      designTop: str(s.designTop),
      simTop: run.top_module,
      designSha256: str(s.designSha256),
      testbenchSha256: str(s.testbenchSha256),
      rerunOf: str(s.rerunOf),
    };
  }
  const state = olderState(run);
  const v = isRecord(run.summary) && isRecord(run.summary.verdict) ? run.summary.verdict : null;
  const [passed, failed] = [num(v?.passed), num(v?.failed)];
  const functional: FunctionalStatus = ["preparation-failed", "compile-failed", "elaboration-failed"].includes(state) ? "not-run" : run.verdict === "FAIL" ? "failed" : run.verdict === "PASS" && state === "completed" ? "passed" : state === "completed" && passed === 0 && failed === 0 ? "no-checks" : "inconclusive";
  return {
    state,
    stateReason: null,
    functional,
    functionalReason: str(v?.reason),
    checks: passed !== null && failed !== null ? { passed, failed, notEvaluated: 0 } : null,
    stages: null,
    configName: null,
    config: null,
    listsCut: false,
    environment: null,
    startedAt: null,
    endedAt: null,
    designTop: null,
    simTop: run.top_module,
    designSha256: null,
    testbenchSha256: null,
    rerunOf: null,
  };
}

/**
 * Keeps one of the row's JSON fields under the database's 16 KB: first the longest list of messages is shortened, then
 * the settings are left to the stored inputs.
 */
export function fitRow(v: Record<string, unknown>): Record<string, unknown> {
  let out = v;
  while (size(out) > 13_000 && isRecord(out.report) && Array.isArray(out.report.errors) && out.report.errors.length)
    out = { ...out, report: { ...out.report, errors: out.report.errors.slice(0, Math.floor(out.report.errors.length / 2)) } };
  if (size(out) > 13_000 && Array.isArray(out.compiled)) out = { ...out, compiled: out.compiled.slice(0, 10) };
  if (size(out) > 13_000 && isRecord(out.simulation) && "sources" in out.simulation) {
    const { simulation: _dropped, ...rest } = out;
    void _dropped;
    out = rest;
  }
  return out;
}
