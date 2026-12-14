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
import { runFlow, type RunYosys } from "./synth-core";
import { bundleForBlob, createVerifiedLoader, IntegrityError } from "./wasm-cache";
import { YOSYS_LABEL, type SynthesisResult, type SynthWorkerRequest, type SynthWorkerResponse } from "./synthesis-types";

declare const self: DedicatedWorkerGlobalScope;

const post = (msg: SynthWorkerResponse) => self.postMessage(msg);
let ready: Promise<RunYosys> | null = null;
let loader: ReturnType<typeof createVerifiedLoader> | null = null;
let onLoadProgress: ((p: { loadedBytes: number; totalBytes: number }) => void) | null = null;

async function loadYosys(baseUrl: string): Promise<RunYosys> {
  loader = createVerifiedLoader({ baseUrl, onProgress: (p) => onLoadProgress?.(p) });
  // The YoWASP runtime reads globalThis.fetch when its module is evaluated: route it through the verified loader
  // first, so every file Yosys loads is a pinned one.
  const verifiedFetch = loader.fetchForRuntime;
  (self as unknown as { fetch: typeof fetch }).fetch = verifiedFetch as typeof fetch;
  const bundleUrl = `${baseUrl}/bundle.js`;
  const text = new TextDecoder().decode(await loader.get("bundle.js"));
  const blobUrl = URL.createObjectURL(new Blob([bundleForBlob(text, bundleUrl)], { type: "text/javascript" }));
  try {
    const mod = (await import(/* webpackIgnore: true */ blobUrl)) as { runYosys: RunYosys };
    const run: RunYosys = (args, files, opts) => mod.runYosys(args, files, { fetchProgress: () => {}, ...opts });
    // Download, verify and compile everything now (a trivial run), so the synthesis clock starts once Yosys is ready.
    try {
      await run(["-V"], {}, { stdout: null, stderr: null });
    } catch (e) {
      if (typeof (e as { code?: unknown })?.code !== "number") throw e;
    }
    return run;
  } finally {
    URL.revokeObjectURL(blobUrl);
  }
}

self.onmessage = async (event: MessageEvent<SynthWorkerRequest>) => {
  const msg = event.data;
  if (!msg || msg.type !== "synthesize") return;
  const { id, request, baseUrl } = msg;
  const loadStarted = Date.now();
  const firstLoad = !ready;
  try {
    post({ type: "progress", id, step: "loading" });
    onLoadProgress = (load) => post({ type: "progress", id, step: "loading", load });
    ready ??= loadYosys(baseUrl);
    const run = await ready;
    onLoadProgress = null;
    const loadMs = firstLoad ? Date.now() - loadStarted : 0;
    const result = await runFlow(run, request, { onStep: (step) => post({ type: "progress", id, step }) });
    post({ type: "result", id, result: { ...result, loadMs, assetSource: firstLoad ? loader?.source() ?? null : "memory" } });
  } catch (e) {
    ready = null;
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
        : "The synthesis engine couldn't be loaded (the download failed, or this browser can't run it). The design was not synthesized.",
      durationMs: 0,
      loadMs: Date.now() - loadStarted,
      assetSource: null,
      tool: YOSYS_LABEL,
    };
    post({ type: "result", id, result });
  }
};
