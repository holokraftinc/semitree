import * as THREE from "three";

/** Copper wiring, pillars and plated holes: fully metallic, warm, slightly rough. */
export function createCopperMaterial(opts: { roughness?: number } = {}) {
  return new THREE.MeshPhysicalMaterial({
    name: "copper",
    color: 0xc77a48,
    metalness: 1,
    roughness: opts.roughness ?? 0.32,
  });
}
