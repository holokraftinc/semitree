import * as THREE from "three";
import { createStore, type StoreApi } from "zustand/vanilla";
import { SceneManager } from "./core/SceneManager";
import { sharedModelManager, type ModelManager } from "./core/ModelManager";
import { EngineEvents } from "./events/engineEvents";
import { getModel } from "./models/registry";
import { createExplorerStore, snapshot, type ExplorerStore } from "./state/explorerStore";
import {
  explorationToData,
  exportExploration,
  parseExploration,
  type ExplorationState,
} from "./state/explorationState";
import { AnimatedValue } from "./systems/AnimationSystem";
import { LayerExplosionAnimator } from "./systems/ExplosionSystem";
import type { EffectParams, ModelDefinition, ModelParams, Projection, Vec3 } from "./types";
import { detectInitialQuality, type QualityTier } from "./utils/webgl";

/**
 * An engine instance: everything one viewport needs, created outside React so
 * hosts can drive it imperatively (`engine.api`) and tests can use it headless.
 */

export interface CameraPose {
  position: Vec3;
  target: Vec3;
  zoom?: number;
}

/** Implemented by CameraManager once the canvas is mounted. */
export interface CameraCommands {
  setPose(pose: CameraPose, animate: boolean): void;
  focusBox(box: THREE.Box3, animate: boolean): void;
  reset(animate: boolean): void;
  applyPreset(id: string, animate: boolean): boolean;
  zoomBy(factor: number): void;
  getPose(): CameraPose;
  project(point: THREE.Vector3): { x: number; y: number; visible: boolean };
  /** Temporarily disable user camera input (e.g. while dragging a transform gizmo). */
  setEnabled(enabled: boolean): void;
  /** Jump to `scale` × the preset's distance, then glide to the preset (scale transitions). */
  enter(presetId: string | null, scale: number): void;
  /** Model units per CSS pixel at the target (for scale bars). */
  unitsPerPixel(): number;
}

export interface RuntimeState {
  webgl: "unknown" | "ok" | "unavailable" | "lost";
  contextLosses: number;
  quality: QualityTier;
  dpr: number;
  fullscreen: boolean;
  /** Pseudo-fullscreen (CSS) when the Fullscreen API is unavailable (e.g. iOS Safari). */
  pseudoFullscreen: boolean;
  lastLoadMs: number | null;
  importWarnings: string[];
  /** Slow automatic orbit; any camera input switches it off. */
  autoRotate: boolean;
  /** Viewport fade used to hide a model swap during scale transitions. */
  fade: boolean;
  /** A scale transition is running (host UI can disable navigation). */
  transitioning: boolean;
  /** Live effect adjustments by effect id (see `api.setEffectParams`). */
  effectParams: Record<string, EffectParams>;
  /** Build parameters of parametric models, by model id (see `api.setModelParams`). */
  modelParams: Record<string, ModelParams>;
}

export interface TransitionOptions {
  /** Exploration level to open in the target model. */
  levelId?: string;
  /** Component of the current model to fly into before the swap. */
  focusId?: string;
  /** "in" = going to a smaller scale, "out" = to a larger one. */
  direction?: "in" | "out";
  /** Override the start distance multiple for the glide (1 = start at the preset). */
  enterScale?: number;
}

export type ImportOutcome = { ok: true; warnings: string[] } | { ok: false; error: string };

export interface EngineApi {
  loadModel(id: string): void;
  setLevel(levelId: string): void;
  select(id: string | null): void;
  focusSelected(): void;
  focusComponent(id: string): void;
  frameAll(): void;
  resetCamera(): void;
  applyPreset(id: string): void;
  zoomIn(): void;
  zoomOut(): void;
  setProjection(p: Projection): void;
  toggleFullscreen(): void;
  explodeFully(): void;
  /** Assemble the model: global explosion 0 and every separated layer put back. */
  collapse(): void;
  /** Separate one layer on its own (0 or null puts it back). Default factor 1. */
  explodeLayer(layerId: string, factor?: number | null): void;
  /** Record the lesson and step this view belongs to (saved in exports). */
  setLesson(lessonId: string | null, step?: number | null): void;
  exportState(): ExplorationState;
  exportJSON(): string;
  importState(input: unknown): Promise<ImportOutcome>;
  /** Screen position (CSS px, relative to the canvas) of a component's centre. */
  projectComponent(id: string): { x: number; y: number; visible: boolean } | null;
  rendererInfo(): { geometries: number; textures: number; programs: number; calls: number; triangles: number } | null;
  setAutoRotate(on: boolean): void;
  /** Adjust a model effect live (null restores the authored values). */
  setEffectParams(effectId: string, params: EffectParams | null): void;
  /**
   * Rebuild a parametric model with new parameters (merged over the current
   * ones; null restores its defaults). The current model is rebuilt in place:
   * camera, level, selection, layers and explosion are kept.
   */
  setModelParams(params: ModelParams | null, modelId?: string): void;
  /** Effective build parameters of a model (defaults plus host overrides). */
  modelParams(modelId?: string): ModelParams;
  /** Metres per CSS pixel at the camera target, or null before the canvas is ready. */
  metersPerPixel(): number | null;
  /**
   * Visually continuous move to another model or level: fly into a component,
   * fade, swap the model, then glide in from the matching scale. Resolves when done.
   */
  transitionTo(modelId: string, opts?: TransitionOptions): Promise<void>;
  /**
   * A picture of the current view (for thumbnails), as a data URL, cropped to
   * `aspect` and scaled to `width` CSS px. Null before the canvas is ready.
   */
  captureImage(opts?: { width?: number; aspect?: number; type?: "image/webp" | "image/png" | "image/jpeg"; quality?: number }): string | null;
}

