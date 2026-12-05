"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { formatLength, useEngine, useEngineApi, useEngineRuntime, useExplorer, useModelDefinition } from "@/three";
import { cn } from "@/lib/utils/cn";
import { LabButton } from "../engine/ui";
import { useChipExplorer } from "./explorerContext";
import { FIDELITY_TEXT } from "./Inspector";
import { JOURNEY, journeyLevel } from "./journey";
import { niceLength } from "./scale";

/** Top navigation: branding, current model and level, guide, save and share. */
export function TopBar({
  onSave,
  onShare,
  onNotes,
  notesOpen = false,
  saveTitle = "Save this view in this browser",
}: {
  onSave: () => void;
  onShare: () => void;
  /** Shown only when accounts are on. */
  onNotes?: () => void;
  notesOpen?: boolean;
  saveTitle?: string;
}) {
  const def = useModelDefinition();
  const { journey, guideOpen, setGuideOpen } = useChipExplorer();
  const level = journeyLevel(journey);
  const status = useExplorer((s) => s.model.status);
  return (
    <header className="flex min-h-12 flex-wrap items-center gap-x-3 gap-y-1 border-b border-border bg-background px-3 py-1.5 text-foreground">
      {/* R1 (2026-12-05): the site header already shows the Semitree wordmark, so the lab no longer draws a second one.
      <Link href="/lab/" className="flex items-baseline gap-1.5 font-semibold tracking-tight">
        <span>
          Semi<span className="text-brand">tree</span>
        </span>
        <span className="hidden text-[11px] font-medium uppercase tracking-wider text-muted-foreground sm:inline">Lab</span>
      </Link> */}
      <Link
        href="/lab/"
        className="rounded-sm text-[11px] font-semibold uppercase tracking-[0.18em] text-brand hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        3D Labs
      </Link>
      <span className="hidden h-5 w-px bg-border sm:block" aria-hidden />
      <div className="min-w-0 flex-1 text-xs leading-tight">
        <p className="truncate text-muted-foreground">
          Chip depth explorer · <span className="text-foreground" data-testid="current-model">{def?.name ?? "Loading…"}</span>
        </p>
        <p className="truncate font-medium text-brand" data-testid="current-level">
          Level {level.n} of 6 · {level.title}
          {status === "loading" && <span className="ml-2 text-muted-foreground">loading…</span>}
        </p>
      </div>
      <div className="flex items-center gap-1.5">
        <LabButton active={guideOpen} onClick={() => setGuideOpen(!guideOpen)} data-guide="guide-button">
          <span className="sm:hidden">Tour</span>
          <span className="hidden sm:inline">Guided tour</span>
        </LabButton>
        {onNotes && (
          <LabButton active={notesOpen} onClick={onNotes} title="Your notes on this chip" aria-expanded={notesOpen} data-testid="notes-button">
            Notes
          </LabButton>
        )}
        <LabButton onClick={onSave} title={saveTitle} data-testid="save-button">
          Save
        </LabButton>
        <LabButton onClick={onShare} title="Copy a link to this view">
          Share
        </LabButton>
      </div>
    </header>
  );
}

/** Breadcrumbs, previous / next and the scale bar, drawn over the viewport. */
export function ViewportOverlay() {
  const { journey, goTo, busy } = useChipExplorer();
  return (
    <>
      <nav aria-label="Exploration depth" className="pointer-events-auto absolute left-2 top-2 right-2 flex flex-wrap items-center gap-1 sm:right-auto">
        <ol className="flex flex-wrap items-center gap-1 rounded-lg border border-border bg-card/85 px-2 py-1 text-[11px] shadow-lg backdrop-blur">
          {JOURNEY.map((l, i) => (
            <li key={l.id} className="flex items-center gap-1">
              {i > 0 && <span aria-hidden className="text-muted-foreground/80">›</span>}
              <button
                type="button"
                onClick={() => goTo(l.n)}
                disabled={busy}
                aria-current={l.n === journey ? "location" : undefined}
                className={cn("rounded px-1 py-0.5", l.n === journey ? "bg-brand/10 font-semibold text-brand" : l.n < journey ? "text-foreground/85 hover:text-foreground" : "text-muted-foreground hover:text-foreground/85")}
              >
                {l.crumb}
              </button>
            </li>
          ))}
        </ol>
      </nav>
      <div className="pointer-events-auto absolute right-2 top-12 flex gap-1.5 sm:top-2">
        <LabButton onClick={() => goTo(journey - 1)} disabled={busy || journey <= 1} aria-label="Previous level (larger scale)" data-guide="prev-level">
          ← Out
        </LabButton>
        <LabButton onClick={() => goTo(journey + 1)} disabled={busy || journey >= 6} aria-label="Next level (smaller scale)" data-guide="next-level" className="border-brand/60">
          In →
        </LabButton>
      </div>
      <ScaleBar />
    </>
  );
}

