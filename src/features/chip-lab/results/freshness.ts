/**
 * Does a result still describe the project? One set of rules for every place that shows a compile or a simulation:
 * both studios, the run history and the project page.
 *
 * A result is current only if the files and settings it was made from are the ones the project has now. It is compared
 * by fingerprint (SHA-256 of the exact files) and by setting, never by date, so undoing an edit makes the result
 * current again and a newer save of an unrelated file doesn't make it old. Whatever can't be compared is "unknown" and
 * is never shown as current.
 */
import type { CompileRequest } from "../compiler/compiler-types";
import { buildProjectRequest, filesSha256, hdlFiles, type ProjectView } from "../workspace/project-build";
import { isTestbenchName } from "../workspace/project-files";
import type { RunListRow } from "../workspace/run-history";
import { buildSimulation } from "../sim-studio/build-simulation";
import { DEFAULT_SIMULATION_ID, defaultSimulation, type SimConfig } from "../sim-studio/sim-config";
import { readSimulation } from "../sim-studio/sim-record";
import type { SimulatorAdapter } from "../sim-studio/sim-types";

export type ChangeKind = "source" | "testbench" | "configuration" | "revision";

export interface Change {
  kind: ChangeKind;
  text: string;
}

export interface Freshness {
  state: "current" | "older" | "unknown";
  /** Why it isn't current, most useful first. Empty when it is. */
  changes: Change[];
}

export const CURRENT: Freshness = { state: "current", changes: [] };

type RunKind = "compile" | "simulate";
const last = (k: RunKind) => (k === "compile" ? "compilation" : "simulation");

export const sourceChanged = (k: RunKind): Change => ({ kind: "source", text: `Source changed since last ${last(k)}.` });
export const testbenchChanged: Change = { kind: "testbench", text: "Testbench changed since last simulation." };
export const configurationChanged = (what: string[]): Change => ({ kind: "configuration", text: `Configuration changed since last run${what.length ? `: ${what.join(", ")}` : ""}.` });

/** Object keys in a fixed order: the database doesn't keep the order settings were written in. */
const stable = (v: unknown): unknown =>
  Array.isArray(v) ? v.map(stable) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).filter(([, x]) => x !== undefined).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, x]) => [k, stable(x)])) : v;
const same = (a: unknown, b: unknown) => JSON.stringify(stable(a ?? null)) === JSON.stringify(stable(b ?? null));
const sameSet = (a: string[], b: string[]) => same([...a].sort(), [...b].sort());

/** The settings of a job, as they are called in the interface. */
const REQUEST_FIELDS: [string, string][] = [
  ["top", "top module"],
  ["includeDirs", "include directories"],
  ["defines", "defines"],
  ["parameters", "parameters"],
  ["generation", "language"],
  ["warnings", "compiler profile"],
  ["plusargs", "run-time arguments"],
  ["maxSimSeconds", "simulated-time limit"],
  ["waveform", "waveform"],
];

/** Compares the job a result on this page came from with the job the project would run now. */
export function compareRequests(kind: RunKind, before: CompileRequest, now: CompileRequest): Freshness {
  const changes: Change[] = [];
  const all = (r: CompileRequest) => new Map([...r.files, ...(r.headers ?? [])].map((f) => [f.name, f.text]));
  const [a, b] = [all(before), all(now)];
  const differ = [...new Set([...a.keys(), ...b.keys()])].filter((n) => a.get(n) !== b.get(n));
  if (differ.some((n) => kind === "compile" || !isTestbenchName(n))) changes.push(sourceChanged(kind));
  if (kind === "simulate" && differ.some(isTestbenchName)) changes.push(testbenchChanged);
  const [x, y] = [before, now] as unknown as Record<string, unknown>[];
  const settings = REQUEST_FIELDS.filter(([f]) => !same(x[f], y[f])).map(([, label]) => label);
  if (settings.length) changes.push(configurationChanged(settings));
  // The same files in another order, or a field without a name above.
  if (!changes.length && JSON.stringify(before) !== JSON.stringify(now)) changes.push(configurationChanged([]));
  return changes.length ? { state: "older", changes } : CURRENT;
}

