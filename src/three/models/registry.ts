import type { ModelCategory, ModelDefinition, ResolvedComponentMeta } from "../types";
import { flipChipBgaDefinition } from "./packaging/flipChipBga.meta";
import { finfetDefinition } from "./transistor/finfet.meta";
import { processorPackageDefinition } from "./chip/processorPackage.meta";
import { dieStackDefinition } from "./chip/dieStack.meta";
import { planarMosfetDefinition } from "./transistor/planarMosfet.meta";
import { gaaDefinition } from "./transistor/gaa.meta";
import { nanoChannelDefinition } from "./transistor/nanoChannel.meta";
import { nanowireDefinition } from "./transistor/nanowire.meta";
import { cpuArchitectureDefinition } from "./logic/cpuArchitecture.meta";
import { processCellDefinition } from "./fab/processCell.meta";
import { crystalGrowthDefinitions } from "./fab/crystalGrowth.meta";
import { waferPrepDefinitions } from "./fab/waferPrep.meta";
import { waferDefinitions } from "./fab/wafer.meta";

/**
 * Central model registry. Definitions are light metadata; geometry is loaded
 * lazily through each definition's `asset` (a code-split builder or a GLB
 * URL), so nothing heavy loads until a model is opened.
 */

export interface RegisteredModel {
  definition: ModelDefinition;
  /** Components with children resolved, by id. */
  components: Map<string, ResolvedComponentMeta>;
}

/** Shape of a lesson reference; whether it exists is checked by the learning tests (src/lib/learn). */
export const LESSON_REF = /^(semi|learn|material|equipment):[a-z0-9-]+$/;

const registry = new Map<string, Map<number, RegisteredModel>>();

/** Validate a definition. Returns a list of problems (empty = valid). */
export function validateDefinition(def: ModelDefinition): string[] {
  const problems: string[] = [];
  const ids = new Set<string>();
  const layerIds = new Set(def.layers.map((l) => l.id));
  if (layerIds.size !== def.layers.length) problems.push("Duplicate layer ids.");
  for (const c of def.components) {
    if (ids.has(c.id)) problems.push(`Duplicate component id "${c.id}".`);
    ids.add(c.id);
  }
  for (const c of def.components) {
    if (c.parentId !== null && !ids.has(c.parentId)) problems.push(`Component "${c.id}" has unknown parent "${c.parentId}".`);
    if (!layerIds.has(c.layerId)) problems.push(`Component "${c.id}" has unknown layer "${c.layerId}".`);
    const [x, y, z] = c.explode.direction;
    const len = Math.hypot(x, y, z);
    if (c.explode.distance !== 0 && Math.abs(len - 1) > 0.25 && len !== 0) {
      // Directions are normalised at runtime; flag only clearly wrong values.
      if (len < 0.5 || len > 2) problems.push(`Component "${c.id}" has an odd explode direction.`);
    }
    for (const k of c.connections ?? []) {
      if (!ids.has(k.toId)) problems.push(`Component "${c.id}" connects to unknown "${k.toId}".`);
    }
  }
  // Cycles in the parent chain.
  const parentOf = new Map(def.components.map((c) => [c.id, c.parentId]));
  for (const c of def.components) {
    const seen = new Set<string>();
    let p: string | null | undefined = c.id;
    while (p) {
      if (seen.has(p)) {
        problems.push(`Parent cycle at "${c.id}".`);
        break;
      }
      seen.add(p);
      p = parentOf.get(p) ?? null;
    }
  }
  const presetIds = new Set(def.cameraPresets.map((p) => p.id));
  for (const lv of def.levels) {
    if (lv.cameraPreset && !presetIds.has(lv.cameraPreset)) problems.push(`Level "${lv.id}" uses unknown preset "${lv.cameraPreset}".`);
    for (const l of lv.visibleLayers ?? []) if (!layerIds.has(l)) problems.push(`Level "${lv.id}" uses unknown layer "${l}".`);
  }
  for (const m of def.measurements) {
    if (m.attachTo && !ids.has(m.attachTo)) problems.push(`Measurement "${m.id}" attaches to unknown "${m.attachTo}".`);
  }
  for (const e of def.effects ?? []) {
    if (e.attachTo && !ids.has(e.attachTo)) problems.push(`Effect attaches to unknown "${e.attachTo}".`);
    if (e.kind !== "electron-flow") {
      const levelIds = new Set(def.levels.map((l) => l.id));
      for (const l of e.levels ?? []) if (!levelIds.has(l)) problems.push(`Effect "${e.id}" uses unknown level "${l}".`);
      const pts = e.kind === "flow" ? e.paths : e.lines;
      for (const path of pts) {
        if (path.length < 2) problems.push(`Effect "${e.id}" has a path with fewer than 2 points.`);
        for (const pt of path) if (!Array.isArray(pt) && !ids.has(pt.c)) problems.push(`Effect "${e.id}" follows unknown "${pt.c}".`);
      }
    }
  }
  for (const c of def.components) {
    for (const r of c.edu?.related ?? []) if (!ids.has(r)) problems.push(`Component "${c.id}" relates to unknown "${r}".`);
    for (const r of c.content?.lessons ?? []) {
      if (!LESSON_REF.test(r)) problems.push(`Component "${c.id}" has a malformed lesson ref "${r}".`);
    }
    for (const g of c.content?.glossary ?? []) {
      if (!/^[a-z0-9-]+$/.test(g)) problems.push(`Component "${c.id}" has a malformed glossary id "${g}".`);
    }
  }
  if (def.levels.length === 0) problems.push("A model needs at least one exploration level.");
  if (!def.supportedModes.includes("solid")) problems.push('Every model must support "solid" mode.');
  return problems;
}

