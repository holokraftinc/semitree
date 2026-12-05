import type { CutawayAxis, ModelDefinition, Projection, Vec3, VisualizationMode } from "../types";
import { ENGINE_VERSION } from "../version";
import { clampThickness, defaultLayers, type CutawayStyle, type ExplorerData, type LayerState } from "./explorerStore";

/**
 * Versioned JSON export / import of an exploration.
 *
 * This is the contract later used to save explorations to Supabase and to share
 * them. It holds what a learner would expect to get back (model, level,
 * camera, selection, layers, explosion, visualization, effects), not transient
 * runtime data (hover, loading progress).
 */

export const EXPLORATION_FORMAT = "semitree.exploration" as const;
export const EXPLORATION_VERSION = 2 as const;

/** Format v1 (Phase 1 engine). Still accepted by `parseExploration`, which migrates it to v2. */
export interface ExplorationStateV1 {
  format: typeof EXPLORATION_FORMAT;
  version: 1;
  engineVersion: string;
  exportedAt: string;
  model: { id: string; version: number; levelId: string | null };
  camera: { projection: Projection; position: Vec3; target: Vec3; zoom: number; fov: number };
  selection: { selectedId: string | null };
  layers: { byId: Record<string, LayerState>; isolatedLayerId: string | null; selectedLayerId: string | null };
  animation: { explosion: number; electronFlow: boolean };
  visualization: {
    mode: VisualizationMode;
    cutaway: { enabled: boolean; axis: CutawayAxis; offset: number; flip: boolean };
    labels: boolean;
    measurements: boolean;
    hiddenComponentIds: string[];
    isolatedComponentId: string | null;
  };
}

/**
 * Format v2 adds the explosion configuration (duration and individually
 * separated layers), the cross-section style of the cutaway, and the lesson
 * step the exploration belongs to.
 */
export interface ExplorationStateV2 extends Omit<ExplorationStateV1, "version" | "animation" | "visualization"> {
  version: 2;
  animation: {
    explosion: number;
    explosionDuration: number;
    layerExplosion: Record<string, number>;
    electronFlow: boolean;
  };
  visualization: Omit<ExplorationStateV1["visualization"], "cutaway"> & {
    cutaway: { enabled: boolean; axis: CutawayAxis; offset: number; flip: boolean; style: CutawayStyle; thickness: number };
  };
  lesson: { lessonId: string | null; step: number | null };
}

export type ExplorationState = ExplorationStateV2;

export function exportExploration(data: ExplorerData, now: Date = new Date()): ExplorationState {
  if (!data.model.id || data.model.version === null) {
    throw new Error("No model is loaded, so there is nothing to export.");
  }
  return {
    format: EXPLORATION_FORMAT,
    version: EXPLORATION_VERSION,
    engineVersion: ENGINE_VERSION,
    exportedAt: now.toISOString(),
    model: { id: data.model.id, version: data.model.version, levelId: data.model.levelId },
    camera: {
      projection: data.camera.projection,
      position: [...data.camera.position],
      target: [...data.camera.target],
      zoom: data.camera.zoom,
      fov: data.camera.fov,
    },
    selection: { selectedId: data.selection.selectedId },
    layers: {
      byId: structuredCloneSafe(data.layers.byId),
      isolatedLayerId: data.layers.isolatedLayerId,
      selectedLayerId: data.layers.selectedLayerId,
    },
    animation: {
      explosion: data.animation.explosion,
      explosionDuration: data.animation.explosionDuration ?? 0.9,
      layerExplosion: { ...(data.animation.layerExplosion ?? {}) },
      electronFlow: data.animation.electronFlow,
    },
    visualization: {
      mode: data.visualization.mode,
      cutaway: {
        ...data.visualization.cutaway,
        style: data.visualization.cutaway.style ?? "cut",
        thickness: data.visualization.cutaway.thickness ?? 0.12,
      },
      labels: data.visualization.labels,
      measurements: data.visualization.measurements,
      hiddenComponentIds: [...data.visualization.hiddenComponentIds],
      isolatedComponentId: data.visualization.isolatedComponentId,
    },
    // Hosts built before format v2 may hand over data without these slices.
    lesson: { lessonId: data.lesson?.lessonId ?? null, step: data.lesson?.step ?? null },
  };
}

function structuredCloneSafe<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T;
}

export type ImportResult =
  | { ok: true; state: ExplorationState; warnings: string[] }
  | { ok: false; error: string };

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const isVec3 = (v: unknown): v is Vec3 => Array.isArray(v) && v.length === 3 && v.every(isNum);
const isStrOrNull = (v: unknown): v is string | null => v === null || typeof v === "string";
const clamp01 = (n: number) => Math.min(1, Math.max(0, n));

