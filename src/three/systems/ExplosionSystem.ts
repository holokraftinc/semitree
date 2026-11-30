import * as THREE from "three";
import type { ResolvedComponentMeta, Vec3 } from "../types";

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

/** Total world offset of a component at a given factor (sum over its ancestors). */
export function cumulativeOffset(
  id: string,
  components: Map<string, ResolvedComponentMeta>,
  factor: number,
): Vec3 {
  const total: Vec3 = [0, 0, 0];
  const tmp: Vec3 = [0, 0, 0];
  let cur: string | null = id;
  while (cur) {
    const meta = components.get(cur);
    if (!meta) break;
    explosionOffset(meta, factor, tmp);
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

/** Position nodes for `factor`. Returns true if anything moved. */
export function applyExplosion(nodes: Iterable<ExplodableNode>, factor: number): boolean {
  const off: Vec3 = [0, 0, 0];
  let moved = false;
  for (const n of nodes) {
    explosionOffset(n.meta, factor, off);
    const x = n.restPosition.x + off[0], y = n.restPosition.y + off[1], z = n.restPosition.z + off[2];
    if (n.node.position.x !== x || n.node.position.y !== y || n.node.position.z !== z) {
      n.node.position.set(x, y, z);
      moved = true;
    }
  }
  return moved;
}
