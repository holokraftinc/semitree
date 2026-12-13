/**
 * VCD (IEEE 1364 value change dump) parser for the Chip Lab waveform viewer.
 *
 * Runs in the simulation worker, straight on the bytes vvp wrote, so the VCD text never reaches React. The output is
 * a few typed arrays per signal (see WaveTrack), which the worker transfers to the page without copying.
 *
 * Handles what Icarus writes: $timescale, nested $scope/$upscope, $var (with or without a range), aliases (two
 * $var lines sharing an identifier code), #time, $dumpvars/$dumpall/$dumpon/$dumpoff blocks, scalar changes (0 1 x z),
 * vector changes (b..., left-extended as the standard says) and real changes (r...). A file cut off mid-way (a run
 * stopped by a limit) parses up to the last complete change.
 */
import { SIM_LIMITS, WATCHDOG_SCOPE } from "./simulation-limits";
import { BIT_0, BIT_1, BIT_X, BIT_Z, type WaveData, type WaveSignal, type WaveTrack } from "./simulation-types";

class GrowF64 {
  buf = new Float64Array(16);
  len = 0;
  push(v: number) {
    if (this.len === this.buf.length) {
      const next = new Float64Array(this.buf.length * 2);
      next.set(this.buf);
      this.buf = next;
    }
    this.buf[this.len++] = v;
  }
  done() {
    return this.buf.slice(0, this.len);
  }
}

class GrowU8 {
  buf = new Uint8Array(64);
  len = 0;
  reserve(n: number) {
    if (this.len + n > this.buf.length) {
      let size = this.buf.length * 2;
      while (size < this.len + n) size *= 2;
      const next = new Uint8Array(size);
      next.set(this.buf.subarray(0, this.len));
      this.buf = next;
    }
  }
  done() {
    return this.buf.slice(0, this.len);
  }
}

interface Builder {
  width: number;
  real: boolean;
  times: GrowF64;
  values: GrowU8;
  reals: GrowF64;
}

const bitCode = (c: number): number => {
  switch (c) {
    case 48: // 0
      return BIT_0;
    case 49: // 1
      return BIT_1;
    case 122: // z
    case 90: // Z
      return BIT_Z;
    default: // x, X, and anything unexpected
      return BIT_X;
  }
};

const isSpace = (c: number) => c === 32 || c === 9 || c === 10 || c === 13 || c === 11 || c === 12;

export interface VcdParseOptions {
  maxSignals?: number;
  /** Mark the result truncated (the producer was stopped before it finished). */
  cutShort?: boolean;
}

