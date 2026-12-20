"use client";

/**
 * Waveforms tab of the HDL workspace (Phase 3).
 *
 * Left: the signal hierarchy (scopes and signals, a virtualized list, with search). Right: the shown signals, in
 * groups if wanted, drawn on a canvas with a time ruler, cursor and marker. Only rows on screen are drawn, and only
 * their value changes are fetched from the waveform worker, so large waveforms open quickly and the page stays
 * responsive.
 *
 *   mouse: click = cursor, Shift+click = marker, drag = pan, Ctrl/⌘+wheel = zoom, Shift+wheel = pan
 *   keys (plot focused): ← → pan, + − zoom, 0 fit, [ ] previous / next change of the selected signal
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { cn } from "@/lib/utils/cn";
import type { WaveSignal } from "../simulation/simulation-types";
import { changeIndexAt, formatBits, type Radix } from "../simulation/vcd-parser";
import { drawRow, readColors, ROW_H, setupCanvas } from "../simulation/WaveformViewer";
import { clampView, fitView, formatFrequency, formatTicks, niceStep, panView, zoomView, type View } from "../simulation/waveform-math";
import type { WaveSource } from "./wave-client";
import {
  addSignals,
  buildScopeTree,
  flattenTree,
  groupSignals,
  MAX_ROWS,
  nextTransition,
  parseTime,
  removeSignal,
  rowsOf,
  searchSignals,
  shownSignals,
  signalsUnder,
  toggleGroup,
  transitionsIn,
  ungroup,
  type Entry,
  type TreeNode,
} from "./wave-explorer-model";

const RULER_H = 26;
const TREE_ROW = 24;
const TREE_H = 300;
const PLOT_H = 420;
const DEFAULT_SHOWN = 16;

function defaultLayout(signals: WaveSignal[]): Entry[] {
  if (!signals.length) return [];
  const depth = (s: WaveSignal) => (s.scope ? s.scope.split(".").length : 0);
  const top = Math.min(...signals.map(depth));
  const pick = signals.filter((s) => depth(s) === top);
  return (pick.length ? pick : signals).slice(0, DEFAULT_SHOWN).map((s) => ({ k: "s" as const, i: s.index }));
}

export interface WaveExplorerProps {
  source: WaveSource;
}

export default function WaveExplorer({ source }: WaveExplorerProps) {
  const meta = source.meta;
  const end = meta.endTime;
  const signals = meta.signals;
  const tree = useMemo(() => buildScopeTree(signals), [signals]);
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set(tree.roots));
  const [query, setQuery] = useState("");
  const [layout, setLayout] = useState<Entry[]>(() => defaultLayout(signals));
  const [selected, setSelected] = useState<number[]>([]);
  const [groupName, setGroupName] = useState("");
  const [view, setView] = useState<View>(() => fitView(end));
  const [cursor, setCursor] = useState<number | null>(null);
  const [marker, setMarker] = useState<number | null>(null);
  const [radix, setRadix] = useState<Record<number, Radix>>({});
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [rangeError, setRangeError] = useState<string | null>(null);
  const [treeTop, setTreeTop] = useState(0);
  const [plotTop, setPlotTop] = useState(0);
  const [width, setWidth] = useState(0);
  const [loadedTick, setLoadedTick] = useState(0);
  const [treeOpen, setTreeOpen] = useState(true);
  const rulerRef = useRef<HTMLCanvasElement>(null);
  const rowsRef = useRef<HTMLCanvasElement>(null);
  const plotRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef(view);
  viewRef.current = view;

  // A different waveform: start over.
  useEffect(() => {
    setExpanded(new Set(tree.roots));
    setLayout(defaultLayout(signals));
    setSelected([]);
    setView(fitView(end));
    setCursor(null);
    setMarker(null);
    setRadix({});
    setPlotTop(0);
    setTreeTop(0);
  }, [source, tree, signals, end]);

  useEffect(() => {
    const el = plotRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(Math.floor(el.clientWidth)));
    ro.observe(el);
    setWidth(Math.floor(el.clientWidth));
    return () => ro.disconnect();
  }, []);

  // ---- Hierarchy (virtualized) ----
  const treeRows: TreeNode[] = useMemo(() => (query.trim() ? searchSignals(signals, query).hits : flattenTree(tree, signals, expanded)), [query, signals, tree, expanded]);
  const searchTotal = useMemo(() => (query.trim() ? searchSignals(signals, query, 0).total : 0), [query, signals]);
  const tFirst = Math.max(0, Math.floor(treeTop / TREE_ROW) - 5);
  const tLast = Math.min(treeRows.length, tFirst + Math.ceil(TREE_H / TREE_ROW) + 10);
  const shownSet = useMemo(() => new Set(shownSignals(layout)), [layout]);

  // ---- Shown rows (virtualized) ----
  const rows = useMemo(() => rowsOf(layout), [layout]);
  const pFirst = Math.max(0, Math.floor(plotTop / ROW_H) - 2);
  const pLast = Math.min(rows.length, pFirst + Math.ceil(PLOT_H / ROW_H) + 4);
  const visible = rows.slice(pFirst, pLast);
  const visibleTracks = useMemo(() => visible.flatMap((r) => (r.k === "s" ? [signals[r.i].track] : [])), [visible, signals]);
  const selectedTrack = selected.length === 1 ? signals[selected[0]]?.track : undefined;

  // Fetch value changes for what's on screen (and the selected signal, for transitions).
  useEffect(() => {
    let live = true;
    const ids = [...visibleTracks, ...(selectedTrack !== undefined ? [selectedTrack] : [])];
    if (ids.every((i) => source.track(i))) return;
    void source.ensure(ids).then(() => live && setLoadedTick((n) => n + 1));
    return () => {
      live = false;
    };
  }, [visibleTracks, selectedTrack, source]);

  // ---- Drawing ----
  const frame = useRef(0);
  useEffect(() => {
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => {
      const ruler = rulerRef.current;
      const canvas = rowsRef.current;
      if (!ruler || !canvas || width <= 0) return;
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
          const label = formatTicks(t, meta.tickSeconds);
          const tw = r.measureText(label).width;
          r.fillText(label, Math.min(Math.max(1, x - tw / 2), width - tw - 1), 4);
        }
      }
      const h = Math.max(visible.length * ROW_H, ROW_H);
      const g = setupCanvas(canvas, width, h);
      if (!g) return;
      g.strokeStyle = c.grid;
      g.lineWidth = 1;
      for (let t = firstTick; t <= view.end; t += step) {
        const x = Math.round(xOf(t)) + 0.5;
        g.beginPath();
        g.moveTo(x, 0);
        g.lineTo(x, h);
        g.stroke();
      }
      const xe = xOf(end);
      if (xe < width) {
        g.fillStyle = c.grid;
        g.globalAlpha = 0.35;
        g.fillRect(Math.max(0, xe), 0, width - Math.max(0, xe), h);
        g.globalAlpha = 1;
      }
      if (cursor !== null && marker !== null) {
        const a = xOf(Math.min(cursor, marker));
        const b = xOf(Math.max(cursor, marker));
        g.fillStyle = c.cursor;
        g.globalAlpha = 0.08;
        g.fillRect(a, 0, b - a, h);
        g.globalAlpha = 1;
      }
      visible.forEach((row, k) => {
        const top = k * ROW_H;
        g.strokeStyle = c.grid;
        g.beginPath();
        g.moveTo(0, top + ROW_H - 0.5);
        g.lineTo(width, top + ROW_H - 0.5);
        g.stroke();
        if (row.k === "g") {
          g.fillStyle = c.grid;
          g.globalAlpha = 0.4;
          g.fillRect(0, top, width, ROW_H - 1);
          g.globalAlpha = 1;
          return;
        }
        const sig = signals[row.i];
        const tr = source.track(sig.track);
        if (!tr) {
          g.fillStyle = c.muted;
          g.font = "11px ui-sans-serif, system-ui, sans-serif";
          g.fillText("loading…", 6, top + ROW_H / 2);
          return;
        }
        drawRow(g, tr, top, width, view, end, radix[sig.index] ?? "hex", c);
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
  }, [view, visible, width, cursor, marker, radix, source, end, signals, meta.tickSeconds, loadedTick]);

  // ---- Interaction ----
  const tickAt = useCallback(
    (clientX: number) => {
      const el = plotRef.current;
      if (!el || width <= 0) return 0;
      const rect = el.getBoundingClientRect();
      const v = viewRef.current;
      return Math.min(Math.max(0, Math.round(v.start + ((clientX - rect.left) / width) * (v.end - v.start))), end);
    },
    [width, end],
  );
  const drag = useRef<{ x0: number; view0: View; moved: boolean; shift: boolean } | null>(null);
  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
    drag.current = { x0: e.clientX, view0: viewRef.current, moved: false, shift: e.shiftKey };
  };
  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || width <= 0) return;
    const dx = e.clientX - d.x0;
    if (Math.abs(dx) > 4) d.moved = true;
    if (!d.moved) return;
    const span = d.view0.end - d.view0.start;
    setView(clampView({ start: d.view0.start - (dx / width) * span, end: d.view0.end - (dx / width) * span }, end));
  };
  const onPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    drag.current = null;
    if (d && !d.moved && e.type === "pointerup") {
      const t = tickAt(e.clientX);
      if (d.shift) setMarker(t);
      else setCursor(t);
    }
  };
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

  const cursorFrac = (v: View) => (cursor !== null && cursor >= v.start && cursor <= v.end ? (cursor - v.start) / (v.end - v.start) : 0.5);
  const jump = (dir: 1 | -1) => {
    if (selectedTrack === undefined) return;
    const tr = source.track(selectedTrack);
    if (!tr) return;
    const t = nextTransition(tr, cursor ?? (dir === 1 ? -1 : end + 1), dir);
    if (t === null) return;
    setCursor(t);
    setView((v) => (t < v.start || t > v.end ? clampView({ start: t - (v.end - v.start) / 2, end: t + (v.end - v.start) / 2 }, end) : v));
  };
  const onKeyDown = (e: React.KeyboardEvent) => {
    const k = e.key;
    if (k === "ArrowLeft") setView((v) => panView(v, -0.1, end));
    else if (k === "ArrowRight") setView((v) => panView(v, 0.1, end));
    else if (k === "+" || k === "=") setView((v) => zoomView(v, 2, cursorFrac(v), end));
    else if (k === "-" || k === "_") setView((v) => zoomView(v, 0.5, cursorFrac(v), end));
    else if (k === "0") setView(fitView(end));
    else if (k === "]") jump(1);
    else if (k === "[") jump(-1);
    else return;
    e.preventDefault();
  };
  const applyRange = () => {
    const a = parseTime(from, meta.tickSeconds);
    const b = parseTime(to, meta.tickSeconds);
    if (a === null || b === null || b <= a) {
      setRangeError("Enter a start and an end time, end after start, e.g. 20ns and 120ns.");
      return;
    }
    setRangeError(null);
    setView(clampView({ start: a, end: b }, end));
  };
  const zoomToMarkers = () => {
    if (cursor === null || marker === null || cursor === marker) return;
    setView(clampView({ start: Math.min(cursor, marker), end: Math.max(cursor, marker) }, end));
  };

  const selectRow = (i: number, multi: boolean) => setSelected((s) => (multi ? (s.includes(i) ? s.filter((x) => x !== i) : [...s, i]) : s.length === 1 && s[0] === i ? [] : [i]));
  const valueAt = (sig: WaveSignal): string => {
    if (cursor === null) return "";
    const tr = source.track(sig.track);
    if (!tr) return "…";
    const i = changeIndexAt(tr.times, cursor);
    if (i < 0) return "–";
    if (tr.reals) return String(+tr.reals[i].toPrecision(6));
    return formatBits(tr.values.subarray(i * tr.width, (i + 1) * tr.width), radix[sig.index] ?? "hex");
  };
  const selTr = selectedTrack !== undefined ? source.track(selectedTrack) : null;
  const edgesInView = selTr ? transitionsIn(selTr, view.start, view.end) : null;
  const btn = "rounded border border-border px-1.5 py-0.5 text-xs hover:bg-muted disabled:opacity-40";
  const full = shownSet.size >= MAX_ROWS;

  return (
    <div className="space-y-2" data-testid="wx-root" data-signals={signals.length} data-loaded={source.cachedTracks}>
      <div className="flex flex-wrap items-center gap-1 text-xs">
        <button type="button" className={btn} onClick={() => setView((v) => zoomView(v, 2, cursorFrac(v), end))} data-testid="wx-zoom-in" title="Zoom in (+)">
          +
        </button>
        <button type="button" className={btn} onClick={() => setView((v) => zoomView(v, 0.5, cursorFrac(v), end))} data-testid="wx-zoom-out" title="Zoom out (−)">
          −
        </button>
        <button type="button" className={btn} onClick={() => setView(fitView(end))} data-testid="wx-fit" title="Whole run (0)">
          Fit
        </button>
        <button type="button" className={btn} onClick={() => setView((v) => panView(v, -0.5, end))} data-testid="wx-pan-left" title="Scroll left (←)">
          ◀
        </button>
        <button type="button" className={btn} onClick={() => setView((v) => panView(v, 0.5, end))} data-testid="wx-pan-right" title="Scroll right (→)">
          ▶
        </button>
        <button type="button" className={btn} onClick={() => setTreeOpen((o) => !o)} aria-expanded={treeOpen} data-testid="wx-tree-toggle" title="Show or hide the signal list (more room for the waveform)">
          {treeOpen ? "Hide signal list" : "Signal list"}
        </button>
        <span className="mx-1 text-muted-foreground">|</span>
        <label className="flex items-center gap-1">
          From
          <input className="w-20 rounded border border-border bg-background px-1 py-0.5 font-mono" value={from} onChange={(e) => setFrom(e.target.value)} placeholder="0ns" data-testid="wx-range-from" />
        </label>
        <label className="flex items-center gap-1">
          to
          <input className="w-20 rounded border border-border bg-background px-1 py-0.5 font-mono" value={to} onChange={(e) => setTo(e.target.value)} placeholder="100ns" onKeyDown={(e) => e.key === "Enter" && applyRange()} data-testid="wx-range-to" />
        </label>
        <button type="button" className={btn} onClick={applyRange} data-testid="wx-range-apply">
          Show range
        </button>
        <button type="button" className={btn} disabled={cursor === null || marker === null} onClick={zoomToMarkers} data-testid="wx-zoom-markers" title="Zoom to the interval between cursor and marker">
          Cursor ↔ marker
        </button>
        <span className="mx-1 text-muted-foreground">|</span>
        <button type="button" className={btn} disabled={selectedTrack === undefined} onClick={() => jump(-1)} data-testid="wx-prev-edge" title="Previous change of the selected signal ([)">
          ◀ change
        </button>
        <button type="button" className={btn} disabled={selectedTrack === undefined} onClick={() => jump(1)} data-testid="wx-next-edge" title="Next change of the selected signal (])">
          change ▶
        </button>
        {edgesInView !== null && (
          <span className="text-muted-foreground" data-testid="wx-edges" data-count={edgesInView}>
            {edgesInView.toLocaleString("en")} change{edgesInView === 1 ? "" : "s"} in view
          </span>
        )}
      </div>
      {rangeError && (
        <p className="text-xs text-danger" data-testid="wx-range-error">
          {rangeError}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
        <span data-testid="wx-view">
          Showing {formatTicks(view.start, meta.tickSeconds)} – {formatTicks(Math.min(view.end, end), meta.tickSeconds)} of {formatTicks(end, meta.tickSeconds)}
        </span>
        <span data-testid="wx-cursor" data-t={cursor ?? ""}>
          Cursor: {cursor === null ? "click the plot" : formatTicks(cursor, meta.tickSeconds, 6)}
        </span>
        <span data-testid="wx-marker" data-t={marker ?? ""}>
          Marker: {marker === null ? "Shift+click" : formatTicks(marker, meta.tickSeconds, 6)}
          {marker !== null && (
            <button type="button" className="ml-1 text-muted-foreground hover:text-foreground" onClick={() => setMarker(null)} aria-label="Clear marker">
              ×
            </button>
          )}
        </span>
        {cursor !== null && marker !== null && (
          <span data-testid="wx-delta">
            Δt {formatTicks(Math.abs(cursor - marker), meta.tickSeconds, 6)}
            {cursor !== marker ? ` (${formatFrequency(Math.abs(cursor - marker) * meta.tickSeconds)})` : ""}
          </span>
        )}
        <span className="text-muted-foreground">
          {meta.signals.length.toLocaleString("en")} signals · {meta.changeCount.toLocaleString("en")} changes · timescale {meta.timescale}
        </span>
      </div>

      <div className={cn("grid gap-2", treeOpen && "2xl:grid-cols-[15rem_minmax(0,1fr)]")}>
        {/* Hierarchy */}
        <div className={cn("rounded-lg border border-border", !treeOpen && "hidden")} data-testid="wx-tree-panel">
          <div className="border-b border-border p-1.5">
            <input
              className="w-full rounded border border-border bg-background px-2 py-1 text-xs"
              placeholder="Search signals, e.g. dut q"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setTreeTop(0);
              }}
              data-testid="wx-search"
              aria-label="Search signals"
            />
            {query.trim() && (
              <div className="mt-1 flex items-center justify-between text-[11px] text-muted-foreground">
                <span data-testid="wx-search-count">
                  {searchTotal.toLocaleString("en")} match{searchTotal === 1 ? "" : "es"}
                  {searchTotal > treeRows.length ? ` (first ${treeRows.length})` : ""}
                </span>
                <button type="button" className="hover:text-foreground disabled:opacity-40" disabled={full || !treeRows.length} onClick={() => setLayout((l) => addSignals(l, treeRows.map((n) => n.signal!)))} data-testid="wx-add-matches">
                  Show all
                </button>
              </div>
            )}
          </div>
          <div className="overflow-y-auto" style={{ height: TREE_H }} onScroll={(e) => setTreeTop(e.currentTarget.scrollTop)} data-testid="wx-tree">
            <div style={{ height: treeRows.length * TREE_ROW, position: "relative" }}>
              {treeRows.slice(tFirst, tLast).map((n, k) => {
                const top = (tFirst + k) * TREE_ROW;
                if (n.kind === "scope") {
                  const open = expanded.has(n.path);
                  return (
                    <div key={`s:${n.path}`} className="absolute left-0 right-0 flex items-center gap-1 px-1 text-xs" style={{ top, height: TREE_ROW, paddingLeft: 4 + n.depth * 12 }} data-testid="wx-tree-node" data-kind="scope" data-path={n.path}>
                      <button
                        type="button"
                        className="flex min-w-0 flex-1 items-center gap-1 text-left hover:text-brand"
                        onClick={() => setExpanded((s) => {
                          const next = new Set(s);
                          if (open) next.delete(n.path);
                          else next.add(n.path);
                          return next;
                        })}
                        aria-expanded={open}
                      >
                        <span className="w-3 text-muted-foreground">{open ? "▾" : "▸"}</span>
                        <span className="truncate font-medium">{n.name}</span>
                        <span className="text-muted-foreground">({n.count})</span>
                      </button>
                      <button type="button" className="shrink-0 rounded px-1 text-[11px] text-brand hover:bg-muted disabled:opacity-40" disabled={full} onClick={() => setLayout((l) => addSignals(l, signalsUnder(tree, n.path)))} title="Show every signal in this scope" data-testid="wx-add-scope">
                        + all
                      </button>
                    </div>
                  );
                }
                const on = shownSet.has(n.signal!);
                const s = signals[n.signal!];
                return (
                  <button
                    key={`g:${n.signal}`}
                    type="button"
                    className={cn("absolute left-0 right-0 flex items-center gap-1 truncate px-1 text-left font-mono text-xs hover:bg-muted", on && "text-brand")}
                    style={{ top, height: TREE_ROW, paddingLeft: 4 + n.depth * 12 }}
                    onClick={() => setLayout((l) => (on ? removeSignal(l, n.signal!) : addSignals(l, [n.signal!])))}
                    title={`${s.path} (${s.kind}${s.width > 1 ? `, ${s.width} bits` : ""}). Click to ${on ? "hide" : "show"}.`}
                    data-testid="wx-tree-node"
                    data-kind="signal"
                    data-path={s.path}
                    data-shown={on ? "true" : "false"}
                  >
                    <span className="w-3 text-[10px]">{on ? "●" : "○"}</span>
                    <span className="truncate">{n.name}</span>
                    {s.width > 1 && <span className="text-muted-foreground">[{s.width - 1}:0]</span>}
                  </button>
                );
              })}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-1 border-t border-border p-1.5 text-[11px]">
            <input className="min-w-0 flex-1 rounded border border-border bg-background px-1 py-0.5" placeholder="Group name" value={groupName} onChange={(e) => setGroupName(e.target.value)} data-testid="wx-group-name" />
            <button
              type="button"
              className={btn}
              disabled={selected.length < 1}
              onClick={() => {
                setLayout((l) => groupSignals(l, selected, groupName || `Group ${l.filter((e) => e.k === "g").length + 1}`, `g${Date.now().toString(36)}`));
                setSelected([]);
                setGroupName("");
              }}
              title="Put the selected rows (Ctrl/⌘+click names to select several) in a group"
              data-testid="wx-group-make"
            >
              Group selected
            </button>
            <button type="button" className={btn} disabled={!layout.length} onClick={() => setLayout([])} data-testid="wx-clear">
              Clear
            </button>
            <span className="w-full text-muted-foreground" data-testid="wx-shown-count">
              {shownSet.size} of {MAX_ROWS} rows shown{full ? " (full)" : ""}
            </span>
          </div>
        </div>

        {/* Shown signals */}
        <div className="min-w-0 overflow-hidden rounded-lg border border-border bg-background">
          <div className="flex">
            <div className="w-32 shrink-0 border-r border-border sm:w-40" style={{ height: RULER_H }}>
              <div className="flex h-full items-end justify-between px-2 pb-1 text-[10px] uppercase tracking-wide text-muted-foreground">
                <span>Signal</span>
                <span>{cursor === null ? "" : "Value"}</span>
              </div>
            </div>
            <div className="min-w-0 flex-1 touch-none" onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp}>
              <canvas ref={rulerRef} className="block" aria-hidden="true" />
            </div>
          </div>
          <div className="overflow-y-auto" style={{ height: PLOT_H }} onScroll={(e) => setPlotTop(e.currentTarget.scrollTop)} data-testid="wx-rows-scroll">
            <div style={{ height: Math.max(rows.length, 1) * ROW_H, position: "relative" }}>
              <div className="absolute left-0 right-0 flex" style={{ top: pFirst * ROW_H }}>
                <ul className="w-32 shrink-0 border-r border-border sm:w-40" aria-label="Shown signals and their values at the cursor">
                  {visible.map((r) =>
                    r.k === "g" ? (
                      <li key={`g:${r.id}`} className="flex items-center gap-1 border-b border-border bg-muted/60 px-1 text-xs font-semibold" style={{ height: ROW_H }} data-testid="wx-group" data-name={r.name} data-open={r.open ? "true" : "false"}>
                        <button type="button" className="flex min-w-0 flex-1 items-center gap-1 text-left" onClick={() => setLayout((l) => toggleGroup(l, r.id))} aria-expanded={r.open} data-testid="wx-group-toggle">
                          <span className="w-3">{r.open ? "▾" : "▸"}</span>
                          <span className="truncate">{r.name}</span>
                          <span className="font-normal text-muted-foreground">({r.size})</span>
                        </button>
                        <button type="button" className="shrink-0 px-1 font-normal text-muted-foreground hover:text-foreground" onClick={() => setLayout((l) => ungroup(l, r.id))} title="Ungroup" data-testid="wx-ungroup">
                          ⤫
                        </button>
                      </li>
                    ) : (
                      <WaveRowName
                        key={`s:${r.i}`}
                        sig={signals[r.i]}
                        grouped={!!r.group}
                        selected={selected.includes(r.i)}
                        value={valueAt(signals[r.i])}
                        radix={radix[r.i] ?? "hex"}
                        onSelect={(multi) => selectRow(r.i, multi)}
                        onRadix={() => setRadix((x) => ({ ...x, [r.i]: ({ hex: "dec", dec: "bin", bin: "hex" } as const)[x[r.i] ?? "hex"] }))}
                        onRemove={() => setLayout((l) => removeSignal(l, r.i))}
                      />
                    ),
                  )}
                  {rows.length === 0 && (
                    <li className="px-2 text-xs text-muted-foreground" style={{ height: ROW_H }}>
                      Pick signals on the left.
                    </li>
                  )}
                </ul>
                <div
                  ref={plotRef}
                  className="relative min-w-0 flex-1 cursor-crosshair outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  style={{ touchAction: "pan-y" }}
                  tabIndex={0}
                  role="img"
                  aria-label={`Waveform of ${rows.length} rows from ${formatTicks(view.start, meta.tickSeconds)} to ${formatTicks(view.end, meta.tickSeconds)}. Arrow keys pan, plus and minus zoom, brackets jump between changes.`}
                  onPointerDown={onPointerDown}
                  onPointerMove={onPointerMove}
                  onPointerUp={onPointerUp}
                  onPointerCancel={onPointerUp}
                  onKeyDown={onKeyDown}
                  data-testid="wx-plot"
                  data-view-start={Math.round(view.start)}
                  data-view-end={Math.round(view.end)}
                >
                  <canvas ref={rowsRef} className="block" data-testid="wx-canvas" data-rows={visible.length} />
                </div>
              </div>
            </div>
          </div>
          {meta.truncated && (
            <p className="border-t border-border px-2 py-1 text-xs text-warning" data-testid="wx-truncated">
              {meta.droppedSignals > 0 ? `Only the first ${meta.signals.length.toLocaleString("en")} signals were loaded. ` : ""}
              The waveform ends where the simulation was stopped.
            </p>
          )}
        </div>
      </div>
    </div>
  );
}

