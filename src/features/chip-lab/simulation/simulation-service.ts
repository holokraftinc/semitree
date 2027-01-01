/**
 * Page-side handle on the simulation worker.
 *
 * - Imported (and the worker, and the ~3 MB toolchain it downloads, created) on the first Simulate only, so public
 *   pages and the editor's first paint never pay for it.
 * - One run at a time. Stop and the wall-clock limit terminate the worker outright, which stops vvp wherever it is,
 *   even inside a zero-delay loop; the next run starts a fresh worker.
 * - If the worker dies (crash, out of memory), the run resolves as "crashed" and the page carries on.
 * - The waveform arrives as typed arrays and is kept here (`wave`), outside React state; components read it by
 *   run id. The raw VCD stays in the worker until downloadVcd() asks for it.
 */
import { place } from "@/features/chip-lab/platform/words";
import { COMPILER_BASE_PATH } from "../compiler/compiler-types";
import { validateSimRequest } from "./simulate-core";
import { SIM_LIMITS } from "./simulation-limits";
import { limitNote } from "./runtime-notes";
import type { SimPhase, SimulationRequest, SimulationResult, SimWorkerRequest, SimWorkerResponse, WaveData } from "./simulation-types";
import { brandSimulationResult, brandText } from "../branding";
import { checksFromOutput, decideVerdict, noRunVerdict } from "./test-result";

export interface SimWorkerLike {
  postMessage(msg: SimWorkerRequest): void;
  terminate(): void;
  onmessage: ((e: MessageEvent<SimWorkerResponse>) => void) | null;
  onerror: ((e: ErrorEvent) => void) | null;
  onmessageerror: ((e: MessageEvent) => void) | null;
}

export type RunPhase = "idle" | SimPhase;

export interface SimulationServiceOptions {
  createWorker?: () => SimWorkerLike;
  baseUrl?: string;
  runTimeoutMs?: number;
  loadTimeoutMs?: number;
}

export interface RunOutput {
  /** Increments every run; use it to look up `service.wave`. */
  runId: number;
  result: SimulationResult;
}

const defaultWorker = (): SimWorkerLike =>
  new Worker(new URL("./simulation.worker.ts", import.meta.url), { type: "module", name: "chip-lab-simulator" }) as unknown as SimWorkerLike;

export function emptyResult(outcome: SimulationResult["outcome"], message: string, durationMs: number, extra: Partial<SimulationResult> = {}): SimulationResult {
  return {
    outcome,
    compile: null,
    stdout: "",
    stdoutCut: false,
    exitCode: null,
    endReason: null,
    limit: null,
    simTime: null,
    precisionSeconds: null,
    verdict: noRunVerdict(outcome === "cancelled" ? "The simulation was stopped before it finished, so nothing was decided." : "The simulation didn't finish, so nothing was decided."),
    notes: [],
    message,
    durationMs,
    vcdBytes: 0,
    vcdName: null,
    ...extra,
  };
}

type OutputLine = { stream: "stdout" | "stderr"; text: string };

/** What a run printed before it was stopped from outside (its worker is gone, and its own result with it). */
class PartialOutput {
  private lines: OutputLine[] = [];
  private size = 0;
  private cut = false;
  /** Lines that failed a check, kept even past the display limit. */
  private lateChecks: string[] = [];

  add(lines: OutputLine[]) {
    for (const l of lines) {
      if (this.size + l.text.length < SIM_LIMITS.keptStdoutChars) {
        this.lines.push(l);
        this.size += l.text.length + 1;
      } else {
        this.cut = true;
        if (/^\s*FAIL\b|^(ERROR|FATAL): /.test(l.text) && this.lateChecks.length < 1000) this.lateChecks.push(l.text);
      }
    }
  }

  /** The stopped run's result, with what it had printed. A check that failed before the stop is still a failure. */
  into(r: SimulationResult, stoppedBecause: string): SimulationResult {
    if (!this.lines.length) return r;
    const text = (s?: OutputLine["stream"]) => this.lines.filter((l) => !s || l.stream === s).map((l) => `${l.text}\n`).join("");
    const checks = checksFromOutput([text(), ...this.lateChecks].join("\n"));
    return {
      ...r,
      stdout: `${text()}${r.stdout}`,
      stdoutCut: this.cut,
      streams: { stdout: text("stdout"), stderr: text("stderr") },
      ...(checks.length ? { verdict: decideVerdict({ checks, ranToEnd: false, stoppedBecause }) } : {}),
    };
  }
}

export class SimulationService {
  private worker: SimWorkerLike | null = null;
  private nextId = 1;
  private running: { id: number; started: number; output: PartialOutput; finish: (r: SimulationResult, wave: WaveData | null) => void } | null = null;
  private readonly opts: Required<SimulationServiceOptions>;
  /** Waveform of the latest run (null if it had none). Kept out of React state on purpose. */
  wave: WaveData | null = null;
  runId = 0;

  constructor(opts: SimulationServiceOptions = {}) {
    this.opts = {
      createWorker: opts.createWorker ?? defaultWorker,
      baseUrl: opts.baseUrl ?? (typeof location !== "undefined" ? `${location.origin}${COMPILER_BASE_PATH}` : COMPILER_BASE_PATH),
      runTimeoutMs: opts.runTimeoutMs ?? SIM_LIMITS.runTimeoutMs,
      loadTimeoutMs: opts.loadTimeoutMs ?? SIM_LIMITS.loadTimeoutMs,
    };
  }

  get busy(): boolean {
    return this.running !== null;
  }

