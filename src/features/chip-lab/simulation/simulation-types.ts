/**
 * Types for the Chip Lab simulator.
 *
 * Simulation is Icarus Verilog's vvp runtime, compiled to WebAssembly and run in a dedicated Web Worker in the
 * learner's browser, after the same compile step the Compile button uses. It is separate from synthesis: nothing
 * here turns the design into gates, and Yosys is not involved.
 */
import type { CompileRequest, CompileResult } from "../compiler/compiler-types";
import type { LimitKind } from "./simulation-limits";
import type { TestVerdict } from "./test-result";

export type { LimitKind };

export interface SimulationRequest extends CompileRequest {
  /** Run-time arguments for $test$plusargs / $value$plusargs, each like "+SEED=5" or "+VERBOSE". */
  plusargs?: string[];
  /** Simulated-time limit in seconds (never more than SIM_LIMITS.maxSimSteps of the design's precision). */
  maxSimSeconds?: number;
  /** False: keep the parsed waveform in the worker (the workspace fetches the VCD and opens it in its own worker). */
  waveToPage?: boolean;
  /** False: $dumpfile/$dumpvars in the testbench write nothing, so there is no waveform (faster, and nothing to store). */
  waveform?: boolean;
}

/** One signal in the waveform. Signals that are the same net (aliases) share a track. */
export interface WaveSignal {
  /** Position in WaveData.signals. */
  index: number;
  /** Name as declared, e.g. "count". */
  name: string;
  /** Hierarchical scope, e.g. "counter_tb.dut". */
  scope: string;
  /** scope + "." + name. */
  path: string;
  /** Bits. */
  width: number;
  /** Declared range text, e.g. "[3:0]", or "". */
  range: string;
  /** VCD variable type: wire, reg, integer, real, parameter, ... */
  kind: string;
  /** Index into WaveData.tracks. */
  track: number;
}

/**
 * Value changes of one net, in time order. `values` holds `width` bytes per change, most significant bit first,
 * each 0, 1, 2 (x) or 3 (z). Real-valued signals use `reals` instead (one number per change).
 */
export interface WaveTrack {
  width: number;
  times: Float64Array;
  values: Uint8Array;
  reals?: Float64Array;
}

/** A parsed VCD file. Times are in ticks of the file's timescale. */
export interface WaveData {
  /** Seconds per tick, e.g. 1e-12 for `$timescale 1ps`. */
  tickSeconds: number;
  /** The timescale as written, e.g. "1ps". */
  timescale: string;
  /** Last time in the file (or when the simulation stopped, if later). */
  endTime: number;
  signals: WaveSignal[];
  tracks: WaveTrack[];
  /** Total value changes stored. */
  changeCount: number;
  /** True if the file ended mid-way (the run was stopped by a limit) or signals were dropped. */
  truncated: boolean;
  /** Signals not loaded because of SIM_LIMITS.maxSignals. */
  droppedSignals: number;
}

export const BIT_0 = 0;
export const BIT_1 = 1;
export const BIT_X = 2;
export const BIT_Z = 3;

export type SimOutcome =
  /** vvp ran to the end ($finish, $fatal, or nothing left to simulate). */
  | "completed"
  /** The design or testbench didn't compile; see `compile`. */
  | "compile-failed"
  /** A simulation limit stopped it; see `limit`. */
  | "limit"
  | "timeout"
  | "cancelled"
  /** The simulator itself failed (abort, out of memory before the cap, download error). */
  | "crashed"
  /** The request broke a rule and was not run. */
  | "rejected";

/** How a completed run ended. */
export type EndReason = "finish" | "stop" | "fatal" | "no-more-events";

/** A plain-language note about something in the run's output, shown with the output itself. */
export interface RuntimeNote {
  level: "error" | "warning" | "info";
  title: string;
  text: string;
  /** The simulator's own line this note is about, unchanged, when there is one. */
  raw?: string;
  /** Testbench/design line, when the message named one. */
  file?: string;
  line?: number;
}

export interface SimulationResult {
  outcome: SimOutcome;
  compile: CompileResult | null;
  /** What the simulation printed ($display, $monitor, ...), possibly cut; Semitree's limit markers removed. */
  stdout: string;
  stdoutCut: boolean;
  exitCode: number | null;
  endReason: EndReason | null;
  limit: LimitKind | null;
  /** Simulated time reached, in the design's precision steps, as text (it can exceed 2^53). */
  simTime: string | null;
  /** Seconds per precision step. */
  precisionSeconds: number | null;
  verdict: TestVerdict;
  notes: RuntimeNote[];
  /** Explanation for outcomes that aren't the simulator's own words. */
  message?: string;
  durationMs: number;
  /** Size of the VCD file produced, or 0. */
  vcdBytes: number;
  /** The VCD file name the testbench chose with $dumpfile. */
  vcdName: string | null;
  /**
   * The simulator's two output streams kept apart (HDL workspace). `stdout` above is both, interleaved in the order
   * they were printed (what the classic panel shows). Absent for runs that never reached the simulator.
   */
  streams?: { stdout: string; stderr: string };
}

/** Messages between the page and simulation.worker.ts. */
export type SimWorkerRequest =
  | { type: "simulate"; id: number; request: SimulationRequest; baseUrl: string }
  /** Ask for the raw VCD of the last run (for Download). */
  | { type: "vcd"; id: number };

export type SimPhase = "loading" | "preprocessing" | "compiling" | "elaborating" | "simulating" | "parsing";

export type SimWorkerResponse =
  | { type: "progress"; id: number; phase: SimPhase }
  /** Printed lines, as the simulation prints them, so they aren't lost when a run has to be stopped. */
  | { type: "output"; id: number; lines: { stream: "stdout" | "stderr"; text: string }[] }
  | { type: "result"; id: number; result: SimulationResult; wave: WaveData | null }
  | { type: "vcd"; id: number; name: string | null; bytes: Uint8Array | null };
