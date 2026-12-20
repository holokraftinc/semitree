import type { WaveSignal, WaveTrack } from "../simulation/simulation-types";
import type { CoverageResult } from "./coverage";

/** A waveform without its value changes: what the page holds while the worker keeps the rest. */
export interface WaveMeta {
  tickSeconds: number;
  timescale: string;
  endTime: number;
  signals: WaveSignal[];
  changeCount: number;
  truncated: boolean;
  droppedSignals: number;
  trackCount: number;
  /** Value changes per track (to size requests and show busy signals). */
  trackChanges: number[];
}

export type WaveWorkerRequest =
  | { type: "open"; id: number; key: string; bytes: Uint8Array; gz: boolean; compress: boolean; coverage: boolean; cutShort: boolean; endSeconds?: number }
  | { type: "tracks"; id: number; key: string; tracks: number[] }
  | { type: "close"; id: number; key: string };

export type WaveWorkerResponse =
  | { type: "opened"; id: number; key: string; meta: WaveMeta; toggles: CoverageResult | null; gz: Uint8Array | null; rawBytes: number }
  | { type: "tracks"; id: number; key: string; ids: number[]; tracks: (WaveTrack | null)[] }
  | { type: "error"; id: number; message: string };
