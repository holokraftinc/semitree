"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  EngineViewport,
  createEngine,
  listModels,
  useEngineApi,
  useExplorer,
  useModelDefinition,
  type Engine,
  type EngineEventHandlers,
} from "@/three";
import { cn } from "@/lib/utils/cn";
// import { InfoPanel } from "./InfoPanel"; // Phase 1 panel, superseded by the tabbed ComponentInfoPanel (kept in the repo).
import { ComponentInfoPanel } from "./ComponentInfoPanel";
import { LayersPanel } from "./LayersPanel";
import { StatePanel } from "./StatePanel";
import { Toolbar } from "./Toolbar";
import { ViewPanel } from "./ViewPanel";
import { LabButton, Panel } from "./ui";
import { useLabTheme } from "@/components/lab/useLabTheme";

type Tab = "layers" | "view" | "state" | "events";
const TABS: { id: Tab; label: string }[] = [
  { id: "layers", label: "Layers" },
  { id: "view", label: "View" },
  { id: "state", label: "State" },
  { id: "events", label: "Events" },
];

interface LogEntry {
  n: number;
  name: string;
  detail: string;
}

/**
 * Developer workbench for the 3D engine (Phase 1 sandbox). It is a host of
 * `src/three`: every control here goes through the public engine API, store
 * and events, the same way the chip explorer will.
 */
export function EngineWorkbench() {
  const [engine] = useState<Engine>(() => createEngine());
  const [modelId, setModelId] = useState<string>(
    () => listModels()[0]?.id ?? "",
  );
  const [tab, setTab] = useState<Tab>("layers");
  const [sheetOpen, setSheetOpen] = useState(false);
  const [log, setLog] = useState<LogEntry[]>([]);
  const counter = useRef(0);
  const desktop = useMediaQuery("(min-width: 768px)");

  const push = useCallback((name: string, detail: string) => {
    counter.current += 1;
    const entry = { n: counter.current, name, detail };
    setLog((l) => [entry, ...l].slice(0, 60));
  }, []);

  const handlers: EngineEventHandlers = {
    onModelLoaded: (p) =>
      push(
        "onModelLoaded",
        `${p.model.id} · ${p.source}${p.fromCache ? " (cache)" : ""} · ${Math.round(p.durationMs)} ms`,
      ),
    onModelError: (p) => push("onModelError", `${p.modelId}: ${p.error}`),
    onComponentSelected: (p) => push("onComponentSelected", p.component.id),
    onComponentDeselected: (p) => push("onComponentDeselected", p.componentId),
    onLayerVisibilityChanged: (p) =>
      push(
        "onLayerVisibilityChanged",
        `${p.layerId} visible=${p.visible} opacity=${p.opacity.toFixed(2)}`,
      ),
    onExplosionChanged: (p) => push("onExplosionChanged", p.factor.toFixed(2)),
    onCameraChanged: (p) =>
      push(
        "onCameraChanged",
        `${p.projection}${p.preset ? ` · ${p.preset}` : ""}`,
      ),
    onExplorationLevelChanged: (p) =>
      push("onExplorationLevelChanged", p.levelId),
    onVisualizationModeChanged: (p) =>
      push(
        "onVisualizationModeChanged",
        `${p.mode}${p.cutaway ? " + cutaway" : ""}`,
      ),
  };

  const labTheme = useLabTheme();
  return (
    <EngineViewport
      engine={engine}
      theme={labTheme}
      modelId={modelId}
      debug
      devTools
      className="h-[calc(100dvh-4rem)] min-h-[480px] w-full"
      {...handlers}
    >
      <div className="pointer-events-none absolute inset-0 flex flex-col p-2 sm:p-3">
        <div className="flex items-start gap-2">
          <Toolbar onModelChange={setModelId} />
        </div>

        <div className="relative mt-2 flex min-h-0 flex-1 gap-2">
          {/* Desktop side panel */}
          {desktop && (
            <>
              <aside className="pointer-events-auto flex w-80 min-h-0 flex-col">
                <SidePanel tab={tab} setTab={setTab} log={log} />
              </aside>
              <div className="flex-1" />
              <aside className="pointer-events-auto w-72 self-start">
                <SelectionCard />
              </aside>
            </>
          )}
        </div>

        <LoadingOverlay onRetry={() => engine.api.loadModel(modelId)} />

        {/* Mobile bottom sheet */}
        {!desktop && (
          <div className="pointer-events-auto">
            <MobileSelection />
            <div className="mt-2 flex justify-end">
              <LabButton
                onClick={() => setSheetOpen((o) => !o)}
                aria-expanded={sheetOpen}
                aria-controls="engine-sheet"
              >
                {sheetOpen ? "Close controls" : "Controls"}
              </LabButton>
            </div>
            {sheetOpen && (
              <div
                id="engine-sheet"
                className="mt-2 flex max-h-[55dvh] min-h-0 flex-col"
              >
                <SidePanel tab={tab} setTab={setTab} log={log} />
              </div>
            )}
          </div>
        )}

        <FidelityNote compact={!desktop} />
      </div>
    </EngineViewport>
  );
}

