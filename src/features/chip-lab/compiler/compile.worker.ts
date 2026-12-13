/// <reference lib="webworker" />
/**
 * Dedicated Web Worker that runs Icarus Verilog (WebAssembly) for the Chip Lab.
 *
 * Runs in the learner's browser only. The compiler sees nothing but an in-memory filesystem holding the files of
 * the request; it has no network, no access to the page, and Semitree has no server that could run it.
 * The page can terminate this worker at any time (Cancel, timeout); a new one is started for the next compile.
 */
import { compileWith, type ModuleFactory, type ModuleOptions, type Toolchain } from "./compile-core";
import { COMPILER_NAME, type WorkerRequest, type WorkerResponse } from "./compiler-types";

declare const self: DedicatedWorkerGlobalScope;

type Stage = "ivlpp" | "ivl";
const compiled = new Map<string, Promise<WebAssembly.Module>>();
const loaders = new Map<string, Promise<ModuleFactory>>();

async function compileWasm(url: string): Promise<WebAssembly.Module> {
  const res = await fetch(url, { credentials: "omit" });
  if (!res.ok) throw new Error(`Couldn't download ${url} (HTTP ${res.status}).`);
  if (WebAssembly.compileStreaming && (res.headers.get("content-type") || "").includes("application/wasm")) {
    return WebAssembly.compileStreaming(res);
  }
  return WebAssembly.compile(await res.arrayBuffer());
}

function toolFactory(base: string, stage: Stage): ModuleFactory {
  return async (options: ModuleOptions) => {
    const wasmUrl = `${base}/${stage}.wasm`;
    if (!compiled.has(wasmUrl)) compiled.set(wasmUrl, compileWasm(wasmUrl));
    if (!loaders.has(stage)) {
      // The loader is a static file in public/, not part of the app bundle: keep webpack away from it.
      loaders.set(stage, import(/* webpackIgnore: true */ `${base}/${stage}.mjs`).then((m: { default: ModuleFactory }) => m.default));
    }
    const [wasm, factory] = await Promise.all([compiled.get(wasmUrl)!, loaders.get(stage)!]);
    return factory({
      ...options,
      locateFile: (f: string) => `${base}/${f}`,
      instantiateWasm(imports, receive) {
        WebAssembly.instantiate(wasm, imports).then((instance) => receive(instance, wasm));
        return {};
      },
    });
  };
}

const post = (msg: WorkerResponse) => self.postMessage(msg);

self.onmessage = async (event: MessageEvent<WorkerRequest>) => {
  const msg = event.data;
  if (!msg || msg.type !== "compile") return;
  const { id, request, baseUrl } = msg;
  const started = Date.now();
  let stage: "load" | "preprocess" | "compile" = "load";
  const tools: Toolchain = { ivlpp: toolFactory(baseUrl, "ivlpp"), ivl: toolFactory(baseUrl, "ivl") };
  try {
    post({ type: "progress", id, phase: "loading" });
    // Download and compile both modules before the clock for the compile itself starts.
    await Promise.all(
      (["ivlpp", "ivl"] as const).map((s) => {
        const url = `${baseUrl}/${s}.wasm`;
        if (!compiled.has(url)) compiled.set(url, compileWasm(url));
        return compiled.get(url);
      }),
    );
    const result = await compileWith(tools, request, {
      onProgress: (phase) => {
        stage = phase === "compiling" ? "compile" : phase === "preprocessing" ? "preprocess" : "load";
        post({ type: "progress", id, phase });
      },
    });
    post({ type: "result", id, result });
  } catch (e) {
    // A failed download stays failed in the cache; drop it so a retry can try again.
    compiled.clear();
    loaders.clear();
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
        message: "The compiler stopped unexpectedly (it may have run out of memory, or failed to download). Your code was not compiled.",
        durationMs: Date.now() - started,
        compiler: COMPILER_NAME,
      },
    });
  }
};