export function resolveComponents(def: ModelDefinition): Map<string, ResolvedComponentMeta> {
  const map = new Map<string, ResolvedComponentMeta>();
  for (const c of def.components) map.set(c.id, { ...c, childIds: [] });
  for (const c of def.components) if (c.parentId) map.get(c.parentId)?.childIds.push(c.id);
  return map;
}

/**
 * Versioned registry: every model id can hold several versions. The newest is
 * the one loaded by default; older versions stay available so explorations
 * saved against them can still be inspected (`getModel(id, version)`).
 */
export function registerModel(def: ModelDefinition): RegisteredModel {
  const problems = validateDefinition(def);
  if (problems.length) throw new Error(`Invalid model "${def.id}": ${problems.join(" ")}`);
  if (!Number.isInteger(def.version) || def.version < 1) throw new Error(`Invalid model "${def.id}": version must be a positive integer.`);
  const entry = { definition: def, components: resolveComponents(def) };
  let versions = registry.get(def.id);
  if (!versions) registry.set(def.id, (versions = new Map()));
  versions.set(def.version, entry);
  return entry;
}

/** The newest version of a model, or a specific version when given. */
export function getModel(id: string, version?: number): RegisteredModel | undefined {
  const versions = registry.get(id);
  if (!versions) return undefined;
  if (version !== undefined) return versions.get(version);
  let best: RegisteredModel | undefined;
  for (const e of versions.values()) if (!best || e.definition.version > best.definition.version) best = e;
  return best;
}

/** Registered versions of a model, oldest first. */
export function listModelVersions(id: string): number[] {
  return [...(registry.get(id)?.keys() ?? [])].sort((a, b) => a - b);
}

/** Newest version of every model (optionally one category). */
export function listModels(category?: ModelCategory): ModelDefinition[] {
  return [...registry.keys()]
    .map((id) => getModel(id)!.definition)
    .filter((d) => !category || d.category === category);
}

// Built-in models.
registerModel(flipChipBgaDefinition);
registerModel(finfetDefinition);
registerModel(processorPackageDefinition);
registerModel(dieStackDefinition);
registerModel(planarMosfetDefinition);
registerModel(gaaDefinition);
registerModel(nanowireDefinition);
registerModel(cpuArchitectureDefinition);
registerModel(nanoChannelDefinition);
// Phase 4: manufacturing lab (parametric models).
registerModel(processCellDefinition);
for (const def of [...crystalGrowthDefinitions, ...waferPrepDefinitions, ...waferDefinitions]) registerModel(def);
