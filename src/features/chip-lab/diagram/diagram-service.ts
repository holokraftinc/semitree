/**
 * Page-side handle on the diagram worker.
 *
 * - The worker (and ELK inside it, ~480 KB gzipped) is created the first time a diagram is requested.
 * - One build at a time: a new request supersedes the previous one (its worker is replaced).
 * - Cancel and the time limit terminate the worker (ELK can't be interrupted otherwise); the next build starts a
 *   new one.
 */
import { DIAGRAM_LIMITS } from "./diagram-limits";
import type { DiagramInput, DiagramResult, DiagramStage, DiagramWorkerRequest, DiagramWorkerResponse } from "./diagram-types";

export interface DiagramWorkerLike {
  postMessage(msg: DiagramWorkerRequest): void;
  terminate(): void;
  onmessage: ((e: MessageEvent<DiagramWorkerResponse>) => void) | null;
  onerror: ((e: ErrorEvent) => void) | null;
}

export interface DiagramServiceOptions {
  createWorker?: () => DiagramWorkerLike;
  timeoutMs?: number;
}

const defaultWorker = (): DiagramWorkerLike =>
  new Worker(new URL("./diagram.worker.ts", import.meta.url), { type: "module", name: "chip-lab-diagram" }) as unknown as DiagramWorkerLike;

export type BuildOutcome = { status: "done"; result: DiagramResult } | { status: "cancelled" } | { status: "superseded" } | { status: "timeout" } | { status: "crashed"; message: string };

export class DiagramService {
  private worker: DiagramWorkerLike | null = null;
  private nextId = 1;
  private running: { id: number; finish: (o: BuildOutcome) => void } | null = null;
  private readonly createWorker: () => DiagramWorkerLike;
  private readonly timeoutMs: number;

  constructor(opts: DiagramServiceOptions = {}) {
    this.createWorker = opts.createWorker ?? defaultWorker;
    this.timeoutMs = opts.timeoutMs ?? DIAGRAM_LIMITS.timeoutMs;
  }

  get busy() {
    return this.running !== null;
  }

  build(input: DiagramInput, onStage?: (s: DiagramStage) => void): Promise<BuildOutcome> {
    if (this.running) {
      // The worker is busy with the old build (ELK can't be interrupted): replace it.
      const old = this.running;
      this.kill();
      old.finish({ status: "superseded" });
    }
    const id = this.nextId++;
    return new Promise<BuildOutcome>((resolve) => {
      const clock: { timer?: ReturnType<typeof setTimeout> } = {};
      const finish = (o: BuildOutcome) => {
        if (this.running?.id !== id) return;
        this.running = null;
        clearTimeout(clock.timer);
        resolve(o);
      };
      this.running = { id, finish };
      let w: DiagramWorkerLike;
      try {
        w = this.worker ??= this.createWorker();
      } catch (e) {
        finish({ status: "crashed", message: e instanceof Error ? e.message : String(e) });
        return;
      }
      w.onmessage = (e) => {
        const m = e.data;
        if (!m || m.id !== this.running?.id) return; // a superseded build's late reply
        if (m.type === "progress") onStage?.(m.stage);
        else finish({ status: "done", result: m.result });
      };
      w.onerror = (e) => {
        this.kill();
        finish({ status: "crashed", message: e.message || "The diagram worker stopped." });
      };
      clock.timer = setTimeout(() => {
        this.kill();
        finish({ status: "timeout" });
      }, this.timeoutMs);
      w.postMessage({ type: "build", id, input });
    });
  }

  cancel() {
    if (!this.running) return;
    const r = this.running;
    this.kill();
    r.finish({ status: "cancelled" });
  }

  dispose() {
    this.cancel();
    this.kill();
  }

  private kill() {
    this.worker?.terminate();
    this.worker = null;
  }
}
