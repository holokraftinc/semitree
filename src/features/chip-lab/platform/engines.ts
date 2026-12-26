/**
 * The four processing engines, and where they run. On the website each is a Web Worker of the page. The Mac app runs the
 * same workers in processes of their own (desktop/web/lib/native-engine.ts), so an engine that crashes or runs out of
 * memory can't take the page with it.
 */
export type EngineKind = "compiler" | "simulator" | "synthesis" | "analysis";

/** What the services use of a Worker. */
export interface EngineWorker {
  postMessage(msg: unknown): void;
  terminate(): void;
  onmessage: ((e: MessageEvent) => void) | null;
  onerror: ((e: ErrorEvent) => void) | null;
  onmessageerror: ((e: MessageEvent) => void) | null;
}

export const engineWorker: Record<EngineKind, () => Worker> = {
  compiler: () => new Worker(new URL("../compiler/compile.worker.ts", import.meta.url), { type: "module", name: "chip-lab-compiler" }),
  simulator: () => new Worker(new URL("../simulation/simulation.worker.ts", import.meta.url), { type: "module", name: "chip-lab-simulator" }),
  synthesis: () => new Worker(new URL("../synthesis/synthesis.worker.ts", import.meta.url), { type: "module", name: "chip-lab-synthesis" }),
  analysis: () => new Worker(new URL("../engine/analysis/analysis.worker.ts", import.meta.url), { type: "module", name: "chip-lab-analysis" }),
};

let start: (kind: EngineKind) => EngineWorker = (kind) => engineWorker[kind]();
/** The Mac app's own way to start an engine. */
export const setEngineStarter = (s: (kind: EngineKind) => EngineWorker) => void (start = s);
export const startEngine = <T>(kind: EngineKind): T => start(kind) as unknown as T;
