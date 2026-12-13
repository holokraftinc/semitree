"use client";

/**
 * Custom waveform viewer for the Chip Lab (canvas, no third-party viewer).
 *
 * Shows 1-bit signals as high/low traces, buses as labelled segments, X as red and Z as amber, with a time ruler,
 * a cursor and a marker (Δt and frequency between them), signal search, zoom and horizontal pan:
 *   mouse: click = cursor, Shift+click = marker, drag = pan, Ctrl/⌘+wheel (or trackpad pinch) = zoom, Shift+wheel = pan
 *   touch: tap = cursor (or marker), one-finger horizontal drag = pan, two-finger pinch = zoom (vertical drags scroll)
 *   keys:  ← → pan, + − zoom, 0 fit, Home/End
 *
 * The waveform itself (typed arrays) comes in as a prop from the simulation service and is never copied into React
 * state; only the view window, cursor, marker and the list of shown signals are state.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { cn } from "@/lib/utils/cn";
import type { WaveData, WaveSignal, WaveTrack } from "./simulation-types";
import { BIT_0, BIT_1, BIT_X, BIT_Z } from "./simulation-types";
import { changeIndexAt, formatBits, type Radix } from "./vcd-parser";
import { WaveformControls } from "./WaveformControls";
import { centerOn, clampView, fitView, formatTicks, niceStep, panView, zoomView, type View } from "./waveform-math";

export interface WaveformViewerProps {
  wave: WaveData;
  /** Changes when a new run replaces the waveform (resets view and selection). */
  runId: number;
  className?: string;
}

const ROW_H = 30;
const RULER_H = 26;
const MAX_SHOWN = 64;
const DEFAULT_SHOWN = 24;

interface Colors {
  fg: string;
  muted: string;
  grid: string;
  bg: string;
  wave: string;
  waveFill: string;
  x: string;
  xFill: string;
  z: string;
  cursor: string;
  marker: string;
}

function readColors(el: HTMLElement): Colors {
  const cs = getComputedStyle(el);
  const v = (name: string, fallback: string) => {
    const raw = cs.getPropertyValue(name).trim();
    return raw ? raw.replace(/\s+/g, " ") : fallback;
  };
  const rgb = (name: string, fallback: string, a = 1) => `rgb(${v(name, fallback).split(" ").join(" ")} / ${a})`;
  return {
    fg: rgb("--foreground", "15 23 42"),
    muted: rgb("--muted-foreground", "100 116 139"),
    grid: rgb("--border", "226 232 240"),
    bg: rgb("--background", "255 255 255"),
    wave: rgb("--success", "4 120 87"),
    waveFill: rgb("--success", "4 120 87", 0.12),
    x: rgb("--danger", "185 28 28"),
    xFill: rgb("--danger", "185 28 28", 0.22),
    z: rgb("--warning", "180 83 9"),
    cursor: rgb("--info", "29 78 216"),
    marker: rgb("--warning", "180 83 9"),
  };
}

/** Signals shown first: the testbench's own (top scope), then whatever comes next. */
function defaultShown(signals: WaveSignal[]): number[] {
  const topDepth = Math.min(...signals.map((s) => (s.scope ? s.scope.split(".").length : 0)));
  const top = signals.filter((s) => (s.scope ? s.scope.split(".").length : 0) === topDepth);
  const seen = new Set<number>();
  const out: number[] = [];
  for (const s of [...top, ...signals]) {
    if (out.length >= DEFAULT_SHOWN) break;
    if (seen.has(s.index)) continue;
    seen.add(s.index);
    out.push(s.index);
  }
  return out;
}

function setupCanvas(canvas: HTMLCanvasElement, w: number, h: number): CanvasRenderingContext2D | null {
  const dpr = Math.min(window.devicePixelRatio || 1, 3);
  const pw = Math.max(1, Math.round(w * dpr));
  const ph = Math.max(1, Math.round(h * dpr));
  if (canvas.width !== pw) canvas.width = pw;
  if (canvas.height !== ph) canvas.height = ph;
  canvas.style.width = `${w}px`;
  canvas.style.height = `${h}px`;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  return ctx;
}

function bitsOf(track: WaveTrack, i: number) {
  return track.values.subarray(i * track.width, (i + 1) * track.width);
}