export function ScaleBar() {
  const api = useEngineApi();
  const def = useModelDefinition();
  const [bar, setBar] = useState<{ px: number; label: string } | null>(null);
  useEffect(() => {
    const tick = () => {
      const mpp = api.metersPerPixel();
      if (!mpp) return setBar(null);
      const len = niceLength(mpp * 120);
      setBar({ px: len / mpp, label: formatLength(len) });
    };
    tick();
    const t = setInterval(tick, 250);
    return () => clearInterval(t);
  }, [api]);
  if (!def) return null;
  const fid = FIDELITY_TEXT[def.fidelity];
  return (
    <div className="pointer-events-none absolute bottom-16 left-2 rounded-md bg-background/75 px-2 py-1 text-[11px] text-foreground/85 sm:bottom-14" data-testid="scale-bar">
      {bar && (
        <div className="flex items-center gap-2">
          <div className="h-2 border-x border-b border-foreground/70" style={{ width: Math.max(8, Math.round(bar.px)) }} aria-hidden />
          <span className="font-mono" data-testid="scale-label">{bar.label}</span>
        </div>
      )}
      <p className="mt-0.5 text-[10px] text-warning/80">{fid.label} · approximate</p>
    </div>
  );
}

/** Bottom toolbar: rotate, reset, explode, X-ray, cutaway, labels, flow, fullscreen. */
export function BottomToolbar() {
  const api = useEngineApi();
  const engine = useEngine();
  const def = useModelDefinition();
  const explosion = useExplorer((s) => s.animation.explosion);
  const mode = useExplorer((s) => s.visualization.mode);
  const cut = useExplorer((s) => s.visualization.cutaway);
  const labels = useExplorer((s) => s.visualization.labels);
  const flow = useExplorer((s) => s.animation.electronFlow);
  const autoRotate = useEngineRuntime((s) => s.autoRotate);
  const fullscreen = useEngineRuntime((s) => s.fullscreen);
  const [panel, setPanel] = useState<"explode" | "cut" | null>(null);
  const a = engine.store.getState();
  const hasFlow = !!def?.effects?.length;

  return (
    <div className="pointer-events-auto absolute inset-x-2 bottom-2 flex flex-col items-center gap-1.5">
      {panel === "explode" && (
        <div className="flex w-full max-w-sm items-center gap-2 rounded-lg border border-border bg-card/90 px-3 py-2 text-xs text-foreground/85 shadow-xl">
          <label htmlFor="explode-amount" className="shrink-0">Separation</label>
          <input id="explode-amount" type="range" min={0} max={1} step={0.01} value={explosion} onChange={(e) => a.setExplosion(Number(e.target.value))} className="flex-1 accent-brand" />
          <span className="w-9 text-right font-mono">{Math.round(explosion * 100)}%</span>
        </div>
      )}
      {panel === "cut" && cut.enabled && (
        <div className="flex w-full max-w-md flex-wrap items-center gap-2 rounded-lg border border-border bg-card/90 px-3 py-2 text-xs text-foreground/85 shadow-xl">
          <span>Cut along</span>
          {(["x", "y", "z"] as const).map((ax) => (
            <LabButton key={ax} className="h-6 px-2" active={cut.axis === ax} onClick={() => a.setCutaway({ axis: ax })}>
              {ax.toUpperCase()}
            </LabButton>
          ))}
          <input aria-label="Cut position" type="range" min={0.02} max={0.98} step={0.01} value={cut.offset} onChange={(e) => a.setCutaway({ offset: Number(e.target.value) })} className="min-w-24 flex-1 accent-warning" />
          <LabButton className="h-6 px-2" active={cut.flip} onClick={() => a.setCutaway({ flip: !cut.flip })}>
            Flip
          </LabButton>
        </div>
      )}
      <div role="toolbar" aria-label="View tools" className="flex max-w-full items-center gap-1 overflow-x-auto rounded-lg border border-border bg-card/90 p-1 shadow-xl [&>*]:shrink-0">
        <LabButton active={autoRotate} onClick={() => api.setAutoRotate(!autoRotate)} title="Slowly rotate the view">
          Rotate
        </LabButton>
        <LabButton onClick={() => api.resetCamera()} title="Reset camera (R)">
          Reset
        </LabButton>
        <LabButton
          data-guide="explode"
          active={explosion > 0.02}
          onClick={() => {
            a.setExplosion(explosion > 0.5 ? 0 : 1);
            setPanel("explode");
          }}
          onContextMenu={(e) => {
            e.preventDefault();
            setPanel(panel === "explode" ? null : "explode");
          }}
          title="Separate the layers (E)"
        >
          Explode
        </LabButton>
        <LabButton active={mode === "xray"} onClick={() => a.setMode(mode === "xray" ? "solid" : "xray")} title="See through the parts (X)">
          X-ray
        </LabButton>
        {def?.supportsCutaway && (
          <LabButton
            active={cut.enabled}
            onClick={() => {
              a.setCutaway({ enabled: !cut.enabled });
              setPanel(!cut.enabled ? "cut" : null);
            }}
            title="Cross-section"
          >
            Cutaway
          </LabButton>
        )}
        <LabButton active={labels} onClick={() => a.setLabels(!labels)} title="Labels (L)">
          Labels
        </LabButton>
        {hasFlow && (
          <LabButton active={flow} onClick={() => a.setElectronFlow(!flow)} title="Conceptual heat, signal or electron animation">
            Flow
          </LabButton>
        )}
        <LabButton active={fullscreen} onClick={() => api.toggleFullscreen()} aria-label="Toggle fullscreen">
          {fullscreen ? "Exit full" : "Fullscreen"}
        </LabButton>
        {panel && (
          <LabButton className="px-2" aria-label="Close tool options" onClick={() => setPanel(null)}>
            ▾
          </LabButton>
        )}
      </div>
    </div>
  );
}
