"use client";

import { useEffect, useState, type ReactNode } from "react";
import { EngineViewport, useExplorer, type Engine } from "@/three";
import { cn } from "@/lib/utils/cn";
import { BottomToolbar, ScaleBar } from "../chip/ExplorerChrome";
import { LabNav, type LabSection } from "./LabNav";
import type { ElectronicsLabId } from "./labs";
import { useLabTheme } from "@/components/lab/useLabTheme";

export function useDesktop(query = "(min-width: 1024px)") {
  const [desktop, setDesktop] = useState(true);
  useEffect(() => {
    const mq = window.matchMedia(query);
    const on = () => setDesktop(mq.matches);
    on();
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, [query]);
  return desktop;
}

export interface PanelTab {
  id: string;
  label: string;
  content: ReactNode;
}

/**
 * Layout for the 3D labs: lab tabs on top, a left panel, the viewport (with
 * the shared view toolbar and scale bar) and a right panel. On phones the
 * panels become tabs under the viewport.
 */
export function ThreeLab({
  lab,
  engine,
  modelId,
  note,
  left,
  right,
  overlay,
  mobileTabs,
  onLoaded,
  viewportLabel,
  section,
  top,
}: {
  lab: ElectronicsLabId | (string & {});
  /** Lab group for the header (defaults to the electronics labs). */
  section?: LabSection;
  /** Optional strip under the header (e.g. a stage navigator). */
  top?: ReactNode;
  engine: Engine;
  modelId: string;
  note: string;
  left: ReactNode;
  right: ReactNode;
  /** Extra UI over the viewport (pointer-events are off around it). */
  overlay?: ReactNode;
  mobileTabs: PanelTab[];
  onLoaded?: () => void;
  viewportLabel?: string;
}) {
  const desktop = useDesktop();
  const [tab, setTab] = useState<string | null>(mobileTabs[0]?.id ?? null);
  const selectedId = useEngineSelected(engine);
  useEffect(() => {
    if (!desktop && selectedId && mobileTabs.some((t) => t.id === "info")) setTab("info");
  }, [desktop, selectedId, mobileTabs]);
  const labTheme = useLabTheme();
  return (
    <EngineViewport
      engine={engine}
      theme={labTheme}
      modelId={modelId}
      debug
      onModelLoaded={onLoaded}
      className="flex h-[calc(100dvh-4rem)] min-h-[560px] w-full flex-col"
      frame={(stage) => (
        <>
          <LabNav current={lab} note={note} section={section} />
          {top}
          <div className="relative flex min-h-0 flex-1">
            {desktop && (
              <aside className="w-[16rem] shrink-0 overflow-y-auto overscroll-contain border-r border-border bg-background/95 p-3 text-foreground" aria-label="Lab controls">
                {left}
              </aside>
            )}
            <div className="relative min-w-0 flex-1" data-testid="viewport" aria-label={viewportLabel}>
              {stage}
              <div className="pointer-events-none absolute inset-0">
                {overlay}
                <BottomToolbar />
                <ScaleBar />
              </div>
              <LoadError />
            </div>
            {desktop && (
              <aside className="w-[18rem] shrink-0 overflow-y-auto overscroll-contain border-l border-border bg-background/95 text-foreground" aria-label="Information">
                {right}
              </aside>
            )}
          </div>
          {!desktop && (
            <div className="border-t border-border bg-background text-foreground">
              <div role="tablist" aria-label="Lab panels" className="flex gap-1 p-1">
                {mobileTabs.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    role="tab"
                    aria-selected={tab === t.id}
                    onClick={() => setTab(tab === t.id ? null : t.id)}
                    className={cn("flex-1 rounded-md px-2 py-1.5 text-xs", tab === t.id ? "bg-brand/10 text-brand" : "text-muted-foreground")}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
              {tab && (
                <div role="tabpanel" className="max-h-[34dvh] overflow-y-auto overscroll-contain px-3 pb-3">
                  {mobileTabs.find((t) => t.id === tab)?.content}
                </div>
              )}
            </div>
          )}
        </>
      )}
    />
  );
}

function useEngineSelected(engine: Engine) {
  const [id, setId] = useState<string | null>(null);
  useEffect(() => engine.store.subscribe((s) => setId(s.selection.selectedId)), [engine]);
  return id;
}

function LoadError() {
  const status = useExplorer((s) => s.model.status);
  const error = useExplorer((s) => s.model.error);
  if (status !== "error") return null;
  return (
    <div className="absolute inset-0 grid place-items-center bg-background/80 p-6 text-center text-sm text-danger" role="alert">
      The model couldn&apos;t load: {error}
    </div>
  );
}
