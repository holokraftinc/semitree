/**
 * From a project and a simulation configuration to one job for the simulator: which files, in which order, with
 * which tops and settings, and what is wrong with it. Nothing here runs anything.
 *
 * The design top (the RTL module being tested) and the simulation top (the testbench module that drives it) are kept
 * apart all the way through. The simulation top must be declared in a testbench file; a design module is refused.
 */
import type { SourceFile } from "../compiler/compiler-types";
import type { SimulationRequest } from "../simulation/simulation-types";
import { compileOrder, declarations, designTop, generationFor, hdlFiles, includesOf, moduleUses, resolveInclude, sourceFiles, testbenchFiles, type ProjectModule, type ProjectView } from "../workspace/project-build";
import { isHeader, simLimitSeconds, type ProjectConfig } from "../workspace/project-files";
import { looksLikeSecret, MAX_SEED, SEED_PLUSARG, type SimConfig } from "./sim-config";
import type { SimulatorAdapter } from "./sim-types";

export type ConfigField = "sources" | "designTop" | "testbenches" | "simTop" | "engine" | "includeDirs" | "defines" | "parameters" | "plusargs" | "seed" | "limits" | "general";

export interface ConfigIssue {
  level: "error" | "warning";
  field: ConfigField;
  text: string;
}

export interface SimulationJob {
  request: SimulationRequest;
  /** The configuration with every automatic choice written out. */
  resolved: SimConfig;
  /** Design files, with the include files the simulator is given (except those only the testbench uses). */
  designFiles: SourceFile[];
  /** Testbench files, with the include files only they use. */
  testbenchFiles: SourceFile[];
  issues: ConfigIssue[];
}

/** Every include file reached from these files. */
function reachedIncludes(files: Record<string, string>, from: string[], dirs: string[]): Set<string> {
  const seen = new Set<string>();
  const walk = (f: string) => {
    for (const i of includesOf(files[f])) {
      const at = resolveInclude(files, f, i.name, dirs);
      if (at && !seen.has(at)) {
        seen.add(at);
        walk(at);
      }
    }
  };
  from.forEach(walk);
  return seen;
}

/** Modules reached from `top` by instances, going by the text (a file's instances count for all its modules). */
function reachedModules(files: Record<string, string>, mods: ProjectModule[], top: string): Set<string> {
  const byName = new Map(mods.map((m) => [m.name, m]));
  const seen = new Set<string>();
  const todo = [top];
  while (todo.length) {
    const m = byName.get(todo.pop()!);
    if (!m || seen.has(m.name)) continue;
    seen.add(m.name);
    for (const name of moduleUses(m.file, files[m.file]).keys()) if (byName.has(name) && !seen.has(name)) todo.push(name);
  }
  return seen;
}

const readsSeed = (texts: string[]) => texts.some((t) => new RegExp(`\\$value\\$plusargs\\s*\\(\\s*"${SEED_PLUSARG}=`).test(t));
const list = (names: string[]) => (names.length > 3 ? `${names.slice(0, 3).join(", ")} and ${names.length - 3} more` : names.join(", "));

/** The design sources a configuration can choose from (everything the project doesn't leave out, for the default). */
export const chosenSources = (p: ProjectView, s: SimConfig): string[] => s.sources ?? sourceFiles(p);

/** The testbench files a configuration compiles: the chosen ones, else the project's first. */
export const chosenTestbenches = (p: Pick<ProjectView, "files">, s: SimConfig): string[] => (s.testbenches.length ? s.testbenches : testbenchFiles(p.files).slice(0, 1));

/** Modules a configuration's simulation top can be: those its testbench files declare. */
export function simulationTops(p: Pick<ProjectView, "files">, s: SimConfig): ProjectModule[] {
  return chosenTestbenches(p, s)
    .filter((f) => f in p.files && !isHeader(f))
    .flatMap((f) => declarations(f, p.files[f]))
    .filter((m) => m.kind === "module" || m.kind === "program");
}

