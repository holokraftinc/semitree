/** The real simulator behind the real service, for tests in Node: only the Web Worker is replaced. */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { COMPILER_VERSION } from "../../compiler/compiler-types";
import type { ToolName } from "../../compiler/wasm-loader";
import { enlargeStack } from "../../compiler/wasm-stack";
import { simulateWith, type SimToolchain, type VvpFactory } from "../../simulation/simulate-core";
import { SimulationService, type SimWorkerLike } from "../../simulation/simulation-service";
import type { SimWorkerRequest, SimWorkerResponse } from "../../simulation/simulation-types";
import { browserSimulator } from "../browser-simulator";

const dir = resolve(__dirname, `../../../../../public/chip-lab/iverilog/${COMPILER_VERSION}`);
const bytes = (name: ToolName) => new Uint8Array(readFileSync(resolve(dir, `${name}.wasm`)));
/** As wasm-loader.ts does it in the worker, bigger stack included. */
const load =
  (name: ToolName, stack = true): VvpFactory =>
  async (opts, adjust) =>
    (await import(/* @vite-ignore */ pathToFileURL(resolve(dir, `${name}.mjs`)).href)).default({
      ...opts,
      instantiateWasm(imports: WebAssembly.Imports, receive: (i: WebAssembly.Instance, m: WebAssembly.Module) => void) {
        adjust?.(imports);
        void WebAssembly.instantiate(bytes(name), imports).then((r) => {
          if (stack && !enlargeStack(name, r.instance)) throw new Error(`${name}: the stack couldn't be enlarged`);
          receive(r.instance, r.module);
        });
        return {};
      },
    });
export const tools: SimToolchain = { ivlpp: load("ivlpp"), ivl: load("ivl"), vvp: load("vvp") };

/** Runs the worker's message loop in this process. Terminating it only stops its answers: use it for runs that end. */
class InlineWorker implements SimWorkerLike {
  onmessage: SimWorkerLike["onmessage"] = null;
  onerror: SimWorkerLike["onerror"] = null;
  onmessageerror: SimWorkerLike["onmessageerror"] = null;
  private vcd: { name: string; bytes: Uint8Array } | null = null;
  postMessage(msg: SimWorkerRequest) {
    const post = (data: SimWorkerResponse) => this.onmessage?.({ data } as MessageEvent<SimWorkerResponse>);
    if (msg.type === "vcd") return void queueMicrotask(() => post({ type: "vcd", id: msg.id, name: this.vcd?.name ?? null, bytes: this.vcd?.bytes ?? null }));
    const { id } = msg;
    void simulateWith(tools, msg.request, { onProgress: (phase) => post({ type: "progress", id, phase }), onOutput: (stream, text) => post({ type: "output", id, lines: [{ stream, text }] }) }).then((o) => {
      this.vcd = o.vcd;
      post({ type: "result", id, result: o.result, wave: null });
    });
  }
  terminate() {
    this.onmessage = null;
  }
}

export function nodeSimulator() {
  const service = new SimulationService({ createWorker: () => new InlineWorker(), baseUrl: "test" });
  return browserSimulator(async () => service);
}
