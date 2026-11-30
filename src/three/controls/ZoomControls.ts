import type { CameraControlsImpl } from "@react-three/drei";
import type * as THREE from "three";

/**
 * Step zoom used by toolbar buttons and the +/− keys. Perspective cameras
 * dolly (move closer); orthographic cameras change zoom. Both animate.
 */
export const ZOOM_STEP = 1.25;

export function zoomByFactor(controls: CameraControlsImpl, factor: number): void {
  const cam = controls.camera as THREE.OrthographicCamera;
  if (cam.isOrthographicCamera) controls.zoomTo(cam.zoom * factor, true);
  else controls.dollyTo(controls.distance / factor, true);
}
