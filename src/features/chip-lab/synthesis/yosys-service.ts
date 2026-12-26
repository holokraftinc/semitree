/**
 * Page-side handle on the synthesis worker. Mirrors the compiler's service (compiler-service.ts):
 *
 * - The worker, and the ~16 MB Yosys it downloads, are created on the first Synthesize only.
 * - One job at a time. Cancel and timeouts terminate the worker, which stops Yosys wherever it is; the next job
 *   starts a new worker (Yosys then loads from the browser cache, verified again).
 * - Two clocks: one for loading Yosys (long, for a first download on a phone) and one for the synthesis script,
 *   which starts when the worker reports the first flow step.
 * - Every path resolves with a SynthesisResult; nothing reports success unless Yosys did.
 */
import { startEngine } from "@/features/chip-lab/platform/engines";
import { place } from "@/features/chip-lab/platform/words";
import { SYNTHESIS_LIMITS } from "./synthesis-limits";
import { validateSynthesisRequest, displayScript } from "./yosys-flow";
import { brandSynthesisResult } from "../branding";
import { YOSYS_BASE_PATH, YOSYS_LABEL, type LoadProgress, type SynthesisRequest, type SynthesisResult, type SynthStep, type SynthWorkerRequest, type SynthWorkerResponse } from "./synthesis-types";

export interface SynthWorkerLike {
  postMessage(msg: SynthWorkerRequest): void;
  terminate(): void;
  onmessage: ((e: MessageEvent<SynthWorkerResponse>) => void) | null;
  onerror: ((e: ErrorEvent) => void) | null;
  onmessageerror: ((e: MessageEvent) => void) | null;
}

export type SynthPhase = { step: "idle" } | { step: SynthStep; load?: LoadProgress };

export interface SynthesizeOptions {
  onPhase?(phase: SynthPhase): void;
}

export interface YosysServiceOptions {
  createWorker?: () => SynthWorkerLike;
  baseUrl?: string;
  synthTimeoutMs?: number;
  loadTimeoutMs?: number;
}

const defaultWorker = (): SynthWorkerLike => startEngine("synthesis");

function blank(outcome: SynthesisResult["outcome"], stage: SynthesisResult["stage"], message: string, durationMs: number, req?: SynthesisRequest, log = ""): SynthesisResult {
  let script = "";
  try {
    script = req ? displayScript(req) : "";
  } catch {
    /* malformed request */
  }
  return { outcome, stage, exitCode: null, log, logTruncated: false, diagnostics: [], netlistJson: null, statistics: null, script, message, durationMs, loadMs: 0, assetSource: null, tool: YOSYS_LABEL };
}

export class YosysService {
  private worker: SynthWorkerLike | null = null;
  private nextId = 1;
  private running: { id: number; finish: (r: SynthesisResult) => void; req: SynthesisRequest } | null = null;
  private readonly opts: Required<YosysServiceOptions>;

  constructor(opts: YosysServiceOptions = {}) {
    this.opts = {
      createWorker: opts.createWorker ?? defaultWorker,
      baseUrl: opts.baseUrl ?? (typeof location !== "undefined" ? `${location.origin}${YOSYS_BASE_PATH}` : YOSYS_BASE_PATH),
      synthTimeoutMs: opts.synthTimeoutMs ?? SYNTHESIS_LIMITS.synthTimeoutMs,
      loadTimeoutMs: opts.loadTimeoutMs ?? SYNTHESIS_LIMITS.loadTimeoutMs,
    };
  }

  get busy(): boolean {
    return this.running !== null;
  }

  synthesize(request: SynthesisRequest, options: SynthesizeOptions = {}): Promise<SynthesisResult> {
    const started = Date.now();
    const elapsed = () => Date.now() - started;
    if (this.running) return Promise.resolve(blank("rejected", "validate", "A synthesis job is already running.", 0, request));
    const refused = validateSynthesisRequest(request);
    if (refused) return Promise.resolve(blank("rejected", "validate", refused, 0, request));

    const id = this.nextId++;
    return new Promise<SynthesisResult>((resolve) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      let synthClock = false;
      const finish = (r: SynthesisResult) => {
        if (this.running?.id !== id) return;
        this.running = null;
        clearTimeout(timer);
        options.onPhase?.({ step: "idle" });
        resolve(brandSynthesisResult(r));
      };
      this.running = { id, finish, req: request };
      const arm = (ms: number, what: "load" | "synth") => {
        clearTimeout(timer);
        timer = setTimeout(() => {
          this.killWorker();
          finish(
            blank(
              "timeout",
              what === "load" ? "load" : "synthesize",
              what === "load"
                ? `The synthesis engine didn't finish ${place.fetching} within ${Math.round(ms / 1000)} seconds. ${place.offline ? place.check : `Check the connection and try again; once downloaded it is kept ${place.draftsIn}.`}`
                : `Synthesis took longer than ${Math.round(ms / 1000)} seconds, so it was stopped. Large designs, wide multipliers or big memories can do this.`,
              elapsed(),
              request,
            ),
          );
        }, ms);
      };

      let worker: SynthWorkerLike;
      try {
        worker = this.ensureWorker();
      } catch (e) {
        finish(blank("crashed", "load", `${place.host} couldn't start synthesis${place.offline ? "" : " (Web Workers or the browser-based processing engine unavailable)"}.`, elapsed(), request, String(e)));
        return;
      }
      worker.onmessage = (e: MessageEvent<SynthWorkerResponse>) => {
        const msg = e.data;
        if (!msg || msg.id !== id) return;
        if (msg.type === "progress") {
          options.onPhase?.(msg.load ? { step: msg.step, load: msg.load } : { step: msg.step });
          if (msg.step !== "loading" && !synthClock) {
            synthClock = true;
            arm(this.opts.synthTimeoutMs, "synth");
          }
          return;
        }
        if (msg.type === "result") {
          if (msg.result.outcome === "crashed") this.killWorker();
          finish(msg.result);
        }
      };
      const died = (detail: string) => {
        this.killWorker();
        finish(blank("crashed", synthClock ? "synthesize" : "load", "Synthesis stopped unexpectedly (it may have run out of memory). The design was not synthesized. Try again, or try a smaller design.", elapsed(), request, detail));
      };
      worker.onerror = (e: ErrorEvent) => {
        e.preventDefault?.();
        died(e.message || "Worker error");
      };
      worker.onmessageerror = () => died("The synthesis engine's reply couldn't be read.");

      options.onPhase?.({ step: "loading" });
      arm(this.opts.loadTimeoutMs, "load");
      worker.postMessage({ type: "synthesize", id, request, baseUrl: this.opts.baseUrl });
    });
  }

  /** Stops the running job, if any. The worker is terminated; the next job starts a new one. */
  cancel(): void {
    const run = this.running;
    if (!run) return;
    this.killWorker();
    run.finish(blank("cancelled", "synthesize", "Synthesis cancelled. Nothing was synthesized.", 0, run.req));
  }

  dispose(): void {
    this.cancel();
    this.killWorker();
  }

  private ensureWorker(): SynthWorkerLike {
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