export interface Engine {
  store: ExplorerStore;
  runtime: StoreApi<RuntimeState>;
  events: EngineEvents;
  scene: SceneManager;
  models: ModelManager;
  api: EngineApi;
  /** Mutable wiring set by mounted components. */
  internal: {
    camera: CameraCommands | null;
    container: HTMLElement | null;
    gl: THREE.WebGLRenderer | null;
    invalidate: () => void;
    explosion: AnimatedValue;
    /** Per-layer separation, animated next to `explosion`. */
    layerExplosion: LayerExplosionAnimator;
    pendingImport: ExplorationState | null;
    pendingImportResolve: ((o: ImportOutcome) => void) | null;
    applyImport: (state: ExplorationState) => ImportOutcome;
    /** Render one frame right now (set by the renderer). */
    renderNow: (() => void) | null;
  };
}

export function createEngine(opts: { models?: ModelManager } = {}): Engine {
  const store = createExplorerStore();
  const runtime = createStore<RuntimeState>()(() => ({
    webgl: "unknown",
    contextLosses: 0,
    quality: detectInitialQuality(),
    dpr: 1,
    fullscreen: false,
    pseudoFullscreen: false,
    lastLoadMs: null,
    importWarnings: [],
    autoRotate: false,
    effectParams: {},
    modelParams: {},
    fade: false,
    transitioning: false,
  }));
  const events = new EngineEvents();
  const scene = new SceneManager();
  const internal: Engine["internal"] = {
    camera: null,
    container: null,
    gl: null,
    invalidate: () => {},
    explosion: new AnimatedValue(0, 0.9),
    layerExplosion: new LayerExplosionAnimator(0.9),
    pendingImport: null,
    pendingImportResolve: null,
    applyImport: () => ({ ok: false, error: "Engine not ready." }),
    renderNow: null,
  };

  const def = () => {
    const id = store.getState().model.id;
    return id ? getModel(id)?.definition : undefined;
  };

  const focusComponent = (id: string) => {
    const box = scene.componentBounds(id);
    if (box && !box.isEmpty()) internal.camera?.focusBox(box, true);
  };

  const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
  const waitForLoad = (id: string) =>
    new Promise<boolean>((resolve) => {
      const check = () => {
        const m = store.getState().model;
        if (m.id === id && m.status === "loaded" && scene.loaded && scene.definition?.id === id) return resolve(true), true;
        if (m.id === id && m.status === "error") return resolve(false), true;
        return false;
      };
      if (check()) return;
      const unsub = store.subscribe(() => {
        // The scene attaches just before status turns "loaded"; check on the next tick as well.
        if (check()) unsub();
        else setTimeout(() => check() && unsub(), 0);
      });
    });

  const api: EngineApi = {
    loadModel(id) {
      const entry = getModel(id);
      if (!entry) {
        store.getState().setModelError(`Unknown model "${id}".`);
        return;
      }
      if (store.getState().model.id === id && store.getState().model.status !== "error") return;
      internal.explosion.set(entry.definition.levels[0]?.explosion ?? 0, true);
      internal.layerExplosion.set({}, true);
      store.getState().beginModel(entry.definition);
    },
    setLevel(levelId) {
      const d = def();
      if (!d) return;
      const level = d.levels.find((l) => l.id === levelId);
      if (!level) return;
      store.getState().setLevel(d, levelId);
      if (level.cameraPreset) internal.camera?.applyPreset(level.cameraPreset, true);
    },
    select(id) {
      store.getState().select(id);
    },
    focusSelected() {
      const id = store.getState().selection.selectedId;
      if (id) focusComponent(id);
    },
    focusComponent,
    frameAll() {
      internal.camera?.focusBox(scene.visibleBounds(), true);
    },
    resetCamera() {
      internal.camera?.reset(true);
    },
    applyPreset(id) {
      internal.camera?.applyPreset(id, true);
    },
    zoomIn() {
      internal.camera?.zoomBy(1.25);
    },
    zoomOut() {
      internal.camera?.zoomBy(1 / 1.25);
    },
    setProjection(p) {
      store.getState().setProjection(p);
    },
    toggleFullscreen() {
      const el = internal.container;
      if (!el) return;
      const doc = document as Document & { webkitFullscreenElement?: Element; webkitExitFullscreen?: () => void };
      const elx = el as HTMLElement & { webkitRequestFullscreen?: () => void };
      const active = doc.fullscreenElement ?? doc.webkitFullscreenElement;
      if (runtime.getState().pseudoFullscreen) {
        runtime.setState({ pseudoFullscreen: false, fullscreen: false });
        return;
      }
      if (active) {
        (doc.exitFullscreen?.bind(doc) ?? doc.webkitExitFullscreen?.bind(doc))?.();
        return;
      }
      const request = el.requestFullscreen?.bind(el) ?? elx.webkitRequestFullscreen?.bind(el);
      if (request) {
        Promise.resolve(request()).catch(() => runtime.setState({ pseudoFullscreen: true, fullscreen: true }));
      } else {
        runtime.setState({ pseudoFullscreen: true, fullscreen: true });
      }
    },
    explodeFully() {
      store.getState().setExplosion(1);
    },
    collapse() {
      store.getState().resetExplosion();
    },
    explodeLayer(layerId, factor = 1) {
      store.getState().setLayerExplosion(layerId, factor);
    },
    setLesson(lessonId, step = null) {
      store.getState().setLesson(lessonId, step);
    },
    exportState() {
      const s = store.getState();
      const pose = internal.camera?.getPose();
      const data = snapshot(s);
      if (pose) data.camera = { ...data.camera, position: pose.position, target: pose.target, zoom: pose.zoom ?? data.camera.zoom };
      return exportExploration(data);
    },
    exportJSON() {
      return JSON.stringify(api.exportState(), null, 2);
    },
    importState(input) {
      const parsed = parseExploration(input);
      if (!parsed.ok) return Promise.resolve({ ok: false, error: parsed.error });
      const entry = getModel(parsed.state.model.id);
      if (!entry) return Promise.resolve({ ok: false, error: `Unknown model "${parsed.state.model.id}".` });
      // Parse warnings (for example a v1 → v2 upgrade) are reported with the import's own.
      const withParse = (o: ImportOutcome): ImportOutcome => {
        if (!o.ok || parsed.warnings.length === 0) return o;
        const warnings = [...parsed.warnings, ...o.warnings];
        runtime.setState({ importWarnings: warnings });
        return { ok: true, warnings };
      };
      const current = store.getState().model;
      if (current.id === entry.definition.id && current.status === "loaded" && scene.loaded) {
        return Promise.resolve(withParse(applyImport(parsed.state)));
      }
      // Load the model first; SceneRoot applies the pending import once it is attached.
      internal.pendingImportResolve?.({ ok: false, error: "Superseded by another import." });
      internal.pendingImport = parsed.state;
      return new Promise<ImportOutcome>((resolve) => {
        internal.pendingImportResolve = (o) => resolve(withParse(o));
        internal.explosion.set(parsed.state.animation.explosion, true);
        internal.layerExplosion.set(parsed.state.animation.layerExplosion, true);
        store.getState().beginModel(entry.definition);
      });
    },
    projectComponent(id) {
      const box = scene.componentBounds(id);
      if (!box || box.isEmpty() || !internal.camera) return null;
      return internal.camera.project(box.getCenter(new THREE.Vector3()));
    },
    setAutoRotate(on) {
      runtime.setState({ autoRotate: on });
      internal.invalidate();
    },
    setEffectParams(effectId, params) {
      const next = { ...runtime.getState().effectParams };
      if (params) next[effectId] = { ...next[effectId], ...params };
      else delete next[effectId];
      runtime.setState({ effectParams: next });
      internal.invalidate();
    },
    setModelParams(params, modelId) {
      const id = modelId ?? store.getState().model.id;
      if (!id) return;
      const next = { ...runtime.getState().modelParams };
      if (params) next[id] = { ...next[id], ...params };
      else delete next[id];
      runtime.setState({ modelParams: next });
      internal.invalidate();
    },
    modelParams(modelId) {
      const id = modelId ?? store.getState().model.id;
      const d = id ? getModel(id)?.definition : undefined;
      return effectiveParams(d, id ? runtime.getState().modelParams[id] : undefined);
    },
    metersPerPixel() {
      const d = def();
      const upp = internal.camera?.unitsPerPixel();
      return d && upp ? upp * d.units.metersPerUnit : null;
    },
    async transitionTo(modelId, opts = {}) {
      const entry = getModel(modelId);
      if (!entry || runtime.getState().transitioning) return;
      const direction = opts.direction ?? "in";
      runtime.setState({ transitioning: true, autoRotate: false });
      try {
        const current = store.getState().model.id;
        if (current === modelId) {
          if (opts.levelId) api.setLevel(opts.levelId);
          return;
        }
        if (opts.focusId && scene.components.has(opts.focusId)) {
          focusComponent(opts.focusId);
          await wait(650);
        }
        runtime.setState({ fade: true });
        await wait(320);
        const level = opts.levelId ? entry.definition.levels.find((l) => l.id === opts.levelId) : entry.definition.levels[0];
        internal.explosion.set(level?.explosion ?? 0, true);
        internal.layerExplosion.set({}, true);
        store.getState().beginModel(entry.definition);
        const ok = await waitForLoad(modelId);
        if (ok && level && level.id !== store.getState().model.levelId) store.getState().setLevel(entry.definition, level.id);
        // Let the viewport commit the new model's bounds and camera limits first.
        await wait(80);
        if (ok) internal.camera?.enter(level?.cameraPreset ?? null, opts.enterScale ?? (direction === "in" ? 3.2 : 0.35));
        runtime.setState({ fade: false });
        await wait(700);
      } finally {
        runtime.setState({ transitioning: false, fade: false });
      }
    },
    captureImage(o = {}) {
      const gl = internal.gl;
      if (!gl || !internal.renderNow || typeof document === "undefined") return null;
      // The drawing buffer is only valid right after a render, so render and copy in one go.
      internal.renderNow();
      const src = gl.domElement;
      const sw = src.width, sh = src.height;
      if (!sw || !sh) return null;
      const aspect = o.aspect ?? 16 / 10;
      let cw = sw, ch = Math.round(sw / aspect);
      if (ch > sh) {
        ch = sh;
        cw = Math.round(sh * aspect);
      }
      const width = Math.min(o.width ?? 480, cw);
      const out = document.createElement("canvas");
      out.width = width;
      out.height = Math.round(width / aspect);
      const ctx = out.getContext("2d");
      if (!ctx) return null;
      ctx.drawImage(src, (sw - cw) / 2, (sh - ch) / 2, cw, ch, 0, 0, out.width, out.height);
      try {
        return out.toDataURL(o.type ?? "image/webp", o.quality ?? 0.82);
      } catch {
        return null;
      }
    },
    rendererInfo() {
      const gl = internal.gl;
      if (!gl) return null;
      return {
        geometries: gl.info.memory.geometries,
        textures: gl.info.memory.textures,
        programs: gl.info.programs?.length ?? 0,
        calls: gl.info.render.calls,
        triangles: gl.info.render.triangles,
      };
    },
  };

  function applyImport(state: ExplorationState): ImportOutcome {
    const entry = getModel(state.model.id);
    if (!entry) return { ok: false, error: `Unknown model "${state.model.id}".` };
    try {
      const { data, warnings } = explorationToData(state, entry.definition);
      internal.explosion.set(data.animation.explosion, true);
      internal.layerExplosion.set(data.animation.layerExplosion, true);
      store.getState().replace(data);
      internal.camera?.setPose({ position: data.camera.position, target: data.camera.target, zoom: data.camera.zoom }, false);
      runtime.setState({ importWarnings: warnings });
      internal.invalidate();
      return { ok: true, warnings };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  internal.applyImport = applyImport;
  return { store, runtime, events, scene, models: opts.models ?? sharedModelManager, api, internal };
}

/** Internal helper used by SceneRoot to finish a deferred import. */
export function completePendingImport(engine: Engine): void {
  const pending = engine.internal.pendingImport;
  if (!pending) return;
  engine.internal.pendingImport = null;
  const resolve = engine.internal.pendingImportResolve;
  engine.internal.pendingImportResolve = null;
  resolve?.(engine.internal.applyImport(pending));
}

/** Defaults of a parametric model merged with host overrides; null for a model without parameters. */
export function effectiveParams(def: ModelDefinition | undefined, overrides: ModelParams | undefined): ModelParams {
  return { ...(def?.defaultParams ?? {}), ...(overrides ?? {}) };
}
