import * as THREE from "three";
import type { ResolvedComponentMeta, Vec3 } from "../types";
import { AnimatedValue } from "./AnimationSystem";

/**
 * Exploded views. Each component moves from its original (rest) position along
 * its own direction by `distance × factor`, relative to its parent. Because the
 * scene graph mirrors the component hierarchy, children ride along with their
 * parent and then separate within it, which keeps spatial relationships readable.
 */

export function explosionOffset(meta: Pick<ResolvedComponentMeta, "explode">, factor: number, out: Vec3 = [0, 0, 0]): Vec3 {
  const [x, y, z] = meta.explode.direction;
  const len = Math.hypot(x, y, z) || 1;
  const d = meta.explode.distance * Math.min(1, Math.max(0, factor));
  out[0] = (x / len) * d;
  out[1] = (y / len) * d;
  out[2] = (z / len) * d;
  return out;
}

/**
 * Explosion factor of one component: the global factor, or its layer's own
 * factor when that layer has been separated further on its own
 * ("individual layer separation"). Layers never explode less than the whole.
 */
export function componentFactor(
  meta: Pick<ResolvedComponentMeta, "layerId">,
  global: number,
  layers?: Readonly<Record<string, number>> | null,
): number {
  const own = layers?.[meta.layerId];
  return own === undefined ? global : Math.max(global, own);
}

/** Total world offset of a component at a given factor (sum over its ancestors). */
export function cumulativeOffset(
  id: string,
  components: Map<string, ResolvedComponentMeta>,
  factor: number,
  layers?: Readonly<Record<string, number>> | null,
): Vec3 {
  const total: Vec3 = [0, 0, 0];
  const tmp: Vec3 = [0, 0, 0];
  let cur: string | null = id;
  while (cur) {
    const meta = components.get(cur);
    if (!meta) break;
    explosionOffset(meta, componentFactor(meta, factor, layers), tmp);
    total[0] += tmp[0];
    total[1] += tmp[1];
    total[2] += tmp[2];
    cur = meta.parentId;
  }
  return total;
}

export interface ExplodableNode {
  meta: ResolvedComponentMeta;
  node: THREE.Object3D;
  restPosition: THREE.Vector3;
}

/**
 * Position nodes for the global `factor` and optional per-layer factors.
 * Returns true if anything moved.
 */
export function applyExplosion(
  nodes: Iterable<ExplodableNode>,
  factor: number,
  layers?: Readonly<Record<string, number>> | null,
): boolean {
  const off: Vec3 = [0, 0, 0];
  let moved = false;
  for (const n of nodes) {
    explosionOffset(n.meta, componentFactor(n.meta, factor, layers), off);
    const x = n.restPosition.x + off[0], y = n.restPosition.y + off[1], z = n.restPosition.z + off[2];
    if (n.node.position.x !== x || n.node.position.y !== y || n.node.position.z !== z) {
      n.node.position.set(x, y, z);
      moved = true;
    }
  }
  return moved;
}

/** Stable key of a per-layer factor map, to skip work when nothing changed. */
export function layerFactorsKey(layers?: Readonly<Record<string, number>> | null): string {
  if (!layers) return "";
  return Object.keys(layers)
    .filter((k) => layers[k] > 0)
    .sort()
    .map((k) => `${k}:${layers[k].toFixed(4)}`)
    .join("|");
}

/**
 * Animates per-layer explosion factors next to the global one. Each separated
 * layer gets its own eased value, so layers can be pulled out one at a time.
 */
export class LayerExplosionAnimator {
  private values = new Map<string, AnimatedValue>();
  constructor(public duration = 0.9) {}

  /** Move towards `targets` (layers not listed go back to 0, then are dropped). */
  set(targets: Readonly<Record<string, number>>, immediate = false): void {
    for (const [id, v] of this.values) {
      if (!(id in targets)) {
        v.duration = this.duration;
        v.set(0, immediate);
        if (immediate) this.values.delete(id);
      }
    }
    for (const [id, t] of Object.entries(targets)) {
      let v = this.values.get(id);
      if (!v) {
        v = new AnimatedValue(0, this.duration);
        this.values.set(id, v);
      }
      v.duration = this.duration;
      v.set(t, immediate);
    }
  }

  /** Advance all layers. Returns true while any is still moving. */
  tick(dt: number): boolean {
    let moving = false;
    for (const [id, v] of this.values) {
      v.tick(dt);
      if (v.animating) moving = true;
      else if (v.target === 0) this.values.delete(id);
    }
    return moving;
  }

  get animating(): boolean {
    for (const v of this.values.values()) if (v.animating) return true;
    return false;
  }

  /** Current eased factors, or null when no layer is separated. */
  current(): Record<string, number> | null {
    if (this.values.size === 0) return null;
    const out: Record<string, number> = {};
    for (const [id, v] of this.values) out[id] = v.value;
    return out;
  }
}
