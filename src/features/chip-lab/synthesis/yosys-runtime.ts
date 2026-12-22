/**
 * Loads the pinned Yosys (YoWASP WebAssembly) inside a worker, once. Shared by the synthesis worker and the RTL
 * analysis worker, so both use the same checksum-verified files and the same browser cache.
 */
import type { RunYosys } from "./synth-core";
import type { LoadProgress, SynthesisResult } from "./synthesis-types";
import { bundleForBlob, createVerifiedLoader } from "./wasm-cache";

export interface YosysRuntime {
  /** Yosys, ready to run. `firstLoad` is false when this worker already had it. */
  get(baseUrl: string, onProgress: (p: LoadProgress) => void): Promise<{ run: RunYosys; firstLoad: boolean; source: SynthesisResult["assetSource"] }>;
  /** Forgets a failed load, so the next job tries again. */
  reset(): void;
}

export function createYosysRuntime(scope: object): YosysRuntime {
  let ready: Promise<RunYosys> | null = null;
  let loader: ReturnType<typeof createVerifiedLoader> | null = null;
  let onLoadProgress: ((p: LoadProgress) => void) | null = null;

  async function load(baseUrl: string): Promise<RunYosys> {
    loader = createVerifiedLoader({ baseUrl, onProgress: (p) => onLoadProgress?.(p) });
    // The YoWASP runtime reads globalThis.fetch when its module is evaluated: route it through the verified loader
    // first, so every file Yosys loads is a pinned one.
    (scope as { fetch: typeof fetch }).fetch = loader.fetchForRuntime as typeof fetch;
    const bundleUrl = `${baseUrl}/bundle.js`;
    const text = new TextDecoder().decode(await loader.get("bundle.js"));
    const blobUrl = URL.createObjectURL(new Blob([bundleForBlob(text, bundleUrl)], { type: "text/javascript" }));
    try {
      const mod = (await import(/* webpackIgnore: true */ blobUrl)) as { runYosys: RunYosys };
      const run: RunYosys = (args, files, opts) => mod.runYosys(args, files, { fetchProgress: () => {}, ...opts });
      // Download, verify and compile everything now (a trivial run), so the job's clock starts once Yosys is ready.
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

  return {
    async get(baseUrl, onProgress) {
      const firstLoad = !ready;
      onLoadProgress = onProgress;
      ready ??= load(baseUrl);
      const run = await ready;
      onLoadProgress = null;
      return { run, firstLoad, source: firstLoad ? (loader?.source() ?? null) : "memory" };
    },
    reset() {
      ready = null;
    },
  };
}