/**
 * Parse and validate an exploration (string or object). Never throws.
 * Unknown future versions are rejected; v1 files are migrated to v2 (the new
 * fields get their defaults and a warning says so).
 */
export function parseExploration(input: unknown): ImportResult {
  let raw: unknown = input;
  if (typeof input === "string") {
    try {
      raw = JSON.parse(input);
    } catch {
      return { ok: false, error: "This is not valid JSON." };
    }
  }
  if (!isObj(raw)) return { ok: false, error: "Expected an exploration object." };
  if (raw.format !== EXPLORATION_FORMAT) return { ok: false, error: "This file is not a Semitree exploration." };
  if (!isNum(raw.version)) return { ok: false, error: "The exploration has no version." };
  if (raw.version > EXPLORATION_VERSION) {
    return { ok: false, error: `This exploration was made with a newer engine (format v${raw.version}).` };
  }
  const warnings: string[] = [];
  if (raw.version < 1) return { ok: false, error: `Unknown exploration format v${raw.version}.` };
  if (raw.version === 1) warnings.push("Upgraded from exploration format v1.");

  const m = raw.model, c = raw.camera, sel = raw.selection, l = raw.layers, a = raw.animation, v = raw.visualization;
  if (!isObj(m) || typeof m.id !== "string" || !isNum(m.version) || !isStrOrNull(m.levelId ?? null)) {
    return { ok: false, error: "The model section is missing or invalid." };
  }
  if (!isObj(c) || !isVec3(c.position) || !isVec3(c.target)) return { ok: false, error: "The camera section is invalid." };
  if (c.projection !== "perspective" && c.projection !== "orthographic") {
    return { ok: false, error: "Unknown camera projection." };
  }
  if (!isObj(l) || !isObj(l.byId)) return { ok: false, error: "The layers section is invalid." };
  if (!isObj(a) || !isNum(a.explosion)) return { ok: false, error: "The animation section is invalid." };
  if (!isObj(v) || !isObj(v.cutaway)) return { ok: false, error: "The visualization section is invalid." };
  if (v.mode !== "solid" && v.mode !== "xray" && v.mode !== "wireframe") {
    return { ok: false, error: "Unknown visualization mode." };
  }
  const axis = v.cutaway.axis;
  if (axis !== "x" && axis !== "y" && axis !== "z") return { ok: false, error: "Unknown cutaway axis." };

  const byId: Record<string, LayerState> = {};
  for (const [id, ls] of Object.entries(l.byId)) {
    if (!isObj(ls) || typeof ls.visible !== "boolean" || !isNum(ls.opacity)) {
      return { ok: false, error: `Layer "${id}" is invalid.` };
    }
    byId[id] = { visible: ls.visible, opacity: clamp01(ls.opacity), highlighted: ls.highlighted === true };
  }
  const hidden = Array.isArray(v.hiddenComponentIds) ? v.hiddenComponentIds.filter((x): x is string => typeof x === "string") : [];
  const layerExplosion: Record<string, number> = {};
  if (isObj(a.layerExplosion)) {
    for (const [id, f] of Object.entries(a.layerExplosion)) if (isNum(f) && f > 0) layerExplosion[id] = clamp01(f);
  }
  const lesson = isObj(raw.lesson) ? raw.lesson : {};
  const lessonId = typeof lesson.lessonId === "string" && lesson.lessonId ? lesson.lessonId : null;
  const step = lessonId && isNum(lesson.step) && Number.isInteger(lesson.step) && lesson.step >= 0 ? lesson.step : null;

  const state: ExplorationState = {
    format: EXPLORATION_FORMAT,
    version: 2,
    engineVersion: typeof raw.engineVersion === "string" ? raw.engineVersion : "unknown",
    exportedAt: typeof raw.exportedAt === "string" ? raw.exportedAt : new Date(0).toISOString(),
    model: { id: m.id, version: m.version, levelId: (m.levelId as string | null | undefined) ?? null },
    camera: {
      projection: c.projection,
      position: c.position,
      target: c.target,
      zoom: isNum(c.zoom) && c.zoom > 0 ? c.zoom : 1,
      fov: isNum(c.fov) && c.fov > 1 && c.fov < 179 ? c.fov : 40,
    },
    selection: { selectedId: isObj(sel) && typeof sel.selectedId === "string" ? sel.selectedId : null },
    layers: {
      byId,
      isolatedLayerId: typeof l.isolatedLayerId === "string" ? l.isolatedLayerId : null,
      selectedLayerId: typeof l.selectedLayerId === "string" ? l.selectedLayerId : null,
    },
    animation: {
      explosion: clamp01(a.explosion),
      explosionDuration: isNum(a.explosionDuration) ? Math.min(5, Math.max(0, a.explosionDuration)) : 0.9,
      layerExplosion,
      electronFlow: a.electronFlow === true,
    },
    visualization: {
      mode: v.mode,
      cutaway: {
        enabled: v.cutaway.enabled === true,
        axis,
        offset: isNum(v.cutaway.offset) ? clamp01(v.cutaway.offset) : 0.5,
        flip: v.cutaway.flip === true,
        style: v.cutaway.style === "section" ? "section" : "cut",
        thickness: isNum(v.cutaway.thickness) ? clampThickness(v.cutaway.thickness) : 0.12,
      },
      labels: v.labels === true,
      measurements: v.measurements === true,
      hiddenComponentIds: hidden,
      isolatedComponentId: typeof v.isolatedComponentId === "string" ? v.isolatedComponentId : null,
    },
    lesson: { lessonId, step },
  };
  return { ok: true, state, warnings };
}

