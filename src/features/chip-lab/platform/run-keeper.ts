/**
 * Keeps what the simple view runs, where the store has room for it (the Mac app): compiles and simulations go into the
 * same history the workspace writes, and synthesis results can be opened again with their gate diagram. On the website
 * the simple view keeps nothing but the short simulation summary, as before.
 */
import { COMPILER_VERSION, type CompileRequest, type CompileResult } from "../compiler/compiler-types";
import { countBySeverity } from "../compiler/diagnostic-parser";
import { PRODUCT } from "../branding";
import { through } from "../sim-studio/snapshot";
import type { SimulationResult } from "../simulation/simulation-types";
import { countDiagnostics } from "../synthesis/synthesis-diagnostics";
import { YOSYS_VERSION, type SynthesisRequest, type SynthesisResult } from "../synthesis/synthesis-types";
import type { TabKind } from "../compiler/compile-files";
import { filesSha256, runLogText } from "../workspace/project-build";
import { MAX_WAVE_GZ_BYTES, type NewRun, type RunFiles, type RunListRow } from "../workspace/run-history";
import type { ProjectStore } from "./project-store";

const FORMAT = "semitree.synthesis-result";
/** Unpacked. A result is refused before it can fill the memory. */
const MAX_RESULT_BYTES = 256 * 1024 * 1024;

/** A synthesis result with what its panel needs to show it. */
export interface SynthesisShown {
  result: SynthesisResult;
  tabs: Record<string, TabKind>;
  top: string;
  /** The Design tab's text as synthesized, and the file name the engine saw it as (for the diagram's source links). */
  designText: string;
  designFile: string;
}

const gzip = (v: unknown) => through(new TextEncoder().encode(typeof v === "string" ? v : JSON.stringify(v)), new CompressionStream("gzip"));

export interface RunKeeper {
  compile(request: CompileRequest, result: CompileResult): Promise<void>;
  simulate(request: CompileRequest, result: SimulationResult, vcd: Uint8Array | null): Promise<void>;
  synthesis(request: SynthesisRequest, shown: SynthesisShown): Promise<void>;
  listSynthesis(): Promise<RunListRow[]>;
  openSynthesis(run: RunListRow): Promise<SynthesisShown | null>;
  remove(run: RunListRow): Promise<string | null>;
}

/** Null where the store keeps none of this. */
export function runKeeper(store: ProjectStore, design: { id: string; name: string; revision: () => number }, onProblem: (text: string) => void): RunKeeper | null {
  const { synthesis } = store;
  if (!synthesis) return null;
  const keep = async (run: Omit<NewRun, "design_revision" | "files_sha256">, sources: { name: string; text: string }[], log: string, files: RunFiles = {}) => {
    const saved = await store.recordRun(design.id, { ...run, files_sha256: await filesSha256(sources), design_revision: design.revision() }, log, undefined, files);
    if (!saved.ok) onProblem(`This result is shown but couldn't be kept (${saved.message}).`);
    else if (!saved.logSaved || saved.waveSaved === false) onProblem("This result was kept, but not all of its files could be.");
  };
  return {
    async compile(request, r) {
      // Refused before the compiler started, so there was no run.
      if (r.outcome === "rejected") return;
      const { errors, warnings } = countBySeverity(r.diagnostics);
      const log = runLogText({ kind: "compile", project: design.name, when: new Date(), engine: PRODUCT.compiler, engineVersion: COMPILER_VERSION, request, compile: r, compileClass: null });
      await keep(
        {
          kind: "compile",
          engine: PRODUCT.compiler,
          engine_version: COMPILER_VERSION,
          status: r.outcome,
          verdict: null,
          top_module: request.top ?? null,
          exit_code: r.exitCode,
          duration_ms: r.durationMs,
          errors,
          warnings,
          summary: { stage: r.stage, message: r.message ?? null, compiled: request.files.map((f) => f.name) },
          config: { generation: request.generation },
        },
        request.files,
        log,
      );
    },

    async simulate(request, r, vcd) {
      if (r.outcome === "rejected") return;
      const { errors, warnings } = countBySeverity(r.compile?.diagnostics ?? []);
      const log = runLogText({ kind: "simulate", project: design.name, when: new Date(), engine: PRODUCT.simulator, engineVersion: COMPILER_VERSION, request, compile: r.compile, compileClass: null, sim: r });
      const wave = vcd ? await gzip(new TextDecoder().decode(vcd)) : null;
      await keep(
        {
          kind: "simulate",
          engine: PRODUCT.simulator,
          engine_version: COMPILER_VERSION,
          status: r.outcome,
          verdict: r.outcome === "compile-failed" ? null : r.verdict.verdict,
          top_module: request.top ?? null,
          exit_code: r.exitCode,
          duration_ms: Math.round(r.durationMs),
          errors,
          warnings,
          summary: {
            endReason: r.endReason,
            limit: r.limit,
            simTime: r.simTime,
            precisionSeconds: r.precisionSeconds,
            verdict: { verdict: r.verdict.verdict, reason: r.verdict.reason.slice(0, 300), passed: r.verdict.passed, failed: r.verdict.failed },
            message: r.message ?? null,
            compiled: request.files.map((f) => f.name),
          },
          config: { generation: request.generation },
          testbench: request.files.at(-1)?.name ?? null,
          wave_bytes: vcd?.length ?? null,
        },
        request.files,
        log,
        { wave: wave && wave.length <= MAX_WAVE_GZ_BYTES ? wave : null },
      );
    },

    async synthesis(request, shown) {
      const { result: r } = shown;
      if (r.outcome === "rejected") return;
      const { errors, warnings } = countDiagnostics(r.diagnostics);
      const s = r.statistics;
      const { log, ...result } = r;
      await keep(
        {
          kind: "synthesize",
          engine: PRODUCT.synthesis,
          engine_version: YOSYS_VERSION,
          status: r.outcome,
          verdict: null,
          top_module: request.top,
          exit_code: r.exitCode,
          duration_ms: Math.round(r.durationMs),
          errors,
          warnings,
          summary: { stage: r.stage, message: r.message ?? null, compiled: request.files.map((f) => f.name), ...(s ? { gates: s.gates, flipFlops: s.flipFlops, latches: s.latches, totalCells: s.totalCells, byType: s.byType.slice(0, 60).map((t) => [t.type, t.count]) } : {}) },
          config: { generation: request.systemVerilog ? "2012" : "2005" },
        },
        request.files,
        log,
        { netlist: await gzip({ ...shown, result, format: FORMAT, version: 1, request }) },
      );
    },

    listSynthesis: async () => (await synthesis.list(design.id)).data ?? [],

    async openSynthesis(run) {
      const [gz, log] = await Promise.all([synthesis.readNetlist(run.id), run.log_path ? store.readRunLog(run.log_path) : null]);
      if (!gz) return null;
      try {
        const v = JSON.parse(new TextDecoder().decode(await through(gz, new DecompressionStream("gzip"), MAX_RESULT_BYTES)));
        // Its own code goes with it, so a file put in its place doesn't pass for this run's.
        if (v.format !== FORMAT || v.version !== 1 || (await filesSha256(v.request.files)) !== run.files_sha256) return null;
        return { result: { ...v.result, log: log ?? "" }, tabs: v.tabs, top: v.top, designText: v.designText, designFile: v.designFile };
      } catch {
        return null;
      }
    },

    remove: async (run) => (await store.deleteRun(run)).error?.message ?? null,
  };
}