function drawRow(ctx: CanvasRenderingContext2D, track: WaveTrack, top: number, w: number, view: View, endTime: number, radix: Radix, c: Colors) {
  const span = view.end - view.start;
  const xOf = (t: number) => ((t - view.start) / span) * w;
  const hi = top + 6;
  const lo = top + ROW_H - 6;
  const mid = (hi + lo) / 2;
  const n = track.times.length;
  if (n === 0) return;
  const first = Math.max(0, changeIndexAt(track.times, view.start));
  let last = changeIndexAt(track.times, view.end);
  if (last < first) last = first;
  const visible = last - first + 1;
  const real = !!track.reals;
  const bus = real || track.width > 1;
  const stop = Math.min(endTime, view.end);

  // Dense: more changes than pixels. Draw per pixel column, a solid bar where several changes share a column.
  if (visible > w * 1.5) {
    let prev = changeIndexAt(track.times, view.start);
    for (let px = 0; px < w; px++) {
      const t1 = view.start + ((px + 1) / w) * span;
      if (view.start + (px / w) * span > stop) break;
      const idx = changeIndexAt(track.times, t1);
      if (idx < 0) {
        prev = idx;
        continue;
      }
      if (idx - prev > 1 || (idx !== prev && bus)) {
        ctx.fillStyle = c.muted;
        ctx.fillRect(px, hi, 1, lo - hi);
      } else {
        const b = real ? null : bitsOf(track, idx);
        let unknown = false;
        if (b) for (let k = 0; k < b.length; k++) if (b[k] === BIT_X) unknown = true;
        if (bus) {
          ctx.fillStyle = unknown ? c.x : c.wave;
          ctx.fillRect(px, hi, 1, 1);
          ctx.fillRect(px, lo - 1, 1, 1);
        } else {
          const v = b![0];
          ctx.fillStyle = v === BIT_X ? c.x : v === BIT_Z ? c.z : c.wave;
          ctx.fillRect(px, v === BIT_1 ? hi : v === BIT_0 ? lo - 1 : mid, 1, v === BIT_X ? 2 : 1.5);
        }
      }
      prev = idx;
    }
    return;
  }

  ctx.lineWidth = 1.5;
  ctx.font = "11px ui-monospace, SFMono-Regular, Menlo, monospace";
  ctx.textBaseline = "middle";
  let prevLevel: number | null = null;
  for (let i = first; i <= last && i < n; i++) {
    const t0 = track.times[i];
    if (t0 > stop) break;
    const t1 = i + 1 < n ? Math.min(track.times[i + 1], stop) : stop;
    if (t1 < view.start) continue;
    const x0 = Math.max(-2, xOf(t0));
    const x1 = Math.min(w + 2, xOf(t1));
    if (x1 < x0) continue;
    if (!bus) {
      const v = bitsOf(track, i)[0];
      const y = v === BIT_1 ? hi : v === BIT_0 ? lo : mid;
      if (v === BIT_X) {
        ctx.fillStyle = c.xFill;
        ctx.fillRect(x0, hi, x1 - x0, lo - hi);
      } else if (v === BIT_1) {
        ctx.fillStyle = c.waveFill;
        ctx.fillRect(x0, hi, x1 - x0, lo - hi);
      }
      ctx.strokeStyle = v === BIT_X ? c.x : v === BIT_Z ? c.z : c.wave;
      ctx.beginPath();
      if (prevLevel !== null && prevLevel !== y && xOf(t0) >= -1) {
        ctx.moveTo(x0, prevLevel);
        ctx.lineTo(x0, y);
      } else ctx.moveTo(x0, y);
      ctx.lineTo(x1, y);
      ctx.stroke();
      prevLevel = y;
      continue;
    }
    // Bus segment: a long hexagon with the value inside when it fits.
    const b = real ? null : bitsOf(track, i);
    let allZ = !real;
    let anyX = false;
    if (b) for (let k = 0; k < b.length; k++) {
      if (b[k] !== BIT_Z) allZ = false;
      if (b[k] === BIT_X) anyX = true;
    }
    const s = Math.min(3, (x1 - x0) / 2);
    if (allZ) {
      ctx.strokeStyle = c.z;
      ctx.beginPath();
      ctx.moveTo(x0, mid);
      ctx.lineTo(x1, mid);
      ctx.stroke();
    } else {
      ctx.beginPath();
      ctx.moveTo(x0, mid);
      ctx.lineTo(x0 + s, hi);
      ctx.lineTo(x1 - s, hi);
      ctx.lineTo(x1, mid);
      ctx.lineTo(x1 - s, lo);
      ctx.lineTo(x0 + s, lo);
      ctx.closePath();
      ctx.fillStyle = anyX ? c.xFill : c.waveFill;
      ctx.fill();
      ctx.strokeStyle = anyX ? c.x : c.wave;
      ctx.stroke();
    }
    const label = real ? String(+track.reals![i].toPrecision(6)) : formatBits(b!, radix);
    const vx0 = Math.max(x0, 0) + 4;
    const vx1 = Math.min(x1, w) - 4;
    if (vx1 - vx0 > 8) {
      const tw = ctx.measureText(label).width;
      ctx.fillStyle = anyX ? c.x : allZ ? c.z : c.fg;
      if (tw <= vx1 - vx0) ctx.fillText(label, (vx0 + vx1) / 2 - tw / 2, mid + 0.5);
      else if (vx1 - vx0 > 14) {
        // Truncate with an ellipsis.
        let shown = label;
        while (shown.length > 1 && ctx.measureText(`${shown}…`).width > vx1 - vx0) shown = shown.slice(1);
        ctx.fillText(`…${shown}`, vx0, mid + 0.5);
      }
    }
  }
}

