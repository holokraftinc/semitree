/// <reference lib="webworker" />
/**
 * Waveform worker for the workspace's Waveforms tab (Phase 3).
 *
 * Holds parsed waveforms here, off the page: the page gets only the list of signals (names, scopes, widths) and asks
 * for the value changes of the signals it is drawing. So a waveform with thousands of signals never reaches React
 * all at once, and parsing never blocks the page. Also gzips a run's VCD for storage and works out toggle coverage
 * (both need every signal, so they happen here).
 *
 * Keeps at most MAX_OPEN waveforms; opening another drops the least recently used one.
 */
import { SIM_LIMITS } from "../simulation/simulation-limits";
import type { WaveData, WaveTrack } from "../simulation/simulation-types";
import { parseVcd } from "../simulation/vcd-parser";
import { toggleCoverage } from "./coverage";
import { COUNTER_PREFIX } from "./assertions";
import type { WaveWorkerRequest, WaveWorkerResponse, WaveMeta } from "./wave-types";

declare const self: DedicatedWorkerGlobalScope;

const MAX_OPEN = 2;
const open = new Map<string, WaveData>();

const post = (msg: WaveWorkerResponse, transfer: Transferable[] = []) => self.postMessage(msg, transfer);

async function pipe(bytes: Uint8Array, stream: CompressionStream | DecompressionStream, limit: number): Promise<Uint8Array> {
  const reader = new Blob([bytes as BlobPart]).stream().pipeThrough(stream).getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > limit) {
      await reader.cancel();
      throw new Error(`The waveform is larger than ${Math.round(limit / 1048576)} MB unpacked, so it isn't opened.`);
    }
    parts.push(value);
  }
  const out = new Uint8Array(size);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

function metaOf(w: WaveData): WaveMeta {
  return {
    tickSeconds: w.tickSeconds,
    timescale: w.timescale,
    endTime: w.endTime,
    signals: w.signals,
    changeCount: w.changeCount,
    truncated: w.truncated,
    droppedSignals: w.droppedSignals,
    trackCount: w.tracks.length,
    trackChanges: w.tracks.map((t) => t.times.length),
  };
}

self.onmessage = async (event: MessageEvent<WaveWorkerRequest>) => {
  const msg = event.data;
  if (!msg) return;
  try {
    if (msg.type === "open") {
      const raw = msg.gz ? await pipe(msg.bytes, new DecompressionStream("gzip"), SIM_LIMITS.maxVcdBytes) : msg.bytes;
      const wave = parseVcd(raw, { maxSignals: SIM_LIMITS.maxSignals, cutShort: msg.cutShort });
      // Chip Lab's own assertion counters are in the simulated copy only: not shown, not counted.
      wave.signals = wave.signals.filter((s) => !s.name.startsWith(COUNTER_PREFIX)).map((s, index) => ({ ...s, index }));
      // The run may have gone on after the last change (e.g. $finish later): show up to where it ended.
      if (msg.endSeconds && wave.tickSeconds) wave.endTime = Math.max(wave.endTime, Math.round(msg.endSeconds / wave.tickSeconds));
      open.delete(msg.key);
      open.set(msg.key, wave);
      while (open.size > MAX_OPEN) open.delete(open.keys().next().value as string);
      const toggles = msg.coverage ? toggleCoverage(wave) : null;
      const gz = msg.compress && !msg.gz ? await pipe(raw, new CompressionStream("gzip"), SIM_LIMITS.maxVcdBytes) : null;
      post({ type: "opened", id: msg.id, key: msg.key, meta: metaOf(wave), toggles, gz, rawBytes: raw.length }, gz ? [gz.buffer] : []);
    } else if (msg.type === "tracks") {
      const wave = open.get(msg.key);
      if (!wave) {
        post({ type: "error", id: msg.id, message: "That waveform is no longer open. Open it again." });
        return;
      }
      // Copies (the worker keeps its own), transferred to the page.
      const tracks: (WaveTrack | null)[] = msg.tracks.map((i) => {
        const t = wave.tracks[i];
        return t ? { width: t.width, times: t.times.slice(), values: t.values.slice(), ...(t.reals ? { reals: t.reals.slice() } : {}) } : null;
      });
      const transfer: Transferable[] = [];
      for (const t of tracks) if (t) transfer.push(t.times.buffer, t.values.buffer, ...(t.reals ? [t.reals.buffer] : []));
      post({ type: "tracks", id: msg.id, key: msg.key, ids: msg.tracks, tracks }, transfer);
    } else if (msg.type === "close") {
      open.delete(msg.key);
    }
  } catch (e) {
    post({ type: "error", id: msg.id, message: e instanceof Error ? e.message : String(e) });
  }
};