// ---------------------------------------------------------------------------------------------- stored runs

export interface ProjectNow {
  project: ProjectView;
  /** The revision the open copy is based on. */
  revision: number;
  engine: SimulatorAdapter;
}

interface CompileNow {
  sha: string;
  request: CompileRequest;
}
interface SimulationNow {
  design: string;
  testbench: string;
  resolved: SimConfig;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const strings = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);

function revisionChange(run: RunListRow, now: number): Change[] {
  if (run.design_revision < now) return [{ kind: "revision", text: `Previous result belongs to an older revision (${run.design_revision}; the project is at ${now}).` }];
  if (run.design_revision > now) return [{ kind: "revision", text: `This result belongs to a newer revision (${run.design_revision}) than the copy open here (${now}). Refresh the project.` }];
  return [];
}

const verdict = (run: RunListRow, changes: Change[], revision: number): Freshness => (changes.length ? { state: "older", changes: [...changes, ...revisionChange(run, revision)] } : CURRENT);
const unknown = (why: string): Freshness => ({ state: "unknown", changes: [{ kind: "source", text: why }] });
const TOO_OLD = "Recorded without a fingerprint of its files, so it can't be compared with the current ones.";

function compareCompile(run: RunListRow, now: CompileNow, p: ProjectNow): Freshness {
  if (!run.files_sha256 || !isRecord(run.config)) return unknown(TOO_OLD);
  const c = run.config;
  const s = isRecord(run.summary) ? run.summary : {};
  const changes: Change[] = [];
  const settings: string[] = [];
  // Another choice of files changes the fingerprint too. That is a setting, not an edit, and is called one.
  const leftOut = "exclude" in c && !sameSet(strings(c.exclude), p.project.config.exclude);
  const otherTestbench = "testbench" in c && (c.testbench ?? "") !== p.project.config.testbench;
  if (leftOut) settings.push("source files used");
  if (otherTestbench) settings.push("testbench compiled with the design");
  if ((run.top_module ?? null) !== (now.request.top ?? null)) settings.push("top module");
  if (!same(c.includeDirs ?? [], now.request.includeDirs ?? [])) settings.push("include directories");
  if (!same(c.defines ?? {}, now.request.defines ?? {})) settings.push("defines");
  if (!same(c.parameters ?? {}, now.request.parameters ?? {})) settings.push("parameters");
  if (typeof s.language === "string" && s.language !== now.request.generation) settings.push("language");
  if (typeof c.warnings === "string" && c.warnings !== (now.request.warnings ?? "standard")) settings.push("compiler profile");
  if (run.files_sha256 !== now.sha && !leftOut && !otherTestbench) changes.push(sourceChanged("compile"));
  if (settings.length) changes.push(configurationChanged(settings));
  return verdict(run, changes, p.revision);
}

const SIM_FIELDS: [keyof SimConfig, string][] = [
  ["designTop", "design top"],
  ["simTop", "simulation top"],
  ["generation", "language"],
  ["engine", "engine"],
  ["includeDirs", "include directories"],
  ["defines", "defines"],
  ["parameters", "parameters"],
  ["plusargs", "run-time arguments"],
  ["seed", "seed"],
  ["simTimeLimit", "simulated-time limit"],
  ["runTimeoutSec", "runtime limit"],
  ["waveform", "waveform"],
];

