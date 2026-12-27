/**
 * Simulation configurations: what one simulation runs, and how. A project has the Default Simulation, whose settings
 * are the project's own (the ones Run testbench has always used), and any number of named ones next to it.
 *
 * They are kept in chiplab.project.json with the other settings, so versions, copies, exports and share links carry
 * them and there is no second place where a project's settings live. The file is ordinary project text: never put a
 * password or key in it. looksLikeSecret() refuses the common kinds.
 */
import { isSafePath } from "../compiler/compile-core";
import { LONGEST_RUN_SECONDS } from "../simulation/simulation-limits";
import type { Generation, ProjectConfig } from "../workspace/project-files";

export const DEFAULT_SIMULATION_ID = "";
export const DEFAULT_SIMULATION_NAME = "Default Simulation";
export const MAX_SIMULATIONS = 24;
export const MAX_SEED = 2_147_483_647;
/** The plusarg that carries the seed to the testbench: $value$plusargs("SEED=%d", seed). */
export const SEED_PLUSARG = "SEED";

export interface SimConfig {
  /** "" is the Default Simulation. */
  id: string;
  name: string;
  /** Design files to compile. null: every design source that isn't left out in the project settings. */
  sources: string[] | null;
  /** The design being tested. "" : worked out from the files. */
  designTop: string;
  /** Testbench files compiled together; the first is the main one. Empty: the project's first testbench file. */
  testbenches: string[];
  /** The testbench module that is run. "" : the main testbench file's module. */
  simTop: string;
  /** Simulator adapter id. */
  engine: string;
  generation: Generation;
  includeDirs: string[];
  defines: Record<string, string>;
  /** Parameter overrides, from the simulation top: PARAM, or dut.PARAM. */
  parameters: Record<string, string>;
  plusargs: string[];
  /** Given to the testbench as +SEED=<n>. null: none. */
  seed: number | null;
  simTimeLimit: ProjectConfig["simTimeLimit"];
  runTimeoutSec: number;
  /** Let $dumpfile/$dumpvars write a waveform. */
  waveform: boolean;
}

/** Settings of the Default Simulation that the project's older settings have no field for. */
export interface DefaultSimulationExtras {
  /** Testbench files compiled together with the selected one. */
  testbenches: string[];
  seed: number | null;
  waveform: boolean;
}

export const DEFAULT_ENGINE = "icarus-wasm";
export const DEFAULT_EXTRAS: DefaultSimulationExtras = { testbenches: [], seed: null, waveform: true };

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const text = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : "");
const paths = (v: unknown, max = 64) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && isSafePath(x)).slice(0, max) : []);
const map = (v: unknown): Record<string, string> => (isRecord(v) ? Object.fromEntries(Object.entries(v).slice(0, 64).flatMap(([k, x]) => (typeof x === "string" || typeof x === "number" ? [[k.slice(0, 130), String(x).slice(0, 200)]] : []))) : {});
const seedOf = (v: unknown) => (typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= MAX_SEED ? v : null);

export function parseExtras(v: unknown): DefaultSimulationExtras {
  if (!isRecord(v)) return { ...DEFAULT_EXTRAS };
  return { testbenches: paths(v.testbenches), seed: seedOf(v.seed), waveform: v.waveform !== false };
}

/** Reads one configuration; anything missing or malformed falls back to a safe default. Null: not a configuration at all. */
export function parseSimConfig(v: unknown): SimConfig | null {
  if (!isRecord(v)) return null;
  const name = text(v.name, 80).trim();
  if (!name) return null;
  const lim = isRecord(v.simTimeLimit) ? v.simTimeLimit : null;
  const unit = lim?.unit === "ns" || lim?.unit === "us" || lim?.unit === "ms" ? lim.unit : null;
  const value = typeof lim?.value === "number" && Number.isFinite(lim.value) && lim.value > 0 ? lim.value : null;
  const secs = typeof v.runTimeoutSec === "number" && Number.isFinite(v.runTimeoutSec) ? Math.round(v.runTimeoutSec) : 15;
  return {
    id: text(v.id, 40),
    name,
    sources: Array.isArray(v.sources) ? paths(v.sources) : null,
    designTop: text(v.designTop, 128),
    testbenches: paths(v.testbenches),
    simTop: text(v.simTop, 128),
    engine: text(v.engine, 60) || DEFAULT_ENGINE,
    generation: v.generation === "2005" || v.generation === "2012" ? v.generation : "auto",
    includeDirs: paths(v.includeDirs, 16),
    defines: map(v.defines),
    parameters: map(v.parameters),
    plusargs: Array.isArray(v.plusargs) ? v.plusargs.filter((x): x is string => typeof x === "string").slice(0, 32).map((x) => x.slice(0, 200)) : [],
    seed: seedOf(v.seed),
    simTimeLimit: unit && value ? { value, unit } : null,
    runTimeoutSec: Math.min(LONGEST_RUN_SECONDS, Math.max(5, secs)),
    waveform: v.waveform !== false,
  };
}

/** The named configurations of a project. Ids are unique and never the default's. */
export function parseSimulations(v: unknown): SimConfig[] {
  if (!Array.isArray(v)) return [];
  const seen = new Set<string>([DEFAULT_SIMULATION_ID]);
  const out: SimConfig[] = [];
  for (const x of v.slice(0, MAX_SIMULATIONS)) {
    const c = parseSimConfig(x);
    if (!c || seen.has(c.id)) continue;
    seen.add(c.id);
    out.push(c);
  }
  return out;
}

