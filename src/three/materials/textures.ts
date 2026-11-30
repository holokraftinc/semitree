import * as THREE from "three";

/**
 * Small procedural textures (no downloads). Generated once and shared, with
 * mipmaps, so they cost a few KB of GPU memory each.
 */

let noise: THREE.DataTexture | null = null;

/** 64×64 greyscale value noise, used as a subtle roughness variation. */
export function noiseTexture(): THREE.DataTexture {
  if (noise) return noise;
  const size = 64;
  const data = new Uint8Array(size * size * 4);
  let seed = 1337;
  const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < size * size; i++) {
    const v = 200 + Math.floor(rand() * 55);
    data[i * 4] = v;
    data[i * 4 + 1] = v;
    data[i * 4 + 2] = v;
    data[i * 4 + 3] = 255;
  }
  noise = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  noise.wrapS = noise.wrapT = THREE.RepeatWrapping;
  noise.repeat.set(4, 4);
  noise.magFilter = THREE.LinearFilter;
  noise.minFilter = THREE.LinearMipmapLinearFilter;
  noise.generateMipmaps = true;
  noise.needsUpdate = true;
  return noise;
}

/** Shared textures are not disposed with models; call on full engine teardown. */
export function disposeSharedTextures(): void {
  noise?.dispose();
  noise = null;
}
