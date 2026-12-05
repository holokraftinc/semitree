import { createStore, type StoreApi } from "zustand/vanilla";
import type {
  CutawayAxis,
  ModelDefinition,
  Projection,
  Vec3,
  VisualizationMode,
} from "../types";

/**
 * Client-side 3D state for one engine instance (Zustand, vanilla store).
 *
 * State is split into the six slices the engine needs: model, camera,
 * selection, layers, animation and visualization. A store is created per
 * viewport (`createExplorerStore`), never as a module singleton, so several
 * viewports can coexist on one page.
 */

export type ModelStatus = "idle" | "loading" | "loaded" | "error";

export interface ModelSlice {
  id: string | null;
  version: number | null;
  status: ModelStatus;
  /** 0..1, or null when the size is unknown. */
  progress: number | null;
  error: string | null;
  /** Current exploration level id. */
  levelId: string | null;
}

export interface CameraSlice {
  projection: Projection;
  position: Vec3;
  target: Vec3;
  /** Orthographic zoom (1 for perspective). */
  zoom: number;
  fov: number;
  activePreset: string | null;
}

export interface SelectionSlice {
  selectedId: string | null;
  hoveredId: string | null;
  /**
   * A component the host points the learner to (for example the next step of
   * a guided tour). Drawn with its own highlight and label; not saved.
   */
  hintId?: string | null;
}

export interface LayerState {
  visible: boolean;
  /** 0..1 */
  opacity: number;
  highlighted: boolean;
}

export interface LayersSlice {
  byId: Record<string, LayerState>;
  isolatedLayerId: string | null;
  selectedLayerId: string | null;
}

export interface AnimationSlice {
  /** Target explosion factor 0 (assembled) .. 1 (fully separated). The view animates towards it. */
  explosion: number;
  /** Seconds for a full 0 → 1 transition. */
  explosionDuration: number;
  electronFlow: boolean;
  /**
   * Individual layer separation: layers moved further apart than the global
   * explosion, by layer id (0..1). A layer never sits closer than the global factor.
   */
  layerExplosion: Record<string, number>;
}

/** "cut" removes everything on one side of a plane; "section" keeps only a slab between two planes. */
export type CutawayStyle = "cut" | "section";

export interface CutawayState {
  enabled: boolean;
  axis: CutawayAxis;
  /** Position of the cut plane across the model bounds, 0..1. */
  offset: number;
  /** Keep the other side of the plane (cut style only). */
  flip: boolean;
  style: CutawayStyle;
  /** Section style: slab thickness as a fraction of the model's extent along the axis, 0.01..1. */
  thickness: number;
}

/**
 * Where the learner is in a lesson that opened this view (for example a
 * `?lesson=…&step=…` deep link). The engine only stores it; hosts give it meaning.
 */
export interface LessonSlice {
  lessonId: string | null;
  /** 0-based step index within the lesson, or null. */
  step: number | null;
}

export interface VisualizationSlice {
  mode: VisualizationMode;
  cutaway: CutawayState;
  labels: boolean;
  measurements: boolean;
  hiddenComponentIds: string[];
  isolatedComponentId: string | null;
}

export interface ExplorerData {
  model: ModelSlice;
  camera: CameraSlice;
  selection: SelectionSlice;
  layers: LayersSlice;
  animation: AnimationSlice;
  visualization: VisualizationSlice;
  lesson: LessonSlice;
}

export interface ExplorerActions {
  /** Reset every slice for a newly chosen model (status: loading). */
  beginModel(def: ModelDefinition): void;
  setModelProgress(progress: number | null): void;
  setModelLoaded(): void;
  setModelError(message: string): void;
  setLevel(def: ModelDefinition, levelId: string): void;

  setCamera(patch: Partial<CameraSlice>): void;
  setProjection(projection: Projection): void;

  select(id: string | null): void;
  hover(id: string | null): void;
  /** Point the learner to a component (null clears it). */
  hint(id: string | null): void;

  setLayerVisible(layerId: string, visible: boolean): void;
  isolateLayer(layerId: string | null): void;
  selectLayer(layerId: string | null): void;
  setLayerOpacity(layerId: string, opacity: number): void;
  setLayerHighlighted(layerId: string, highlighted: boolean): void;
  restoreLayers(def: ModelDefinition): void;

  setExplosion(factor: number): void;
  /** Separate one layer on its own (null or 0 puts it back with the rest). */
  setLayerExplosion(layerId: string, factor: number | null): void;
  /** Assemble everything: global factor 0 and no layer separated. */
  resetExplosion(): void;
  setExplosionDuration(seconds: number): void;
  setLesson(lessonId: string | null, step?: number | null): void;
  setElectronFlow(on: boolean): void;

  setMode(mode: VisualizationMode): void;
  setCutaway(patch: Partial<CutawayState>): void;
  setLabels(on: boolean): void;
  setMeasurements(on: boolean): void;
  hideComponent(id: string): void;
  showComponent(id: string): void;
  isolateComponent(id: string | null): void;
  showAllComponents(): void;