function compareSimulation(run: RunListRow, now: SimulationNow | null, p: ProjectNow, projectSha: string): Freshness {
  const s = readSimulation(run)!;
  if (!s.config || !s.designSha256 || !s.testbenchSha256) {
    // Made before Simulation Studio: only the whole project's fingerprint was kept.
    const sha = isRecord(run.summary) && typeof run.summary.projectSha === "string" ? run.summary.projectSha : null;
    if (!sha) return unknown(TOO_OLD);
    if (sha !== projectSha) return verdict(run, [{ kind: "source", text: "Source or testbench changed since last simulation." }], p.revision);
    return unknown("Its files are the current ones, but its settings weren't all recorded.");
  }
  if (!now) return verdict(run, [{ kind: "configuration", text: `Configuration changed since last run: "${s.configName ?? s.config.name}" is no longer in the project.` }], p.revision);
  const c = s.config;
  const settings = SIM_FIELDS.filter(([f]) => {
    // Settings too long for the row were left to its stored files: they can't be compared here.
    if (s.listsCut && ["includeDirs", "defines", "parameters", "plusargs"].includes(f) && !Object.keys(c[f] as object).length) return false;
    return !same(c[f], now.resolved[f]);
  }).map(([, label]) => label);
  const otherSources = !s.listsCut && !!c.sources && !sameSet(c.sources, now.resolved.sources ?? []);
  const otherTestbenches = !s.listsCut && !same(c.testbenches, now.resolved.testbenches);
  if (otherSources) settings.push("design files used");
  if (otherTestbenches) settings.push("testbench files used");
  const changes: Change[] = [];
  if (s.designSha256 !== now.design && !otherSources) changes.push(sourceChanged("simulate"));
  if (s.testbenchSha256 !== now.testbench && !otherTestbenches) changes.push(testbenchChanged);
  if (settings.length) changes.push(configurationChanged(settings));
  if (!changes.length && s.listsCut) return unknown("Its files are the current ones, but its settings were too long to compare here.");
  return verdict(run, changes, p.revision);
}

/** Compares stored runs with the project as it is now. A simulation is compared with its own configuration, whichever is selected. */
export async function compareRuns(runs: RunListRow[], p: ProjectNow): Promise<Map<string, Freshness>> {
  const { project } = p;
  const out = new Map<string, Freshness>();
  if (!runs.length) return out;
  const built = buildProjectRequest(project, "compile").request as CompileRequest;
  const text = (names: string[]) => names.map((name) => ({ name, text: project.files[name] }));
  const [compileSha, projectSha] = await Promise.all([filesSha256([...built.files, ...(built.headers ?? [])]), filesSha256(text(hdlFiles(project.files)))]);
  const compileNow: CompileNow = { sha: compileSha, request: built };
  const sims = new Map<string, Promise<SimulationNow | null>>();
  const simNow = (id: string) => {
    if (!sims.has(id)) {
      const config = id === DEFAULT_SIMULATION_ID ? defaultSimulation(project.config) : project.config.simulations.find((x) => x.id === id);
      sims.set(
        id,
        (async () => {
          if (!config) return null;
          const b = buildSimulation(project, config, p.engine);
          const [design, testbench] = await Promise.all([filesSha256(b.designFiles), filesSha256(b.testbenchFiles)]);
          return { design, testbench, resolved: b.resolved };
        })(),
      );
    }
    return sims.get(id)!;
  };
  for (const r of runs) {
    if (r.kind === "compile") out.set(r.id, compareCompile(r, compileNow, p));
    else out.set(r.id, compareSimulation(r, await simNow(readSimulation(r)?.config?.id ?? DEFAULT_SIMULATION_ID), p, projectSha));
  }
  return out;
}

/** "older: source, settings", for a line in a list. Null for a current result. */
export function shortFreshness(f: Freshness | undefined): string | null {
  if (!f || f.state === "current") return null;
  if (f.state === "unknown") return "can't be compared with the current files";
  const names: Record<ChangeKind, string> = { source: "source changed", testbench: "testbench changed", configuration: "settings changed", revision: "" };
  return `not current: ${[...new Set(f.changes.map((c) => names[c.kind]).filter(Boolean))].join(", ")}`;
}