/** Parses a VCD file. Throws only for input that isn't a VCD at all (no $enddefinitions and no $var). */
export function parseVcd(input: Uint8Array | string, opts: VcdParseOptions = {}): WaveData {
  const bytes = typeof input === "string" ? new TextEncoder().encode(input) : input;
  const maxSignals = opts.maxSignals ?? SIM_LIMITS.maxSignals;
  const n = bytes.length;
  let pos = 0;
  const decoder = new TextDecoder();

  // Next whitespace-separated token as [start, end), or null at the end.
  let tStart = 0;
  let tEnd = 0;
  const next = (): boolean => {
    while (pos < n && isSpace(bytes[pos])) pos++;
    if (pos >= n) return false;
    tStart = pos;
    while (pos < n && !isSpace(bytes[pos])) pos++;
    tEnd = pos;
    return true;
  };
  const tok = () => decoder.decode(bytes.subarray(tStart, tEnd));
  const tokIs = (s: string) => {
    if (tEnd - tStart !== s.length) return false;
    for (let i = 0; i < s.length; i++) if (bytes[tStart + i] !== s.charCodeAt(i)) return false;
    return true;
  };
  // Skips to the matching $end; returns the tokens in between.
  const until$end = (): string[] => {
    const out: string[] = [];
    while (next()) {
      if (tokIs("$end")) return out;
      out.push(tok());
    }
    return out;
  };

  let timescale = "1s";
  let tickSeconds = 1;
  const scopes: string[] = [];
  let hiddenDepth = 0; // > 0 inside the watchdog scope
  const signals: WaveSignal[] = [];
  const builders: Builder[] = [];
  const byCode = new Map<string, number>();
  let dropped = 0;
  let sawDefinitions = false;

  // ---- Header ----
  while (next()) {
    if (tokIs("$enddefinitions")) {
      until$end();
      sawDefinitions = true;
      break;
    }
    if (tokIs("$timescale")) {
      const parts = until$end().join("");
      const m = /^(1|10|100)(s|ms|us|ns|ps|fs)$/.exec(parts);
      if (m) {
        timescale = parts;
        const unit = { s: 0, ms: -3, us: -6, ns: -9, ps: -12, fs: -15 }[m[2] as "s"];
        tickSeconds = Number(m[1]) * 10 ** unit;
      }
    } else if (tokIs("$scope")) {
      const parts = until$end();
      const name = parts[1] ?? parts[0] ?? "?";
      if (hiddenDepth > 0 || (scopes.length === 0 && name === WATCHDOG_SCOPE)) hiddenDepth++;
      else scopes.push(name);
    } else if (tokIs("$upscope")) {
      until$end();
      if (hiddenDepth > 0) hiddenDepth--;
      else scopes.pop();
    } else if (tokIs("$var")) {
      const parts = until$end();
      // $var <type> <size> <code> <reference> [range] $end
      if (parts.length < 4 || hiddenDepth > 0) continue;
      const [kind, sizeText, code, ref, ...rest] = parts;
      const width = Math.max(1, Math.min(65536, parseInt(sizeText, 10) || 1));
      let range = rest.join("");
      let name = ref;
      const inline = /^([^[]+)(\[.*\])$/.exec(ref);
      if (inline && !range) {
        name = inline[1];
        range = inline[2];
      }
      const real = kind === "real" || kind === "realtime";
      let track = byCode.get(code);
      if (track === undefined) {
        if (signals.length >= maxSignals) {
          dropped++;
          continue;
        }
        track = builders.length;
        builders.push({ width: real ? 1 : width, real, times: new GrowF64(), values: new GrowU8(), reals: new GrowF64() });
        byCode.set(code, track);
      } else if (signals.length >= maxSignals) {
        dropped++;
        continue;
      }
      const scope = scopes.join(".");
      signals.push({ index: signals.length, name, scope, path: scope ? `${scope}.${name}` : name, width: real ? 1 : width, range, kind, track });
    } else if (tokIs("$date") || tokIs("$version") || tokIs("$comment")) {
      until$end();
    } else if (bytes[tStart] === 35 /* # */) {
      // No $enddefinitions (unusual): the body starts here.
      pos = tStart;
      break;
    }
  }
  if (!sawDefinitions && signals.length === 0) throw new Error("This is not a VCD waveform file.");

  // ---- Body ----
  let time = 0;
  let endTime = 0;
  let changes = 0;
  let cut = !!opts.cutShort;
  const codeTrack = (start: number, end: number): number | undefined => byCode.get(decoder.decode(bytes.subarray(start, end)));

  const record = (b: Builder) => {
    // Several changes to one signal at one time (a $dumpvars block, or glitches): keep the last.
    const t = b.times;
    if (t.len > 0 && t.buf[t.len - 1] === time) {
      b.values.len -= b.real ? 0 : b.width;
      if (b.real) b.reals.len--;
      t.len--;
      changes--;
    }
    t.push(time);
    changes++;
  };

  while (next()) {
    const c = bytes[tStart];
    if (c === 35 /* # */) {
      const t = Number(decoder.decode(bytes.subarray(tStart + 1, tEnd)));
      if (Number.isFinite(t) && t >= time) {
        time = t;
        if (t > endTime) endTime = t;
      }
    } else if (c === 36 /* $ */) {
      // $dumpvars, $dumpall, $dumpon, $dumpoff, $end, $comment ... $end: keywords only, values follow as usual.
      if (tokIs("$comment")) until$end();
    } else if (c === 98 || c === 66 /* b B */) {
      const vStart = tStart + 1;
      const vEnd = tEnd;
      if (!next()) {
        cut = true;
        break;
      }
      const track = codeTrack(tStart, tEnd);
      if (track === undefined) continue;
      const b = builders[track];
      if (b.real) continue;
      record(b);
      const w = b.width;
      b.values.reserve(w);
      const base = b.values.len;
      const len = vEnd - vStart;
      // Left-extend: 0 or 1 pads with 0; x pads with x; z pads with z.
      const first = len > 0 ? bitCode(bytes[vStart]) : BIT_X;
      const pad = first === BIT_X || first === BIT_Z ? first : BIT_0;
      for (let i = 0; i < w; i++) {
        const src = i - (w - len);
        b.values.buf[base + i] = src < 0 ? pad : bitCode(bytes[vStart + src]);
      }
      b.values.len += w;
    } else if (c === 114 || c === 82 /* r R */) {
      const v = Number(decoder.decode(bytes.subarray(tStart + 1, tEnd)));
      if (!next()) {
        cut = true;
        break;
      }
      const track = codeTrack(tStart, tEnd);
      if (track === undefined) continue;
      const b = builders[track];
      if (!b.real) continue;
      record(b);
      b.reals.push(Number.isFinite(v) ? v : NaN);
    } else if (c === 48 || c === 49 || c === 120 || c === 88 || c === 122 || c === 90) {
      // Scalar: value immediately followed by the code, e.g. "1!".
      if (tEnd - tStart < 2) continue;
      const track = codeTrack(tStart + 1, tEnd);
      if (track === undefined) continue;
      const b = builders[track];
      if (b.real) continue;
      record(b);
      const w = b.width;
      b.values.reserve(w);
      const v = bitCode(c);
      // A scalar change on a vector (rare) sets every bit.
      for (let i = 0; i < w; i++) b.values.buf[b.values.len + i] = v;
      b.values.len += w;
    }
  }

  const tracks: WaveTrack[] = builders.map((b) => ({
    width: b.width,
    times: b.times.done(),
    values: b.real ? new Uint8Array(0) : b.values.done(),
    ...(b.real ? { reals: b.reals.done() } : {}),
  }));
  return { tickSeconds, timescale, endTime, signals, tracks, changeCount: changes, truncated: cut || dropped > 0, droppedSignals: dropped };
}

/** Index of the last change at or before `t`, or -1. */
export function changeIndexAt(times: Float64Array, t: number): number {
  let lo = 0;
  let hi = times.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (times[mid] <= t) {
      ans = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return ans;
}

/** Bits of change `i` of a track (a view, not a copy). */
export function bitsAt(track: WaveTrack, i: number): Uint8Array {
  return track.values.subarray(i * track.width, (i + 1) * track.width);
}

/** Value at time `t` as a string of 0/1/x/z (MSB first), or null before the first change. */
export function valueAt(track: WaveTrack, t: number): string | null {
  const i = changeIndexAt(track.times, t);
  if (i < 0) return null;
  if (track.reals) return String(track.reals[i]);
  return bitsToString(bitsAt(track, i));
}

const CH = ["0", "1", "x", "z"];
export function bitsToString(bits: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bits.length; i++) s += CH[bits[i]];
  return s;
}

export type Radix = "hex" | "bin" | "dec";

/** Formats a value for the viewer. x/z bits show as x/z; a hex digit with some (not all) x/z bits shows as X/Z. */
export function formatBits(bits: Uint8Array, radix: Radix): string {
  const w = bits.length;
  let unknown = false;
  for (let i = 0; i < w; i++) if (bits[i] > 1) unknown = true;
  if (w === 1) return CH[bits[0]];
  if (radix === "bin") return bitsToString(bits);
  if (radix === "dec") {
    if (unknown) {
      let allZ = true;
      let allX = true;
      for (let i = 0; i < w; i++) {
        if (bits[i] !== 3) allZ = false;
        if (bits[i] !== 2) allX = false;
      }
      return allZ ? "z" : allX ? "x" : "X";
    }
    let v = 0n;
    for (let i = 0; i < w; i++) v = (v << 1n) | BigInt(bits[i]);
    return v.toString(10);
  }
  // hex, nibbles from the least significant end
  let out = "";
  for (let end = w; end > 0; end -= 4) {
    const start = Math.max(0, end - 4);
    let v = 0;
    let x = 0;
    let z = 0;
    for (let i = start; i < end; i++) {
      const b = bits[i];
      if (b === 2) x++;
      else if (b === 3) z++;
      else v = (v << 1) | b;
    }
    const n = end - start;
    out = (x === n ? "x" : z === n ? "z" : x ? "X" : z ? "Z" : v.toString(16)) + out;
  }
  return out;
}
