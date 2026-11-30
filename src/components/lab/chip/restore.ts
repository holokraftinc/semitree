/**
 * Restoring a saved chip exploration: check it against today's models,
 * migrate it where a model has changed, and say plainly what could not be
 * restored. Nothing here touches the 3D scene; the explorer then opens the
 * returned state as usual.
 *
 * Model versions: every standard model has an integer `version`. When a
 * model changes in a way that affects saved views (a part renamed, split or
 * removed), bump its version and add a `ModelMigration` below. Saved views
 * are then upgraded step by step. Without a migration path the view still
 * opens, unknown parts are skipped, and the user is told it may differ.
 */
import { getModel } from "@/three/models/registry";
import { explorationToData, parseExploration, type ExplorationState } from "@/three/state/explorationState";
import type { ModelDefinition } from "@/three/types";
import { journeyFor, journeyLevel, modelForLevel } from "./journey";
import type { ChipExploration } from "./persistence";

export interface ModelMigration {
  modelId: string;
  from: number;
  to: number;
  /** Old id to new id; null means the part was removed. */
  components?: Record<string, string | null>;
  layers?: Record<string, string | null>;
  levels?: Record<string, string>;
}

/** No standard model has changed version yet, so there are no migrations. */
export const MODEL_MIGRATIONS: ModelMigration[] = [];

export type CompatibilityLevel = "exact" | "migrated" | "partial" | "incompatible";

export interface Compatibility {
  level: CompatibilityLevel;
  /** For the user, in plain words. */
  warnings: string[];
  /** The exploration to open (migrated and checked), unless incompatible. */
  exploration?: ChipExploration;
}

const rename = (id: string | null, map: Record<string, string | null> | undefined): string | null => (id !== null && map && id in map ? map[id] : id);

function applyMigration(s: ExplorationState, m: ModelMigration): ExplorationState {
  const byId: ExplorationState["layers"]["byId"] = {};
  for (const [id, v] of Object.entries(s.layers.byId)) {
    const to = rename(id, m.layers);
    if (to) byId[to] = v;
  }
  return {
    ...s,
    model: { ...s.model, version: m.to, levelId: s.model.levelId && m.levels?.[s.model.levelId] ? m.levels[s.model.levelId] : s.model.levelId },
    selection: { selectedId: rename(s.selection.selectedId, m.components) },
    layers: {
      byId,
      isolatedLayerId: rename(s.layers.isolatedLayerId, m.layers),
      selectedLayerId: rename(s.layers.selectedLayerId, m.layers),
    },
    visualization: {
      ...s.visualization,
      hiddenComponentIds: s.visualization.hiddenComponentIds.map((id) => rename(id, m.components)).filter((x): x is string => !!x),
      isolatedComponentId: rename(s.visualization.isolatedComponentId, m.components),
    },
  };
}

/** Upgrade a state to `target` one step at a time. `complete` is false if a step is missing. */
export function migrateModelState(state: ExplorationState, target: number, migrations: ModelMigration[] = MODEL_MIGRATIONS): { state: ExplorationState; steps: number; complete: boolean } {
  let s = state;
  let steps = 0;
  while (s.model.version < target) {
    const m = migrations.find((x) => x.modelId === s.model.id && x.from === s.model.version);
    if (!m) return { state: s, steps, complete: false };
    s = applyMigration(s, m);
    steps++;
  }
  return { state: s, steps, complete: true };
}

/** A part id from a saved view or a note, mapped to today's model (null if it no longer exists). */
export function migrateComponentId(modelId: string, fromVersion: number, componentId: string, migrations: ModelMigration[] = MODEL_MIGRATIONS): string | null {
  let id: string | null = componentId;
  let v = fromVersion;
  for (;;) {
    const m = migrations.find((x) => x.modelId === modelId && x.from === v);
    if (!m || id === null) return id;
    id = rename(id, m.components);
    v = m.to;
  }
}

export function checkCompatibility(
  chip: ChipExploration,
  opts: { getDefinition?: (id: string) => ModelDefinition | undefined; migrations?: ModelMigration[] } = {},
): Compatibility {
  const getDefinition = opts.getDefinition ?? ((id: string) => getModel(id)?.definition);
  const parsed = parseExploration(chip.engine);
  if (!parsed.ok) return { level: "incompatible", warnings: [`This saved view can't be opened: ${parsed.error}`] };
  let state = parsed.state;
  const def = getDefinition(state.model.id);
  if (!def) return { level: "incompatible", warnings: ["The chip model this view was saved with is no longer available."] };

  const warnings: string[] = [];
  let level: CompatibilityLevel = "exact";
  if (state.model.version > def.version) {
    level = "partial";
    warnings.push(`This view was saved with a newer version of the ${def.name} model (v${state.model.version}; this site has v${def.version}). It may not look exactly the same.`);
    state = { ...state, model: { ...state.model, version: def.version } };
  } else if (state.model.version < def.version) {
    const m = migrateModelState(state, def.version, opts.migrations);
    state = m.state;
    if (m.complete) {
      level = "migrated";
      warnings.push(`The ${def.name} model has been updated since you saved this view (v${parsed.state.model.version} to v${def.version}). Your view was updated to match.`);
    } else {
      level = "partial";
      warnings.push(`The ${def.name} model has changed since you saved this view (v${parsed.state.model.version}; now v${def.version}). It may not look exactly the same.`);
      state = { ...state, model: { ...state.model, version: def.version } };
    }
  }

  // Dry run: which saved parts, layers or modes no longer exist?
  const dry = explorationToData(state, def).warnings.filter((w) => !w.startsWith("Saved with model version"));
  if (dry.length) {
    if (level === "exact") level = "partial";
    const parts = dry.filter((w) => /component/.test(w)).length;
    const layers = dry.filter((w) => /layer/i.test(w)).length;
    const mode = dry.some((w) => /^Mode /.test(w));
    if (parts) warnings.push(`${parts === 1 ? "One part" : `${parts} parts`} in this view no longer exist${parts === 1 ? "s" : ""} and ${parts === 1 ? "was" : "were"} skipped.`);
    if (layers) warnings.push(`${layers === 1 ? "One layer" : `${layers} layers`} in this view no longer exist${layers === 1 ? "s" : ""} and ${layers === 1 ? "was" : "were"} skipped.`);
    if (mode) warnings.push("The saved display mode isn't available for this model, so it opens in solid view.");
  }

  // The explorer's own context must match the model (e.g. after a model moved to another level).
  let { journeyLevel: jl, architecture } = chip;
  if (modelForLevel(journeyLevel(jl), architecture) !== state.model.id) {
    const j = journeyFor(state.model.id, state.model.levelId);
    if (j) {
      jl = j.level.n;
      architecture = j.architecture;
    }
  }

  return { level, warnings, exploration: { ...chip, journeyLevel: jl, architecture, engine: state } };
}
