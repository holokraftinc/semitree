/**
 * The compile pipeline, without any worker plumbing, so it can be tested in Node with the same WebAssembly modules.
 *
 *   1. Check the request against COMPILE_LIMITS and file-name rules.
 *   2. ivlpp (preprocessor): reads the files from an in-memory filesystem (/work), writes one preprocessed file with
 *      `line markers (-L), so later messages name the learner's own files and lines.
 *   3. ivl (compiler): parses, then elaborates the selected top-level module, then writes a vvp program. It runs with
 *      -v, so it announces each of those stages as it starts; that is how the result knows whether a failure was in
 *      compiling (reading the code) or in elaboration (putting the design together).
 *
 * Success needs both stages to exit 0, no error message, and the program file to exist. A "sorry:" note beside exit
 * code 0 and a written program is a limit the compiler worked around, reported as a warning (it used to be counted as
 * a failure, which rejected valid code such as `always_comb y = d[0];`). Anything else is a failure,
 * and the compiler's output is passed on unchanged.
 *
 * Each stage gets a fresh module instance (Emscripten programs keep global state after main returns). The compiled
 * WebAssembly code is reused between compiles through `instantiateWasm`, so only the first compile pays for it.
 */
import { COMPILE_LIMITS, COMPILER_NAME, type CompileRequest, type CompileResult, type CompileStage, type WarningLevel, type WorkerProgress } from "./compiler-types";
import { parseDiagnostics } from "./diagnostic-parser";

/** The part of an Emscripten module (MODULARIZE + EXPORT_ES6, callMain + FS exported) that the pipeline uses. */
export interface EmscriptenModule {
  callMain(args: string[]): number | undefined;
  FS: {
    mkdirTree(path: string): void;
    writeFile(path: string, data: string | Uint8Array): void;
    readFile(path: string): Uint8Array;
    analyzePath(path: string): { exists: boolean };
    chdir(path: string): void;
  };
}

export interface ModuleOptions {
  print(text: string): void;
  printErr(text: string): void;
  /** Lets the loader reuse an already compiled WebAssembly.Module. */
  instantiateWasm?: (imports: WebAssembly.Imports, receive: (instance: WebAssembly.Instance, module: WebAssembly.Module) => void) => object;
  locateFile?: (file: string) => string;
}

export type ModuleFactory = (options: ModuleOptions) => Promise<EmscriptenModule>;

export interface Toolchain {
  ivlpp: ModuleFactory;
  ivl: ModuleFactory;
}

const WORK = "/work";
const INTERNAL = "/.semitree";
const PREPROCESSED = `${INTERNAL}/preprocessed.v`;
const FLAGS = `${INTERNAL}/ivlpp.flags`;
const CONFIG = `${INTERNAL}/ivl.conf`;
const PARAMETERS = `${INTERNAL}/parameters.v`;
const PROGRAM = `${INTERNAL}/program.vvp`;

/** Plain file names only: no folders, no "..", nothing the in-memory filesystem could treat specially. */
export const SAFE_FILE_NAME = /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,99}$/;
/**
 * A project path: up to 8 folders of plain names, then a plain file name, 128 characters at most (the account's
 * limit). Every segment starts with a letter, digit or _, so ".", ".." and hidden files are impossible.
 */
