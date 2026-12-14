/**
 * Pure helpers for the waveform viewer: the visible time window, zoom and pan, ruler ticks and time labels.
 * Times are in ticks of the VCD's timescale; `tickSeconds` converts them to seconds for labels.
 */

export interface View {
  /** First visible tick. */
  start: number;
  /** Last visible tick (exclusive). */
  end: number;
}

/** Smallest window: a few ticks, so a single step is still wide enough to see. */
export const MIN_SPAN = 4;

/** Clamps a view to the waveform: no wider than the whole run (plus a margin), panned within it. */
export function clampView(v: View, endTime: number): View {
  const total = Math.max(endTime, MIN_SPAN);
  const maxSpan = total * 1.1;
  let span = Math.min(Math.max(v.end - v.start, MIN_SPAN), maxSpan);
  if (!Number.isFinite(span)) span = maxSpan;
  let start = v.start;
  const margin = span * 0.05;
  if (start < -margin) start = -margin;
  if (start + span > total + margin) start = total + margin - span;
  if (start < -margin) start = -margin;
  return { start, end: start + span };
}

/** The whole run, with a small margin on the right. */
export function fitView(endTime: number): View {
  const total = Math.max(endTime, MIN_SPAN);
  return { start: 0, end: total * 1.02 };
}

/** Zooms by `factor` (> 1 zooms in) keeping the tick under `anchorFrac` (0..1 across the width) in place. */
export function zoomView(v: View, factor: number, anchorFrac: number, endTime: number): View {
  const span = v.end - v.start;
  const anchor = v.start + span * anchorFrac;
  const next = span / factor;
  return clampView({ start: anchor - next * anchorFrac, end: anchor - next * anchorFrac + next }, endTime);
}

/** Pans by a fraction of the width (positive moves later in time). */
export function panView(v: View, frac: number, endTime: number): View {
  const d = (v.end - v.start) * frac;
  return clampView({ start: v.start + d, end: v.end + d }, endTime);
}

/** Centres the view on tick `t`, keeping its width. */
export function centerOn(v: View, t: number, endTime: number): View {
  const span = v.end - v.start;
  return clampView({ start: t - span / 2, end: t + span / 2 }, endTime);
}

/** A "nice" ruler step (1, 2 or 5 × 10^k ticks) so labels are about `minPx` apart. */
export function niceStep(view: View, widthPx: number, minPx = 80): number {
  const span = view.end - view.start;
  if (widthPx <= 0 || span <= 0) return 1;
  const raw = (span * minPx) / widthPx;
  const pow = 10 ** Math.floor(Math.log10(raw));
  for (const m of [1, 2, 5, 10]) if (m * pow >= raw) return Math.max(1, m * pow);
  return Math.max(1, 10 * pow);
}

const UNITS: [string, number][] = [
  ["s", 1],
  ["ms", 1e-3],
  ["µs", 1e-6],
  ["ns", 1e-9],
  ["ps", 1e-12],
  ["fs", 1e-15],
];

/** Formats seconds with the largest unit that keeps the number ≥ 1, e.g. 1.5e-8 → "15 ns". */
export function formatSeconds(seconds: number, digits = 4): string {
  if (seconds === 0) return "0";
  const a = Math.abs(seconds);
  for (const [u, f] of UNITS) {
    if (a >= f * 0.9999999) return `${+(seconds / f).toPrecision(digits)} ${u}`;
  }
  return `${+(seconds / 1e-15).toPrecision(digits)} fs`;
}

export function formatTicks(ticks: number, tickSeconds: number, digits = 4): string {
  return formatSeconds(ticks * tickSeconds, digits);
}

/** Frequency for a period, e.g. 1e-8 s → "100 MHz". */
export function formatFrequency(seconds: number): string {
  if (!(seconds > 0)) return "";
  const hz = 1 / seconds;
  for (const [u, f] of [["GHz", 1e9], ["MHz", 1e6], ["kHz", 1e3], ["Hz", 1]] as const) {
    if (hz >= f) return `${+(hz / f).toPrecision(4)} ${u}`;
  }
  return `${+hz.toPrecision(4)} Hz`;
}
