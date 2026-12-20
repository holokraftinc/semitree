/**
 * From a workspace project (files + settings) to a compile or simulation request, and from a result back to
 * what the workspace shows and records: a status class (syntax error, elaboration error, ...), diagnostics tied to
 * project files, and the text of the run log.
 *
 * The compiler sees the project exactly as the explorer shows it: every file at its own path in one folder tree,
 * so messages name real project paths ("rtl/alu.v:12") and `include "defs.vh" resolves the way it would on a
 * desktop (the including file's folder first, then the include folders, then the project root).
 */
import type { CompileRequest, CompileResult, Diagnostic, SourceFile, VerilogGeneration } from "../compiler/compiler-types";
import { stripComments } from "../compiler/error-explainer";
import type { SimulationRequest, SimulationResult } from "../simulation/simulation-types";
import { isHeader, isHdl, isSystemVerilog, roleOf, simLimitSeconds, type ProjectConfig } from "./project-files";

export interface ProjectModule {
  name: string;
  file: string;
  line: number;
  /** Declared with no ports, which is how testbenches are usually written. */
  portless: boolean;
  kind: "module" | "package" | "interface" | "program";
}

/** Modules, packages, interfaces and programs declared in a file (comments ignored). */
export function declarations(path: string, text: string): ProjectModule[] {
  const out: ProjectModule[] = [];
  const code = stripComments(text);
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

/** The design top: settings, then the design row's, then the first module of a source (non-testbench) file. */
export function designTop(p: ProjectView): string | undefined {
  const mods = allDeclarations(p.files).filter((m) => m.kind === "module");
  if (p.config.top && mods.some((m) => m.name === p.config.top)) return p.config.top;
  if (p.rowTop && mods.some((m) => m.name === p.rowTop)) return p.rowTop;
  return mods.find((m) => roleOf(m.file) === "source")?.name ?? mods[0]?.name;
}

/** The testbench to simulate: the chosen file (if it still exists), else the first testbench file. */
export function selectedTestbench(p: ProjectView): string | undefined {
  const tbs = testbenchFiles(p.files);
  return p.config.testbench && tbs.includes(p.config.testbench) ? p.config.testbench : tbs[0];
}

/** The top module for simulation: the chosen one, else the testbench file's first port-less module, else its first. */
export function testbenchTop(p: ProjectView): string | undefined {
  const tb = selectedTestbench(p);
  const all = allDeclarations(p.files).filter((m) => m.kind === "module" || m.kind === "program");
  if (p.config.testbenchTop && all.some((m) => m.name === p.config.testbenchTop)) return p.config.testbenchTop;
  if (!tb) return undefined;
  const mods = all.filter((m) => m.file === tb);
  return (mods.find((m) => m.portless) ?? mods[0])?.name;
}

/** Verilog-2005, or SystemVerilog-2012 when chosen or when any compiled file (or include) is SystemVerilog. */
export function generationFor(p: ProjectView, paths: string[]): VerilogGeneration {
  if (p.config.generation !== "auto") return p.config.generation;
  if (p.language === "systemverilog") return "2012";
  return paths.some(isSystemVerilog) || Object.keys(p.files).some((f) => isHeader(f) && isSystemVerilog(f)) ? "2012" : "2005";
}

/**
 * Compile order: files that declare packages first (a package must be compiled before code that imports it), then
 * design sources, then testbenches; alphabetical within each group so a run is repeatable.
 */
export function compileOrder(files: Record<string, string>, paths: string[]): string[] {
  const rank = (p: string) => (declarations(p, files[p]).some((d) => d.kind === "package") ? 0 : roleOf(p) === "testbench" ? 2 : 1);
  return [...paths].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b, "en"));
}

export type RunTarget = "compile" | "simulate";

export interface BuiltProjectRequest {
  request: SimulationRequest;
  /** Files compiled, in order (project paths). */
  compiled: string[];
  /** Why there is nothing to run, if so. */
  problem?: string;
}

/**
 * Both compile every Verilog/SystemVerilog source plus the selected testbench file. Other testbench files are
 * left out, so two testbenches can both define a module called tb (they would clash if compiled together).
 * compile:  elaborated from the design top (the testbench is parsed, so its syntax is checked too).
 * simulate: elaborated from the testbench top, then run.
 * Include files (.vh/.svh) are never compiled on their own; they are written beside the sources for `include.
 */
export function buildProjectRequest(p: ProjectView, target: RunTarget): BuiltProjectRequest {
  const hdl = hdlFiles(p.files);
  const sources = hdl.filter((f) => !isHeader(f) && roleOf(f) === "source");
  const tb = selectedTestbench(p);
  const chosen = [...sources, ...(tb ? [tb] : [])];
  const compiled = compileOrder(p.files, chosen);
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
  unsupported: "Not supported by the browser engine",
  rejected: "Not compiled",
  cancelled: "Cancelled",
  timeout: "Stopped: time limit",
  crashed: "The compiler stopped unexpectedly",
};

const ELAB = /error\(s\) during elaboration|Elaboration failed|These modules were missing|Unable to find the root module|Unknown module type/i;
const SYNTAX = /syntax error|I give up\.|Invalid module item|error in .*(item|expression|declaration|statement)|Malformed/i;

/**
 * Which kind of failure a compile was, from what Icarus printed:
 *   preprocessing stage failed                -> preprocess-error (missing include file, bad macro)
 *   "syntax error" / "I give up." / parser    -> syntax-error (Icarus stops before elaborating)
 *   "error(s) during elaboration" and friends -> elaboration-error (parsed fine, but the design doesn't hold
 *                                                together: unknown module, missing port, undeclared name)
 */
export function classifyCompile(r: CompileResult): CompileClass {
  if (r.outcome === "success") return "success";
  if (r.outcome !== "failed") return r.outcome;
  if (r.stage === "preprocess") return "preprocess-error";
  const out = `${r.stderr}\n${r.stdout}`;
  if (SYNTAX.test(out) && !/during elaboration/i.test(out)) return "syntax-error";
  if (ELAB.test(out) || r.diagnostics.some((d) => d.severity === "error")) return "elaboration-error";
  return "failed";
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
    `Engine:    ${opts.engine} (${opts.engineVersion}), in the browser`,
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
