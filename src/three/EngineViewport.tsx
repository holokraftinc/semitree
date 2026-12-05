"use client";

import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import * as THREE from "three";
import { useStore } from "zustand";
import { EngineProvider } from "./context";
import { CameraManager } from "./core/CameraManager";
import { LightingManager } from "./core/LightingManager";
import { RendererManager } from "./core/RendererManager";
import { SceneEnvironment } from "./core/SceneEnvironment";
import { DARK_ENGINE_THEME, type EngineTheme } from "./theme";
import { SceneRoot } from "./core/SceneRoot";
import { SelectionControls } from "./controls/SelectionControls";
import { TransformControls } from "./controls/TransformControls";
import { createEngine, type Engine } from "./engine";
import { bindStoreEvents, type EngineEventHandlers, type EngineEventName } from "./events/engineEvents";
import { getModel } from "./models/registry";
import type { ExplorationState } from "./state/explorationState";
import { detectWebGL } from "./utils/webgl";

export interface EngineViewportProps extends EngineEventHandlers {
  /** Model to show (registry id). */
  modelId: string;
  /** Exploration to restore once the model has loaded. */
  initialState?: ExplorationState | string;
  /** Use an engine created by the host (to drive it from outside React). */
  engine?: Engine;
  /** Show developer tools (transform gizmo for the selected component). */
  devTools?: boolean;
  /** Expose `window.__semitreeEngine` for debugging and browser tests. */
  debug?: boolean;
  /** Scene colours (backdrop, grid, lighting, labels). Defaults to the original dark theme. */
  theme?: EngineTheme;
  /** Rendered when WebGL is unavailable. */
  fallback?: ReactNode;
  className?: string;
  /** Host UI drawn over the canvas (toolbars, panels). */
  children?: ReactNode;
  /**
   * Optional host layout. Receives the 3D stage (canvas, transition veil and
   * status messages, sized to fill its parent) and returns the whole viewport
   * content, so panels can sit beside the canvas instead of over it. When set,
   * `children` is ignored.
   */
  frame?: (stage: ReactNode) => ReactNode;
}

const EVENT_NAMES: EngineEventName[] = [
  "onModelLoaded",
  "onModelError",
  "onComponentSelected",
  "onComponentDeselected",
  "onLayerVisibilityChanged",
  "onExplosionChanged",
  "onCameraChanged",
  "onExplorationLevelChanged",
  "onVisualizationModeChanged",
];

/**
 * The Semitree 3D viewport. Self-contained: needs no authentication, no
 * backend and no app code. Everything a host needs is exposed through props,
 * events, the explorer store (`useExplorer`) and the engine API (`useEngineApi`).
 */