export const SAFE_PATH = /^(?:[A-Za-z0-9_][A-Za-z0-9_.-]{0,99}\/){0,8}[A-Za-z0-9_][A-Za-z0-9_.-]{0,99}$/;
const SAFE_TOP = /^[A-Za-z_][A-Za-z0-9_$]{0,127}$/;
const SAFE_MACRO = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
/** PARAM of the top module, or a parameter of an instance inside it: dut.PARAM, dut.u_core.PARAM. */
const SAFE_PARAM = /^(?:[A-Za-z_][A-Za-z0-9_$]{0,63}\.){0,8}[A-Za-z_][A-Za-z0-9_$]{0,63}$/;
/** A value written into Verilog text: a number, a sized constant, a name or a string without spaces. */
const SAFE_NESTED_VALUE = /^(?:-?[0-9A-Za-z_'.+]+|"[^"\\]*")$/;
/** Macro and parameter values: one line of printable text, no characters the flag files could misread. */
const SAFE_VALUE = /^[^\n\r\u0000]{0,200}$/;

export const isSafePath = (p: unknown): p is string => typeof p === "string" && p.length <= 128 && SAFE_PATH.test(p) && !p.split("/").some((s) => s === ".." || s === ".");

/** Whether an override names a parameter inside the top module's hierarchy ("top.PARAM" and "PARAM" are the top's own). */
const isNested = (name: string, top: string | undefined) => {
  const parts = name.split(".");
  return parts.length > 2 || (parts.length === 2 && parts[0] !== top);
};

/**
 * The engine's own parameter switch reaches only the top module's parameters, and says nothing about the others. The
 * language has a way to reach the rest, defparam, so those go in one extra module next to the top.
 */
const PARAMETERS_MODULE = "__semitree_parameters";
function nestedParameters(req: CompileRequest): string | null {
  const nested = Object.entries(req.parameters ?? {}).filter(([k]) => isNested(k, req.top));
  if (!nested.length) return null;
  const path = (k: string) => (k.startsWith(`${req.top}.`) ? k : `${req.top}.${k}`);
  return `module ${PARAMETERS_MODULE};\n${nested.map(([k, v]) => `  defparam ${path(k)} = ${v};`).join("\n")}\nendmodule\n`;
}

/** Checks a request; returns why it is refused, or null. */
export function validateRequest(req: CompileRequest): string | null {
  if (!Array.isArray(req.files) || req.files.length === 0) return "There is no code to compile.";
  const headers = req.headers ?? [];
  if (!Array.isArray(headers)) return "Include files must be a list.";
  if (req.files.length + headers.length > COMPILE_LIMITS.maxFiles) return `A compile can include at most ${COMPILE_LIMITS.maxFiles} files.`;
  const names = new Set<string>();
  let total = 0;
  for (const f of [...req.files, ...headers]) {
    if (!isSafePath(f.name)) return `"${String(f.name)}" is not a file name the compiler accepts (letters, digits, _ . - and folders only).`;
    if (names.has(f.name)) return `Two files are both called ${f.name}.`;
    names.add(f.name);
    if (typeof f.text !== "string") return `${f.name} has no text.`;
    if (f.text.length > COMPILE_LIMITS.maxFileChars) return `${f.name} is too long to compile (${COMPILE_LIMITS.maxFileChars.toLocaleString("en")} characters at most).`;
    if (f.text.includes("\u0000")) return `${f.name} contains a NUL character, so it isn't a text file.`;
    total += f.text.length;
  }
  // A folder and a file can't share a name ("rtl" the file and "rtl/alu.v").
  for (const n of names) {
    const parts = n.split("/");
    for (let i = 1; i < parts.length; i++) if (names.has(parts.slice(0, i).join("/"))) return `${parts.slice(0, i).join("/")} is both a file and a folder.`;
  }
  if (total > COMPILE_LIMITS.maxTotalChars) return `The files are too long to compile together (${COMPILE_LIMITS.maxTotalChars.toLocaleString("en")} characters at most).`;
  if (req.top !== undefined && !SAFE_TOP.test(req.top)) return `"${req.top}" is not a valid module name.`;
  if (req.warnings !== undefined && !(req.warnings in WARNING_CLASSES)) return "Unknown warning level.";
  if (req.generation !== "2005" && req.generation !== "2012") return "Unknown Verilog generation.";
  for (const d of req.includeDirs ?? []) {
    if (d !== "" && !isSafePath(d)) return `"${String(d)}" is not a folder name the compiler accepts.`;
  }
  if ((req.includeDirs ?? []).length > 16) return "At most 16 include folders.";
  const defs = Object.entries(req.defines ?? {});
  if (defs.length > 64) return "At most 64 macros.";
  for (const [k, v] of defs) {
    if (!SAFE_MACRO.test(k)) return `"${k}" is not a valid macro name.`;
    if (typeof v !== "string" || !SAFE_VALUE.test(v)) return `The value of macro ${k} must be one line of text (200 characters at most).`;
  }
  const params = Object.entries(req.parameters ?? {});
  if (params.length > 64) return "At most 64 parameter overrides.";
  for (const [k, v] of params) {
    if (!SAFE_PARAM.test(k)) return `"${k}" is not a valid parameter name (use PARAM or module.PARAM).`;
    if (typeof v !== "string" || !/^[^\s\u0000]{1,100}$/.test(v)) return `The value of parameter ${k} must be one word, such as 8 or 4'b1010.`;
    if (isNested(k, req.top)) {
      if (!req.top) return `Choose the top module first: ${k} is a parameter inside it.`;
      if (!SAFE_NESTED_VALUE.test(v)) return `The value of parameter ${k} must be a number, such as 8 or 4'b1010, or a "string".`;
    }
  }
  return null;
}

class Capture {
  private parts: string[] = [];
  private size = 0;
  private cut = false;
  push = (text: string) => {
    if (this.cut) return;
    const line = `${text}\n`;
    if (this.size + line.length > COMPILE_LIMITS.maxOutputChars) {
      this.cut = true;
      this.parts.push(`[Semitree: output cut at ${COMPILE_LIMITS.maxOutputChars.toLocaleString("en")} characters]\n`);
      return;
    }
    this.parts.push(line);
    this.size += line.length;
  };
  text = () => this.parts.join("");
}

function runMain(mod: EmscriptenModule, args: string[]): number {
  try {
    return mod.callMain(args) ?? 0;
  } catch (e) {
    // exit(n) inside the program throws ExitStatus { status: n }.
    const status = (e as { status?: unknown })?.status;
    if (typeof status === "number" && Number.isInteger(status)) return status;
    throw e;
  }
}

/** ivl's warning letters for each level (see WarningLevel). "standard" is what Chip Lab has always used. */
export const WARNING_CLASSES: Record<WarningLevel, string> = { minimal: "", standard: "nuidpsa", detailed: "nuidpsavlft" };

/**
 * ivl -v writes its progress among its messages. These are the lines it prints for itself; everything else is kept as
 * compiler output. Checked in compile-core.test.ts: a clean compile shows no output at all.
 */
const VERBOSE_OUT = /^(Using language generation:|PARSING INPUT$|LOCATING TOP-LEVEL MODULES$|ELABORATING DESIGN$|RUNNING FUNCTORS$|CALCULATING ISLANDS$|CODE GENERATION$|STATISTICS$|lex_string:| \.\.\. )/;
const VERBOSE_ERR = /^( \.\.\. done, |\s*-F \S+ \.\.\.$)/;

function ivlConfig(req: CompileRequest): string {
  const modules = ["system.vpi", "v2005_math.vpi", ...(req.generation === "2012" ? ["v2009.vpi"] : [])];
  return [
    `basedir:${WORK}`,
    ...modules.map((m) => `module:${m}`),
    "-t:dll",
    "flag:DLL=vvp.tgt",
    `generation:${req.generation}`,
    "generation:no-specify",
    // "standard" leaves out the timescale warning: the starter design has no `timescale and its testbench does.
    `warnings:${WARNING_CLASSES[req.warnings ?? "standard"]}`,
    "ignore_missing_modules:false",
    `out:${PROGRAM}`,
    "iwidth:32",
    "widthcap:65536",
    "functor:cprop",
    "functor:nodangle",
    ...(req.top ? [`root:${req.top}`] : []),
    ...(nestedParameters(req) ? [`root:${PARAMETERS_MODULE}`] : []),
    // Parameter overrides of the top module (iverilog -P), applied during elaboration.
    ...Object.entries(req.parameters ?? {}).filter(([k]) => !isNested(k, req.top)).map(([k, v]) => `defparam:${k.includes(".") ? k : req.top ? `${req.top}.${k}` : k}=${v}`),
    "",
  ].join("\n");
}

/** The preprocessor's flag file (what iverilog's driver writes for -I and -D). */
export function ppFlags(req: CompileRequest): string {
  return [
    // `include "x.vh" looks next to the including file first, then in the include folders, then the project root.
    "relative include:true",
    ...(req.includeDirs ?? []).map((d) => `I:${d === "" ? "." : d}`),
    "D:__ICARUS__=1",
    ...Object.entries(req.defines ?? {}).map(([k, v]) => `D:${k}=${v === "" ? "1" : v}`),
    "",
  ].join("\n");
}

export interface CompileHooks {
  onProgress?(phase: WorkerProgress): void;
  now?(): number;
  /** Return the compiled vvp program in `program` (the simulator needs it; the compile panel doesn't). */
  keepProgram?: boolean;
}

/** Runs the pipeline. Never throws for bad Verilog; throws only if the WebAssembly runtime itself fails. */
export async function compileWith(tools: Toolchain, req: CompileRequest, hooks: CompileHooks = {}): Promise<CompileResult> {
  const now = hooks.now ?? (() => Date.now());
  const started = now();
  const result = (outcome: CompileResult["outcome"], stage: CompileStage, rest: Partial<CompileResult>): CompileResult => ({
    outcome,
    stage,
    exitCode: null,
    stdout: "",
    stderr: "",
    diagnostics: [],
    durationMs: now() - started,
    compiler: COMPILER_NAME,
    ...rest,
  });

  const refused = validateRequest(req);
  if (refused) return result("rejected", "validate", { message: refused });

  // Stage 1: preprocess.
  hooks.onProgress?.("preprocessing");
  const ppOut = new Capture();
  const ppErr = new Capture();
  const pp = await tools.ivlpp({ print: ppOut.push, printErr: ppErr.push });
  pp.FS.mkdirTree(WORK);
  pp.FS.mkdirTree(INTERNAL);
  for (const f of [...req.files, ...(req.headers ?? [])]) {
    const dir = f.name.includes("/") ? f.name.slice(0, f.name.lastIndexOf("/")) : "";
    if (dir) pp.FS.mkdirTree(`${WORK}/${dir}`);
    pp.FS.writeFile(`${WORK}/${f.name}`, f.text);
  }
  const nested = nestedParameters(req);
  if (nested) pp.FS.writeFile(PARAMETERS, nested);
  pp.FS.writeFile(FLAGS, ppFlags(req));
  pp.FS.chdir(WORK);
  const ppCode = runMain(pp, ["-F", FLAGS, "-L", "-o", PREPROCESSED, ...req.files.map((f) => f.name), ...(nested ? [PARAMETERS] : [])]);
  const ppHasOutput = pp.FS.analyzePath(PREPROCESSED).exists;
  if (ppCode !== 0 || !ppHasOutput) {
    const stderr = ppErr.text();
    const stdout = ppOut.text();
    return result("failed", "preprocess", {
      exitCode: ppCode,
      stdout,
      stderr,
      diagnostics: parseDiagnostics(`${stderr}${stdout}`, true),
      stages: { parsed: false, elaborated: null },
      message: ppCode === 0 ? "The preprocessor produced no output." : undefined,
    });
  }
  const preprocessed = pp.FS.readFile(PREPROCESSED);
  const ppWarnings = ppErr.text();

  // Stage 2: compile.
  hooks.onProgress?.("compiling");
  const out = new Capture();
  const err = new Capture();
  if (ppWarnings) for (const l of ppWarnings.replace(/\n$/, "").split("\n")) err.push(l);
  let elaborating = false;
  let functors = false;
  let listsRoots = false;
  const print = (line: string) => {
    if (line === "ELABORATING DESIGN") {
      elaborating = true;
      hooks.onProgress?.("elaborating");
    } else if (line === "RUNNING FUNCTORS") functors = true;
    // With no top chosen, the modules it picked are listed on the line after this heading.
    const roots = listsRoots && line.startsWith("   ");
    listsRoots = line === "LOCATING TOP-LEVEL MODULES";
    if (!roots && !VERBOSE_OUT.test(line)) out.push(line);
  };
  const printErr = (line: string) => {
    if (!VERBOSE_ERR.test(line)) err.push(line);
  };
  const ivl = await tools.ivl({ print, printErr });
  ivl.FS.mkdirTree(WORK);
  ivl.FS.mkdirTree(INTERNAL);
  ivl.FS.writeFile(PREPROCESSED, preprocessed);
  ivl.FS.writeFile(CONFIG, ivlConfig(req));
  ivl.FS.chdir(WORK);
  const code = runMain(ivl, ["-v", `-C${CONFIG}`, "--", PREPROCESSED]);
  const stdout = out.text();
  const stderr = err.text();
  const failedExit = code !== 0;
  const diagnostics = parseDiagnostics(`${stderr}${stdout}`, failedExit).map((d) => {
    if (!nested || d.file !== PARAMETERS) return d;
    // About an override, not about a line of the learner's code. One that found nothing to set is an error: the run
    // would silently use the old value.
    const missing = /^Scope of (\S+) not found/.exec(d.message);
    return { ...d, file: null, line: null, ...(missing ? { severity: "error" as const, message: `The parameter override ${missing[1]} was not applied: there is no such instance in the design.` } : {}) };
  });
  const unapplied = !!nested && diagnostics.some((d) => d.severity === "error" && d.message.startsWith("The parameter override"));
  const reportedError = diagnostics.some((d) => d.severity === "error");
  const wrote = ivl.FS.analyzePath(PROGRAM).exists;
  const ok = !failedExit && !reportedError && wrote;
  const stages = { parsed: elaborating, elaborated: elaborating ? ok || (functors && !unapplied) : null };
  if (!ok) {
    return result("failed", "compile", {
      exitCode: code,
      stdout,
      stderr,
      diagnostics,
      stages,
      message: !failedExit && !reportedError ? "The compiler exited without writing a compiled program, so this is not a success." : undefined,
    });
  }
  const program = ivl.FS.readFile(PROGRAM);
  return result("success", "compile", {
    exitCode: code,
    stdout,
    stderr,
    stages,
    programBytes: program.length,
    diagnostics: diagnostics.map((d) => (d.severity === "sorry" ? { ...d, severity: "warning" as const, limitation: true } : d)),
    ...(hooks.keepProgram ? { program } : {}),
  });
}
