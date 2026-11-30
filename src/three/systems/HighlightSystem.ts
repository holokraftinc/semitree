import * as THREE from "three";

/**
 * Highlight states and their look. Applied as emissive tint on the solid
 * material, and as glow / X-ray tint in X-ray mode.
 */
export type HighlightKind = "none" | "hovered" | "selected" | "layer";

export const HIGHLIGHT_STYLE: Record<Exclude<HighlightKind, "none">, { color: number; intensity: number }> = {
  selected: { color: 0x14b8a6, intensity: 0.28 },
  hovered: { color: 0x93c5fd, intensity: 0.22 },
  layer: { color: 0xf59e0b, intensity: 0.32 },
};

export function highlightFor(
  id: string,
  opts: { selectedId: string | null; hoveredId: string | null; layerHighlighted: boolean; selectedSubtree?: Set<string> },
): HighlightKind {
  if (id === opts.selectedId || opts.selectedSubtree?.has(id)) return "selected";
  if (id === opts.hoveredId) return "hovered";
  if (opts.layerHighlighted) return "layer";
  return "none";
}

const BLACK = new THREE.Color(0x000000);

export function applyEmissive(material: THREE.MeshPhysicalMaterial, kind: HighlightKind): void {
  if (kind === "none") {
    material.emissive.copy(BLACK);
    material.emissiveIntensity = 1;
    return;
  }
  const s = HIGHLIGHT_STYLE[kind];
  material.emissive.setHex(s.color);
  material.emissiveIntensity = s.intensity;
}