export function EngineViewport(props: EngineViewportProps) {
  const { modelId, initialState, devTools, debug, fallback, className, children, frame } = props;
  const theme = props.theme ?? DARK_ENGINE_THEME;
  const [engine] = useState<Engine>(() => props.engine ?? createEngine());
  const container = useRef<HTMLDivElement>(null);
  const [bounds, setBounds] = useState<THREE.Box3>(() => new THREE.Box3());
  const [support, setSupport] = useState<"checking" | "ok" | "none">("checking");
  const webgl = useStore(engine.runtime, (s) => s.webgl);
  const quality = useStore(engine.runtime, (s) => s.quality);
  const pseudo = useStore(engine.runtime, (s) => s.pseudoFullscreen);
  const fade = useStore(engine.runtime, (s) => s.fade);
  const handlers = useRef<EngineEventHandlers>(props);
  handlers.current = props;

  useEffect(() => setSupport(detectWebGL() === "none" ? "none" : "ok"), []);

  // Events: store diffs + direct emits → host handlers.
  useEffect(() => {
    const unbindStore = bindStoreEvents(engine.store, engine.events, (id) => {
      const mid = engine.store.getState().model.id;
      return mid ? getModel(mid)?.components.get(id) : undefined;
    });
    const unsubs = EVENT_NAMES.map((name) =>
      engine.events.on(name, (payload) => {
        const fn = handlers.current[name] as ((p: unknown) => void) | undefined;
        fn?.(payload);
      }),
    );
    return () => {
      unbindStore();
      unsubs.forEach((u) => u());
    };
  }, [engine]);

  // Model selection (and initial state, applied once).
  const initialApplied = useRef(false);
  useEffect(() => {
    if (initialState && !initialApplied.current) {
      initialApplied.current = true;
      void engine.api.importState(initialState).then((r) => {
        if (!r.ok) {
          console.warn("[semitree/three] initial state rejected:", r.error);
          engine.api.loadModel(modelId);
        }
      });
      return;
    }
    engine.api.loadModel(modelId);
  }, [engine, modelId, initialState]);

  // Fullscreen bookkeeping.
  useEffect(() => {
    const el = container.current;
    engine.internal.container = el;
    const onChange = () => {
      const active = !!(document.fullscreenElement ?? (document as Document & { webkitFullscreenElement?: Element }).webkitFullscreenElement);
      engine.runtime.setState({
        fullscreen: active || engine.runtime.getState().pseudoFullscreen,
      });
    };
    document.addEventListener("fullscreenchange", onChange);
    document.addEventListener("webkitfullscreenchange", onChange);
    return () => {
      document.removeEventListener("fullscreenchange", onChange);
      document.removeEventListener("webkitfullscreenchange", onChange);
      if (engine.internal.container === el) engine.internal.container = null;
    };
  }, [engine]);

  // Debug handle for browser tests.
  useEffect(() => {
    if (!debug || typeof window === "undefined") return;
    const w = window as unknown as { __semitreeEngine?: Engine };
    w.__semitreeEngine = engine;
    return () => {
      if (w.__semitreeEngine === engine) delete w.__semitreeEngine;
    };
  }, [debug, engine]);

  // Free GPU resources on unmount.
  useEffect(
    () => () => {
      engine.scene.dispose();
      engine.events.clear();
    },
    [engine],
  );

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest("input, textarea, select, [contenteditable]")) return;
    const s = engine.store.getState();
    const k = e.key.toLowerCase();
    if (k === "+" || k === "=") engine.api.zoomIn();
    else if (k === "-" || k === "_") engine.api.zoomOut();
    else if (k === "f") engine.api.focusSelected();
    else if (k === "r") engine.api.resetCamera();
    else if (k === "x") s.setMode(s.visualization.mode === "xray" ? "solid" : "xray");
    else if (k === "e") s.setExplosion(s.animation.explosion > 0.5 ? 0 : 1);
    else if (k === "l") s.setLabels(!s.visualization.labels);
    else if (k === "escape") s.select(null);
    else return;
    e.preventDefault();
  };

  const unavailable = support === "none" || webgl === "unavailable";
  // The store's model wins once loaded: hosts may switch models through the API (e.g. transitions).
  const currentId = useStore(engine.store, (s) => s.model.id) ?? modelId;
  const def = getModel(currentId)?.definition ?? getModel(modelId)?.definition;

  const stage = (
    <>
      {unavailable ? (
        <div className="semitree-fallback" role="alert">
          {fallback ?? (
            <p>
              This 3D view needs WebGL, which isn&apos;t available in this browser or was switched off. Try another browser or device, or turn on
              hardware acceleration.
            </p>
          )}
        </div>
      ) : support === "ok" && def ? (
        <RendererManager engine={engine}>
          <SceneEnvironment bounds={bounds} grid={def.grid} theme={theme} />
          <LightingManager bounds={bounds} quality={quality} mode={theme.mode} />
          <CameraManager engine={engine} bounds={bounds} />
          <SceneRoot engine={engine} onBounds={setBounds} />
          <SelectionControls engine={engine} />
          {devTools && <TransformControls engine={engine} />}
        </RendererManager>
      ) : null}
      {/* Scale-transition veil: hides the instant of the model swap. */}
      <div
        aria-hidden
        style={{
          position: "absolute",
          inset: 0,
          pointerEvents: "none",
          background: theme.background,
          opacity: fade ? 1 : 0,
          transition: "opacity 300ms ease",
        }}
      />
      {webgl === "lost" && (
        <div className="semitree-fallback" role="status">
          <p>The graphics context was lost. Restoring…</p>
        </div>
      )}
    </>
  );

  return (
    <EngineProvider value={engine}>
      <style>{ENGINE_CSS}</style>
      <div
        ref={container}
        className={className}
        data-semitree-engine=""
        data-semitree-theme={theme.mode}
        data-fullscreen={pseudo ? "pseudo" : undefined}
        tabIndex={0}
        onKeyDown={onKeyDown}
        aria-label={def ? `${def.name} 3D viewport. Drag to rotate, scroll or pinch to zoom, click a part to select it.` : "3D viewport"}
        role="application"
        style={{
          position: pseudo ? "fixed" : "relative",
          inset: pseudo ? 0 : undefined,
          zIndex: pseudo ? 60 : undefined,
          background: theme.background,
          overflow: "hidden",
          outline: "none",
        }}
      >
        {frame ? (
          frame(<div style={{ position: "absolute", inset: 0 }}>{stage}</div>)
        ) : (
          <>
            {stage}
            {children}
          </>
        )}
      </div>
    </EngineProvider>
  );
}

