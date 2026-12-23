/**
 * The simulation engine's interface, and the result every simulation gives. The rest of Chip Lab asks for a project
 * to be simulated and gets one common record back; it never names or depends on the program that did the work.
 *
 * Today there is one adapter (browser-simulator.ts). A server engine would be a second one with the same interface.
 */
import type { VerilogGeneration } from "../compiler/compiler-types";
import type { StageStatus } from "../engine/engine-types";
import type { SimulationRequest, SimulationResult } from "../simulation/simulation-types";
import type { SimConfig } from "./sim-config";

/** What is really happening, in order. The engine announces everything from "loading" to "collecting" itself. */
export type SimPhase = "preparing" | "loading" | "compiling" | "elaborating" | "executing" | "collecting" | "saving";

export const SIM_PHASE_LABEL: Record<SimPhase, string> = {
  preparing: "Preparing the simulation…",
  loading: "Loading the simulator…",
  compiling: "Compiling for simulation…",
  elaborating: "Elaborating…",
  executing: "Running the simulation…",
  collecting: "Collecting results…",
  saving: "Saving the run…",
};

export interface OutputLine {
  stream: "stdout" | "stderr";
  text: string;
}

export interface SimulatorAdapter {
  /** Internal id, stored with a run so it can be reproduced. Not shown in ordinary labels. */
  readonly id: string;
  /** The name students see. */
  readonly label: string;
  /** The exact build. */
  readonly version: string;
  readonly languages: readonly VerilogGeneration[];
  readonly capabilities: {
    cancel: boolean;
    parameterOverrides: boolean;
    /** How a seed reaches the simulation. "plusarg": the testbench has to read it. */
    seed: "plusarg" | "none";
    waveform: boolean;
  };
  readonly limits: { maxFiles: number; maxTotalChars: number; maxRunSeconds: number; maxTimeSteps: number; maxOutputChars: number; maxMemoryBytes: number; maxWaveformBytes: number };
  /** Where a run happens, e.g. "browser: Chrome 143". Stored with the run. */
  environment(): string;
  /** Why this job can't be run as configured, or null. */
  validate(job: SimulationRequest): string | null;
  /** Compiles, elaborates and executes. Always resolves, also when stopped, timed out or crashed. */
  run(job: SimulationRequest, options: { runTimeoutMs: number; onPhase?: (phase: SimPhase) => void; onOutput?: (lines: OutputLine[]) => void }): Promise<SimulationResult>;
  /** Stops the running job, if any. */
  cancel(): void;
  /** The waveform file the last run wrote, or null. */
  waveform(): Promise<{ name: string; bytes: Uint8Array } | null>;
}

/** stopped: the stage had started, and was ended by a limit, by Cancel or by a crash. */
export type SimStageStatus = StageStatus | "stopped";

export const SIM_STAGE_LABEL: Record<SimStageStatus, string> = { succeeded: "Succeeded", failed: "Failed", unsupported: "Not supported", "not-run": "Not run", stopped: "Stopped" };

export interface SimStages {
  preparation: SimStageStatus;
  compilation: SimStageStatus;
  elaboration: SimStageStatus;
  execution: SimStageStatus;
}

/** What happened to the job. Says nothing about whether the design is right: see FunctionalStatus. */
export type SimState = "preparation-failed" | "compile-failed" | "elaboration-failed" | "simulation-failed" | "timed-out" | "cancelled" | "completed";

export const SIM_STATE_LABEL: Record<SimState, string> = {
  "preparation-failed": "Preparation failed",
  "compile-failed": "Simulation compilation failed",
  "elaboration-failed": "Elaboration failed",
  "simulation-failed": "Simulation failed",
  "timed-out": "Simulation timed out",
  cancelled: "Simulation cancelled",
  completed: "Simulation completed",
};

/**
 * What the testbench's own checks said.
 *   no-checks:    it ran to the end, but checked nothing, so nothing is known about the design
 *   inconclusive: some checks couldn't be evaluated, or the run was stopped before the end
 *   not-run:      nothing was simulated
 */
export type FunctionalStatus = "passed" | "failed" | "no-checks" | "inconclusive" | "not-run";

export const FUNCTIONAL_LABEL: Record<FunctionalStatus, string> = {
  passed: "Checks passed",
  failed: "Checks failed",
  "no-checks": "No checks",
  inconclusive: "Not conclusive",
  "not-run": "Not run",
};

export const NO_CHECKS_TEXT = "Simulation completed – no automated functional pass/fail checks detected.";

export interface SourceSet {
  files: string[];
  /** SHA-256 of the files' paths and texts. */
  sha256: string;
  top: string | null;
}

export interface SimulationRecord {
  runId: string;
  projectId: string;
  userId: string;
  configName: string;
  /** The configuration with every automatic choice written out: exactly what ran. */
  config: SimConfig;
  design: SourceSet & { revision: number };
  testbench: SourceSet;
  /** SHA-256 of every file the simulator was given. */
  sourceHash: string;
  engine: { id: string; label: string; version: string };
  environment: string;
  startedAt: string;
  endedAt: string;
  durationMs: number;
  exitCode: number | null;
  stages: SimStages;
  state: SimState;
  /** Why it ended the way it did, in one sentence. */
  stateReason: string;
  functional: FunctionalStatus;
  functionalReason: string;
  checks: { passed: number; failed: number; notEvaluated: number };
  errorCount: number;
  warningCount: number;
  /** The run this one repeats, with that run's own files. */
  rerunOf: string | null;
}
