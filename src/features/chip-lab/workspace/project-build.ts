/**
 * From a workspace project (files + settings) to a compile or simulation request, and from a result back to
 * what the workspace shows and records: a status class (syntax error, elaboration error, ...), diagnostics tied to
 * project files, and the text of the run log.
 *
 * The compiler sees the project exactly as the explorer shows it: every file at its own path in one folder tree,
 * so messages name real project paths ("rtl/alu.v:12") and `include "defs.vh" resolves the way it would on a
 * desktop (the including file's folder first, then the include folders, then the project root).
 */
import { place } from "@/features/chip-lab/platform/words";
import type { CompileRequest, CompileResult, Diagnostic, SourceFile, VerilogGeneration } from "../compiler/compiler-types";
import { stripComments } from "../compiler/error-explainer";
import type { SimulationRequest, SimulationResult } from "../simulation/simulation-types";
import { baseName, folderOf, isHeader, isHdl, isSystemVerilog, isUnder, projectTypeOf, roleOf, simLimitSeconds, type ProjectConfig } from "./project-files";

export interface ProjectModule {
  name: string;
  file: string;
  line: number;
  /** Declared with no ports, which is how testbenches are usually written. */
  portless: boolean;
  kind: "module" | "package" | "interface" | "program";
}

/** What a file declares, and every name it uses the way an instance is written ("name inst (" or "name #("). */
interface FileFacts {
  text: string;
  decls: ProjectModule[];
  /** Name -> first line it is used on. Names of functions, macros and so on can be here too: look names up, don't list them. */
  uses: Map<string, number>;
}

/** Reading a file's facts takes a pass over its text, and the workspace asks again after every edit elsewhere. */
const factsByPath = new Map<string, FileFacts>();
const FACTS_KEPT = 256;

function factsOf(path: string, text: string): FileFacts {
  const hit = factsByPath.get(path);
  if (hit && hit.text === text) return hit;
  const code = stripComments(text);
  const facts: FileFacts = { text, decls: readDeclarations(path, code), uses: readUses(code) };
  if (factsByPath.size >= FACTS_KEPT) factsByPath.clear();
  factsByPath.set(path, facts);
  return facts;
}

function readUses(code: string): Map<string, number> {
  const out = new Map<string, number>();
  const re = /\b([A-Za-z_][A-Za-z0-9_$]*)\s*(?=#\s*\(|\s[A-Za-z_][A-Za-z0-9_$]*\s*(?:\[[^\];]*\]\s*)?\()/g;
  let line = 1;
  let at = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(code))) {
    if (out.has(m[1])) continue;
    // "module counter #(" declares counter; it doesn't use it.
    if (/\b(module|macromodule|interface|program)\s+(?:automatic\s+|static\s+)?$/.test(code.slice(Math.max(0, m.index - 40), m.index))) continue;
    for (; at < m.index; at++) if (code.charCodeAt(at) === 10) line++;
    out.set(m[1], line);
  }
  return out;
}

/** Modules, packages, interfaces and programs declared in a file (comments ignored). */
export const declarations = (path: string, text: string): ProjectModule[] => factsOf(path, text).decls;

/** Names a file uses the way an instance is written, with the first line of each. Look names up; don't list them. */
export const moduleUses = (path: string, text: string): ReadonlyMap<string, number> => factsOf(path, text).uses;

