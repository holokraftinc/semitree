import * as THREE from "three";
import type { CameraPreset, Vec3 } from "../types";

/**
 * Camera maths shared by CameraManager and tests. Orthographic cameras here
 * use R3F's default pixel frustum, so visible world height = canvas height / zoom.
 */

/** Visible world height at `distance` for a perspective camera. */
export function visibleHeight(distance: number, fovDeg: number): number {
  return 2 * distance * Math.tan(THREE.MathUtils.degToRad(fovDeg) / 2);
}

/** Orthographic zoom that matches what a perspective camera sees at `distance`. */
export function orthoZoomForDistance(distance: number, fovDeg: number, canvasHeightPx: number): number {
  const h = visibleHeight(distance, fovDeg);
  return h > 0 ? canvasHeightPx / h : 1;
}

/** Perspective distance that matches an orthographic zoom. */
export function distanceForOrthoZoom(zoom: number, fovDeg: number, canvasHeightPx: number): number {
  const h = canvasHeightPx / Math.max(zoom, 1e-6);
  return h / (2 * Math.tan(THREE.MathUtils.degToRad(fovDeg) / 2));
}

/** Distance at which a sphere of `radius` fills the view (with padding). */
export function fitDistance(radius: number, fovDeg: number, aspect: number, padding = 1.15): number {
  const vFov = THREE.MathUtils.degToRad(fovDeg);
  const hFov = 2 * Math.atan(Math.tan(vFov / 2) * aspect);
  const fov = Math.min(vFov, hFov);
  return (radius * padding) / Math.sin(fov / 2);
}

/** Generic presets from bounds, for models that don't define their own. */
export function presetsFromBounds(bounds: THREE.Box3): CameraPreset[] {
  const c = bounds.getCenter(new THREE.Vector3());
  const r = bounds.getBoundingSphere(new THREE.Sphere()).radius || 1;
  const d = r * 2.6;
  const t: Vec3 = [c.x, c.y, c.z];
  return [
    { id: "iso", name: "Isometric", position: [c.x + d * 0.62, c.y + d * 0.5, c.z + d * 0.62], target: t },
    { id: "front", name: "Front", position: [c.x, c.y, c.z + d], target: t },
    { id: "side", name: "Side", position: [c.x + d, c.y, c.z], target: t },
    { id: "top", name: "Top", position: [c.x, c.y + d, c.z + 0.001], target: t },
  ];
}

export function toVec3(v: THREE.Vector3): Vec3 {
  return [v.x, v.y, v.z];
}

export function approxEqualVec(a: Vec3, b: Vec3, eps = 1e-4): boolean {
  return Math.abs(a[0] - b[0]) < eps && Math.abs(a[1] - b[1]) < eps && Math.abs(a[2] - b[2]) < eps;
}
