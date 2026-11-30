import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import type { ModelDefinition, ModelParams } from "../types";
import { disposeObject } from "../utils/modelUtils";

/**
 * Loads models (procedural builders or GLB/GLTF files), caches the loaded
 * template, and hands out clones. Clones share geometry with the template;
 * SceneManager gives each clone its own materials. Templates are evicted
 * least-recently-used and their GPU resources disposed, so switching between
 * many models does not grow memory without bound.
 */

export interface LoadProgress {
  /** 0..1, or null when the total size is unknown. */
  progress: number | null;
  phase: "fetching" | "building" | "done";
}

interface Template {
  key: string;
  root: THREE.Object3D;
  source: "procedural" | "gltf";
}

export interface InstantiateResult {
  root: THREE.Object3D;
  source: "procedural" | "gltf";
  fromCache: boolean;
  durationMs: number;
}

export class ModelLoadError extends Error {
  constructor(message: string, readonly modelId: string, readonly cause?: unknown) {
    super(message);
    this.name = "ModelLoadError";
  }
}

const now = () => (typeof performance !== "undefined" ? performance.now() : Date.now());

export class ModelManager {
  private cache = new Map<string, Promise<Template>>();
  private textures = new Map<string, Promise<THREE.Texture>>();
  private gltfLoader: GLTFLoader | null = null;
  /** Live clones per template; templates in use are never evicted. */
  private uses = new Map<string, number>();

  constructor(readonly maxTemplates = 4) {}

  /** Cache key: model id and version, plus the build parameters of a parametric model. */
  static key(def: Pick<ModelDefinition, "id" | "version">, params?: ModelParams | null): string {
    const base = `${def.id}@${def.version}`;
    return params && Object.keys(params).length ? `${base}#${stableStringify(params)}` : base;
  }

  has(def: Pick<ModelDefinition, "id" | "version">, params?: ModelParams | null): boolean {
    return this.cache.has(ModelManager.key(def, params));
  }

  /** Load (or reuse) a model and return a fresh clone for one viewport. */
  async instantiate(def: ModelDefinition, onProgress?: (p: LoadProgress) => void, params?: ModelParams | null): Promise<InstantiateResult> {
    const start = now();
    const key = ModelManager.key(def, params);
    const fromCache = this.cache.has(key);
    let promise = this.cache.get(key);
    if (!promise) {
      promise = this.loadTemplate(def, onProgress, params ?? undefined);
      this.cache.set(key, promise);
      // A failed load must not poison the cache: the next attempt retries.
      promise.catch(() => {
        if (this.cache.get(key) === promise) this.cache.delete(key);
      });
    } else {
      // Refresh LRU order.
      this.cache.delete(key);
      this.cache.set(key, promise);
    }
    const template = await promise;
    this.uses.set(key, (this.uses.get(key) ?? 0) + 1);
    this.evictOverflow(key);
    onProgress?.({ progress: 1, phase: "done" });
    return { root: template.root.clone(true), source: template.source, fromCache, durationMs: now() - start };
  }

  private async loadTemplate(def: ModelDefinition, onProgress?: (p: LoadProgress) => void, params?: ModelParams): Promise<Template> {
    const key = ModelManager.key(def, params);
    try {
      if (def.asset.kind === "procedural") {
        onProgress?.({ progress: 0.1, phase: "fetching" });
        const mod = await def.asset.load();
        onProgress?.({ progress: 0.6, phase: "building" });
        const root = mod.build(params);
        root.updateMatrixWorld(true);
        return { key, root, source: "procedural" };
      }
      const asset = def.asset;
      onProgress?.({ progress: 0, phase: "fetching" });
      const loader = (this.gltfLoader ??= new GLTFLoader());
      const gltf = await new Promise<{ scene: THREE.Object3D }>((resolve, reject) => {
        loader.load(
          asset.url,
          (g) => resolve(g),
          (e) => {
            const total = e.lengthComputable && e.total > 0 ? e.total : asset.approxBytes ?? 0;
            onProgress?.({ progress: total ? Math.min(0.95, e.loaded / total) : null, phase: "fetching" });
          },
          (err) => reject(err),
        );
      });
      onProgress?.({ progress: 0.97, phase: "building" });
      const root = gltf.scene;
      // The engine supplies its own physically based materials, so drop the file's.
      disposeObject(root, { geometries: false, materials: true, textures: true });
      root.updateMatrixWorld(true);
      return { key, root, source: "gltf" };
    } catch (err) {
      const reason = err instanceof Error ? err.message : String((err as { message?: string })?.message ?? err);
      throw new ModelLoadError(`Could not load "${def.name}": ${reason}`, def.id, err);
    }
  }

  /** Load a texture once and share it (sRGB colour textures by default). */
  loadTexture(url: string, opts: { srgb?: boolean; anisotropy?: number } = {}): Promise<THREE.Texture> {
    let t = this.textures.get(url);
    if (!t) {
      t = new THREE.TextureLoader().loadAsync(url).then((tex) => {
        if (opts.srgb !== false) tex.colorSpace = THREE.SRGBColorSpace;
        tex.anisotropy = opts.anisotropy ?? 4;
        tex.generateMipmaps = true;
        return tex;
      });
      t.catch(() => this.textures.delete(url));
      this.textures.set(url, t);
    }
    return t;
  }

  /** Call when a clone from `instantiate` is no longer displayed. */
  release(def: Pick<ModelDefinition, "id" | "version">, params?: ModelParams | null): void {
    const key = ModelManager.key(def, params);
    const n = (this.uses.get(key) ?? 0) - 1;
    if (n > 0) this.uses.set(key, n);
    else this.uses.delete(key);
    this.evictOverflow(null);
  }

  inUse(key: string): number {
    return this.uses.get(key) ?? 0;
  }

  private evictOverflow(keep: string | null): void {
    while (this.cache.size > this.maxTemplates) {
      const oldest = [...this.cache.keys()].find((k) => k !== keep && !this.uses.get(k));
      if (!oldest) break;
      this.evict(oldest);
    }
  }

  evict(key: string): void {
    const p = this.cache.get(key);
    this.cache.delete(key);
    p?.then((t) => disposeObject(t.root, { geometries: true, materials: true, textures: false })).catch(() => {});
  }

  /** Dispose every cached template and texture. */
  clear(): void {
    for (const key of [...this.cache.keys()]) this.evict(key);
    for (const t of this.textures.values()) t.then((tex) => tex.dispose()).catch(() => {});
    this.textures.clear();
  }

  cachedKeys(): string[] {
    return [...this.cache.keys()];
  }
}

/** Shared across viewports so a model opened twice is fetched once. */
export const sharedModelManager = new ModelManager();

/** JSON with sorted object keys, so equal parameters give equal cache keys. */
export function stableStringify(v: unknown): string {
  if (v === null || typeof v !== "object") return JSON.stringify(v) ?? "null";
  if (Array.isArray(v)) return `[${v.map(stableStringify).join(",")}]`;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o)
    .sort()
    .filter((k) => o[k] !== undefined)
    .map((k) => `${JSON.stringify(k)}:${stableStringify(o[k])}`)
    .join(",")}}`;
}
