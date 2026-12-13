"use client";

/**
 * Toolbar for the waveform viewer: zoom, fit, pan, cursor and marker readout (time measurement), and the signal
 * search / picker. Holds no waveform data itself; the viewer passes in what it shows.
 */
import { useMemo, useState } from "react";
import { Button } from "@/components/ui/Button";
import { cn } from "@/lib/utils/cn";
import type { WaveSignal } from "./simulation-types";
import { formatFrequency, formatTicks } from "./waveform-math";

export interface WaveformControlsProps {
  signals: WaveSignal[];
  shown: number[];
  onToggleSignal(index: number): void;
  onShowOnly(indices: number[]): void;
  maxShown: number;
  tickSeconds: number;
  cursor: number | null;
  marker: number | null;
  onZoomIn(): void;
  onZoomOut(): void;
  onFit(): void;
  onPan(frac: number): void;
  onSetMarker(): void;
  onClearMarker(): void;
  /** On touch screens a tap sets the cursor, or the marker while this is on. */
  tapSetsMarker: boolean;
  onTapSetsMarker(v: boolean): void;
}

export function WaveformControls(p: WaveformControlsProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const shownSet = useMemo(() => new Set(p.shown), [p.shown]);
  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = q ? p.signals.filter((s) => s.path.toLowerCase().includes(q)) : p.signals;
    return list.slice(0, 300);
  }, [p.signals, query]);
  const delta = p.cursor !== null && p.marker !== null ? Math.abs(p.cursor - p.marker) : null;
  const full = p.shown.length >= p.maxShown;

  return (
    <div className="border-b border-border" data-testid="wave-controls">
      <div className="flex flex-wrap items-center gap-1.5 px-2 py-1.5">
        <Button size="sm" variant="outline" onClick={p.onZoomIn} aria-label="Zoom in" title="Zoom in (+)" data-testid="wave-zoom-in">
          +
        </Button>
        <Button size="sm" variant="outline" onClick={p.onZoomOut} aria-label="Zoom out" title="Zoom out (−)" data-testid="wave-zoom-out">
          −
        </Button>
        <Button size="sm" variant="outline" onClick={p.onFit} title="Show the whole run (0)" data-testid="wave-fit">
          Fit
        </Button>
        <Button size="sm" variant="ghost" onClick={() => p.onPan(-0.5)} aria-label="Pan left" title="Pan left (←)" data-testid="wave-pan-left">
          ◀
        </Button>
        <Button size="sm" variant="ghost" onClick={() => p.onPan(0.5)} aria-label="Pan right" title="Pan right (→)" data-testid="wave-pan-right">
          ▶
        </Button>
        <Button size="sm" variant={open ? "secondary" : "outline"} onClick={() => setOpen((v) => !v)} aria-expanded={open} data-testid="wave-signals-toggle">
          Signals ({p.shown.length}/{p.signals.length})
        </Button>
        <span className="ml-auto flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground" aria-live="polite" data-testid="wave-readout">
          <span>
            Cursor: <span className="font-mono text-foreground" data-testid="wave-cursor-time">{p.cursor === null ? "tap the waveform" : formatTicks(p.cursor, p.tickSeconds, 6)}</span>
          </span>
          {p.marker !== null && (
            <span>
              Marker: <span className="font-mono text-foreground">{formatTicks(p.marker, p.tickSeconds, 6)}</span>
            </span>
          )}
          {delta !== null && (
            <span data-testid="wave-delta">
              Δt: <span className="font-mono font-semibold text-foreground">{formatTicks(delta, p.tickSeconds, 6)}</span>
              {delta > 0 && <span className="ml-1">({formatFrequency(delta * p.tickSeconds)})</span>}
            </span>
          )}
        </span>
      </div>
      <div className="flex flex-wrap items-center gap-1.5 px-2 pb-1.5 text-xs">
        <Button size="sm" variant="ghost" onClick={p.onSetMarker} disabled={p.cursor === null} data-testid="wave-set-marker" title="Put the marker at the cursor, then move the cursor to measure">
          Marker at cursor
        </Button>
        {p.marker !== null && (
          <Button size="sm" variant="ghost" onClick={p.onClearMarker} data-testid="wave-clear-marker">
            Clear marker
          </Button>
        )}
        <label className="flex items-center gap-1 text-muted-foreground">
          <input type="checkbox" checked={p.tapSetsMarker} onChange={(e) => p.onTapSetsMarker(e.target.checked)} data-testid="wave-tap-marker" />
          Tap sets marker
        </label>
        <span className="hidden text-muted-foreground lg:inline">· Click: cursor · Shift+click: marker · Drag: pan · Ctrl/⌘+scroll or pinch: zoom</span>
        <span className="text-muted-foreground lg:hidden">· Drag to pan · pinch to zoom</span>
      </div>
      {open && (
        <div className="border-t border-border px-2 py-2" data-testid="wave-signal-picker">
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search signals, e.g. count or dut."
              aria-label="Search signals"
              className="h-8 min-w-0 flex-1 rounded-md border border-border bg-background px-2 text-sm"
              data-testid="wave-search"
            />
            <Button size="sm" variant="outline" onClick={() => p.onShowOnly(matches.slice(0, p.maxShown).map((s) => s.index))} disabled={!matches.length} data-testid="wave-show-matches">
              Show {query.trim() ? "matches" : "first"} ({Math.min(matches.length, p.maxShown)})
            </Button>
          </div>
          <ul className="mt-2 max-h-48 overflow-y-auto text-sm" data-testid="wave-search-results">
            {matches.length === 0 && <li className="py-1 text-muted-foreground">No signal matches “{query}”.</li>}
            {matches.map((s) => {
              const on = shownSet.has(s.index);
              return (
                <li key={s.index}>
                  <label className={cn("flex items-center gap-2 rounded px-1 py-0.5 hover:bg-muted/60", !on && full && "opacity-50")}>
                    <input type="checkbox" checked={on} disabled={!on && full} onChange={() => p.onToggleSignal(s.index)} data-testid="wave-search-item" data-path={s.path} />
                    <span className="font-mono text-xs">
                      {s.scope && <span className="text-muted-foreground">{s.scope}.</span>}
                      {s.name}
                      {s.width > 1 && <span className="text-muted-foreground">{s.range || `[${s.width - 1}:0]`}</span>}
                    </span>
                    <span className="ml-auto text-[11px] text-muted-foreground">{s.kind}</span>
                  </label>
                </li>
              );
            })}
          </ul>
          {full && <p className="mt-1 text-xs text-muted-foreground">At most {p.maxShown} signals at once. Untick one to add another.</p>}
        </div>
      )}
    </div>
  );
}