export default function WaveformViewer({ wave, runId, className }: WaveformViewerProps) {
  const [view, setView] = useState<View>(() => fitView(wave.endTime));
  const [shown, setShown] = useState<number[]>(() => defaultShown(wave.signals));
  const [cursor, setCursor] = useState<number | null>(null);
  const [marker, setMarker] = useState<number | null>(null);
  const [radix, setRadix] = useState<Record<number, Radix>>({});
  const [tapSetsMarker, setTapSetsMarker] = useState(false);
  const [width, setWidth] = useState(0);
  const rulerRef = useRef<HTMLCanvasElement>(null);
  const rowsRef = useRef<HTMLCanvasElement>(null);
  const plotRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef(view);
  viewRef.current = view;

  // A new run: reset everything that belonged to the old waveform.
  useEffect(() => {
    setView(fitView(wave.endTime));
    setShown(defaultShown(wave.signals));
    setCursor(null);
    setMarker(null);
    setRadix({});
  }, [runId, wave]);

  // Track the plot width.
  useEffect(() => {
    const el = plotRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(Math.floor(el.clientWidth)));
    ro.observe(el);
    setWidth(Math.floor(el.clientWidth));
    return () => ro.disconnect();
  }, []);

  const end = wave.endTime;
  const rows = useMemo(() => shown.map((i) => wave.signals[i]).filter(Boolean), [shown, wave]);

  // Draw (once per animation frame at most).
  const frame = useRef(0);
  useEffect(() => {
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => {
      const ruler = rulerRef.current;
      const rowsCanvas = rowsRef.current;
      if (!ruler || !rowsCanvas || width <= 0) return;
      const c = readColors(ruler);
      const span = view.end - view.start;
      const xOf = (t: number) => ((t - view.start) / span) * width;
      const step = niceStep(view, width);
      const firstTick = Math.ceil(view.start / step) * step;

      const r = setupCanvas(ruler, width, RULER_H);
      if (r) {
        r.fillStyle = c.muted;
        r.strokeStyle = c.grid;
        r.font = "10px ui-sans-serif, system-ui, sans-serif";
        r.textBaseline = "top";
        r.beginPath();
        r.moveTo(0, RULER_H - 0.5);
        r.lineTo(width, RULER_H - 0.5);
        r.stroke();
        for (let t = firstTick; t <= view.end; t += step) {
          const x = Math.round(xOf(t)) + 0.5;
          r.beginPath();
          r.moveTo(x, RULER_H - 7);
          r.lineTo(x, RULER_H);
          r.stroke();
          const label = formatTicks(t, wave.tickSeconds);
          const tw = r.measureText(label).width;
          r.fillText(label, Math.min(Math.max(1, x - tw / 2), width - tw - 1), 4);
        }
        if (cursor !== null) {
          const x = xOf(cursor);
          if (x >= 0 && x <= width) {
            const label = formatTicks(cursor, wave.tickSeconds, 6);
            const tw = r.measureText(label).width + 6;
            const lx = Math.min(Math.max(0, x - tw / 2), width - tw);
            r.fillStyle = c.cursor;
            r.fillRect(lx, 2, tw, 13);
            r.fillStyle = c.bg;
            r.fillText(label, lx + 3, 4);
          }
        }
      }

      const h = Math.max(rows.length * ROW_H, ROW_H);
      const g = setupCanvas(rowsCanvas, width, h);
      if (!g) return;
      // Grid lines at ruler ticks, and row separators.
      g.strokeStyle = c.grid;
      g.lineWidth = 1;
      for (let t = firstTick; t <= view.end; t += step) {
        const x = Math.round(xOf(t)) + 0.5;
        g.beginPath();
        g.moveTo(x, 0);
        g.lineTo(x, h);
        g.stroke();
      }
      // Past the end of the simulation: shaded.
      const xe = xOf(end);
      if (xe < width) {
        g.fillStyle = c.grid;
        g.globalAlpha = 0.35;
        g.fillRect(Math.max(0, xe), 0, width - Math.max(0, xe), h);
        g.globalAlpha = 1;
      }
      // Measured interval between cursor and marker.
      if (cursor !== null && marker !== null) {
        const a = xOf(Math.min(cursor, marker));
        const b = xOf(Math.max(cursor, marker));
        g.fillStyle = c.cursor;
        g.globalAlpha = 0.08;
        g.fillRect(a, 0, b - a, h);
        g.globalAlpha = 1;
      }
      rows.forEach((sig, k) => {
        const top = k * ROW_H;
        g.strokeStyle = c.grid;
        g.beginPath();
        g.moveTo(0, top + ROW_H - 0.5);
        g.lineTo(width, top + ROW_H - 0.5);
        g.stroke();
        drawRow(g, wave.tracks[sig.track], top, width, view, end, radix[sig.index] ?? "hex", c);
      });
      const vline = (t: number | null, color: string, dashed: boolean) => {
        if (t === null) return;
        const x = Math.round(xOf(t)) + 0.5;
        if (x < 0 || x > width) return;
        g.strokeStyle = color;
        g.lineWidth = 1.5;
        g.setLineDash(dashed ? [4, 3] : []);
        g.beginPath();
        g.moveTo(x, 0);
        g.lineTo(x, h);
        g.stroke();
        g.setLineDash([]);
      };
      vline(marker, c.marker, true);
      vline(cursor, c.cursor, false);
    });
    return () => cancelAnimationFrame(frame.current);
  }, [view, rows, width, cursor, marker, radix, wave, end]);

  // ---- Interaction -------------------------------------------------------------------------------------------
  const tickAt = useCallback(
    (clientX: number) => {
      const el = plotRef.current;
      if (!el || width <= 0) return 0;
      const rect = el.getBoundingClientRect();
      const v = viewRef.current;
      const t = v.start + ((clientX - rect.left) / width) * (v.end - v.start);
      return Math.min(Math.max(0, Math.round(t)), end);
    },
    [width, end],
  );

  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const gesture = useRef<
    | { kind: "drag"; x0: number; view0: View; moved: boolean; shift: boolean }
    | { kind: "pinch"; d0: number; anchorTick: number; span0: number }
    | null
  >(null);

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.current.size === 1) {
      gesture.current = { kind: "drag", x0: e.clientX, view0: viewRef.current, moved: false, shift: e.shiftKey };
    } else if (pointers.current.size === 2) {
      const [a, b] = Array.from(pointers.current.values());
      const midX = (a.x + b.x) / 2;
      const v = viewRef.current;
      const rect = plotRef.current!.getBoundingClientRect();
      gesture.current = { kind: "pinch", d0: Math.max(10, Math.abs(a.x - b.x)), anchorTick: v.start + ((midX - rect.left) / width) * (v.end - v.start), span0: v.end - v.start };
    }
  };
  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!pointers.current.has(e.pointerId)) return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const g = gesture.current;
    if (!g || width <= 0) return;
    if (g.kind === "drag" && pointers.current.size === 1) {
      const dx = e.clientX - g.x0;
      if (Math.abs(dx) > 4) g.moved = true;
      if (!g.moved) return;
      const span = g.view0.end - g.view0.start;
      setView(clampView({ start: g.view0.start - (dx / width) * span, end: g.view0.end - (dx / width) * span }, end));
    } else if (g.kind === "pinch" && pointers.current.size >= 2) {
      const [a, b] = Array.from(pointers.current.values());
      const d = Math.max(10, Math.abs(a.x - b.x));
      const rect = plotRef.current!.getBoundingClientRect();
      const midFrac = ((a.x + b.x) / 2 - rect.left) / width;
      const span = g.span0 / (d / g.d0);
      setView(clampView({ start: g.anchorTick - span * midFrac, end: g.anchorTick - span * midFrac + span }, end));
    }
  };
  const onPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const g = gesture.current;
    const wasSingle = pointers.current.size === 1;
    pointers.current.delete(e.pointerId);
    if (g?.kind === "drag" && wasSingle && !g.moved && e.type === "pointerup") {
      const t = tickAt(e.clientX);
      if (g.shift || (tapSetsMarker && e.pointerType !== "mouse")) setMarker(t);
      else setCursor(t);
    }
    if (pointers.current.size === 0) gesture.current = null;
    else if (g?.kind === "pinch") {
      // One finger lifted: carry on as a drag from here, without treating it as a tap.
      const [p] = Array.from(pointers.current.values());
      gesture.current = { kind: "drag", x0: p.x, view0: viewRef.current, moved: true, shift: false };
    }
  };

  // Wheel: Ctrl/⌘ (and trackpad pinch, which sends ctrlKey) zooms, Shift or horizontal scroll pans. Plain vertical
  // scrolling is left to the page. Needs a non-passive listener to stop the browser zooming the page.
  useEffect(() => {
    const el = plotRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      const rect = el.getBoundingClientRect();
      const frac = (e.clientX - rect.left) / Math.max(1, rect.width);
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        setView((v) => zoomView(v, Math.exp(-e.deltaY * 0.01), frac, end));
      } else if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
        e.preventDefault();
        const d = e.shiftKey && !e.deltaX ? e.deltaY : e.deltaX;
        setView((v) => panView(v, d / Math.max(1, rect.width), end));
      }
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [end]);

  const onKeyDown = (e: React.KeyboardEvent) => {
    const k = e.key;
    if (k === "ArrowLeft") setView((v) => panView(v, -0.1, end));
    else if (k === "ArrowRight") setView((v) => panView(v, 0.1, end));
    else if (k === "+" || k === "=") setView((v) => zoomView(v, 2, cursorFrac(v), end));
    else if (k === "-" || k === "_") setView((v) => zoomView(v, 0.5, cursorFrac(v), end));
    else if (k === "0" || k === "f") setView(fitView(end));
    else if (k === "Home") setView((v) => clampView({ start: 0, end: v.end - v.start }, end));
    else if (k === "End") setView((v) => clampView({ start: end - (v.end - v.start), end }, end));
    else return;
    e.preventDefault();
  };
  // Zoom buttons keep the cursor in place when it's on screen, otherwise the middle.
  const cursorFrac = (v: View) => (cursor !== null && cursor >= v.start && cursor <= v.end ? (cursor - v.start) / (v.end - v.start) : 0.5);

  const toggleSignal = (i: number) =>
    setShown((s) => (s.includes(i) ? s.filter((x) => x !== i) : s.length >= MAX_SHOWN ? s : [...s, i]));
  const cycleRadix = (i: number) =>
    setRadix((r) => ({ ...r, [i]: ({ hex: "dec", dec: "bin", bin: "hex" } as const)[r[i] ?? "hex"] }));

  const valueAtCursor = (sig: WaveSignal): string => {
    if (cursor === null) return "";
    const tr = wave.tracks[sig.track];
    const i = changeIndexAt(tr.times, cursor);
    if (i < 0) return "–";
    if (tr.reals) return String(+tr.reals[i].toPrecision(6));
    return formatBits(bitsOf(tr, i), radix[sig.index] ?? "hex");
  };

  return (
    <div className={cn("overflow-hidden rounded-lg border border-border bg-background", className)} data-testid="waveform" data-run={runId}>
      <WaveformControls
        signals={wave.signals}
        shown={shown}
        onToggleSignal={toggleSignal}
        onShowOnly={(ids) => setShown(ids.slice(0, MAX_SHOWN))}
        maxShown={MAX_SHOWN}
        tickSeconds={wave.tickSeconds}
        cursor={cursor}
        marker={marker}
        onZoomIn={() => setView((v) => zoomView(v, 2, cursorFrac(v), end))}
        onZoomOut={() => setView((v) => zoomView(v, 0.5, cursorFrac(v), end))}
        onFit={() => setView(fitView(end))}
        onPan={(f) => setView((v) => panView(v, f, end))}
        onSetMarker={() => cursor !== null && setMarker(cursor)}
        onClearMarker={() => setMarker(null)}
        tapSetsMarker={tapSetsMarker}
        onTapSetsMarker={setTapSetsMarker}
      />
      <div className="flex">
        <div className="w-28 shrink-0 border-r border-border sm:w-44" style={{ height: RULER_H }}>
          <div className="flex h-full items-end justify-between px-2 pb-1 text-[10px] uppercase tracking-wide text-muted-foreground">
            <span>Signal</span>
            <span>{cursor === null ? "" : "at cursor"}</span>
          </div>
        </div>
        <div className="min-w-0 flex-1 touch-none" onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp}>
          <canvas ref={rulerRef} className="block" aria-hidden="true" data-testid="wave-ruler" />
        </div>
      </div>
      <div className="max-h-[55vh] overflow-y-auto">
        <div className="flex">
          <ul className="w-28 shrink-0 border-r border-border sm:w-44" aria-label="Signals and their values at the cursor" data-testid="wave-names">
            {rows.map((sig) => (
              <li key={sig.index} className="flex items-center gap-1 border-b border-border px-2 text-xs" style={{ height: ROW_H }} data-testid="wave-row" data-path={sig.path}>
                <span className="min-w-0 flex-1 truncate font-mono" title={`${sig.path}${sig.width > 1 ? ` ${sig.range || `[${sig.width - 1}:0]`}` : ""} (${sig.kind})`}>
                  {sig.name}
                  {sig.width > 1 && <span className="text-muted-foreground">[{sig.width - 1}:0]</span>}
                </span>
                {sig.width > 1 ? (
                  <button
                    type="button"
                    className="shrink-0 rounded px-1 font-mono text-[11px] text-foreground hover:bg-muted"
                    onClick={() => cycleRadix(sig.index)}
                    title="Change number format (hex → decimal → binary)"
                    data-testid="wave-value"
                  >
                    {valueAtCursor(sig)}
                    <span className="ml-0.5 text-[9px] text-muted-foreground">{({ hex: "h", dec: "d", bin: "b" } as const)[radix[sig.index] ?? "hex"]}</span>
                  </button>
                ) : (
                  <span className="shrink-0 font-mono text-[11px]" data-testid="wave-value">
                    {valueAtCursor(sig)}
                  </span>
                )}
              </li>
            ))}
            {rows.length === 0 && (
              <li className="px-2 text-xs text-muted-foreground" style={{ height: ROW_H }}>
                No signals shown
              </li>
            )}
          </ul>
          <div
            ref={plotRef}
            className="relative min-w-0 flex-1 cursor-crosshair outline-none focus-visible:ring-2 focus-visible:ring-ring"
            style={{ touchAction: "pan-y" }}
            tabIndex={0}
            role="img"
            aria-label={`Waveform of ${rows.length} signals from 0 to ${formatTicks(end, wave.tickSeconds)}. Use arrow keys to pan, plus and minus to zoom.`}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
            onKeyDown={onKeyDown}
            onDoubleClick={() => cursor !== null && setView((v) => centerOn(v, cursor, end))}
            data-testid="wave-plot"
            data-view-start={view.start}
            data-view-end={view.end}
          >
            <canvas ref={rowsRef} className="block" data-testid="wave-canvas" />
          </div>
        </div>
      </div>
      {wave.truncated && (
        <p className="border-t border-border px-2 py-1 text-xs text-warning" data-testid="wave-truncated">
          {wave.droppedSignals > 0 ? `Only the first ${wave.signals.length.toLocaleString("en")} signals were loaded. ` : ""}
          The waveform ends where the simulation was stopped.
        </p>
      )}
    </div>
  );
}