function SidePanel({
  tab,
  setTab,
  log,
}: {
  tab: Tab;
  setTab: (t: Tab) => void;
  log: LogEntry[];
}) {
  return (
    <div className="flex min-h-0 flex-1 flex-col rounded-lg border border-border bg-card/85 text-foreground shadow-xl backdrop-blur">
      <div
        role="tablist"
        aria-label="Engine panels"
        className="flex gap-1 border-b border-border p-1.5"
      >
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            id={`engine-tab-${t.id}`}
            aria-selected={tab === t.id}
            aria-controls={`engine-tabpanel-${t.id}`}
            onClick={() => setTab(t.id)}
            className={cn(
              "flex-1 rounded-md px-2 py-1 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              tab === t.id
                ? "bg-brand/10 text-brand"
                : "text-muted-foreground hover:bg-muted hover:text-foreground",
            )}
          >
            {t.label}
          </button>
        ))}
      </div>
      <div
        role="tabpanel"
        id={`engine-tabpanel-${tab}`}
        aria-labelledby={`engine-tab-${tab}`}
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-3"
      >
        {tab === "layers" && <LayersPanel />}
        {tab === "view" && <ViewPanel />}
        {tab === "state" && <StatePanel />}
        {tab === "events" && <EventLog log={log} />}
      </div>
    </div>
  );
}

function EventLog({ log }: { log: LogEntry[] }) {
  if (!log.length)
    return (
      <p className="text-xs text-muted-foreground">
        Engine events appear here as you explore.
      </p>
    );
  return (
    <ol className="space-y-1 font-mono text-[11px]" data-testid="event-log">
      {log.map((e) => (
        <li key={e.n} className="leading-snug">
          <span className="text-brand">{e.name}</span>{" "}
          <span className="text-muted-foreground">{e.detail}</span>
        </li>
      ))}
    </ol>
  );
}

function SelectionCard() {
  const selectedId = useExplorer((s) => s.selection.selectedId);
  const select = useEngineApi().select;
  if (!selectedId) return null;
  return (
    <Panel
      title="Selected"
      actions={
        <LabButton
          className="h-6 px-2"
          onClick={() => select(null)}
          aria-label="Close info panel"
        >
          ✕
        </LabButton>
      }
    >
      <div className="max-h-[60dvh] overflow-y-auto">
        <ComponentInfoPanel />
      </div>
    </Panel>
  );
}

function MobileSelection() {
  const selectedId = useExplorer((s) => s.selection.selectedId);
  const select = useEngineApi().select;
  if (!selectedId) return null;
  return (
    <Panel
      title="Selected"
      actions={
        <LabButton
          className="h-6 px-2"
          onClick={() => select(null)}
          aria-label="Close info panel"
        >
          ✕
        </LabButton>
      }
    >
      <div className="max-h-[30dvh] overflow-y-auto">
        <ComponentInfoPanel />
      </div>
    </Panel>
  );
}

function LoadingOverlay({ onRetry }: { onRetry: () => void }) {
  const status = useExplorer((s) => s.model.status);
  const progress = useExplorer((s) => s.model.progress) ?? 0;
  const error = useExplorer((s) => s.model.error);
  if (status !== "loading" && status !== "error") return null;
  return (
    <div className="pointer-events-none absolute inset-0 grid place-items-center">
      <div
        className="pointer-events-auto w-64 rounded-lg border border-border bg-card/90 p-4 text-center text-xs text-foreground shadow-xl"
        role={status === "error" ? "alert" : "status"}
        data-testid="model-status"
      >
        {status === "loading" ? (
          <>
            <p className="mb-2">Loading model… {Math.round(progress * 100)}%</p>
            <div className="h-1.5 overflow-hidden rounded bg-border">
              <div
                className="h-full bg-brand transition-[width]"
                style={{ width: `${Math.round(progress * 100)}%` }}
              />
            </div>
          </>
        ) : (
          <>
            <p className="mb-3 text-danger">
              The model couldn&apos;t load: {error}
            </p>
            <LabButton onClick={onRetry}>Try again</LabButton>
          </>
        )}
      </div>
    </div>
  );
}

function FidelityNote({ compact }: { compact: boolean }) {
  const def = useModelDefinition();
  if (!def) return null;
  const cls = "pointer-events-auto mt-2 max-w-3xl self-start rounded-md bg-background/70 px-2 py-1 text-[11px] leading-snug text-muted-foreground";
  if (compact) {
    return (
      <details className={cls}>
        <summary className="cursor-pointer font-medium text-warning/90">Illustrative model</summary>
        <p className="mt-1">{def.fidelityNote}</p>
      </details>
    );
  }
  return (
    <p className={cls}>
      <span className="font-medium text-warning/90">Illustrative model.</span> {def.fidelityNote}
    </p>
  );
}

/** Render only one layout (desktop side panels or mobile sheet), so panels never mount twice. */
function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(
    () => typeof window !== "undefined" && window.matchMedia(query).matches,
  );
  useEffect(() => {
    const mq = window.matchMedia(query);
    const on = () => setMatches(mq.matches);
    on();
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, [query]);
  return matches;
}
