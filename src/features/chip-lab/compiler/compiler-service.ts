/**
 * Page-side handle on the compile worker.
 *
 * - The worker (and the ~2 MB compiler it downloads) is created on the first compile only, so public pages and the
 *   editor's first paint never pay for it.
 * - One compile at a time. Cancel and timeouts terminate the worker outright, which stops the WebAssembly code
 *   wherever it is; the next compile starts a fresh worker.
 * - If the worker dies (crash, out of memory), the compile resolves as "crashed" and the page carries on.
 * - Every path resolves with a CompileResult; nothing reports success unless the worker said so.
 */
import { place } from "@/features/chip-lab/platform/words";
import { brandCompileResult } from "../branding";
import { COMPILE_LIMITS, COMPILER_BASE_PATH, COMPILER_NAME, type CompileRequest, type CompileResult, type WorkerProgress, type WorkerRequest, type WorkerResponse } from "./compiler-types";
import { validateRequest } from "./compile-core";

/** The subset of Worker the service uses (so tests can pass a fake). */
export interface WorkerLike {
  postMessage(msg: WorkerRequest): void;
  terminate(): void;
  onmessage: ((e: MessageEvent<WorkerResponse>) => void) | null;
  onerror: ((e: ErrorEvent) => void) | null;
  onmessageerror: ((e: MessageEvent) => void) | null;
}

export type CompilePhase = "idle" | WorkerProgress;

export interface CompileOptions {
  onPhase?(phase: CompilePhase): void;
}

export interface CompilerServiceOptions {
  createWorker?: () => WorkerLike;
  baseUrl?: string;
  compileTimeoutMs?: number;
  loadTimeoutMs?: number;
}

const defaultWorker = (): WorkerLike =>
  new Worker(new URL("./compile.worker.ts", import.meta.url), { type: "module", name: "chip-lab-compiler" }) as unknown as WorkerLike;

const blank = (outcome: CompileResult["outcome"], stage: CompileResult["stage"], message: string, durationMs: number, stderr = ""): CompileResult => ({
  outcome,
  stage,
  exitCode: null,
  stdout: "",
  stderr,
  diagnostics: [],
  message,
  durationMs,
  compiler: COMPILER_NAME,
});

export class CompilerService {
  private worker: WorkerLike | null = null;
  private nextId = 1;
  private running: { id: number; finish: (r: CompileResult) => void } | null = null;
  private readonly opts: Required<CompilerServiceOptions>;

  constructor(opts: CompilerServiceOptions = {}) {
    this.opts = {
      createWorker: opts.createWorker ?? defaultWorker,
      baseUrl: opts.baseUrl ?? (typeof location !== "undefined" ? `${location.origin}${COMPILER_BASE_PATH}` : COMPILER_BASE_PATH),
      compileTimeoutMs: opts.compileTimeoutMs ?? COMPILE_LIMITS.compileTimeoutMs,
      loadTimeoutMs: opts.loadTimeoutMs ?? COMPILE_LIMITS.loadTimeoutMs,
    };
  }

  get busy(): boolean {
    return this.running !== null;
  }

  /** Compiles in the worker. Always resolves; see CompileResult.outcome. */
  compile(request: CompileRequest, options: CompileOptions = {}): Promise<CompileResult> {
    const started = Date.now();
    const elapsed = () => Date.now() - started;
    if (this.running) return Promise.resolve(blank("rejected", "validate", "A compile is already running.", 0));
    const refused = validateRequest(request);
    if (refused) return Promise.resolve(blank("rejected", "validate", refused, 0));

    const id = this.nextId++;
    return new Promise<CompileResult>((resolve) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const finish = (r: CompileResult) => {
        if (this.running?.id !== id) return;
        this.running = null;
        clearTimeout(timer);
        options.onPhase?.("idle");
        resolve(brandCompileResult(r));
      };
      this.running = { id, finish };
      const arm = (ms: number, what: "load" | "compile") => {
        clearTimeout(timer);
        timer = setTimeout(() => {
          this.killWorker();
          finish(
            blank(
              "timeout",
              what === "load" ? "load" : "compile",
              what === "load"
                ? `The compiler didn't finish ${place.fetching} within ${Math.round(ms / 1000)} seconds. ${place.check}`
                : `Compiling took longer than ${Math.round(ms / 1000)} seconds, so it was stopped. Very large designs or deep generate loops can do this.`,
              elapsed(),
            ),
          );
        }, ms);
      };

      let worker: WorkerLike;
      try {
        worker = this.ensureWorker();
      } catch (e) {
        finish(blank("crashed", "load", `${place.host} couldn't start the compiler (Web Workers or the browser-based processing engine unavailable).`, elapsed(), String(e)));
        return;
      }
      worker.onmessage = (e: MessageEvent<WorkerResponse>) => {
        const msg = e.data;
        if (!msg || msg.id !== id) return;
        if (msg.type === "progress") {
          options.onPhase?.(msg.phase);
          // The compile clock starts once the compiler is downloaded and ready.
          if (msg.phase === "preprocessing") arm(this.opts.compileTimeoutMs, "compile");
          return;
        }
        if (msg.type === "result") {
          if (msg.result.outcome === "crashed") this.killWorker();
          finish(msg.result);
        }
      };
      const died = (detail: string) => {
        this.killWorker();
        finish(blank("crashed", "compile", "The compiler stopped unexpectedly (it may have run out of memory). Your code was not compiled. Try again, or try a smaller design.", elapsed(), detail));
      };
      worker.onerror = (e: ErrorEvent) => {
        e.preventDefault?.();
        died(e.message || "Worker error");
      };
      worker.onmessageerror = () => died("The compiler's reply couldn't be read.");

      options.onPhase?.("loading");
      arm(this.opts.loadTimeoutMs, "load");
      worker.postMessage({ type: "compile", id, request, baseUrl: this.opts.baseUrl });
    });
  }

  /** Stops the running compile, if any. The worker is terminated; the next compile starts a new one. */
  cancel(): void {
    const run = this.running;
    if (!run) return;
    this.killWorker();
    run.finish(blank("cancelled", "compile", "Compile cancelled. Nothing was compiled.", 0));
  }

  /** Releases the worker (when leaving the page). */
  dispose(): void {
    this.cancel();
    this.killWorker();
  }

  private ensureWorker(): WorkerLike {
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
