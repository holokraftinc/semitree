/**
 * Types for Chip Lab synthesis.
 *
 * Synthesis turns synthesizable Verilog RTL into a technology-independent gate-level netlist with Yosys, compiled
 * to WebAssembly (YoWASP) and run in a dedicated Web Worker in the learner's browser. It is not simulation: it
 * never runs a testbench, and the testbench tab is never sent to it.
 *
 * The netlist uses Yosys's generic internal cells ($_AND_, $_DFF_P_, …). They are not cells of any real standard
 * cell library (not Sky130 or any other PDK), and their counts are not fabricated-silicon cell counts.
 */
import assets from "./yosys-assets.json";

export const YOSYS_PACKAGE = assets.package;
export const YOSYS_VERSION = assets.version;
export const YOSYS_NAME = "Yosys";
export const YOSYS_LABEL = `${assets.yosys}, YoWASP ${assets.version}`;
/** Versioned folder the copy script fills (public/chip-lab/yosys/<version>/). */
export const YOSYS_BASE_PATH = `/chip-lab/yosys/${assets.version}`;

export type AssetName = keyof typeof assets.files;
export const YOSYS_ASSETS: Record<string, { bytes: number; sha256: string }> = assets.files;

export interface SynthSourceFile {
  /** File name Yosys sees and reports, such as "and_gate.v". */
  name: string;
  text: string;
}

export interface SynthesisRequest {
  /** The design files only. Never a testbench. */
  files: SynthSourceFile[];
  /** Top-level module to synthesize. */
  top: string;
  systemVerilog: boolean;
}

export type SynthStage = "validate" | "load" | "elaborate" | "synthesize" | "report";

/** A step of the flow, shown as progress. */
export type SynthStep =
  | "loading"
  | "reading"
  | "elaborating"
  | "processes"
  | "flattening"
  | "optimizing"
  | "fsm"
  | "arithmetic"
  | "memories"
  | "techmap"
  | "gates"
  | "cleanup"
  | "checking"
  | "reporting";

export type SynthSeverity = "error" | "warning";

/** One Yosys message. `raw` is always Yosys's own line, unchanged (colour codes removed). */
export interface SynthDiagnostic {
  severity: SynthSeverity;
  file: string | null;
  line: number | null;
  message: string;
  raw: string;
}

export type CellClass = "combinational" | "sequential" | "other";

export interface PortInfo {
  name: string;
  direction: "input" | "output" | "inout";
  width: number;
}

export interface CellTypeCount {
  /** Yosys cell type, such as "$_AND_". */
  type: string;
  /** Short readable name, such as "AND" or "D flip-flop (rising edge, async reset to 0)". */
  label: string;
  cls: CellClass;
  count: number;
}

export interface CellInfo {
  name: string;
  type: string;
  cls: CellClass;
  /** Source location Yosys recorded ("and_gate.v:3.10-3.15"), when it did. */
  src: string | null;
}

export interface SynthesisStatistics {
  top: string;
  ports: PortInfo[];
  inputBits: number;
  outputBits: number;
  totalCells: number;
  combinational: number;
  sequential: number;
  other: number;
  /** Logic gates only (combinational cells other than buffers and constant drivers). */
  gates: number;
  /** Edge-triggered flip-flops (each is one bit after mapping). */
  flipFlops: number;
  /** Level-sensitive latches (usually a mistake in RTL meant to be combinational). */
  latches: number;
  byType: CellTypeCount[];
  wires: number;
  wireBits: number;
  /** Cells, up to SYNTHESIS_LIMITS.maxCellsListed. */
  cells: CellInfo[];
  cellsTruncated: boolean;
  /** Cell counts from Yosys's own `stat -json`, used to cross-check our parse. */
  yosysCellCount: number | null;
}

export type SynthesisOutcome =
  /** Yosys finished the whole flow with exit code 0 and wrote the netlist. */
  | "success"
  /** Yosys reported the design invalid or unsupported (or exited non-zero). */
  | "failed"
  | "rejected"
  | "timeout"
  | "cancelled"
  /** The worker or WebAssembly failed (download, integrity, memory, crash). */
  | "crashed";

export interface SynthesisResult {
  outcome: SynthesisOutcome;
  stage: SynthStage;
  exitCode: number | null;
  /** Yosys's log (stdout + stderr in order), colour codes removed, cut at maxLogChars. */
  log: string;
  logTruncated: boolean;
  diagnostics: SynthDiagnostic[];
  /** The netlist JSON exactly as Yosys wrote it (write_json), when synthesis succeeded and it fits the limit. */
  netlistJson: string | null;
  /**
   * The netlist just before ABC (yosys-flow.ts PRE_ABC_FILE), when synthesis succeeded and it fits the limit. Used
   * only by the gate diagram to trace gates back to source lines; never shown as the result.
   */
  preAbcNetlistJson?: string | null;
  /** The netlist after the design check, before optimisation (yosys-flow.ts PRE_OPT_FILE). Diagram only, like preAbcNetlistJson. */
  preOptNetlistJson?: string | null;
  statistics: SynthesisStatistics | null;
  /** The Yosys script that was run, for the "show script" view. */
  script: string;
  message?: string;
  /** Time spent in Yosys, after loading. */
  durationMs: number;
  /** Time spent downloading/verifying/compiling Yosys for this job (0 when the worker already had it). */
  loadMs: number;
  /** Where the Yosys files came from on this run. */
  assetSource: "network" | "cache" | "memory" | null;
  tool: string;
}

export interface LoadProgress {
  loadedBytes: number;
  totalBytes: number;
}

/** Messages between the page and synthesis.worker.ts. */
export type SynthWorkerRequest = { type: "synthesize"; id: number; request: SynthesisRequest; baseUrl: string };

export type SynthWorkerResponse =
  | { type: "progress"; id: number; step: SynthStep; load?: LoadProgress }
  | { type: "result"; id: number; result: SynthesisResult };
