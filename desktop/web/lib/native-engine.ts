/**
 * An engine in a process of its own, looking like the Web Worker that the shared services expect. The Mac side starts it,
 * watches it and ends it (src-tauri/src/engine.rs); the page at app/engine hosts the worker there.
 */
import { Channel, invoke } from "@tauri-apps/api/core";
import type { EngineKind, EngineWorker } from "@/features/chip-lab/platform/engines";
import { decodeFrame, encodeFrame } from "./frame";

/** What the Mac side measured about one job. Kept with the run it belongs to. */
export interface EngineReport {
  job: string;
  kind: EngineKind;
  startedAt: string;
  end: "finished" | "stopped" | "crashed" | "too-long" | "too-much-memory" | "idle";
  outcome: string | null;
  loadMs: number;
  runMs: number;
  peakMemory: number;
  cpuMs: number;
  process: number | null;
}

type Notice = { report?: EngineReport | null; ended?: EngineReport["end"]; limit?: number };

/** The Mac side's words (engine_post). */
const ENDED = "That engine has ended.";

const why = (n: Notice): string => {
  switch (n.ended) {
    case "too-much-memory":
      return `It used more than the ${Math.round((n.limit ?? 0) / 2 ** 30)} GB of memory a run may have, so it was stopped.`;
    case "too-long":
      return "It took longer than a run may take, so it was stopped.";
    default:
      return "Its process ended by itself. The app and your project are not affected.";
  }
};

/** The last job of each engine, until the run it belongs to is recorded. */
const reports = new Map<EngineKind, Promise<EngineReport | null>>();
export async function takeReport(kind: EngineKind): Promise<EngineReport | null> {
  const r = await reports.get(kind);
  reports.delete(kind);
  // A run that never started an engine has none, and must not get an older one's.
  return r && Date.now() - (Date.parse(r.startedAt) + r.loadMs + r.runMs) < 60_000 ? r : null;
}

export class NativeEngine implements EngineWorker {
  onmessage: ((e: MessageEvent) => void) | null = null;
  onerror: ((e: ErrorEvent) => void) | null = null;
  onmessageerror: ((e: MessageEvent) => void) | null = null;
  /** The engine's number. Null before the first message, and after it was ended for having had nothing to do. */
  private engine: Promise<number> | null = null;
  /** Messages go one after the other. */
  private line: Promise<unknown> = Promise.resolve();
  private over = false;

  constructor(private readonly kind: EngineKind) {}

  postMessage(message: unknown): void {
    // Asking the simulator for the waveform of its last run is no new job.
    if ((message as { type?: string }).type !== "vcd") reports.delete(this.kind);
    this.line = this.line.then(async () => {
      if (this.over) return;
      const post = async () => {
        this.engine ??= this.start();
        await invoke("engine_post", encodeFrame(message), { headers: { engine: String(await this.engine) } });
      };
      try {
        await post().catch((e) => {
          // It was ended for having had nothing to do, just now.
          if (e !== ENDED) throw e;
          this.engine = null;
          return post();
        });
      } catch (e) {
        this.fail(e instanceof Error ? e.message : String(e));
      }
    });
  }

  terminate(): void {
    if (this.over) return;
    this.over = true;
    const engine = this.engine;
    if (engine) reports.set(this.kind, engine.then((id) => invoke<EngineReport | null>("engine_end", { id })).catch(() => null));
  }

  private start(): Promise<number> {
    const toPage = new Channel<ArrayBuffer | Notice>();
    toPage.onmessage = (m) => {
      if (this.over) return;
      if (m instanceof ArrayBuffer) {
        let data: unknown;
        try {
          data = decodeFrame(m);
        } catch {
          return this.onmessageerror?.(new MessageEvent("messageerror"));
        }
        return this.onmessage?.(new MessageEvent("message", { data }));
      }
      if (m.report) reports.set(this.kind, Promise.resolve(m.report));
      if (m.ended === "idle") this.engine = null;
      else if (m.ended) this.fail(why(m));
    };
    return invoke<number>("engine_start", { kind: this.kind, toPage });
  }

  private fail(message: string) {
    if (this.over) return;
    this.engine = null;
    this.onerror?.(new ErrorEvent("error", { message }));
  }
}
