/**
 * Page-side handle on the analysis worker: created on first use, one analysis at a time, ended outright by Stop or a
 * time limit. Every path resolves with an AnalysisResult.
 */
import { place } from "@/features/chip-lab/platform/words";
import { startEngine } from "@/features/chip-lab/platform/engines";
import { brandText } from "../../branding";
import { YOSYS_BASE_PATH, type LoadProgress } from "../../synthesis/synthesis-types";
import { validateAnalysis } from "./analysis-core";
import { ANALYSIS_LIMITS, type AnalysisOutcome, type AnalysisPhase, type AnalysisRequest, type AnalysisResult, type AnalysisWorkerRequest, type AnalysisWorkerResponse } from "./analysis-types";

export interface AnalysisWorkerLike {
  postMessage(msg: AnalysisWorkerRequest): void;
  terminate(): void;
  onmessage: ((e: MessageEvent<AnalysisWorkerResponse>) => void) | null;
  onerror: ((e: ErrorEvent) => void) | null;
}

export interface AnalysisServiceOptions {
  createWorker?: () => AnalysisWorkerLike;
  baseUrl?: string;
  runTimeoutMs?: number;
  loadTimeoutMs?: number;
}

const blank = (outcome: AnalysisOutcome, message: string, log = ""): AnalysisResult => ({ outcome, findings: [], notListed: 0, unusedChecked: false, message, log, durationMs: 0 });

export class AnalysisService {
  private worker: AnalysisWorkerLike | null = null;
  private nextId = 1;
  private running: { finish: (r: AnalysisResult) => void } | null = null;

  constructor(private readonly opts: AnalysisServiceOptions = {}) {}

  get busy(): boolean {
    return this.running !== null;
  }

  analyse(request: AnalysisRequest, onPhase?: (phase: AnalysisPhase, load?: LoadProgress) => void): Promise<AnalysisResult> {
    if (this.running) return Promise.resolve(blank("rejected", "An analysis is already running."));
    const refused = validateAnalysis(request);
    if (refused) return Promise.resolve(blank("rejected", refused));
    const id = this.nextId++;
    return new Promise((resolve) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const finish = (r: AnalysisResult) => {
        if (this.running?.finish !== finish) return;
        this.running = null;
        clearTimeout(timer);
        if (r.outcome === "crashed" || r.outcome === "timeout" || r.outcome === "cancelled") this.end();
        resolve({ ...r, message: brandText(r.message) ?? undefined, log: brandText(r.log), findings: r.findings.map((f) => ({ ...f, message: brandText(f.message) })) });
      };
      this.running = { finish };
      const arm = (ms: number, message: string) => {
        clearTimeout(timer);
        timer = setTimeout(() => finish(blank("timeout", message)), ms);
      };
      try {
        this.worker ??= this.opts.createWorker?.() ?? startEngine<AnalysisWorkerLike>("analysis");
      } catch (e) {
        return finish(blank("crashed", `${place.host} couldn't start the analysis.`, String(e)));
      }
      const runMs = this.opts.runTimeoutMs ?? ANALYSIS_LIMITS.runTimeoutMs;
      this.worker.onmessage = ({ data: msg }) => {
        if (msg?.id !== id) return;
        if (msg.type === "result") return finish(msg.result);
        onPhase?.(msg.phase, msg.load);
        if (msg.phase === "analysing") arm(runMs, `The analysis took longer than ${Math.round(runMs / 1000)} seconds, so it was stopped.`);
      };
      this.worker.onerror = (e) => {
        e.preventDefault?.();
        finish(blank("crashed", "The analysis stopped unexpectedly (it may have run out of memory).", e.message || "Worker error"));
      };
      arm(this.opts.loadTimeoutMs ?? ANALYSIS_LIMITS.loadTimeoutMs, `The analysis engine didn't finish ${place.fetching}. ${place.check}`);
      const baseUrl = this.opts.baseUrl ?? (typeof location !== "undefined" ? `${location.origin}${YOSYS_BASE_PATH}` : YOSYS_BASE_PATH);
      this.worker.postMessage({ type: "analyse", id, request, baseUrl });
    });
  }

  /** Stops the running analysis, if any. */
  cancel(): void {
    this.running?.finish(blank("cancelled", "Analysis stopped."));
  }

  private end() {
    const w = this.worker;
    this.worker = null;
    if (!w) return;
    w.onmessage = null;
    w.onerror = null;
    w.terminate();
  }
}