  get runTimeoutMs(): number {
    return this.opts.runTimeoutMs;
  }

  /** Compiles and simulates in the worker. Always resolves. */
  run(request: SimulationRequest, onPhase?: (p: RunPhase) => void, runOptions: { runTimeoutMs?: number; onOutput?: (lines: OutputLine[]) => void } = {}): Promise<RunOutput> {
    const runTimeoutMs = Math.min(SIM_LIMITS.maxRunTimeoutMs, Math.max(1000, runOptions.runTimeoutMs ?? this.opts.runTimeoutMs));
    const started = Date.now();
    const elapsed = () => Date.now() - started;
    if (this.running) return Promise.resolve({ runId: this.runId, result: emptyResult("rejected", "A simulation is already running.", 0) });
    const refused = validateSimRequest(request);
    if (refused) return Promise.resolve({ runId: this.runId, result: emptyResult("rejected", refused, 0) });

    const id = this.nextId++;
    this.wave = null;
    return new Promise<RunOutput>((resolve) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const finish = (r: SimulationResult, wave: WaveData | null) => {
        if (this.running?.id !== id) return;
        this.running = null;
        clearTimeout(timer);
        this.wave = wave;
        this.runId = id;
        onPhase?.("idle");
        resolve({ runId: id, result: brandSimulationResult(r) });
      };
      const output = new PartialOutput();
      this.running = { id, started, output, finish };
      const arm = (ms: number, what: "load" | "run") => {
        clearTimeout(timer);
        timer = setTimeout(() => {
          this.killWorker();
          finish(
            what === "load"
              ? emptyResult("timeout", `The simulator didn't finish ${place.fetching} within ${Math.round(ms / 1000)} seconds. ${place.check}`, elapsed())
              : output.into(emptyResult("timeout", `Stopped after ${Math.round(ms / 1000)} seconds.`, elapsed(), { limit: "wall-clock", notes: [limitNote("wall-clock", ms)] }), "The time limit stopped the run"),
            null,
          );
        }, ms);
      };

      let worker: SimWorkerLike;
      try {
        worker = this.ensureWorker();
      } catch (e) {
        finish(emptyResult("crashed", `${place.host} couldn't start the simulator (Web Workers or the browser-based processing engine unavailable).`, elapsed(), { stdout: String(e) }), null);
        return;
      }
      worker.onmessage = (e: MessageEvent<SimWorkerResponse>) => {
        const msg = e.data;
        if (!msg || msg.id !== id) return;
        if (msg.type === "progress") {
          onPhase?.(msg.phase);
          // The run clock starts once the toolchain is downloaded and compiled.
          if (msg.phase === "preprocessing") arm(runTimeoutMs, "run");
          return;
        }
        if (msg.type === "output") {
          output.add(msg.lines);
          runOptions.onOutput?.(msg.lines.map((l) => ({ ...l, text: brandText(l.text) })));
          return;
        }
        if (msg.type === "result") {
          if (msg.result.outcome === "crashed") this.killWorker();
          finish(msg.result, msg.wave);
        }
      };
      const died = (detail: string) => {
        this.killWorker();
        finish(output.into(emptyResult("crashed", "The simulator stopped unexpectedly (it may have run out of memory). Try again, or simulate fewer cycles.", elapsed(), { stdout: detail }), "The simulator stopped unexpectedly"), null);
      };
      worker.onerror = (e: ErrorEvent) => {
        e.preventDefault?.();
        died(e.message || "Worker error");
      };
      worker.onmessageerror = () => died("The simulator's reply couldn't be read.");

      onPhase?.("loading");
      arm(this.opts.loadTimeoutMs, "load");
      worker.postMessage({ type: "simulate", id, request, baseUrl: this.opts.baseUrl });
    });
  }

  /** Stops the running simulation, if any. The worker is terminated; the next run starts a new one. */
  cancel(): void {
    const run = this.running;
    if (!run) return;
    this.killWorker();
    run.finish(run.output.into(emptyResult("cancelled", "Simulation stopped.", Date.now() - run.started), "You stopped the simulation"), null);
  }

  /** The raw VCD of the last run, from the worker (null if there is none, or the worker was restarted). */
  downloadVcd(): Promise<{ name: string; bytes: Uint8Array } | null> {
    const w = this.worker;
    if (!w || this.running) return Promise.resolve(null);
    const id = this.nextId++;
    return new Promise((resolve) => {
      const prev = w.onmessage;
      const timer = setTimeout(() => {
        w.onmessage = prev;
        resolve(null);
      }, 10_000);
      w.onmessage = (e: MessageEvent<SimWorkerResponse>) => {
        const msg = e.data;
        if (msg?.type === "vcd" && msg.id === id) {
          clearTimeout(timer);
          w.onmessage = prev;
          resolve(msg.bytes && msg.name ? { name: msg.name, bytes: msg.bytes } : null);
        } else prev?.call(w as unknown as Worker, e);
      };
      w.postMessage({ type: "vcd", id });
    });
  }

  dispose(): void {
    this.cancel();
    this.killWorker();
    this.wave = null;
  }

  private ensureWorker(): SimWorkerLike {
    if (!this.worker) this.worker = this.opts.createWorker();
    return this.worker;
  }

  private killWorker() {
    const w = this.worker;
    this.worker = null;
    if (w) {
      w.onmessage = null;
      w.onerror = null;
      w.onmessageerror = null;
      try {
        w.terminate();
      } catch {
        /* already gone */
      }
    }
  }
}
