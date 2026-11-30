import * as THREE from "three";

/**
 * Doped or alloyed semiconductor regions. Colours are a legend (n-type blue,
 * p-type red, SiGe violet, polysilicon warm grey), not real appearance: doped
 * silicon looks the same as undoped silicon to the eye.
 */
export type SemiconductorKind = "n" | "p" | "sige" | "poly";

const COLORS: Record<SemiconductorKind, number> = {
  n: 0x4a78c8,
  p: 0xb85a5a,
  sige: 0x8a6cc4,
  poly: 0x8c8379,
};

export function createSemiconductorMaterial(kind: SemiconductorKind) {
  return new THREE.MeshPhysicalMaterial({
    name: `semiconductor-${kind}`,
    color: COLORS[kind],
    metalness: 0.25,
    roughness: 0.45,
    clearcoat: 0.1,
  });
}
