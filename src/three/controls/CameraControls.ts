import { CameraControlsImpl } from "@react-three/drei";
import { orthoZoomForDistance } from "../utils/cameraUtils";

const { ACTION } = CameraControlsImpl;

/**
 * Input mapping for the engine camera rig (camera-controls via Drei).
 *  - Mouse: left orbit, right pan, wheel / middle zoom.
 *  - Trackpad: two-finger scroll and pinch zoom (wheel events), click-drag orbit.
 *  - Touch: one finger orbit, two fingers pinch-zoom + pan, three fingers pan.
 * Zoom goes towards the cursor. Orthographic views zoom instead of dolly.
 */
export function configureCameraControls(
  controls: CameraControlsImpl,
  opts: { orthographic: boolean; radius: number; viewportHeight: number; fov: number },
): void {
  const { orthographic: ortho, radius } = opts;
  controls.mouseButtons.left = ACTION.ROTATE;
  controls.mouseButtons.right = ACTION.TRUCK;
  controls.mouseButtons.middle = ortho ? ACTION.ZOOM : ACTION.DOLLY;
  controls.mouseButtons.wheel = ortho ? ACTION.ZOOM : ACTION.DOLLY;
  controls.touches.one = ACTION.TOUCH_ROTATE;
  controls.touches.two = ortho ? ACTION.TOUCH_ZOOM_TRUCK : ACTION.TOUCH_DOLLY_TRUCK;
  controls.touches.three = ACTION.TOUCH_TRUCK;
  controls.dollyToCursor = true;
  controls.smoothTime = 0.25;
  controls.draggingSmoothTime = 0.06;
  controls.minDistance = radius * 0.02;
  controls.maxDistance = radius * 15;
  const fitZoom = orthoZoomForDistance(radius * 3, opts.fov, opts.viewportHeight || 600);
  controls.minZoom = fitZoom / 12;
  controls.maxZoom = fitZoom * 80;
}