function readDeclarations(path: string, code: string): ProjectModule[] {
  const out: ProjectModule[] = [];
  const re = /\b(module|macromodule|package|interface|program)\s+(?:automatic\s+|static\s+)?([A-Za-z_][A-Za-z0-9_$]*)\s*([^;]*?);/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(code))) {
    const kind = m[1] === "macromodule" ? "module" : (m[1] as ProjectModule["kind"]);
    const header = m[3];
    const line = code.slice(0, m.index).split("\n").length;
    out.push({ name: m[2], file: path, line, kind, portless: !/\(/.test(header.replace(/#\s*\([^)]*\)/, "")) || /\(\s*\)/.test(header) });
  }
  return out;
}

export interface ProjectView {
  files: Record<string, string>;
  config: ProjectConfig;
  /** The design row's top_module, used when the settings name none. */
  rowTop?: string | null;
  /** The project's main language (the design row's language). */
  language?: string | null;
}

export const hdlFiles = (files: Record<string, string>) => Object.keys(files).filter(isHdl).sort();

export function allDeclarations(files: Record<string, string>): ProjectModule[] {
  return hdlFiles(files)
    .filter((p) => !isHeader(p))
    .flatMap((p) => declarations(p, files[p]));
}

/** Testbench files, by the naming rule. */
export const testbenchFiles = (files: Record<string, string>) => hdlFiles(files).filter((p) => roleOf(p) === "testbench");

/** Source files Compile and Run use: every non-testbench .v/.sv file that isn't left out in the settings. */
export const sourceFiles = (p: Pick<ProjectView, "files" | "config">) => hdlFiles(p.files).filter((f) => !isHeader(f) && roleOf(f) === "source" && !p.config.exclude.includes(f));

/** Design modules no other design module instantiates: the possible tops, in file order. */
export function rootModules(p: ProjectView): ProjectModule[] {
  const src = sourceFiles(p);
  const mods = src.flatMap((f) => declarations(f, p.files[f])).filter((m) => m.kind === "module");
  const used = new Set<string>();
  for (const f of src) for (const name of factsOf(f, p.files[f]).uses.keys()) used.add(name);
  return mods.filter((m) => !used.has(m.name));
}

/** The design top the files suggest when none is chosen: a module nothing else instantiates. */
export function automaticTop(p: ProjectView): string | undefined {
  const roots = rootModules(p);
  // The design row's top (from its template, or from when it was made) if it is still a root.
  if (p.rowTop && roots.some((m) => m.name === p.rowTop)) return p.rowTop;
  if (roots.length) return roots[0].name;
  const mods = allDeclarations(p.files).filter((m) => m.kind === "module" && !p.config.exclude.includes(m.file));
  if (p.rowTop && mods.some((m) => m.name === p.rowTop)) return p.rowTop;
  return mods.find((m) => roleOf(m.file) === "source")?.name ?? mods[0]?.name;
}

/**
 * The design top. A name chosen in the settings is always the answer, even when no file declares it any more: the
 * compile then fails and says so. It is never swapped for another module, which would report success for a design
 * the learner didn't ask about.
 */
export const designTop = (p: ProjectView): string | undefined => p.config.top || automaticTop(p);

/** Whether a name is declared as a module in the files Compile uses. A guess from the text; only a compile proves it. */
export const isDeclaredModule = (p: ProjectView, name: string) => sourceFiles(p).some((f) => declarations(f, p.files[f]).some((m) => m.kind === "module" && m.name === name));

/** The testbench to simulate: the chosen file (if it still exists), else the first testbench file. */
export function selectedTestbench(p: ProjectView): string | undefined {
  const tbs = testbenchFiles(p.files);
  return p.config.testbench && tbs.includes(p.config.testbench) ? p.config.testbench : tbs[0];
}

/** The top module for simulation: the chosen one (even if it is gone, as for the design top), else the testbench file's first port-less module, else its first. */
export function testbenchTop(p: ProjectView): string | undefined {
  if (p.config.testbenchTop) return p.config.testbenchTop;
  const tb = selectedTestbench(p);
  if (!tb) return undefined;
  const all = allDeclarations(p.files).filter((m) => m.kind === "module" || m.kind === "program");
  const mods = all.filter((m) => m.file === tb);
  return (mods.find((m) => m.portless) ?? mods[0])?.name;
}

/** Verilog-2005, or SystemVerilog-2012 when chosen or when any compiled file (or include) is SystemVerilog. */
export function generationFor(p: ProjectView, paths: string[]): VerilogGeneration {
  if (p.config.generation !== "auto") return p.config.generation;
  if (p.language === "systemverilog") return "2012";
  return paths.some(isSystemVerilog) || Object.keys(p.files).some((f) => isHeader(f) && isSystemVerilog(f)) ? "2012" : "2005";
}

/** Names a file gives to, and takes from, the files compiled after or before it (packages, macros, shared types). */
export interface OrderFacts {
  /** `define names, typedefs and constants declared outside any module or package. */
  gives: Set<string>;
  /** Packages it imports or refers to with "name::", and the first line of each. */
  packages: Map<string, number>;
  macrosUsed: Set<string>;
  words: Set<string>;
}

const DIRECTIVES = new Set("define undef include ifdef ifndef elsif else endif timescale default_nettype resetall celldefine endcelldefine line pragma begin_keywords end_keywords undefineall unconnected_drive nounconnected_drive __FILE__ __LINE__".split(" "));
const orderCache = new Map<string, { text: string; facts: OrderFacts }>();

export function orderFacts(path: string, text: string): OrderFacts {
  const hit = orderCache.get(path);
  if (hit && hit.text === text) return hit.facts;
  const code = stripComments(text);
  const facts: OrderFacts = { gives: new Set(), packages: new Map(), macrosUsed: new Set(), words: new Set() };
  for (const m of code.matchAll(/`define\s+([A-Za-z_]\w*)/g)) facts.gives.add(`\`${m[1]}`);
  for (const m of code.matchAll(/`([A-Za-z_]\w*)/g)) if (!DIRECTIVES.has(m[1])) facts.macrosUsed.add(m[1]);
  let line = 1;
  let at = 0;
  for (const m of code.matchAll(/\b([A-Za-z_]\w*)\s*::/g)) {
    for (; at < m.index; at++) if (code.charCodeAt(at) === 10) line++;
    if (!facts.packages.has(m[1])) facts.packages.set(m[1], line);
  }
  const outside = code.replace(/\b(module|macromodule|package|interface|program)\b[\s\S]*?\bend\1\b/g, " ").replace(/\bmacromodule\b[\s\S]*?\bendmodule\b/g, " ");
  for (const m of outside.matchAll(/\btypedef\b[^;{]*\{[^}]*\}\s*([A-Za-z_]\w*)\s*;|\btypedef\b[^;{]*?([A-Za-z_]\w*)\s*;|\b(?:localparam|parameter)\b[^;=]*?([A-Za-z_]\w*)\s*=/g)) facts.gives.add((m[1] ?? m[2] ?? m[3])!);
  for (const m of code.matchAll(/[A-Za-z_]\w*/g)) facts.words.add(m[0]);
  if (orderCache.size >= FACTS_KEPT) orderCache.clear();
  orderCache.set(path, { text, facts });
  return facts;
}

export interface OrderedFiles {
  order: string[];
  /** Files that must come after others, and why, e.g. { file: "top.sv", after: "pkg.sv", because: "package types_pkg" }. */
  reasons: { file: string; after: string; because: string }[];
  /** Files that need each other, so no order satisfies them all. */
  cycle: string[];
}

/**
 * The order files are given to the compiler, which reads them as one text from first to last. Modules can be used
 * before they are declared, so they don't matter here. Three things must come first, and decide the order:
 * packages, `define macros (used too early, a macro is silently empty), and types or constants declared outside any
 * module. Files no rule separates keep a fixed order: packages, design files, testbenches, each by name, so a run is
 * repeatable.
 */
export function orderFiles(files: Record<string, string>, paths: string[], opts: { includeDirs?: string[]; defines?: Record<string, string> } = {}): OrderedFiles {
  const rank = (p: string) => (declarations(p, files[p]).some((d) => d.kind === "package") ? 0 : roleOf(p) === "testbench" ? 2 : 1);
  const base = [...paths].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b, "en"));
  /** A file and every include file it pulls in. */
  const withIncludes = (p: string): OrderFacts[] => {
    const seen = new Set<string>();
    const walk = (f: string) => {
      if (seen.has(f)) return;
      seen.add(f);
      for (const i of includesOf(files[f])) {
        const at = resolveInclude(files, f, i.name, opts.includeDirs ?? []);
        if (at) walk(at);
      }
    };
    walk(p);
    return [...seen].map((f) => orderFacts(f, files[f]));
  };
  const facts = new Map(base.map((p) => [p, withIncludes(p)]));
  const packageIn = new Map<string, string>();
  const givenBy = new Map<string, string>();
  for (const p of base) {
    for (const d of declarations(p, files[p])) if (d.kind === "package" && !packageIn.has(d.name)) packageIn.set(d.name, p);
    for (const f of facts.get(p)!) for (const g of f.gives) if (!givenBy.has(g)) givenBy.set(g, p);
  }
  const needs = new Map<string, Map<string, string>>();
  for (const p of base) {
    const need = new Map<string, string>();
    const own = new Set(facts.get(p)!.flatMap((f) => [...f.gives]));
    const add = (from: string | undefined, because: string) => from && from !== p && !need.has(from) && need.set(from, because);
    for (const f of facts.get(p)!) {
      for (const name of f.packages.keys()) add(packageIn.get(name), `package ${name}`);
      for (const name of f.macrosUsed) if (!own.has(`\`${name}`) && !(name in (opts.defines ?? {}))) add(givenBy.get(`\`${name}`), `macro ${name}`);
      for (const [name, from] of givenBy) if (!name.startsWith("`") && !own.has(name) && f.words.has(name)) add(from, `${name}`);
    }
    needs.set(p, need);
  }
  const order: string[] = [];
  const cycle: string[] = [];
  const left = new Set(base);
  while (left.size) {
    const ready = [...left].find((p) => [...needs.get(p)!.keys()].every((n) => !left.has(n)));
    const next = ready ?? [...left][0];
    if (!ready) cycle.push(next);
    order.push(next);
    left.delete(next);
  }
  const reasons = order.flatMap((file) => [...needs.get(file)!].map(([after, because]) => ({ file, after, because })));
  return { order, reasons, cycle };
}

export const compileOrder = (files: Record<string, string>, paths: string[], opts?: { includeDirs?: string[]; defines?: Record<string, string> }): string[] => orderFiles(files, paths, opts).order;

export type RunTarget = "compile" | "simulate";

export interface BuiltProjectRequest {
  request: SimulationRequest;
  /** Files compiled, in order (project paths). */
  compiled: string[];
  /** Why there is nothing to run, if so. */
  problem?: string;
}

// ---------------------------------------------------------------------------------------------- project checks

/** `include lines of a file, as written (the text between the quotes). */
export function includesOf(text: string): { name: string; line: number }[] {
  const out: { name: string; line: number }[] = [];
  if (!text.includes("`include")) return out;
  text.split("\n").forEach((l, i) => {
    const m = /^\s*`include\s+"([^"]+)"/.exec(l);
    if (m) out.push({ name: m[1], line: i + 1 });
  });
  return out;
}

const joinPath = (dir: string, name: string): string | null => {
  const out: string[] = [];
  for (const s of `${dir ? `${dir}/` : ""}${name}`.split("/")) {
    if (s === "" || s === ".") continue;
    if (s === "..") {
      if (!out.length) return null;
      out.pop();
    } else out.push(s);
  }
  return out.join("/");
};

/** The project file an `include finds, searching in the compiler's order, or null. */
export function resolveInclude(files: Record<string, string>, from: string, name: string, includeDirs: string[]): string | null {
  for (const d of [folderOf(from), ...includeDirs, ""]) {
    const p = joinPath(d, name);
    if (p && p in files) return p;
  }
  return null;
}

const unresolved = (files: Record<string, string>, dirs: string[]) => {
  const out: { file: string; name: string }[] = [];
  for (const f of hdlFiles(files)) for (const i of includesOf(files[f])) if (!resolveInclude(files, f, i.name, dirs)) out.push({ file: f, name: i.name });
  return out;
};

/**
 * Include folders to add so a move or rename doesn't break an `include that worked before it. Only includes the
 * move broke are looked at, and a folder is added only when exactly one place in the project has the file.
 */
export function includeDirsAfterMove(before: { files: Record<string, string>; dirs: string[] }, after: { files: Record<string, string>; dirs: string[] }): string[] {
  const was = unresolved(before.files, before.dirs).length;
  const now = unresolved(after.files, after.dirs);
  if (now.length <= was) return [];
  const add: string[] = [];
  for (const u of now) {
    const hits = Object.keys(after.files).filter((p) => p.endsWith(`/${u.name}`));
    if (hits.length !== 1) continue;
    const dir = hits[0].slice(0, -u.name.length - 1);
    if (!after.dirs.includes(dir) && !add.includes(dir) && after.dirs.length + add.length < 16) add.push(dir);
  }
  return unresolved(after.files, [...after.dirs, ...add]).length < now.length ? add : [];
}

export interface ProjectCheck {
  id: "top-missing" | "testbench-top-missing" | "duplicate-module" | "ambiguous-include" | "type-mismatch" | "missing-setting" | "several-tops";
  level: "error" | "warning" | "info";
  text: string;
}

/** Module, package or interface names declared more than once among the files compiled together. */
export function duplicateDeclarations(files: Record<string, string>, compiled: string[]): { name: string; kind: string; places: ProjectModule[] }[] {
  const by = new Map<string, ProjectModule[]>();
  for (const f of compiled) for (const d of declarations(f, files[f])) by.set(d.name, [...(by.get(d.name) ?? []), d]);
  return [...by].filter(([, v]) => v.length > 1).map(([name, places]) => ({ name, kind: places[0].kind, places }));
}

/** What looks wrong with the project's set-up, found by reading the files. A compile still has the last word. */
export function projectChecks(p: ProjectView, compiled: string[]): ProjectCheck[] {
  const out: ProjectCheck[] = [];
  const c = p.config;
  if (c.top && !isDeclaredModule(p, c.top)) out.push({ id: "top-missing", level: "error", text: `The top module is set to ${c.top}, but no source file declares a module with that name. Pick another top module, or Automatic.` });
  const all = allDeclarations(p.files);
  if (c.testbenchTop && !all.some((m) => m.name === c.testbenchTop)) out.push({ id: "testbench-top-missing", level: "error", text: `The testbench top is set to ${c.testbenchTop}, but no file declares it.` });
  for (const d of duplicateDeclarations(p.files, compiled))
    out.push({ id: "duplicate-module", level: "error", text: `The ${d.kind} ${d.name} is declared ${d.places.length} times: ${d.places.map((x) => `${x.file}:${x.line}`).join(", ")}. Rename one, or leave one of the files out of the compile.` });
  const headers = new Map<string, string[]>();
  for (const f of Object.keys(p.files)) if (isHeader(f)) headers.set(baseName(f), [...(headers.get(baseName(f)) ?? []), f]);
  for (const [name, at] of headers) {
    if (at.length < 2) continue;
    const users = hdlFiles(p.files).filter((f) => includesOf(p.files[f]).some((i) => i.name === name));
    if (users.length) out.push({ id: "ambiguous-include", level: "warning", text: `${at.length} include files are called ${name} (${at.join(", ")}). ${users[0]} gets ${resolveInclude(p.files, users[0], name, c.includeDirs) ?? "none of them"}.` });
  }
  const known = new Set(Object.keys(p.files).map(folderOf).flatMap((f) => f.split("/").map((_, i, a) => a.slice(0, i + 1).join("/"))));
  for (const d of c.includeDirs) if (d && !known.has(d) && !c.folders.includes(d)) out.push({ id: "missing-setting", level: "warning", text: `The include folder ${d} isn't in the project.` });
  if (c.testbench && !(c.testbench in p.files)) out.push({ id: "missing-setting", level: "warning", text: `The chosen testbench ${c.testbench} isn't in the project, so the first testbench is used.` });
  if (!c.top) {
    const roots = rootModules(p);
    if (roots.length > 1) out.push({ id: "several-tops", level: "info", text: `${roots.length} modules could be the top (${roots.slice(0, 5).map((m) => m.name).join(", ")}${roots.length > 5 ? ", …" : ""}). ${automaticTop(p)} is used until you pick one.` });
  }
  if (c.projectType) {
    const found = projectTypeOf({ ...c, projectType: "" }, Object.keys(p.files).filter((f) => !c.exclude.includes(f)), p.language);
    if (c.projectType === "verilog" && found !== "verilog") out.push({ id: "type-mismatch", level: "info", text: "This is a Verilog project, but it has SystemVerilog files (.sv or .svh). They are compiled as SystemVerilog." });
  }
  return out;
}

/** What still depends on a file or folder that is about to be deleted, in plain words. Empty: nothing found. */
export function deleteWarnings(p: ProjectView, path: string, kind: "file" | "folder"): string[] {
  const out: string[] = [];
  const c = p.config;
  const gone = Object.keys(p.files).filter((f) => isUnder(f, path, kind));
  const left = Object.keys(p.files).filter((f) => !gone.includes(f) && isHdl(f));
  const names = gone.filter((f) => isHdl(f) && !isHeader(f)).flatMap((f) => declarations(f, p.files[f]));
  const stillThere = new Set(left.filter((f) => !isHeader(f)).flatMap((f) => declarations(f, p.files[f]).map((d) => d.name)));
  if (c.top && names.some((m) => m.name === c.top) && !stillThere.has(c.top)) out.push(`It declares ${c.top}, the project's top module.`);
  if (c.testbench && gone.includes(c.testbench)) out.push(`${c.testbench} is the testbench chosen in the settings.`);
  if (kind === "folder") for (const d of c.includeDirs) if (isUnder(d, path, kind)) out.push(`${d} is one of the project's include folders.`);
  for (const m of names) {
    if (stillThere.has(m.name)) continue;
    const users = left.filter((f) => factsOf(f, p.files[f]).uses.has(m.name) || (m.kind === "package" && new RegExp(`\\b${m.name.replace(/\$/g, "\\$")}\\s*::`).test(p.files[f])));
    if (users.length) out.push(`${users.slice(0, 3).join(", ")}${users.length > 3 ? ` and ${users.length - 3} more` : ""} use${users.length === 1 ? "s" : ""} ${m.name}.`);
  }
  for (const f of left)
    for (const i of includesOf(p.files[f])) {
      const at = resolveInclude(p.files, f, i.name, c.includeDirs);
      if (at && gone.includes(at)) out.push(`${f} includes ${at} (line ${i.line}).`);
    }
  return [...new Set(out)];
}

/**
 * Both compile every Verilog/SystemVerilog source (except any left out in the settings) plus the selected testbench file. Other testbench files are
 * left out, so two testbenches can both define a module called tb (they would clash if compiled together).
 * compile:  elaborated from the design top (the testbench is parsed, so its syntax is checked too).
 * simulate: elaborated from the testbench top, then run.
 * Include files (.vh/.svh) are never compiled on their own; they are written beside the sources for `include.
 */
export function buildProjectRequest(p: ProjectView, target: RunTarget): BuiltProjectRequest {
  const hdl = hdlFiles(p.files);
  const sources = sourceFiles(p);
  const tb = selectedTestbench(p);
  const chosen = [...sources, ...(tb ? [tb] : [])];
  const compiled = compileOrder(p.files, chosen, p.config);
  const headers: SourceFile[] = hdl.filter(isHeader).map((f) => ({ name: f, text: p.files[f] }));
  const top = target === "compile" ? designTop(p) : testbenchTop(p);
  const generation = generationFor(p, compiled);
  const base: CompileRequest = {
    files: compiled.map((f) => ({ name: f, text: p.files[f] })),
    headers,
    includeDirs: p.config.includeDirs,
    defines: p.config.defines,
    // Each target overrides parameters of the top it elaborates: the design top, or the testbench top.
    parameters: target === "compile" ? p.config.parameters : p.config.simParameters,
    top,
    generation,
    warnings: p.config.warnings,
  };
  let problem: string | undefined;
  if (compiled.length === 0) problem = "There are no Verilog or SystemVerilog source files to compile. Add a .v or .sv file.";
  else if (target === "simulate" && !tb) problem = "There is no testbench to run. Add a testbench file (a name ending in _tb.v or _tb.sv, or starting with tb_).";
  // No top found (a file too broken to read its module line): compile anyway, the compiler picks the root modules
  // itself, and its messages say what is wrong.
  const request: SimulationRequest =
    target === "simulate"
      ? { ...base, plusargs: p.config.plusargs, ...(simLimitSeconds(p.config) ? { maxSimSeconds: simLimitSeconds(p.config) } : {}) }
      : base;
  return { request, compiled, problem };
}

// ---------------------------------------------------------------------------------------------- results

/** A compiler file name back to a project path ("./rtl/a.v", "/work/rtl/a.v" -> "rtl/a.v"). */
export function projectPath(file: string | null, files: Record<string, string>): string | null {
  if (!file) return null;
  const clean = file.replace(/^\/work\//, "").replace(/^(\.\/)+/, "");
  if (clean in files) return clean;
  // An include found through an include folder may be reported by its bare name.
  const byName = Object.keys(files).filter((p) => p.split("/").pop() === clean.split("/").pop());
  return byName.length === 1 ? byName[0] : null;
}

export type CompileClass = "success" | "preprocess-error" | "syntax-error" | "elaboration-error" | "failed" | "unsupported" | "rejected" | "cancelled" | "timeout" | "crashed";

export const COMPILE_CLASS_TEXT: Record<CompileClass, string> = {
  success: "Compiled successfully",
  "preprocess-error": "Preprocessor error (include or macro)",
  "syntax-error": "Syntax error",
  "elaboration-error": "Elaboration error",
  failed: "Compile failed",
  unsupported: "Uses a language feature Chip Lab doesn't support",
  rejected: "Not compiled",
  cancelled: "Cancelled",
  timeout: "Stopped: time limit",
  crashed: "The compiler stopped unexpectedly",
};

const SYNTAX = /syntax error|I give up\.|Invalid module item|error in .*(item|expression|declaration|statement)|Malformed/i;

/**
 * Which kind of failure a compile was. How far it got comes from the compiler's own stage announcements
 * (CompileResult.stages), not from the wording of its messages:
 *   preprocessing failed                     -> preprocess-error (missing include file, bad macro)
 *   parsing failed, only "sorry:" messages   -> unsupported (a language feature this compiler doesn't have)
 *   parsing failed                           -> syntax-error, or failed for errors that aren't about syntax
 *                                               (such as a module declared twice)
 *   parsed, elaboration failed               -> elaboration-error (unknown module, missing port, undeclared name)
 */
export function classifyCompile(r: CompileResult): CompileClass {
  if (r.outcome === "success") return "success";
  if (r.outcome !== "failed") return r.outcome;
  if (r.stage === "preprocess") return "preprocess-error";
  const bad = r.diagnostics.filter((d) => d.severity === "error" || d.severity === "sorry");
  if (bad.length && bad.every((d) => d.severity === "sorry")) return "unsupported";
  if (r.stages?.parsed) return r.stages.elaborated ? "failed" : "elaboration-error";
  return SYNTAX.test(`${r.stderr}\n${r.stdout}`) ? "syntax-error" : "failed";
}

export interface ProjectDiagnostic extends Diagnostic {
  /** Project file the message is about (null if it names none, or a file not in the project). */
  path: string | null;
}

export function projectDiagnostics(r: CompileResult | null | undefined, files: Record<string, string>): ProjectDiagnostic[] {
  if (!r) return [];
  // Icarus sometimes prints the same message twice (one per pass); show it once.
  const seen = new Set<string>();
  return r.diagnostics
    .filter((d) => {
      const k = `${d.severity}|${d.file}|${d.line}|${d.message}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    })
    .map((d) => {
      const path = projectPath(d.file, files);
      return { ...d, path, line: path ? includeLine(d, files[path]) : d.line };
    });
}

/**
 * The preprocessor reports a missing include one line after the `include (it has already moved on). Point at the
 * `include line itself: the nearest line at or before the reported one that includes that file.
 */
function includeLine(d: Diagnostic, text: string): number | null {
  const m = /^Include file (.+?) not found/.exec(d.message);
  if (!m || !d.line) return d.line;
  const lines = text.split("\n");
  const name = m[1].split("/").pop()!;
  for (let n = Math.min(d.line, lines.length); n >= Math.max(1, d.line - 2); n--) if (lines[n - 1].includes("`include") && lines[n - 1].includes(name)) return n;
  return d.line;
}

export type SimClass = "completed" | "limit" | "compile-failed" | "unsupported" | "rejected" | "cancelled" | "timeout" | "crashed";

export function classifySimulation(r: SimulationResult): SimClass {
  return r.outcome;
}

/** One line for the status bar and the history list. A completed run is never called a pass on its own. */
export function simulationStatusText(r: SimulationResult): string {
  switch (r.outcome) {
    case "completed": {
      const how = r.endReason === "finish" ? "$finish" : r.endReason === "stop" ? "$stop" : r.endReason === "fatal" ? "$fatal" : "no more events";
      return `Simulation ran to the end (${how}) · test result ${r.verdict.verdict}`;
    }
    case "limit":
      return `Stopped by a limit (${r.limit}) · test result ${r.verdict.verdict}`;
    case "compile-failed":
      return "Didn't compile, so nothing was simulated";
    case "cancelled":
      return "Simulation cancelled";
    case "timeout":
      return "Stopped: wall-clock time limit";
    case "rejected":
      return "Not run";
    case "crashed":
      return "The simulator stopped unexpectedly";
  }
}

// ---------------------------------------------------------------------------------------------- run log

const hr = "-".repeat(72);

/** The full text kept in Storage for a run: settings, every stream as printed, and the result. */
export function runLogText(opts: {
  kind: RunTarget;
  project: string;
  when: Date;
  engine: string;
  engineVersion: string;
  request: SimulationRequest;
  compile: CompileResult | null;
  compileClass: CompileClass | null;
  sim?: SimulationResult | null;
  note?: string;
}): string {
  const r = opts.request;
  const lines: string[] = [
    `Semitree Chip Lab ${opts.kind === "compile" ? "compile" : "simulation"} log`,
    `Project:   ${opts.project}`,
    `Time:      ${opts.when.toISOString()}`,
    `Engine:    ${opts.engine} (${opts.engineVersion}), ${place.ranIn}`,
    `Standard:  ${r.generation === "2012" ? "SystemVerilog (IEEE 1800-2012)" : "Verilog (IEEE 1364-2005)"}`,
    `Top:       ${r.top ?? "(automatic)"}`,
    `Files:     ${r.files.map((f) => f.name).join(", ")}`,
  ];
  if (r.headers?.length) lines.push(`Includes:  ${r.headers.map((f) => f.name).join(", ")}`);
  if (r.includeDirs?.length) lines.push(`Include folders: ${r.includeDirs.join(", ")}`);
  if (r.defines && Object.keys(r.defines).length) lines.push(`Macros:    ${Object.entries(r.defines).map(([k, v]) => (v ? `${k}=${v}` : k)).join(" ")}`);
  if (r.parameters && Object.keys(r.parameters).length) lines.push(`Parameters: ${Object.entries(r.parameters).map(([k, v]) => `${k}=${v}`).join(" ")}`);
  if (r.plusargs?.length) lines.push(`Plusargs:  ${r.plusargs.join(" ")}`);
  if (r.maxSimSeconds) lines.push(`Sim time limit: ${r.maxSimSeconds} s`);
  if (opts.note) lines.push("", opts.note);
  const c = opts.compile;
  if (c) {
    lines.push("", hr, `COMPILE: ${opts.compileClass ? COMPILE_CLASS_TEXT[opts.compileClass] : c.outcome} · stage ${c.stage} · exit code ${c.exitCode ?? "-"} · ${Math.round(c.durationMs)} ms`);
    if (c.message) lines.push(c.message);
    lines.push("[stderr]", c.stderr.trimEnd() || "(empty)", "[stdout]", c.stdout.trimEnd() || "(empty)");
  }
  const s = opts.sim;
  if (s && opts.kind === "simulate" && s.outcome !== "compile-failed") {
    lines.push("", hr, `SIMULATION: ${simulationStatusText(s)} · exit code ${s.exitCode ?? "-"} · ${Math.round(s.durationMs)} ms`);
    if (s.simTime && s.precisionSeconds) lines.push(`Simulated time reached: ${s.simTime} steps of ${s.precisionSeconds} s`);
    if (s.message) lines.push(s.message);
    lines.push("[stdout]", (s.streams?.stdout ?? s.stdout).trimEnd() || "(empty)");
    lines.push("[stderr]", (s.streams?.stderr ?? "").trimEnd() || "(empty)");
    if (s.stdoutCut) lines.push("(output was cut at the Chip Lab limit)");
    lines.push("", `TEST RESULT: ${s.verdict.verdict} · ${s.verdict.passed} passed · ${s.verdict.failed} failed`, s.verdict.reason);
    for (const ch of s.verdict.checks) lines.push(`  ${ch.status.toUpperCase().padEnd(6)} ${ch.label}${ch.file ? ` (${ch.file}${ch.line ? `:${ch.line}` : ""})` : ""}`);
  }
  return `${lines.join("\n")}\n`;
}

/** SHA-256 of the files a run used (paths and text), hex. */
export async function filesSha256(files: { name: string; text: string }[]): Promise<string> {
  const text = files.map((f) => `${f.name}\u0000${f.text}\u0000`).join("");
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
