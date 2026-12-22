/**
 * What the run history keeps of a compile, next to the row's own columns (status, counts, duration, source hash, top).
 * It goes in the row's `summary` and `config`, so no table changes; both are capped by the database, so the
 * diagnostics kept here are the first ones that fit. The whole output is in the run's log file.
 */
import type { CompileRequest } from "../compiler/compiler-types";
import { STAGE_LABEL, type CompilationResult, type StageStatus } from "./engine-types";

const MAX_SUMMARY_BYTES = 12_000;
const bytes = (v: unknown) => new TextEncoder().encode(JSON.stringify(v)).length;

export function compileSummary(r: CompilationResult): Record<string, unknown> {
  const base = {
    stage: r.raw.stage,
    message: r.message?.slice(0, 500) ?? null,
    compiled: r.sourceFiles,
    headers: r.headerFiles,
    engineId: r.compiler.id,
    language: r.language,
    startedAt: r.startedAt,
    endedAt: r.endedAt,
    compilation: r.compilation,
    elaboration: r.elaboration,
    readyForSimulation: r.readyForSimulation,
    infoCount: r.infoCount,
    programBytes: r.artifacts.find((a) => a.kind === "program")?.bytes ?? null,
  };
  let list = r.diagnostics.slice(0, 20).map((d) => ({ severity: d.severity, path: d.path, line: d.line, message: d.message.slice(0, 300) }));
  while (list.length && bytes({ ...base, diagnostics: list }) > MAX_SUMMARY_BYTES) list = list.slice(0, -1);
  return { ...base, diagnostics: list };
}

/** The settings a compile used, for the history row and to compile with them again. */
export const compileSettings = (request: CompileRequest, exclude: string[]) => ({ warnings: request.warnings ?? "standard", exclude });

export interface CompileRecord {
  compilation: string;
  elaboration: string;
  language: string;
  files: string[];
  startedAt: string | null;
  endedAt: string | null;
  engineId: string | null;
  readyForSimulation: boolean | null;
  diagnostics: { severity: string; path: string | null; line: number | null; message: string }[];
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown) => (typeof v === "string" ? v : null);
const stage = (v: unknown) => (typeof v === "string" && v in STAGE_LABEL ? STAGE_LABEL[v as StageStatus] : null);

/** Reads a stored summary back. Null for a run recorded before these details were kept. */
export function parseCompileRecord(summary: unknown): CompileRecord | null {
  if (!isRecord(summary)) return null;
  const [compilation, elaboration] = [stage(summary.compilation), stage(summary.elaboration)];
  if (!compilation || !elaboration) return null;
  return {
    compilation,
    elaboration,
    language: summary.language === "2012" ? "SystemVerilog (2012)" : "Verilog (2005)",
    files: Array.isArray(summary.compiled) ? summary.compiled.filter((x): x is string => typeof x === "string") : [],
    startedAt: str(summary.startedAt),
    endedAt: str(summary.endedAt),
    engineId: str(summary.engineId),
    readyForSimulation: typeof summary.readyForSimulation === "boolean" ? summary.readyForSimulation : null,
    diagnostics: (Array.isArray(summary.diagnostics) ? summary.diagnostics : []).filter(isRecord).map((d) => ({ severity: str(d.severity) ?? "info", path: str(d.path), line: typeof d.line === "number" ? d.line : null, message: str(d.message) ?? "" })),
  };
}