/** The simulation top when none is chosen: the first module without ports of the main testbench file, else its first module. */
export function automaticSimTop(p: Pick<ProjectView, "files">, s: SimConfig): string | undefined {
  const [main] = chosenTestbenches(p, s);
  const mods = simulationTops(p, s).filter((m) => m.file === main);
  return (mods.find((m) => m.portless) ?? mods[0])?.name;
}

export function buildSimulation(p: ProjectView, s: SimConfig, engine: SimulatorAdapter): SimulationJob {
  const { files } = p;
  const issues: ConfigIssue[] = [];
  const err = (field: ConfigField, text: string) => issues.push({ level: "error", field, text });
  const warn = (field: ConfigField, text: string) => issues.push({ level: "warning", field, text });

  // 1-3. The files.
  const wanted = chosenSources(p, s);
  const wantedTb = chosenTestbenches(p, s);
  const goneSources = wanted.filter((f) => !(f in files));
  const goneTb = wantedTb.filter((f) => !(f in files));
  if (goneSources.length) err("sources", `${list(goneSources)} ${goneSources.length === 1 ? "is" : "are"} chosen as design source, but no longer in the project. Change the design files.`);
  if (goneTb.length) err("testbenches", `${list(goneTb)} ${goneTb.length === 1 ? "is" : "are"} chosen as testbench, but no longer in the project. Choose another testbench.`);
  const sources = wanted.filter((f) => f in files && !isHeader(f));
  const testbenches = wantedTb.filter((f) => f in files && !isHeader(f));
  if (!wanted.length) err("sources", "There are no design files to simulate. Add a .v or .sv file, or choose design files in the configuration.");
  if (!wantedTb.length) err("testbenches", "There is no testbench. A simulation needs one: a module that instantiates the design, drives its inputs and checks its outputs. Create one with + New testbench, or upload one.");
  const both = testbenches.filter((f) => sources.includes(f));
  if (both.length) err("testbenches", `${list(both)} can't be a design file and a testbench at the same time.`);

  // The tops. A name that was chosen is always used, and never swapped for another module.
  const view: ProjectView = { ...p, config: { ...p.config, top: s.designTop, generation: s.generation, exclude: s.sources ? sourceFiles({ ...p, config: { ...p.config, exclude: [] } }).filter((f) => !s.sources!.includes(f)) : p.config.exclude } };
  const dTop = designTop(view) ?? "";
  const designMods = sources.flatMap((f) => declarations(f, files[f]));
  const tbMods = testbenches.flatMap((f) => declarations(f, files[f]));
  const simTop = s.simTop || automaticSimTop(p, s) || "";
  const isModule = (mods: ProjectModule[], name: string) => mods.some((m) => m.name === name && (m.kind === "module" || m.kind === "program"));
  if (s.designTop && sources.length && !isModule(designMods, s.designTop)) err("designTop", `The design top is set to ${s.designTop}, but none of the design files declares a module with that name.`);
  if (testbenches.length) {
    if (!simTop) err("simTop", `${testbenches[0]} doesn't declare a module, so there is nothing to run.`);
    else if (!isModule(tbMods, simTop))
      err("simTop", isModule(designMods, simTop) ? `${simTop} is a design module, not a testbench. The simulation top must be the testbench module that instantiates the design.` : `The simulation top is set to ${simTop}, but the chosen testbench files don't declare it.`);
    else if (sources.length) {
      const reached = reachedModules(files, [...designMods, ...tbMods], simTop);
      if (dTop && isModule(designMods, dTop) && !reached.has(dTop)) warn("designTop", `${simTop} doesn't seem to instantiate ${dTop}, so this run may not test it.`);
      const mod = tbMods.find((m) => m.name === simTop);
      if (mod && !mod.portless) warn("simTop", `${simTop} has ports. Nothing drives the inputs of a simulation top.`);
    }
  }

  // 4. Includes. The text can hold an `include the compiler never reaches (inside `ifdef), so these only warn.
  const chosen = [...sources, ...testbenches.filter((f) => !both.includes(f))];
  const known = new Set(Object.keys(files).flatMap((f) => f.split("/").slice(0, -1).map((_, i, a) => a.slice(0, i + 1).join("/"))));
  for (const d of s.includeDirs) if (d && !known.has(d) && !p.config.folders.includes(d)) warn("includeDirs", `The include folder ${d} isn't in the project.`);
  const fromDesign = reachedIncludes(files, sources, s.includeDirs);
  const fromTb = reachedIncludes(files, testbenches, s.includeDirs);
  for (const f of [...chosen, ...fromDesign, ...fromTb].filter((x, i, a) => a.indexOf(x) === i))
    for (const i of includesOf(files[f])) if (!resolveInclude(files, f, i.name, s.includeDirs)) warn("includeDirs", `${f}:${i.line} includes ${i.name}, which isn't in the project or its include folders.`);

  // 5. The settings.
  if (s.engine !== engine.id) err("engine", "This configuration names a simulation engine that isn't available here. Choose the engine again.");
  const generation = generationFor(view, chosen);
  if (!engine.languages.includes(generation)) err("engine", `${engine.label} doesn't support this language version.`);
  if (s.seed !== null && (!Number.isInteger(s.seed) || s.seed < 0 || s.seed > MAX_SEED)) err("seed", `The seed must be a whole number from 0 to ${MAX_SEED.toLocaleString("en")}.`);
  const ownSeed = s.plusargs.some((a) => a.startsWith(`+${SEED_PLUSARG}=`));
  if (s.seed !== null && ownSeed) err("seed", `The seed is set twice: here and as a +${SEED_PLUSARG} plusarg. Remove one.`);
  if (s.seed !== null && testbenches.length && !readsSeed([...testbenches, ...fromTb].map((f) => files[f]))) warn("seed", `The testbench doesn't read the seed, so it changes nothing. Read it with $value$plusargs("${SEED_PLUSARG}=%d", seed), then use $random(seed).`);
  if (s.runTimeoutSec > engine.limits.maxRunSeconds) warn("limits", `A run is stopped after ${engine.limits.maxRunSeconds} seconds here. This configuration allows ${s.runTimeoutSec}, which the Mac app can use.`);
  const secret = looksLikeSecret(s);
  if (secret) err("general", `${secret} looks like a real access key. Settings are saved with the project as plain text, so remove it.`);

  const compiled = compileOrder(files, chosen, s);
  const headers = hdlFiles(files).filter(isHeader);
  const file = (name: string): SourceFile => ({ name, text: files[name] });
  const maxSimSeconds = simLimitSeconds({ simTimeLimit: s.simTimeLimit } as ProjectConfig);
  const plusargs = [...s.plusargs, ...(s.seed !== null && !ownSeed ? [`+${SEED_PLUSARG}=${s.seed}`] : [])];
  const request: SimulationRequest = {
    files: compiled.map(file),
    headers: headers.map(file),
    includeDirs: s.includeDirs,
    defines: s.defines,
    parameters: s.parameters,
    top: simTop || undefined,
    generation,
    warnings: p.config.warnings,
    plusargs,
    ...(maxSimSeconds ? { maxSimSeconds } : {}),
    ...(s.waveform ? {} : { waveform: false }),
  };
  if (!issues.some((i) => i.level === "error")) {
    const refused = engine.validate(request);
    if (refused) err("general", refused);
  }
  const tbOnly = headers.filter((h) => fromTb.has(h) && !fromDesign.has(h));
  return {
    request,
    resolved: { ...s, runTimeoutSec: Math.min(s.runTimeoutSec, engine.limits.maxRunSeconds), sources, testbenches, designTop: dTop, simTop, generation },
    designFiles: [...sources, ...headers.filter((h) => !tbOnly.includes(h))].sort().map(file),
    testbenchFiles: [...testbenches, ...tbOnly].sort().map(file),
    issues,
  };
}
