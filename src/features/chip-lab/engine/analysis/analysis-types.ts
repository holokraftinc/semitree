/** Types for the RTL analysis layer (static checks on the elaborated design, separate from compiling). */
import type { CompileRequest } from "../../compiler/compiler-types";
import type { LoadProgress } from "../../synthesis/synthesis-types";
import type { RuleId } from "./analysis-rules";

export const ANALYSIS_LIMITS = {
  /** Wall-clock time for one analysis, once the engine has loaded. */
  runTimeoutMs: 60_000,
  /** First use downloads the synthesis engine (about 16 MB); later uses load it from the browser's cache. */
  loadTimeoutMs: 240_000,
  maxLogChars: 200_000,
  /** A bigger netlist isn't searched for unused signals (the other checks still count). */
  maxNetlistChars: 40_000_000,
  maxFindings: 500,
} as const;

/** The design files only, as compiled, elaborated from `top`. Testbenches are never analysed. */
export type AnalysisRequest = Pick<CompileRequest, "files" | "headers" | "includeDirs" | "defines" | "parameters" | "generation"> & { top: string };

export interface AnalysisFinding {
  rule: RuleId;
  severity: "error" | "warning";
  message: string;
  /** Only what the engine reported: null when it gave none. */
  file: string | null;
  line: number | null;
  column: number | null;
  /** The engine's own name for the check, when it has one. */
  code: string | null;
}

export type AnalysisOutcome =
  /** Every check ran. */
  | "completed"
  /** The engine couldn't build the design, so only the problems it met on the way are listed. */
  | "incomplete"
  | "rejected"
  | "cancelled"
  | "timeout"
  | "crashed";

export interface AnalysisResult {
  outcome: AnalysisOutcome;
  findings: AnalysisFinding[];
  /** Findings beyond maxFindings, not listed. */
  notListed: number;
  /** False when the netlist was too big to search for unused signals. */
  unusedChecked: boolean;
  message?: string;
  /** The engine's own output. */
  log: string;
  durationMs: number;
}

export type AnalysisPhase = "loading" | "analysing";
export type AnalysisWorkerRequest = { type: "analyse"; id: number; request: AnalysisRequest; baseUrl: string };
export type AnalysisWorkerResponse = { type: "progress"; id: number; phase: AnalysisPhase; load?: LoadProgress } | { type: "result"; id: number; result: AnalysisResult };