  /** Replace data wholesale (used by state import). */
  replace(data: ExplorerData): void;
}

export type ExplorerState = ExplorerData & ExplorerActions;
export type ExplorerStore = StoreApi<ExplorerState>;

const clamp01 = (n: number) => (Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0);
export const clampThickness = (n: number) => (Number.isFinite(n) ? Math.min(1, Math.max(0.01, n)) : 0.12);

export function defaultLayers(def: ModelDefinition): Record<string, LayerState> {
  const byId: Record<string, LayerState> = {};
  for (const l of def.layers) {
    byId[l.id] = { visible: l.defaultVisible, opacity: clamp01(l.defaultOpacity), highlighted: false };
  }
  return byId;
}

export function initialData(): ExplorerData {
  return {
    model: { id: null, version: null, status: "idle", progress: null, error: null, levelId: null },
    camera: {
      projection: "perspective",
      position: [10, 10, 10],
      target: [0, 0, 0],
      zoom: 1,
      fov: 40,
      activePreset: null,
    },
    selection: { selectedId: null, hoveredId: null, hintId: null },
    layers: { byId: {}, isolatedLayerId: null, selectedLayerId: null },
    animation: { explosion: 0, explosionDuration: 0.9, electronFlow: false, layerExplosion: {} },
    visualization: {
      mode: "solid",
      cutaway: { enabled: false, axis: "x", offset: 0.5, flip: false, style: "cut", thickness: 0.12 },
      labels: false,
      measurements: false,
      hiddenComponentIds: [],
      isolatedComponentId: null,
    },
    lesson: { lessonId: null, step: null },
  };
}

/** Data for a freshly loaded model: defaults from its definition. */
export function dataForModel(def: ModelDefinition): ExplorerData {
  const base = initialData();
  const firstLevel = def.levels[0];
  return {
    ...base,
    model: {
      id: def.id,
      version: def.version,
      status: "loading",
      progress: null,
      error: null,
      levelId: firstLevel?.id ?? null,
    },
    camera: {
      ...base.camera,
      position: [...def.defaultCamera.position],
      target: [...def.defaultCamera.target],
      activePreset: def.defaultCamera.id,
    },
    layers: { byId: defaultLayers(def), isolatedLayerId: null, selectedLayerId: null },
    animation: { ...base.animation, explosion: clamp01(firstLevel?.explosion ?? 0) },
  };
}

