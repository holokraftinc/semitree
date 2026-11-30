import type { LayerState, LayersSlice } from "../state/explorerStore";
import type { LayerMeta, ModelDefinition } from "../types";

/**
 * Layer management helpers. Layers are logical groups (for example "Die",
 * "Bumps and underfill"); the store holds their state and VisibilitySystem
 * turns it into per-component visibility.
 */

export interface LayerView extends LayerMeta, LayerState {
  /** Visible after isolation is taken into account. */
  effectiveVisible: boolean;
  isolated: boolean;
  selected: boolean;
  componentIds: string[];
}

/** Layers in display order (top first) with their state and members. */
export function layerViews(def: ModelDefinition, layers: LayersSlice): LayerView[] {
  return [...def.layers]
    .sort((a, b) => b.order - a.order)
    .map((l) => {
      const st = layers.byId[l.id] ?? { visible: l.defaultVisible, opacity: l.defaultOpacity, highlighted: false };
      return {
        ...l,
        ...st,
        effectiveVisible: st.visible && (!layers.isolatedLayerId || layers.isolatedLayerId === l.id),
        isolated: layers.isolatedLayerId === l.id,
        selected: layers.selectedLayerId === l.id,
        componentIds: def.components.filter((c) => c.layerId === l.id).map((c) => c.id),
      };
    });
}

/** True when every layer is at its default state. */
export function layersAtDefault(def: ModelDefinition, layers: LayersSlice): boolean {
  if (layers.isolatedLayerId) return false;
  return def.layers.every((l) => {
    const s = layers.byId[l.id];
    return !!s && s.visible === l.defaultVisible && s.opacity === l.defaultOpacity && !s.highlighted;
  });
}
