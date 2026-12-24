/**
 * Types for the Chip Lab Verilog compiler.
 *
 * The compiler is Icarus Verilog (ivlpp + ivl) compiled to WebAssembly. It runs only in the learner's browser, in a
 * dedicated Web Worker, on an in-memory filesystem. Nothing is sent to, or run on, any server: Semitree is a static
 * site and has no server runtime at all.
 */

import { place } from "../platform/words";

/** The Icarus Verilog build shipped in public/chip-lab/iverilog/<version>/ (see scripts/chip-lab/iverilog-wasm). */
export const COMPILER_VERSION = "s20260301-wasm1";
export const COMPILER_BASE_PATH = `/chip-lab/iverilog/${COMPILER_VERSION}`;
export const COMPILER_NAME = "Icarus Verilog";

/** The Mac app holds larger projects than an account (project-files.ts). */
const LARGE = place.offline;

/** Limits. A request over a limit is refused before the compiler starts. */
export const COMPILE_LIMITS = {
  /** Characters in one file. Matches the editor's Open limit and the account's per-file limit. */
  maxFileChars: 500_000,
  /** Characters across all files of one compile (sources and include files). */
  maxTotalChars: LARGE ? 10_000_000 : 1_500_000,
  /** Files in one compile, sources and include files together. Matches the account's per-project limit. */
  maxFiles: LARGE ? 1_000 : 64,
  /** Wall-clock time for preprocessing + compiling, after the compiler has loaded. */
  compileTimeoutMs: LARGE ? 60_000 : 20_000,
  /** Time to download and start the compiler (first compile on a slow phone connection). */
  loadTimeoutMs: 90_000,
  /** Captured output kept per stream; anything beyond is cut, and the cut is said. */
  maxOutputChars: 100_000,
} as const;

/** Verilog language generation passed to the compiler (-g). */
export type VerilogGeneration = "2005" | "2012";

export interface SourceFile {
  /**
   * File path as shown to the learner and as the compiler reports it, such as "and_gate.v" or "rtl/alu.sv"
   * (folders allowed since Chip Lab Phase 1 of the HDL workspace).
   */
  name: string;
  text: string;
}

export interface CompileRequest {
  /** Files compiled, in this order. */
  files: SourceFile[];
  /** Files only reachable through `include (headers such as defs.vh): written beside the sources, never compiled on their own. */
  headers?: SourceFile[];
  /** Folders searched by `include, relative to the project root (the including file's own folder is searched first). */
  includeDirs?: string[];
  /** `define macros set before the first file, name -> value ("" for a plain flag). */
  defines?: Record<string, string>;
  /** Parameter overrides of the top-level module(s), "module.PARAM" or "PARAM" -> value. */
  parameters?: Record<string, string>;
  /** Root (top-level) module to elaborate. Without one, Icarus picks every module nothing instantiates. */
  top?: string;
  generation: VerilogGeneration;
  /** Which optional warnings the compiler reports (default "standard"). Errors are always reported. */
  warnings?: WarningLevel;
}

/**
 * Optional compiler warnings, by the compiler's own warning classes (-W letters, checked against the shipped build):
 *   standard  implicit nets (i) and dimensions (d), unconnected ports (p), out-of-range selects (s), old forms (n),
 *             use before declaration (u), whole-array sensitivity (a)
 *   detailed  the above, plus whole-vector sensitivity (v), possible endless loops (l), floating nets (f) and
 *             missing timescales (t)
 *   minimal   only what the compiler always reports (port width mismatches, undefined macros)
 */
export type WarningLevel = "minimal" | "standard" | "detailed";

export type Severity = "error" | "warning" | "sorry" | "info";

/** One message from the compiler, parsed. `raw` is always the compiler's own line, unchanged. */
export interface Diagnostic {
  severity: Severity;
  /** File as the compiler named it, or null for messages not tied to a file. */
  file: string | null;
  /** 1-based line, when the compiler gave one. */
  line: number | null;
  /** 1-based column, when the compiler gave one (Icarus usually does not). */
  column: number | null;
  /** The message without the "file:line: error:" prefix. */
  message: string;
  /** The compiler's original line(s): the main line, then any continuation lines that belong to it. */
  raw: string;
  /**
   * Set on a warning that is really a limit of the compiler, not a mistake in the code: the design compiled, but the
   * compiler treats this construct in a simplified way ("sorry:" in its own words, with exit code 0).
   */
  limitation?: boolean;
  /** Continuation lines ("file:line:      : …") that add detail to this message, without their prefix. */
  notes: string[];
}

export type CompileStage = "validate" | "load" | "preprocess" | "compile";

export type CompileOutcome =
  /** Both stages exited 0, no error was reported and the compiled program was written. */
  | "success"
  /** The compiler ran and reported the design invalid (or exited non-zero). */
  | "failed"
  /** The request broke a limit and was not compiled. */
  | "rejected"
  | "timeout"
  | "cancelled"
  /** The worker or the WebAssembly module failed (out of memory, load error, crash). */
  | "crashed";

/**
 * How far the compiler got, read from its own stage announcements (it runs with -v), never guessed from messages.
 * null: the stage was not reached.
 */
export interface CompileStages {
  /** Every source file was read without a syntax or declaration error. */
  parsed: boolean | null;
  /** The hierarchy was built from the top module: every module, port, parameter and name was resolved. */
  elaborated: boolean | null;
}

export interface CompileResult {
  outcome: CompileOutcome;
  /** The stage that produced the outcome. */
  stage: CompileStage;
  /** Exit code of the last stage that ran, when one ran. */
  exitCode: number | null;
  /** Absent when the compiler never ran (rejected, cancelled, timed out, crashed). */
  stages?: CompileStages;
  /** Size of the compiled program, on success. */
  programBytes?: number;
  stdout: string;
  stderr: string;
  diagnostics: Diagnostic[];
  /** Our own explanation for outcomes that are not compiler messages (timeout, crash, limits). */
  message?: string;
  durationMs: number;
  compiler: string;
  /** The compiled vvp program, only on success and only when asked for (CompileHooks.keepProgram). */
  program?: Uint8Array;
}

/** Messages between the page and compile.worker.ts. */
export type WorkerRequest = { type: "compile"; id: number; request: CompileRequest; baseUrl: string };

export type WorkerProgress = "loading" | "preprocessing" | "compiling" | "elaborating";

export type WorkerResponse =
  | { type: "progress"; id: number; phase: WorkerProgress }
  | { type: "result"; id: number; result: CompileResult };
