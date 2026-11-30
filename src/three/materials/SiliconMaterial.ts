import * as THREE from "three";
import { noiseTexture } from "./textures";

/**
 * Crystalline silicon: a dark blue-grey with a slight metallic lustre, as a
 * polished wafer looks. Subtle roughness noise breaks up flat faces.
 */
export function createSiliconMaterial(opts: { color?: THREE.ColorRepresentation; polished?: boolean } = {}) {
  return new THREE.MeshPhysicalMaterial({
    name: "silicon",
    color: opts.color ?? 0x5a6578,
    metalness: 0.45,
    roughness: opts.polished ? 0.22 : 0.38,
    roughnessMap: noiseTexture(),
    clearcoat: opts.polished ? 0.4 : 0.15,
    clearcoatRoughness: 0.3,
  });
}