const ENGINE_CSS = `
[data-semitree-engine] canvas { display: block; }
.semitree-label {
  font: 500 clamp(10px, 0.95vw, 12.5px)/1.25 ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
  color: #e2e8f0; background: rgba(15, 23, 42, 0.86); border: 1px solid rgba(148, 163, 184, 0.35);
  padding: 3px 7px; border-radius: 6px; white-space: nowrap; transform: translate(-50%, calc(-100% - 6px));
  box-shadow: 0 2px 10px rgba(0,0,0,0.35); user-select: none; letter-spacing: 0.01em;
}
.semitree-label--selected { border-color: #14b8a6; color: #ccfbf1; background: rgba(13, 61, 58, 0.92); }
.semitree-label--hovered { border-color: #93c5fd; }
.semitree-label--hint { border-color: #2dd4bf; border-style: dashed; color: #ccfbf1; }
.semitree-label--connection { color: #99f6e4; border-style: dashed; transform: translate(-50%, -50%); }
.semitree-label--measure { color: #fde68a; border-color: rgba(251, 191, 36, 0.6); font-family: ui-monospace, "SF Mono", Menlo, Consolas, monospace; transform: none; }
[data-semitree-theme="light"] .semitree-label { color: #0f172a; background: rgba(255, 255, 255, 0.92); border-color: rgba(100, 116, 139, 0.35); box-shadow: 0 1px 3px rgba(15, 23, 42, 0.12); }
[data-semitree-theme="light"] .semitree-label--selected { border-color: #0f766e; color: #0f766e; background: rgba(240, 253, 250, 0.96); }
[data-semitree-theme="light"] .semitree-label--hovered { border-color: #1d4ed8; }
[data-semitree-theme="light"] .semitree-label--hint { border-color: #0f766e; color: #0f766e; }
[data-semitree-theme="light"] .semitree-label--connection { color: #0f766e; }
[data-semitree-theme="light"] .semitree-label--measure { color: #92400e; border-color: rgba(180, 83, 9, 0.5); }
[data-semitree-theme="light"] .semitree-fallback { color: #334155; }
.semitree-fallback { position: absolute; inset: 0; display: grid; place-items: center; padding: 24px; color: #cbd5e1; text-align: center; font: 14px/1.5 ui-sans-serif, system-ui, sans-serif; }
`;