export function createExplorerStore(initial?: Partial<ExplorerData>): ExplorerStore {
  return createStore<ExplorerState>()((set) => ({
    ...initialData(),
    ...initial,

    // The lesson context survives model switches (a lesson can walk through several models).
    beginModel: (def) => set((s) => ({ ...dataForModel(def), lesson: s.lesson })),
    setModelProgress: (progress) =>
      set((s) => ({ model: { ...s.model, progress: progress === null ? null : clamp01(progress) } })),
    setModelLoaded: () => set((s) => ({ model: { ...s.model, status: "loaded", progress: 1, error: null } })),
    setModelError: (message) => set((s) => ({ model: { ...s.model, status: "error", error: message } })),
    setLevel: (def, levelId) =>
      set((s) => {
        const level = def.levels.find((l) => l.id === levelId);
        if (!level) return {};
        const byId = { ...s.layers.byId };
        if (level.visibleLayers) {
          for (const id of Object.keys(byId)) {
            byId[id] = { ...byId[id], visible: level.visibleLayers.includes(id) };
          }
        }
        const cutaway: CutawayState = level.cutaway
          ? {
              enabled: def.supportsCutaway,
              axis: level.cutaway.axis,
              offset: clamp01(level.cutaway.offset),
              flip: level.cutaway.flip ?? false,
              style: level.cutaway.style ?? "cut",
              thickness: clampThickness(level.cutaway.thickness ?? s.visualization.cutaway.thickness),
            }
          : { ...s.visualization.cutaway, enabled: false };
        const mode = level.mode && def.supportedModes.includes(level.mode) ? level.mode : s.visualization.mode;
        return {
          model: { ...s.model, levelId },
          layers: { ...s.layers, byId, isolatedLayerId: null },
          animation:
            level.explosion === undefined
              ? s.animation
              : { ...s.animation, explosion: clamp01(level.explosion), layerExplosion: {} },
          visualization: { ...s.visualization, cutaway, mode },
        };
      }),

    setCamera: (patch) => set((s) => ({ camera: { ...s.camera, ...patch } })),
    setProjection: (projection) => set((s) => ({ camera: { ...s.camera, projection } })),

    select: (id) => set((s) => (s.selection.selectedId === id ? {} : { selection: { ...s.selection, selectedId: id } })),
    hover: (id) => set((s) => (s.selection.hoveredId === id ? {} : { selection: { ...s.selection, hoveredId: id } })),
    hint: (id) => set((s) => ((s.selection.hintId ?? null) === id ? {} : { selection: { ...s.selection, hintId: id } })),

    setLayerVisible: (layerId, visible) =>
      set((s) => {
        const cur = s.layers.byId[layerId];
        if (!cur) return {};
        return {
          layers: {
            ...s.layers,
            byId: { ...s.layers.byId, [layerId]: { ...cur, visible } },
            isolatedLayerId: !visible && s.layers.isolatedLayerId === layerId ? null : s.layers.isolatedLayerId,
          },
        };
      }),
    isolateLayer: (layerId) =>
      set((s) => {
        if (layerId !== null && !s.layers.byId[layerId]) return {};
        const byId = { ...s.layers.byId };
        if (layerId) byId[layerId] = { ...byId[layerId], visible: true };
        return { layers: { ...s.layers, byId, isolatedLayerId: layerId } };
      }),
    selectLayer: (layerId) => set((s) => ({ layers: { ...s.layers, selectedLayerId: layerId } })),
    setLayerOpacity: (layerId, opacity) =>
      set((s) => {
        const cur = s.layers.byId[layerId];
        if (!cur) return {};
        return { layers: { ...s.layers, byId: { ...s.layers.byId, [layerId]: { ...cur, opacity: clamp01(opacity) } } } };
      }),
    setLayerHighlighted: (layerId, highlighted) =>
      set((s) => {
        const cur = s.layers.byId[layerId];
        if (!cur) return {};
        return { layers: { ...s.layers, byId: { ...s.layers.byId, [layerId]: { ...cur, highlighted } } } };
      }),
    restoreLayers: (def) =>
      set((s) => ({
        layers: { byId: defaultLayers(def), isolatedLayerId: null, selectedLayerId: null },
        visualization: { ...s.visualization, hiddenComponentIds: [], isolatedComponentId: null },
      })),

    setExplosion: (factor) => set((s) => ({ animation: { ...s.animation, explosion: clamp01(factor) } })),
    setLayerExplosion: (layerId, factor) =>
      set((s) => {
        if (!s.layers.byId[layerId]) return {};
        const next = { ...s.animation.layerExplosion };
        if (factor === null || clamp01(factor) === 0) delete next[layerId];
        else next[layerId] = clamp01(factor);
        return { animation: { ...s.animation, layerExplosion: next } };
      }),
    resetExplosion: () => set((s) => ({ animation: { ...s.animation, explosion: 0, layerExplosion: {} } })),
    setExplosionDuration: (seconds) =>
      set((s) => ({
        animation: { ...s.animation, explosionDuration: Number.isFinite(seconds) ? Math.min(5, Math.max(0, seconds)) : 0.9 },
      })),
    setLesson: (lessonId, step = null) =>
      set(() => ({
        lesson: {
          lessonId,
          step: lessonId && step !== null && Number.isInteger(step) && step >= 0 ? step : null,
        },
      })),
    setElectronFlow: (on) => set((s) => ({ animation: { ...s.animation, electronFlow: on } })),

    setMode: (mode) => set((s) => ({ visualization: { ...s.visualization, mode } })),
    setCutaway: (patch) =>
      set((s) => {
        const next = { ...s.visualization.cutaway, ...patch };
        next.offset = clamp01(next.offset);
        next.thickness = clampThickness(next.thickness);
        return { visualization: { ...s.visualization, cutaway: next } };
      }),
    setLabels: (on) => set((s) => ({ visualization: { ...s.visualization, labels: on } })),
    setMeasurements: (on) => set((s) => ({ visualization: { ...s.visualization, measurements: on } })),
    hideComponent: (id) =>
      set((s) =>
        s.visualization.hiddenComponentIds.includes(id)
          ? {}
          : {
              visualization: {
                ...s.visualization,
                hiddenComponentIds: [...s.visualization.hiddenComponentIds, id],
              },
              selection: s.selection.selectedId === id ? { ...s.selection, selectedId: null } : s.selection,
            },
      ),
    showComponent: (id) =>
      set((s) => ({
        visualization: {
          ...s.visualization,
          hiddenComponentIds: s.visualization.hiddenComponentIds.filter((h) => h !== id),
        },
      })),
    isolateComponent: (id) => set((s) => ({ visualization: { ...s.visualization, isolatedComponentId: id } })),
    showAllComponents: () =>
      set((s) => ({ visualization: { ...s.visualization, hiddenComponentIds: [], isolatedComponentId: null } })),

    replace: (data) => set(() => ({ ...data })),
  }));
}

/** Plain data part of the state (no action functions). */
export function snapshot(state: ExplorerState): ExplorerData {
  return {
    model: state.model,
    camera: state.camera,
    selection: state.selection,
    layers: state.layers,
    animation: state.animation,
    visualization: state.visualization,
    lesson: state.lesson,
  };
}
