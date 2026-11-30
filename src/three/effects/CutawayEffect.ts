import * as THREE from "three";
import type { CutawayState } from "../state/explorerStore";

/**
 * Cross-sectional cutaway with a single clipping plane, positioned across the
 * model's rest bounds. Materials opt in by setting `clippingPlanes`; the
 * renderer must have `localClippingEnabled = true` (RendererManager does).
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

/** Corners of the cut rectangle (for the on-screen plane outline). */
export function cutOutline(bounds: THREE.Box3, cut: CutawayState, pad = 0.04): THREE.Vector3[] {
  const p = cutPosition(bounds, cut);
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
