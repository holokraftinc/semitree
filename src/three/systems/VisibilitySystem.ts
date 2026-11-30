import type { LayersSlice, VisualizationSlice } from "../state/explorerStore";
import type { ResolvedComponentMeta } from "../types";

/**
 * Component-level visibility: hidden components, an isolated component, and
 * inheritance (a hidden parent hides its children).
 */

/** Ids of `id` and all its descendants. */
export function subtreeIds(id: string, components: Map<string, ResolvedComponentMeta>): Set<string> {
  const out = new Set<string>();
  const stack = [id];
  while (stack.length) {
    const cur = stack.pop()!;
    if (out.has(cur)) continue;
    out.add(cur);
    for (const c of components.get(cur)?.childIds ?? []) stack.push(c);
  }
  return out;
}

export function ancestorIds(id: string, components: Map<string, ResolvedComponentMeta>): string[] {
  const out: string[] = [];
  let p = components.get(id)?.parentId ?? null;
  while (p) {
    out.push(p);
    p = components.get(p)?.parentId ?? null;
  }
  return out;
}

/** Whether a component is shown by the component rules alone (ignores layers). */
export function componentShown(
  id: string,
  components: Map<string, ResolvedComponentMeta>,
  vis: Pick<VisualizationSlice, "hiddenComponentIds" | "isolatedComponentId">,
): boolean {
  const meta = components.get(id);
  if (!meta || !meta.visible) return false;
  const hidden = new Set(vis.hiddenComponentIds);
  if (hidden.has(id)) return false;
  for (const a of ancestorIds(id, components)) if (hidden.has(a)) return false;
  if (vis.isolatedComponentId) {
    const iso = vis.isolatedComponentId;
    if (id !== iso && !ancestorIds(id, components).includes(iso)) return false;
  }
  return true;
}

export interface ResolvedVisibility {
  visible: boolean;
  /** 0..1 combined layer opacity. */
  opacity: number;
  layerHighlighted: boolean;
}

/** Final visibility of every component from layer + component rules. Pure. */
export function resolveVisibility(
  components: Map<string, ResolvedComponentMeta>,
  layers: LayersSlice,
  vis: Pick<VisualizationSlice, "hiddenComponentIds" | "isolatedComponentId">,
): Map<string, ResolvedVisibility> {
  const out = new Map<string, ResolvedVisibility>();
  for (const [id, meta] of components) {
    const layer = layers.byId[meta.layerId];
    const layerOn = !!layer && layer.visible && (!layers.isolatedLayerId || layers.isolatedLayerId === meta.layerId);
    const shown = layerOn && componentShown(id, components, vis);
    const opacity = layer ? layer.opacity : 1;
    out.set(id, { visible: shown && opacity > 0.001, opacity, layerHighlighted: !!layer?.highlighted });
  }
  return out;
}
