/**
 * Semitree 3D engine — public API.
 *
 * A reusable, self-contained module: it does not depend on authentication,
 * Supabase or app code. Hosts render <EngineViewport>, read state with
 * `useExplorer`, drive it with `useEngineApi`, and listen to events.
 */
export { EngineViewport, type EngineViewportProps } from "./EngineViewport";
export { createEngine, type Engine, type EngineApi, type ImportOutcome, type RuntimeState } from "./engine";
export { useEngine, useEngineApi, useEngineRuntime, useExplorer, useModelDefinition } from "./context";
export { getModel, listModels, listModelVersions, registerModel, validateDefinition, LESSON_REF } from "./models/registry";
export type { EngineEventMap, EngineEventName, EngineEventHandlers } from "./events/engineEvents";
export type { ExplorerState, ExplorerData, LayerState, CutawayState, CutawayStyle, LessonSlice } from "./state/explorerStore";
export {
  exportExploration,
  parseExploration,
  EXPLORATION_FORMAT,
  EXPLORATION_VERSION,
  type ExplorationState,
  type ExplorationStateV1,
  type ExplorationStateV2,
} from "./state/explorationState";
export { layerViews, type LayerView } from "./systems/LayerSystem";
export { materialInfo, allMaterials } from "./materials/materialLibrary";
export { ENGINE_VERSION } from "./version";
export { DARK_ENGINE_THEME, LIGHT_ENGINE_THEME, type EngineTheme } from "./theme";
export { formatLength } from "./utils/format";
export { configureLoaders, supportedCompression, type LoaderConfig } from "./loaders";
export type { TransitionOptions } from "./engine";
export type * from "./types";
