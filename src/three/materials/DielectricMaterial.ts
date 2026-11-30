import * as THREE from "three";

/**
 * Insulators (oxides, nitrides, high-k, polymers). Opaque by default for
 * performance; pass `opacity` < 1 for films that are usually seen through.
 */
export interface DielectricOptions {
  name: string;
  color: THREE.ColorRepresentation;
  roughness?: number;
  opacity?: number;
  sheen?: number;
  map?: THREE.Texture | null;
}

export function createDielectricMaterial(opts: DielectricOptions) {
  const opacity = opts.opacity ?? 1;
  return new THREE.MeshPhysicalMaterial({
    name: opts.name,
    color: opts.color,
    metalness: 0,
    roughness: opts.roughness ?? 0.55,
    transparent: opacity < 1,
    opacity,
    depthWrite: opacity >= 1,
    sheen: opts.sheen ?? 0,
    roughnessMap: opts.map ?? null,
  });
}
