/// <reference lib="webworker" />
/**
 * Dedicated Web Worker that runs Yosys (YoWASP WebAssembly) for Chip Lab synthesis.
 *
 * Runs in the learner's browser only. Yosys sees an in-memory filesystem holding the design files and the flow
 * script; it can fetch nothing but the pinned, checksum-verified Yosys files. Semitree has no server that could run
 * it. The page terminates this worker on Cancel or timeout and starts a new one for the next job.
 *
 * This worker only synthesizes. It never simulates and never receives the testbench.
 */
import { place } from "@/features/chip-lab/platform/words";
import { runFlow } from "./synth-core";
import { IntegrityError } from "./wasm-cache";
import { createYosysRuntime } from "./yosys-runtime";
import { YOSYS_LABEL, type SynthesisResult, type SynthWorkerRequest, type SynthWorkerResponse } from "./synthesis-types";

declare const self: DedicatedWorkerGlobalScope;

const post = (msg: SynthWorkerResponse) => self.postMessage(msg);
const runtime = createYosysRuntime(self);

self.onmessage = async (event: MessageEvent<SynthWorkerRequest>) => {
  const msg = event.data;
  if (!msg || msg.type !== "synthesize") return;
  const { id, request, baseUrl } = msg;
  const loadStarted = Date.now();
  try {
    post({ type: "progress", id, step: "loading" });
    const { run, firstLoad, source } = await runtime.get(baseUrl, (load) => post({ type: "progress", id, step: "loading", load }));
    const loadMs = firstLoad ? Date.now() - loadStarted : 0;
    const result = await runFlow(run, request, { onStep: (step) => post({ type: "progress", id, step }) });
    post({ type: "result", id, result: { ...result, loadMs, assetSource: source } });
  } catch (e) {
    runtime.reset();
    const integrity = e instanceof IntegrityError;
    const result: SynthesisResult = {
      outcome: "crashed",
      stage: "load",
      exitCode: null,
      log: e instanceof Error ? `${e.name}: ${e.message}\n` : `${String(e)}\n`,
      logTruncated: false,
      diagnostics: [],
      netlistJson: null,
      statistics: null,
      script: "",
      message: integrity
        ? "A synthesis engine file didn't match its pinned checksum, so synthesis was not run. Reload the page and try again; if it keeps happening, the site's engine files need rebuilding."
        : `The synthesis engine couldn't be loaded${place.offline ? "" : " (the download failed, or this browser can't run it)"}. The design was not synthesized.`,
      durationMs: 0,
      loadMs: Date.now() - loadStarted,
      assetSource: null,
      tool: YOSYS_LABEL,
    };
    post({ type: "result", id, result });
  }
};
