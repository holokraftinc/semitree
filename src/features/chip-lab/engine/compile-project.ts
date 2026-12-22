/**
 * One compile of a project, from its files and settings to a common result:
 *
 *   collect the source files -> resolve includes and order -> validate the settings -> compile -> elaborate
 *   -> collect diagnostics -> result
 *
 * Each step reports itself as it really starts. A problem found before the compiler runs (no source files, a macro
 * name that isn't valid) gives a "rejected" result with the reason; nothing is ever reported as compiled unless the
 * engine compiled it.
 */
import type { CompileRequest, CompileResult } from "../compiler/compiler-types";
import { buildProjectRequest, classifyCompile, filesSha256, projectDiagnostics, type CompileClass, type ProjectView } from "../workspace/project-build";
import { checkProject, type SupportIssue } from "../workspace/sv-support";
import { resolveDependencies } from "./dependencies";
import type { CompilationResult, CompilePhase, CompilerAdapter, EngineDiagnostic, StageStatus } from "./engine-types";

export interface CompileJob {
  jobId: string;
  projectId: string;
  project: ProjectView;
}

const rejected = (message: string, compiler: string): CompileResult => ({ outcome: "rejected", stage: "validate", exitCode: null, stdout: "", stderr: "", diagnostics: [], message, durationMs: 0, compiler });

/** The two stage outcomes, from how far the engine said it got. */
export function stageStatuses(r: CompileResult, cls: CompileClass): { compilation: StageStatus; elaboration: StageStatus } {
  if (!r.stages) return { compilation: "not-run", elaboration: "not-run" };
  const bad: StageStatus = cls === "unsupported" ? "unsupported" : "failed";
  if (!r.stages.parsed) return { compilation: bad, elaboration: "not-run" };
  return { compilation: "succeeded", elaboration: r.outcome === "success" ? "succeeded" : bad };
}

/**
 * A construct the engine is known not to have usually ends in a bare "syntax error". When the first error is at such a
 * construct, the failure is the engine's limit, not the learner's mistake.
 */
function stoppedByLimit(r: CompileResult, diags: { severity: string; path: string | null; line: number | null }[], issues: SupportIssue[]): boolean {
  if (r.outcome !== "failed" || r.stages?.parsed) return false;
  const first = diags.find((d) => d.severity === "error" && d.path && d.line);
  return !!first && issues.some((i) => i.level === "block" && i.file === first.path && first.line! >= i.line && first.line! - i.line <= 3);
}

function notReady(outcome: CompileClass, compilation: StageStatus, elaboration: StageStatus, blocked: SupportIssue[]): string | null {
  if (compilation === "not-run") return outcome === "rejected" ? "The project wasn't compiled." : "The compile didn't finish.";
  if (compilation !== "succeeded") return "The source code didn't compile.";
  if (elaboration !== "succeeded") return "The source code compiled, but the design couldn't be put together from its top module.";
  if (blocked.length) return `It uses ${[...new Set(blocked.map((b) => b.construct))].join(" and ")}, which the simulator can't run correctly.`;
  return null;
}

export async function compileProject(adapter: CompilerAdapter, job: CompileJob, onPhase?: (phase: CompilePhase) => void): Promise<{ result: CompilationResult; request: CompileRequest }> {
  const started = new Date();
  const { files, config } = job.project;
  onPhase?.("preparing");
  const built = buildProjectRequest(job.project, "compile");
  const request = built.request as CompileRequest;
  const headers = request.headers ?? [];
  const sourceHash = await filesSha256([...request.files, ...headers]);

  onPhase?.("resolving");
  const dependencies = resolveDependencies(files, built.compiled, config);

  onPhase?.("validating");
  const refused = built.problem ?? adapter.validate(request);
  const raw = refused ? rejected(refused, adapter.label) : await adapter.compile(request, onPhase);

  onPhase?.("finishing");
  const issues = checkProject([...request.files, ...headers].map((f) => ({ path: f.name, text: f.text })));
  const own = projectDiagnostics(raw, files);
  const outcome: CompileClass = stoppedByLimit(raw, own, issues) ? "unsupported" : classifyCompile(raw);
  const { compilation, elaboration } = stageStatuses(raw, outcome);
  const lines = new Map<string, string[]>();
  const context = (path: string | null, line: number | null) => {
    if (!path || !line) return null;
    if (!lines.has(path)) lines.set(path, files[path].split("\n"));
    return lines.get(path)![line - 1]?.slice(0, 300) ?? null;
  };
  // Limits matter when the engine ran: they explain a failure, or warn about a success that wouldn't simulate correctly.
  const notes = raw.stages ? issues.filter((i) => i.level === "block" || raw.outcome !== "success") : [];
  const diagnostics: EngineDiagnostic[] = [
    ...notes.map((i): EngineDiagnostic => ({ severity: i.level === "block" ? (raw.outcome === "success" ? "warning" : "sorry") : "warning", source: "compatibility", code: null, file: i.file, path: i.file, line: i.line, column: null, message: i.message, raw: "", notes: [], context: context(i.file, i.line) })),
    ...own.map((d): EngineDiagnostic => ({ ...d, source: "compiler", code: null, context: context(d.path, d.line) })),
  ];
  const count = (...s: string[]) => diagnostics.filter((d) => s.includes(d.severity)).length;
  const blocked = issues.filter((i) => i.level === "block");
  const notReadyReason = notReady(outcome, compilation, elaboration, blocked);
  const ended = new Date();
  const { files: _f, headers: _h, ...configuration } = request;
  void _f;
  void _h;
  return {
    request,
    result: {
      jobId: job.jobId,
      projectId: job.projectId,
      sourceHash,
      sourceFiles: request.files.map((f) => f.name),
      headerFiles: headers.map((f) => f.name),
      top: request.top ?? null,
      compiler: { id: adapter.id, label: adapter.label, version: adapter.version },
      language: request.generation,
      startedAt: started.toISOString(),
      endedAt: ended.toISOString(),
      durationMs: Math.round(raw.durationMs),
      outcome,
      compilation,
      elaboration,
      readyForSimulation: !notReadyReason,
      notReadyReason,
      errorCount: count("error", "sorry"),
      warningCount: count("warning"),
      infoCount: count("info"),
      diagnostics,
      dependencies,
      artifacts: raw.programBytes ? [{ kind: "program", bytes: raw.programBytes, path: null }] : [],
      configuration,
      message: raw.message ?? null,
      raw,
    },
  };
}

/** Whether a result still describes the project: same files, same settings. Anything else is an older run. */
export const sameJob = (a: CompileRequest, b: CompileRequest): boolean => JSON.stringify(a) === JSON.stringify(b);
