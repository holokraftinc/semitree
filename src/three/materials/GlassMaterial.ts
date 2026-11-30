import * as THREE from "three";

/**
 * Glass (substrates, lids, interposers). Uses physical transmission, which
 * costs an extra render pass, so the engine only uses it where glass is real.
 */
export function createGlassMaterial(opts: { tint?: THREE.ColorRepresentation; thickness?: number } = {}) {
  return new THREE.MeshPhysicalMaterial({
    name: "glass",
    color: opts.tint ?? 0xdff3ff,
    metalness: 0,
    roughness: 0.05,
    transmission: 0.92,
    thickness: opts.thickness ?? 0.5,
    ior: 1.5,
    transparent: true,
  });
}
