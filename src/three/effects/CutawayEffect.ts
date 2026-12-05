import * as THREE from "three";
import type { CutawayState } from "../state/explorerStore";

/**
 * Cutaway and cross-section with clipping planes, positioned across the
 * model's rest bounds. Materials opt in by setting `clippingPlanes`; the
 * renderer must have `localClippingEnabled = true` (RendererManager does).
 *
 * - "cut": one plane removes everything on one side (a cutaway).
 * - "section": two facing planes keep only a slab around the cut position,
 *   so the learner sees a thin cross-section of every layer at that place.
 *   Three.js keeps a fragment only where every plane keeps it.
 */

const AXES = { x: new THREE.Vector3(1, 0, 0), y: new THREE.Vector3(0, 1, 0), z: new THREE.Vector3(0, 0, 1) };

/** World position of the cut along its axis. */
export function cutPosition(bounds: THREE.Box3, cut: CutawayState): number {
  const min = bounds.min[cut.axis], max = bounds.max[cut.axis];
  return min + (max - min) * cut.offset;
}

/**
 * Update `plane` in place. Default keeps the half below the cut (removes the
 * +axis side, which faces the default camera); `flip` keeps the other half.
 */
export function updateCutPlane(plane: THREE.Plane, bounds: THREE.Box3, cut: CutawayState): THREE.Plane {
  const p = cutPosition(bounds, cut);
  const n = AXES[cut.axis].clone().multiplyScalar(cut.flip ? 1 : -1);
  // distanceToPoint(q) = n·q + constant; keep where >= 0.
  plane.set(n, cut.flip ? -p : p);
  return plane;
}

/** Positions of the two section faces along the axis (low, high). */
export function sectionBounds(bounds: THREE.Box3, cut: CutawayState): [number, number] {
  const min = bounds.min[cut.axis], max = bounds.max[cut.axis];
  const p = cutPosition(bounds, cut);
  const half = ((max - min) * Math.min(1, Math.max(0.01, cut.thickness ?? 0.12))) / 2;
  return [p - half, p + half];
}

/**
 * Update the clipping planes for the cut style and return how many are active
 * (1 for "cut", 2 for "section"). `planes` must hold at least two planes.
 */
export function updateCutPlanes(planes: THREE.Plane[], bounds: THREE.Box3, cut: CutawayState): number {
  if (cut.style !== "section") {
    updateCutPlane(planes[0], bounds, cut);
    return 1;
  }
  const [lo, hi] = sectionBounds(bounds, cut);
  const axis = AXES[cut.axis];
  // Keep n·q + c >= 0: q ≥ lo on the first plane, q ≤ hi on the second.
  planes[0].set(axis.clone(), -lo);
  planes[1].set(axis.clone().multiplyScalar(-1), hi);
  return 2;
}

/** Corners of the cut rectangle (for the on-screen plane outline). */
export function cutOutline(bounds: THREE.Box3, cut: CutawayState, pad = 0.04, at?: number): THREE.Vector3[] {
  const p = at ?? cutPosition(bounds, cut);
  const size = bounds.getSize(new THREE.Vector3());
  const min = bounds.min.clone().addScaledVector(size, -pad);
  const max = bounds.max.clone().addScaledVector(size, pad);
  const pts: THREE.Vector3[] = [];
  if (cut.axis === "x") {
    pts.push(new THREE.Vector3(p, min.y, min.z), new THREE.Vector3(p, max.y, min.z), new THREE.Vector3(p, max.y, max.z), new THREE.Vector3(p, min.y, max.z));
  } else if (cut.axis === "y") {
    pts.push(new THREE.Vector3(min.x, p, min.z), new THREE.Vector3(max.x, p, min.z), new THREE.Vector3(max.x, p, max.z), new THREE.Vector3(min.x, p, max.z));
  } else {
    pts.push(new THREE.Vector3(min.x, min.y, p), new THREE.Vector3(max.x, min.y, p), new THREE.Vector3(max.x, max.y, p), new THREE.Vector3(min.x, max.y, p));
  }
  pts.push(pts[0].clone());
  return pts;
}

/** Outline loops for the current style: one rectangle for a cut, two for a section. */
export function cutOutlines(bounds: THREE.Box3, cut: CutawayState, pad = 0.04): THREE.Vector3[][] {
  if (cut.style !== "section") return [cutOutline(bounds, cut, pad)];
  const [lo, hi] = sectionBounds(bounds, cut);
  return [cutOutline(bounds, cut, pad, lo), cutOutline(bounds, cut, pad, hi)];
}

/** Line-segment pairs for a set of closed loops (for THREE.LineSegments). */
export function loopsToSegments(loops: THREE.Vector3[][]): THREE.Vector3[] {
  const out: THREE.Vector3[] = [];
  for (const loop of loops) for (let i = 0; i + 1 < loop.length; i++) out.push(loop[i], loop[i + 1]);
  return out;
}
