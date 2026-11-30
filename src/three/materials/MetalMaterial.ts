import * as THREE from "three";

/** Generic metal (tungsten, titanium nitride, nickel plating, solder). */
export interface MetalOptions {
  name: string;
  color: THREE.ColorRepresentation;
  roughness?: number;
  metalness?: number;
}

export function createMetalMaterial(opts: MetalOptions) {
  return new THREE.MeshPhysicalMaterial({
    name: opts.name,
    color: opts.color,
    metalness: opts.metalness ?? 1,
    roughness: opts.roughness ?? 0.35,
  });
}