/** The Default Simulation, read from the project's own settings. */
export function defaultSimulation(c: ProjectConfig): SimConfig {
  return {
    id: DEFAULT_SIMULATION_ID,
    name: DEFAULT_SIMULATION_NAME,
    sources: null,
    designTop: c.top,
    testbenches: c.testbench ? [c.testbench, ...c.defaultSimulation.testbenches.filter((t) => t !== c.testbench)] : c.defaultSimulation.testbenches,
    simTop: c.testbenchTop,
    engine: DEFAULT_ENGINE,
    generation: c.generation,
    includeDirs: c.includeDirs,
    defines: c.defines,
    parameters: c.simParameters,
    plusargs: c.plusargs,
    seed: c.defaultSimulation.seed,
    simTimeLimit: c.simTimeLimit,
    runTimeoutSec: c.runTimeoutSec,
    waveform: c.defaultSimulation.waveform,
  };
}

/** The configuration that is selected now (the default if the selected one is gone). */
export const activeSimulation = (c: ProjectConfig): SimConfig => c.simulations.find((s) => s.id === c.simulation) ?? defaultSimulation(c);

/**
 * The project settings with one configuration changed. The Default Simulation writes to the project's own settings;
 * `allSources` turns its choice of files into the project's "left out" list.
 */
export function withSimulation(c: ProjectConfig, s: SimConfig, allSources: string[]): ProjectConfig {
  if (s.id !== DEFAULT_SIMULATION_ID) return { ...c, simulations: c.simulations.map((x) => (x.id === s.id ? s : x)) };
  return {
    ...c,
    top: s.designTop,
    testbench: s.testbenches[0] ?? "",
    testbenchTop: s.simTop,
    exclude: s.sources ? [...c.exclude.filter((e) => !allSources.includes(e)), ...allSources.filter((f) => !s.sources!.includes(f))] : c.exclude,
    generation: s.generation,
    includeDirs: s.includeDirs,
    defines: s.defines,
    simParameters: s.parameters,
    plusargs: s.plusargs,
    simTimeLimit: s.simTimeLimit,
    runTimeoutSec: s.runTimeoutSec,
    defaultSimulation: { testbenches: s.testbenches.slice(1), seed: s.seed, waveform: s.waveform },
  };
}

export function simulationNameProblem(c: ProjectConfig, name: string, id: string | null): string | null {
  const n = name.trim();
  if (!n) return "Type a name.";
  if (n.length > 80) return "A name can be 80 characters at most.";
  const taken = [{ id: DEFAULT_SIMULATION_ID, name: DEFAULT_SIMULATION_NAME }, ...c.simulations].some((s) => s.id !== id && s.name.toLowerCase() === n.toLowerCase());
  return taken ? "Another simulation configuration already has that name." : null;
}

/** Adds a copy of `from` under a new name and selects it. */
export function addSimulation(c: ProjectConfig, from: SimConfig, name: string, id: string): ProjectConfig {
  return { ...c, simulations: [...c.simulations, { ...from, id, name: name.trim() }], simulation: id };
}

export function removeSimulation(c: ProjectConfig, id: string): ProjectConfig {
  return { ...c, simulations: c.simulations.filter((s) => s.id !== id), simulation: c.simulation === id ? DEFAULT_SIMULATION_ID : c.simulation };
}

/** "Counter (copy)", "Counter (copy 2)". */
export function copyName(c: ProjectConfig, name: string): string {
  const stem = name.slice(0, 66);
  for (let i = 1; ; i++) {
    const n = `${stem} (copy${i > 1 ? ` ${i}` : ""})`;
    if (!simulationNameProblem(c, n, null)) return n;
  }
}

/** Follows a renamed or moved path. `m` gives the new path, or the same one. */
export function movedSimulations(list: SimConfig[], m: (path: string) => string, folder: boolean): SimConfig[] {
  return list.map((s) => ({ ...s, sources: s.sources?.map(m) ?? null, testbenches: s.testbenches.map(m), includeDirs: folder ? s.includeDirs.map(m) : s.includeDirs }));
}

const SECRETS: RegExp[] = [/\bgh[pousr]_[A-Za-z0-9]{20,}/, /\bgithub_pat_[A-Za-z0-9_]{20,}/, /\bsk-[A-Za-z0-9_-]{20,}/, /\bAKIA[0-9A-Z]{16}\b/, /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\./, /-----BEGIN [A-Z ]*PRIVATE KEY/, /\bsb_[a-z]+_[A-Za-z0-9_]{10,}/, /\bAIza[0-9A-Za-z_-]{30,}/, /\bxox[abpr]-[A-Za-z0-9-]{10,}/];

/** The first setting whose value has the form of a real access key, or null. Settings are saved and shared as plain text. */
export function looksLikeSecret(s: Pick<SimConfig, "name" | "defines" | "parameters" | "plusargs">): string | null {
  const hit = (v: string) => SECRETS.some((re) => re.test(v));
  if (hit(s.name)) return "The name";
  for (const [k, v] of Object.entries(s.defines)) if (hit(v)) return `Macro ${k}`;
  for (const [k, v] of Object.entries(s.parameters)) if (hit(v)) return `Parameter ${k}`;
  for (const p of s.plusargs) if (hit(p)) return "A plusarg";
  return null;
}
