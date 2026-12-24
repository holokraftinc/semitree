/// <reference lib="webworker" />
/**
 * Dedicated Web Worker that runs Icarus Verilog (WebAssembly) for the Chip Lab.
 *
 * Runs in the learner's browser only. The compiler sees nothing but an in-memory filesystem holding the files of
 * the request; it has no network, no access to the page, and Semitree has no server that could run it.
 * The page can terminate this worker at any time (Cancel, timeout); a new one is started for the next compile.
 */
import { place } from "@/features/chip-lab/platform/words";
import { compileWith, type Toolchain } from "./compile-core";
import { COMPILER_NAME, type WorkerRequest, type WorkerResponse } from "./compiler-types";
import { createToolLoader } from "./wasm-loader";

declare const self: DedicatedWorkerGlobalScope;

const loader = createToolLoader();

const post = (msg: WorkerResponse) => self.postMessage(msg);

self.onmessage = async (event: MessageEvent<WorkerRequest>) => {
  const msg = event.data;
  if (!msg || msg.type !== "compile") return;
  const { id, request, baseUrl } = msg;
  const started = Date.now();
  let stage: "load" | "preprocess" | "compile" = "load";
  const tools: Toolchain = { ivlpp: loader.factory(baseUrl, "ivlpp"), ivl: loader.factory(baseUrl, "ivl") };
  try {
    post({ type: "progress", id, phase: "loading" });
    // Download and compile both modules before the clock for the compile itself starts.
    await loader.preload(baseUrl, ["ivlpp", "ivl"]);
    const result = await compileWith(tools, request, {
      onProgress: (phase) => {
        stage = phase === "compiling" || phase === "elaborating" ? "compile" : phase === "preprocessing" ? "preprocess" : "load";
        post({ type: "progress", id, phase });
      },
    });
    post({ type: "result", id, result });
  } catch (e) {
    // A failed download stays failed in the cache; drop it so a retry can try again.
    loader.reset();
    post({
      type: "result",
      id,
      result: {
        outcome: "crashed",
        stage,
        exitCode: null,
        stdout: "",
        stderr: e instanceof Error ? `${e.name}: ${e.message}` : String(e),
        diagnostics: [],
        message: `The compiler stopped unexpectedly (it may have run out of memory, or failed to ${place.fetch}). Your code was not compiled.`,
        durationMs: Date.now() - started,
        compiler: COMPILER_NAME,
      },
    });
  }
};
