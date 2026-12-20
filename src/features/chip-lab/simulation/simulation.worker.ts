/// <reference lib="webworker" />
/**
 * Dedicated Web Worker that compiles and simulates Verilog with Icarus Verilog (ivlpp, ivl, vvp as WebAssembly).
 *
 * Runs in the learner's browser only, on an in-memory filesystem holding the request's files. vvp runs
 * synchronously here, so the page enforces the wall-clock limit and Stop by terminating this worker; every other
 * limit is enforced inside simulate-core.ts. The waveform is parsed here and sent to the page as typed arrays
 * (transferred, not copied); the raw VCD stays here until the page asks for it (Download) or the next run.
 */
import { createToolLoader } from "../compiler/wasm-loader";
import { simulateWith, type SimToolchain } from "./simulate-core";
import type { SimWorkerRequest, SimWorkerResponse, WaveData } from "./simulation-types";
import { noRunVerdict } from "./test-result";

declare const self: DedicatedWorkerGlobalScope;

const loader = createToolLoader();
let lastVcd: { name: string; bytes: Uint8Array } | null = null;

const post = (msg: SimWorkerResponse, transfer: Transferable[] = []) => self.postMessage(msg, transfer);

function transferables(wave: WaveData | null): Transferable[] {
  if (!wave) return [];
  const out: Transferable[] = [];
  for (const t of wave.tracks) {
    out.push(t.times.buffer, t.values.buffer);
    if (t.reals) out.push(t.reals.buffer);
  }
  return out;
}

self.onmessage = async (event: MessageEvent<SimWorkerRequest>) => {
  const msg = event.data;
  if (!msg) return;
  if (msg.type === "vcd") {
    // A copy, so a second Download still works.
    post({ type: "vcd", id: msg.id, name: lastVcd?.name ?? null, bytes: lastVcd ? lastVcd.bytes.slice() : null });
    return;
  }
  if (msg.type !== "simulate") return;
  const { id, request, baseUrl } = msg;
  const started = Date.now();
  lastVcd = null;
  const tools: SimToolchain = {
    ivlpp: loader.factory(baseUrl, "ivlpp"),
    ivl: loader.factory(baseUrl, "ivl"),
    vvp: (options, adjust) => loader.factory(baseUrl, "vvp", adjust)(options),
  };
  try {
    post({ type: "progress", id, phase: "loading" });
    await loader.preload(baseUrl, ["ivlpp", "ivl", "vvp"]);
    const { result, wave, vcd } = await simulateWith(tools, request, { onProgress: (phase) => post({ type: "progress", id, phase }) });
    lastVcd = vcd;
    const sent = request.waveToPage === false ? null : wave;
    post({ type: "result", id, result, wave: sent }, transferables(sent));
  } catch (e) {
    loader.reset();
    post({
      type: "result",
      id,
      wave: null,
      result: {
        outcome: "crashed",
        compile: null,
        stdout: e instanceof Error ? `${e.name}: ${e.message}` : String(e),
        stdoutCut: false,
        exitCode: null,
        endReason: null,
        limit: null,
        simTime: null,
        precisionSeconds: null,
        verdict: noRunVerdict("The simulator didn't start, so nothing was tested."),
        notes: [],
        message: `The simulation engine stopped unexpectedly or failed to download. Check your connection and try again.`,
        durationMs: Date.now() - started,
        vcdBytes: 0,
        vcdName: null,
      },
    });
  }
};