/**
 * Turn a validated exploration into store data for its model definition.
 * Unknown component / layer ids are dropped with a warning, so an exploration
 * saved against an older model version still opens.
 */
export function explorationToData(
  state: ExplorationState,
  def: ModelDefinition,
): { data: ExplorerData; warnings: string[] } {
  const warnings: string[] = [];
  if (state.model.id !== def.id) throw new Error(`Exploration is for model "${state.model.id}", not "${def.id}".`);
  if (state.model.version !== def.version) {
    warnings.push(`Saved with model version ${state.model.version}; current version is ${def.version}.`);
  }
  const componentIds = new Set(def.components.map((c) => c.id));
  const layerIds = new Set(def.layers.map((l) => l.id));
  const levelIds = new Set(def.levels.map((l) => l.id));

  const byId = defaultLayers(def);
  for (const [id, ls] of Object.entries(state.layers.byId)) {
    if (layerIds.has(id)) byId[id] = ls;
    else warnings.push(`Unknown layer "${id}" ignored.`);
  }
  const keepComponent = (id: string | null, what: string) => {
    if (id === null) return null;
    if (componentIds.has(id)) return id;
    warnings.push(`Unknown ${what} "${id}" ignored.`);
    return null;
  };
  const hidden = state.visualization.hiddenComponentIds.filter((id) => {
    const ok = componentIds.has(id);
    if (!ok) warnings.push(`Unknown hidden component "${id}" ignored.`);
    return ok;
  });
  const mode = def.supportedModes.includes(state.visualization.mode) ? state.visualization.mode : "solid";
  if (mode !== state.visualization.mode) warnings.push(`Mode "${state.visualization.mode}" is not supported by this model.`);

  const data: ExplorerData = {
    model: {
      id: def.id,
      version: def.version,
      status: "loaded",
      progress: 1,
      error: null,
      levelId: state.model.levelId && levelIds.has(state.model.levelId) ? state.model.levelId : def.levels[0]?.id ?? null,
    },
    camera: { ...state.camera, activePreset: null },
    selection: { selectedId: keepComponent(state.selection.selectedId, "selected component"), hoveredId: null },
    layers: {
      byId,
      isolatedLayerId: state.layers.isolatedLayerId && layerIds.has(state.layers.isolatedLayerId) ? state.layers.isolatedLayerId : null,
      selectedLayerId: state.layers.selectedLayerId && layerIds.has(state.layers.selectedLayerId) ? state.layers.selectedLayerId : null,
    },
    animation: {
      explosion: state.animation.explosion,
      explosionDuration: state.animation.explosionDuration,
      layerExplosion: Object.fromEntries(
        Object.entries(state.animation.layerExplosion).filter(([id]) => {
          const ok = layerIds.has(id);
          if (!ok) warnings.push(`Unknown separated layer "${id}" ignored.`);
          return ok;
        }),
      ),
      electronFlow: state.animation.electronFlow && Boolean(def.effects?.length),
    },
    visualization: {
      ...state.visualization,
      mode,
      cutaway: { ...state.visualization.cutaway, enabled: state.visualization.cutaway.enabled && def.supportsCutaway },
      hiddenComponentIds: hidden,
      isolatedComponentId: keepComponent(state.visualization.isolatedComponentId, "isolated component"),
    },
    lesson: { ...state.lesson },
  };
  return { data, warnings };
}
