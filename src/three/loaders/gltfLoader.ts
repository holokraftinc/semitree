import type * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { DRACOLoader } from "three/examples/jsm/loaders/DRACOLoader.js";
import { KTX2Loader } from "three/examples/jsm/loaders/KTX2Loader.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";

/**
 * Loader configuration for GLB / GLTF model files.
 *
 * Supported compression (all optional, chosen per file by the exporter):
 * - Meshopt geometry (EXT_meshopt_compression): decoder is plain JS, bundled.
 * - Draco geometry (KHR_draco_mesh_compression): WASM decoder served from
 *   `decoders.draco`, fetched only when a file actually uses Draco.
 * - KTX2 / Basis textures (KHR_texture_basisu): GPU-compressed textures, WASM
 *   transcoder served from `decoders.basis`. Needs the renderer to pick a GPU
 *   format, so it activates once a viewport calls `attachRenderer`.
 *
 * `scripts/copy-three-decoders.mjs` copies the decoders into
 * public/three/decoders/ before every dev server and build.
 */

export interface LoaderConfig {
  /** URL folder of the Draco decoder (trailing slash). */
  dracoPath: string;
  /** URL folder of the Basis transcoder (trailing slash). */
  basisPath: string;
}

export const DEFAULT_LOADER_CONFIG: LoaderConfig = {
  dracoPath: "/three/decoders/draco/",
  basisPath: "/three/decoders/basis/",
};

let config: LoaderConfig = { ...DEFAULT_LOADER_CONFIG };
let gltf: GLTFLoader | null = null;
let draco: DRACOLoader | null = null;
let ktx2: KTX2Loader | null = null;
let renderer: THREE.WebGLRenderer | null = null;

/** Change decoder locations (for example a CDN). Resets the shared loaders. */
export function configureLoaders(patch: Partial<LoaderConfig>): void {
  config = { ...config, ...patch };
  disposeLoaders();
}

export function loaderConfig(): LoaderConfig {
  return config;
}

/**
 * Give the loaders a renderer so KTX2 textures can be transcoded to a format
 * the GPU supports. Safe to call more than once.
 */
export function attachRenderer(gl: THREE.WebGLRenderer): void {
  if (renderer === gl) return;
  renderer = gl;
  if (ktx2) ktx2.detectSupport(gl);
}

export function getKTX2Loader(): KTX2Loader | null {
  if (!renderer) return null;
  if (!ktx2) {
    ktx2 = new KTX2Loader().setTranscoderPath(config.basisPath);
    ktx2.detectSupport(renderer);
  }
  return ktx2;
}

/** The shared GLTF loader with every decoder that is available now. */
export function getGLTFLoader(): GLTFLoader {
  if (!gltf) {
    draco = new DRACOLoader().setDecoderPath(config.dracoPath);
    gltf = new GLTFLoader().setDRACOLoader(draco).setMeshoptDecoder(MeshoptDecoder);
  }
  const k = getKTX2Loader();
  if (k) gltf.setKTX2Loader(k);
  return gltf;
}

/** Which compression formats the GLTF loader can decode right now. */
export function supportedCompression(): { meshopt: boolean; draco: boolean; ktx2: boolean } {
  return { meshopt: true, draco: true, ktx2: renderer !== null };
}

/** Free decoder workers (they are recreated on the next load). */
export function disposeLoaders(): void {
  draco?.dispose();
  ktx2?.dispose();
  draco = null;
  ktx2 = null;
  gltf = null;
}
