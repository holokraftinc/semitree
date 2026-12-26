/**
 * Loads the Icarus Verilog WebAssembly programs (ivlpp, ivl, vvp) inside a Web Worker.
 *
 * Shared by the compile worker and the simulation worker. Each worker keeps one compiled WebAssembly.Module per
 * program, so only the first run downloads and compiles it; every run still gets a fresh module instance, because
 * Emscripten programs keep global state after main returns.
 */
import { place } from "@/features/chip-lab/platform/words";
import type { ModuleFactory, ModuleOptions } from "./compile-core";
import { enlargeStack } from "./wasm-stack";

export type ToolName = "ivlpp" | "ivl" | "vvp";

export interface ToolLoader {
  /**
   * A factory that instantiates `tool` from `${base}/${tool}.wasm` with its loader `${base}/${tool}.mjs`.
   * `adjustImports` may wrap the module's imports before instantiation (the simulator caps memory growth this way).
   */
  factory(base: string, tool: ToolName, adjustImports?: (imports: WebAssembly.Imports) => void): ModuleFactory;
  /** Downloads and compiles the given programs now (so a run's clock doesn't include the download). */
  preload(base: string, tools: ToolName[]): Promise<unknown>;
  /** Forgets everything (after a failed download, so a retry can try again). */
  reset(): void;
}

async function compileWasm(url: string): Promise<WebAssembly.Module> {
  const res = await fetch(url, { credentials: "omit" });
  if (!res.ok) throw new Error(`Couldn't ${place.fetch} ${url} (HTTP ${res.status}).`);
  if (WebAssembly.compileStreaming && (res.headers.get("content-type") || "").includes("application/wasm")) {
    return WebAssembly.compileStreaming(res);
  }
  return WebAssembly.compile(await res.arrayBuffer());
}

export function createToolLoader(): ToolLoader {
  const compiled = new Map<string, Promise<WebAssembly.Module>>();
  const loaders = new Map<string, Promise<ModuleFactory>>();
  const wasmFor = (url: string) => {
    if (!compiled.has(url)) compiled.set(url, compileWasm(url));
    return compiled.get(url)!;
  };
  return {
    factory(base, tool, adjustImports) {
      return async (options: ModuleOptions) => {
        const loaderUrl = `${base}/${tool}.mjs`;
        if (!loaders.has(loaderUrl)) {
          // The loader is a static file in public/, not part of the app bundle: keep webpack away from it.
          loaders.set(loaderUrl, import(/* webpackIgnore: true */ loaderUrl).then((m: { default: ModuleFactory }) => m.default));
        }
        const [wasm, factory] = await Promise.all([wasmFor(`${base}/${tool}.wasm`), loaders.get(loaderUrl)!]);
        return factory({
          ...options,
          locateFile: (f: string) => `${base}/${f}`,
          instantiateWasm(imports, receive) {
            adjustImports?.(imports);
            WebAssembly.instantiate(wasm, imports).then((instance) => {
              enlargeStack(tool, instance);
              receive(instance, wasm);
            });
            return {};
          },
        });
      };
    },
    preload(base, tools) {
      return Promise.all(tools.map((t) => wasmFor(`${base}/${t}.wasm`)));
    },
    reset() {
      compiled.clear();
      loaders.clear();
    },
  };
}
