import type { ExplorerData, ExplorerStore, LayerState } from "../state/explorerStore";
import type { ModelDefinition, Projection, ResolvedComponentMeta, Vec3, VisualizationMode } from "../types";

/**
 * Typed engine events. Hosts subscribe through `EngineViewport` props
 * (`onComponentSelected`, …) or `engine.events.on(...)`.
 */
export interface EngineEventMap {
  onModelLoaded: { model: ModelDefinition; durationMs: number; source: "procedural" | "gltf"; fromCache: boolean };
  onModelError: { modelId: string; error: string };
  onComponentSelected: { component: ResolvedComponentMeta; previousId: string | null };
  onComponentDeselected: { componentId: string };
  onLayerVisibilityChanged: {
    layerId: string;
    visible: boolean;
    opacity: number;
    isolatedLayerId: string | null;
  };
  onExplosionChanged: { factor: number };
  onCameraChanged: { projection: Projection; position: Vec3; target: Vec3; zoom: number; preset: string | null };
  onExplorationLevelChanged: { levelId: string; previousLevelId: string | null };
  onVisualizationModeChanged: {
    mode: VisualizationMode;
    cutaway: boolean;
    labels: boolean;
    measurements: boolean;
  };
}

export type EngineEventName = keyof EngineEventMap;
export type EngineEventHandlers = { [K in EngineEventName]?: (payload: EngineEventMap[K]) => void };

type Listener<K extends EngineEventName> = (payload: EngineEventMap[K]) => void;

export class EngineEvents {
  private listeners = new Map<EngineEventName, Set<Listener<EngineEventName>>>();

  on<K extends EngineEventName>(name: K, fn: Listener<K>): () => void {
    let set = this.listeners.get(name);
    if (!set) this.listeners.set(name, (set = new Set()));
    set.add(fn as Listener<EngineEventName>);
    return () => set!.delete(fn as Listener<EngineEventName>);
  }

  emit<K extends EngineEventName>(name: K, payload: EngineEventMap[K]): void {
    const set = this.listeners.get(name);
    if (!set) return;
    for (const fn of [...set]) {
      try {
        (fn as Listener<K>)(payload);
      } catch (err) {
        // A host handler must never break the engine.
        console.error(`[semitree/three] ${name} handler failed`, err);
      }
    }
  }

  clear(): void {
    this.listeners.clear();
  }
}

const sameVec = (a: Vec3, b: Vec3, eps = 1e-6) =>
  Math.abs(a[0] - b[0]) < eps && Math.abs(a[1] - b[1]) < eps && Math.abs(a[2] - b[2]) < eps;

const sameLayer = (a: LayerState | undefined, b: LayerState | undefined) =>
  !!a && !!b && a.visible === b.visible && a.opacity === b.opacity;

/**
 * Diff two store snapshots into events. Pure: used by `bindStoreEvents` and
 * directly in tests.
 */
export function diffEvents(
  prev: ExplorerData,
  next: ExplorerData,
  resolve: (id: string) => ResolvedComponentMeta | undefined,
): Array<{ [K in EngineEventName]: [K, EngineEventMap[K]] }[EngineEventName]> {
  const out: Array<{ [K in EngineEventName]: [K, EngineEventMap[K]] }[EngineEventName]> = [];
  // Ignore diffs across a model switch: the new model starts fresh.
  if (prev.model.id !== next.model.id) return out;

  const ps = prev.selection.selectedId, ns = next.selection.selectedId;
  if (ps !== ns) {
    if (ps) out.push(["onComponentDeselected", { componentId: ps }]);
    if (ns) {
      const component = resolve(ns);
      if (component) out.push(["onComponentSelected", { component, previousId: ps }]);
    }
  }

  const layerIds = new Set([...Object.keys(prev.layers.byId), ...Object.keys(next.layers.byId)]);
  const isolationChanged = prev.layers.isolatedLayerId !== next.layers.isolatedLayerId;
  for (const id of layerIds) {
    const a = prev.layers.byId[id], b = next.layers.byId[id];
    if (b && (!sameLayer(a, b) || isolationChanged)) {
      out.push([
        "onLayerVisibilityChanged",
        { layerId: id, visible: b.visible, opacity: b.opacity, isolatedLayerId: next.layers.isolatedLayerId },
      ]);
    }
  }

  if (prev.animation.explosion !== next.animation.explosion) {
    out.push(["onExplosionChanged", { factor: next.animation.explosion }]);
  }

  const pc = prev.camera, nc = next.camera;
  if (pc.projection !== nc.projection || !sameVec(pc.position, nc.position) || !sameVec(pc.target, nc.target) || pc.zoom !== nc.zoom) {
    out.push([
      "onCameraChanged",
      { projection: nc.projection, position: nc.position, target: nc.target, zoom: nc.zoom, preset: nc.activePreset },
    ]);
  }

  if (prev.model.levelId !== next.model.levelId && next.model.levelId) {
    out.push(["onExplorationLevelChanged", { levelId: next.model.levelId, previousLevelId: prev.model.levelId }]);
  }

  const pv = prev.visualization, nv = next.visualization;
  if (pv.mode !== nv.mode || pv.cutaway.enabled !== nv.cutaway.enabled || pv.labels !== nv.labels || pv.measurements !== nv.measurements) {
    out.push([
      "onVisualizationModeChanged",
      { mode: nv.mode, cutaway: nv.cutaway.enabled, labels: nv.labels, measurements: nv.measurements },
    ]);
  }
  return out;
}

/** Emit events whenever the store changes. Returns an unsubscribe function. */
export function bindStoreEvents(
  store: ExplorerStore,
  events: EngineEvents,
  resolve: (id: string) => ResolvedComponentMeta | undefined,
): () => void {
  return store.subscribe((next, prev) => {
    for (const [name, payload] of diffEvents(prev, next, resolve)) {
      events.emit(name, payload as never);
    }
  });
}
