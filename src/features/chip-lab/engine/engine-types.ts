/**
 * The compilation engine's interface. The rest of Chip Lab asks for a project to be compiled and gets one common
 * result back; it never names or depends on the program that did the work.
 *
 * Today there is one adapter (browser-compiler.ts). A server engine would be a second one with the same interface.
 */
import type { CompileRequest, CompileResult, Severity, VerilogGeneration } from "../compiler/compiler-types";
import type { CompileClass, ProjectDiagnostic } from "../workspace/project-build";
import type { DependencyReport } from "./dependencies";

/** What is really happening, in order. The compiler announces "compiling" and "elaborating" itself. */
export type CompilePhase = "preparing" | "resolving" | "validating" | "loading" | "compiling" | "elaborating" | "finishing";

export const PHASE_LABEL: Record<CompilePhase, string> = {
  preparing: "Preparing project…",
  resolving: "Resolving source files…",
  validating: "Validating configuration…",
  loading: "Loading the compiler…",
  compiling: "Compiling…",
  elaborating: "Elaborating…",
  finishing: "Collecting results…",
};

export interface CompilerAdapter {
  /** Internal id, stored with a run so it can be reproduced. Not shown in ordinary labels. */
  readonly id: string;
  /** The name students see. */
  readonly label: string;
  /** The exact build. */
  readonly version: string;
  readonly languages: readonly VerilogGeneration[];
  readonly capabilities: {
    cancel: boolean;
    /** Whether messages carry column numbers. When false, no column is ever shown. */
    columns: boolean;
    parameterOverrides: boolean;
    warningLevels: boolean;
  };
  readonly limits: { maxFiles: number; maxTotalChars: number; timeoutMs: number };
  /** Why this job can't be compiled as configured, or null. */
  validate(job: CompileRequest): string | null;
  /** Compiles and elaborates. Always resolves, also when stopped, timed out or crashed. */
  compile(job: CompileRequest, onPhase?: (phase: CompilePhase) => void): Promise<CompileResult>;
  /** Stops the running job, if any. */
  cancel(): void;
}

/**
 * succeeded / failed: the engine ran this stage and said so.
 * unsupported: stopped by a language feature the engine doesn't have.
 * not-run: the stage was never reached.
 */
export type StageStatus = "succeeded" | "failed" | "unsupported" | "not-run";

export const STAGE_LABEL: Record<StageStatus, string> = { succeeded: "Succeeded", failed: "Failed", unsupported: "Not supported", "not-run": "Not run" };

export interface EngineDiagnostic extends ProjectDiagnostic {
  severity: Severity;
  /** "compiler": the engine's own message. "compatibility": Chip Lab's note about a known limit of the engine. */
  source: "compiler" | "compatibility";
  /** The engine's code for the message, or null: this compiler has none, so none is made up. */
  code: string | null;
  /** The source line, as it was when the project was compiled. */
  context: string | null;
}

export interface ArtifactRef {
  kind: "program" | "log";
  bytes: number;
  /** Where it is kept, or null when it isn't kept after the run. */
  path: string | null;
}

export interface CompilationResult {
  jobId: string;
  projectId: string;
  /** SHA-256 of every file the compiler was given, with its path. Identifies the exact source. */
  sourceHash: string;
  sourceFiles: string[];
  headerFiles: string[];
  top: string | null;
  compiler: { id: string; label: string; version: string };
  language: VerilogGeneration;
  startedAt: string;
  endedAt: string;
  durationMs: number;
  /** One word for the whole run, as stored in the run history. */
  outcome: CompileClass;
  compilation: StageStatus;
  elaboration: StageStatus;
  /** Compiled, elaborated, and free of constructs the simulator is known to run wrongly. */
  readyForSimulation: boolean;
  /** Why not, in one sentence. */
  notReadyReason: string | null;
  errorCount: number;
  warningCount: number;
  infoCount: number;
  diagnostics: EngineDiagnostic[];
  dependencies: DependencyReport;
  artifacts: ArtifactRef[];
  /** The job exactly as given to the engine, without the file texts. */
  configuration: Omit<CompileRequest, "files" | "headers">;
  message: string | null;
  /** The engine's own result: streams, exit code and stage. */
  raw: CompileResult;
}
