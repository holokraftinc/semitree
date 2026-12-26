/**
 * The compiler adapter for the engine that runs in the browser (Icarus Verilog as WebAssembly, in a Web Worker).
 *
 * This is the only file of the engine layer that knows which program does the work. Compiling and elaborating happen
 * in one run of that program; it announces each stage, so the two outcomes are still reported separately.
 */
import { place } from "@/features/chip-lab/platform/words";
import { PRODUCT } from "../branding";
import { validateRequest } from "../compiler/compile-core";
import type { CompilerService } from "../compiler/compiler-service";
import { COMPILE_LIMITS, COMPILER_VERSION, type CompileResult } from "../compiler/compiler-types";
import type { CompilePhase, CompilerAdapter } from "./engine-types";

const PHASES: Record<string, CompilePhase> = { loading: "loading", preprocessing: "compiling", compiling: "compiling", elaborating: "elaborating" };

/** `service` is given lazily, so the compiler isn't downloaded until the first compile. */
export function browserCompiler(service: () => Promise<Pick<CompilerService, "compile" | "cancel">>): CompilerAdapter {
  /** Stop was pressed before the compiler itself was there to be stopped. */
  let stopped = false;
  const ended = (outcome: "cancelled" | "crashed", message: string): CompileResult => ({ outcome, stage: "load", exitCode: null, stdout: "", stderr: "", diagnostics: [], message, durationMs: 0, compiler: PRODUCT.compiler });
  return {
    id: "icarus-wasm",
    label: PRODUCT.compiler,
    version: COMPILER_VERSION,
    languages: ["2005", "2012"],
    capabilities: { cancel: true, columns: false, parameterOverrides: true, warningLevels: true },
    limits: { maxFiles: COMPILE_LIMITS.maxFiles, maxTotalChars: COMPILE_LIMITS.maxTotalChars, timeoutMs: COMPILE_LIMITS.compileTimeoutMs },
    validate: validateRequest,
    async compile(job, onPhase) {
      onPhase?.("loading");
      try {
        const svc = await service();
        if (stopped) return ended("cancelled", "Compile cancelled. Nothing was compiled.");
        return await svc.compile(job, { onPhase: (p) => p in PHASES && onPhase?.(PHASES[p]) });
      } catch {
        return ended("crashed", `The compiler couldn't be loaded. ${place.check}`);
      } finally {
        stopped = false;
      }
    },
    cancel() {
      stopped = true;
      void service().then((s) => s.cancel(), () => {});
    },
  };
}
