/**
 * Page side of the waveform worker: opens waveforms (the current run's or a stored one) and fetches value changes for
 * the signals on screen, keeping a bounded cache of them in the page.
 */
import type { WaveTrack } from "../simulation/simulation-types";
import type { CoverageResult } from "./coverage";
import type { WaveMeta, WaveWorkerRequest, WaveWorkerResponse } from "./wave-types";

interface WorkerLike {
  postMessage(msg: WaveWorkerRequest, transfer?: Transferable[]): void;
  addEventListener(type: "message", fn: (e: MessageEvent<WaveWorkerResponse>) => void): void;
  terminate(): void;
}

/** Value changes kept in the page across all open waveforms (bytes of typed arrays). */
export const PAGE_TRACK_BYTES = 96 * 1024 * 1024;

let worker: WorkerLike | null = null;
let nextId = 1;
const waiting = new Map<number, { resolve: (m: WaveWorkerResponse) => void; reject: (e: Error) => void }>();

export let makeWaveWorker = (): WorkerLike =>
  new Worker(new URL("./wave.worker.ts", import.meta.url), { type: "module", name: "chip-lab-waveforms" }) as unknown as WorkerLike;
/** Tests swap the worker for an in-process one. */
export function setWaveWorkerFactory(f: () => WorkerLike) {
  makeWaveWorker = f;
  worker?.terminate();
  worker = null;
}

function call(msg: WaveWorkerRequest, transfer: Transferable[] = []): Promise<WaveWorkerResponse> {
  if (!worker) {
    worker = makeWaveWorker();
    worker.addEventListener("message", (e) => {
      const w = waiting.get(e.data.id);
      if (!w) return;
      waiting.delete(e.data.id);
      if (e.data.type === "error") w.reject(new Error(e.data.message));
      else w.resolve(e.data);
    });
  }
  return new Promise((resolve, reject) => {
    waiting.set(msg.id, { resolve, reject });
    worker!.postMessage(msg, transfer);
  });
}

const trackBytes = (t: WaveTrack) => t.times.byteLength + t.values.byteLength + (t.reals?.byteLength ?? 0);

/** One open waveform. `track(i)` is null until `ensure([i])` has fetched it. */
export class WaveSource {
  private cache = new Map<number, WaveTrack>();
  private pending = new Map<number, Promise<void>>();
  constructor(
    readonly key: string,
    readonly meta: WaveMeta,
    /** A label for the picker, e.g. "Current run" or a date. */
    readonly label: string,
  ) {}

  track(i: number): WaveTrack | null {
    const t = this.cache.get(i);
    if (t) {
      // Most recently used last.
      this.cache.delete(i);
      this.cache.set(i, t);
    }
    return t ?? null;
  }

  async ensure(ids: number[]): Promise<void> {
    const need = Array.from(new Set(ids)).filter((i) => i >= 0 && i < this.meta.trackCount && !this.cache.has(i));
    const waits = need.filter((i) => this.pending.has(i)).map((i) => this.pending.get(i)!);
    const fetch = need.filter((i) => !this.pending.has(i));
    if (fetch.length) {
      const p = call({ type: "tracks", id: nextId++, key: this.key, tracks: fetch }).then((res) => {
        if (res.type !== "tracks") return;
        res.ids.forEach((id, k) => {
          const t = res.tracks[k];
          if (t) this.cache.set(id, t);
        });
        this.trim(new Set(ids));
      });
      for (const i of fetch) this.pending.set(i, p);
      waits.push(p.finally(() => fetch.forEach((i) => this.pending.delete(i))));
    }
    await Promise.all(waits);
  }

  /** Drops the least recently used tracks not in `keep` while over the page budget. */
  private trim(keep: Set<number>) {
    let total = 0;
    for (const t of this.cache.values()) total += trackBytes(t);
    for (const [i, t] of this.cache) {
      if (total <= PAGE_TRACK_BYTES) break;
      if (keep.has(i)) continue;
      this.cache.delete(i);
      total -= trackBytes(t);
    }
  }

  get cachedTracks() {
    return this.cache.size;
  }

  close() {
    this.cache.clear();
    void call({ type: "close", id: nextId++, key: this.key }).catch(() => {});
  }
}

export interface OpenedWave {
  source: WaveSource;
  toggles: CoverageResult | null;
  /** The VCD gzipped, when asked for (to store it). */
  gz: Uint8Array | null;
  rawBytes: number;
}

/** Opens a waveform in the worker. `bytes` is handed over (transferred), so the caller mustn't use it afterwards. */
export async function openWave(
  key: string,
  label: string,
  bytes: Uint8Array,
  opts: { gz?: boolean; compress?: boolean; coverage?: boolean; cutShort?: boolean; endSeconds?: number } = {},
): Promise<OpenedWave> {
  const res = await call(
    { type: "open", id: nextId++, key, bytes, gz: !!opts.gz, compress: !!opts.compress, coverage: !!opts.coverage, cutShort: !!opts.cutShort, endSeconds: opts.endSeconds },
    [bytes.buffer],
  );
  if (res.type !== "opened") throw new Error("The waveform couldn't be opened.");
  return { source: new WaveSource(key, res.meta, label), toggles: res.toggles, gz: res.gz, rawBytes: res.rawBytes };
}
