import * as THREE from "three";
import { getKTX2Loader } from "./gltfLoader";

/**
 * Texture loading for model materials. `.ktx2` files are GPU-compressed
 * (Basis Universal) and stay compressed in video memory, which matters on
 * phones; everything else goes through the browser's image decoder.
 */

export interface TextureOptions {
  /** Colour data (sRGB). False for normal, roughness and other data maps. */
  srgb?: boolean;
  anisotropy?: number;
}

export const isKtx2 = (url: string) => /\.ktx2(\?|#|$)/i.test(url);

export async function loadTexture(url: string, opts: TextureOptions = {}): Promise<THREE.Texture> {
  let tex: THREE.Texture;
  if (isKtx2(url)) {
    const loader = getKTX2Loader();
    if (!loader) throw new Error("KTX2 textures need a mounted viewport (no renderer yet).");
    tex = await loader.loadAsync(url);
  } else {
    tex = await new THREE.TextureLoader().loadAsync(url);
    tex.generateMipmaps = true;
  }
  if (opts.srgb !== false) tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = opts.anisotropy ?? 4;
  return tex;
}