function WaveRowName(p: { sig: WaveSignal; grouped: boolean; selected: boolean; value: string; radix: Radix; onSelect: (multi: boolean) => void; onRadix: () => void; onRemove: () => void }) {
  const { sig } = p;
  return (
    <li className={cn("group flex items-center gap-1 border-b border-border px-1 text-xs", p.selected && "bg-brand/10")} style={{ height: ROW_H, paddingLeft: p.grouped ? 16 : 4 }} data-testid="wx-row" data-path={sig.path} data-selected={p.selected ? "true" : "false"}>
      <button type="button" className="min-w-0 flex-1 truncate text-left font-mono" onClick={(e) => p.onSelect(e.ctrlKey || e.metaKey || e.shiftKey)} title={`${sig.path} (${sig.kind}). Click to select; Ctrl/⌘+click to select several.`} data-testid="wx-row-name">
        {sig.name}
        {sig.width > 1 && <span className="text-muted-foreground">[{sig.width - 1}:0]</span>}
      </button>
      {sig.width > 1 ? (
        <button type="button" className="shrink-0 rounded px-1 font-mono text-[11px] hover:bg-muted" onClick={p.onRadix} title="Number format: hex → decimal → binary" data-testid="wx-value">
          {p.value}
          {p.value && <span className="ml-0.5 text-[9px] text-muted-foreground">{({ hex: "h", dec: "d", bin: "b" } as const)[p.radix]}</span>}
        </button>
      ) : (
        <span className="shrink-0 font-mono text-[11px]" data-testid="wx-value">
          {p.value}
        </span>
      )}
      <button type="button" className="shrink-0 px-0.5 text-muted-foreground opacity-60 hover:text-foreground group-hover:opacity-100" onClick={p.onRemove} aria-label={`Hide ${sig.name}`} data-testid="wx-row-remove">
        ×
      </button>
    </li>
  );
}
