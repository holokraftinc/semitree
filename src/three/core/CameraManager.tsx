"use client";

import { CameraControls, type CameraControlsImpl, OrthographicCamera, PerspectiveCamera } from "@react-three/drei";
import { useFrame, useThree } from "@react-three/fiber";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { useStore } from "zustand";
import type { CameraCommands, CameraPose, Engine } from "../engine";
import { getModel } from "../models/registry";
import type { Projection } from "../types";
import { configureCameraControls } from "../controls/CameraControls";
import { zoomByFactor } from "../controls/ZoomControls";
import { distanceForOrthoZoom, orthoZoomForDistance, toVec3, visibleHeight } from "../utils/cameraUtils";
const FOV = 40;

/**
 * CameraManager: perspective and orthographic cameras, the camera-controls rig
 * (orbit, pan, zoom, smooth transitions), presets, focus and reset.
 *
 * Input mapping (works for mouse, trackpad and touch):
 *  - Left drag / one finger: orbit.  Right drag / two-finger drag: pan.
 *  - Wheel, trackpad scroll or pinch, two-finger pinch: zoom (towards the cursor).
 * Selection is handled separately (SelectionControls) and only fires on a
 * click or tap without movement, so orbiting never selects by accident.
 */
/** Viewport aspect ratio that camera presets are framed for. */
const PRESET_ASPECT = 1.4;

export function CameraManager({ engine, bounds }: { engine: Engine; bounds: THREE.Box3 }) {
  const projection = useStore(engine.store, (s) => s.camera.projection);
  const modelId = useStore(engine.store, (s) => s.model.id);
  const size = useThree((s) => s.size);
  const invalidate = useThree((s) => s.invalidate);
  const [controls, setControls] = useState<CameraControlsImpl | null>(null);
  const radius = useMemo(
    () => (bounds.isEmpty() ? 10 : Math.max(bounds.getBoundingSphere(new THREE.Sphere()).radius, 1e-3)),
    [bounds],
  );

  // Last known pose, carried across projection switches and controls re-creation.
  const lastPose = useRef<CameraPose & { projection: Projection }>({
    ...(() => {
      const c = engine.store.getState().camera;
      return { position: c.position, target: c.target, zoom: c.zoom };
    })(),
    projection,
  });
  const throttle = useRef(0);

  const readPose = useCallback(
    (c: CameraControlsImpl): CameraPose => {
      const p = c.getPosition(new THREE.Vector3());
      const t = c.getTarget(new THREE.Vector3());
      const cam = c.camera as THREE.PerspectiveCamera | THREE.OrthographicCamera;
      return { position: toVec3(p), target: toVec3(t), zoom: (cam as THREE.OrthographicCamera).isOrthographicCamera ? cam.zoom : 1 };
    },
    [],
  );

  // Configure limits and input mapping for the model size and projection.
  useEffect(() => {
    if (!controls) return;
    configureCameraControls(controls, { orthographic: projection === "orthographic", radius, viewportHeight: size.height, fov: FOV });
  }, [controls, projection, radius, size.height]);

  // Restore the pose on a new controls instance (projection switch). Not on a
  // model-size change: the new model's default camera is already applied then.
  useEffect(() => {
    if (!controls) return;
    const ortho = projection === "orthographic";

    // Restore pose, converting between projections when needed.
    const pose = lastPose.current;
    const pos = new THREE.Vector3(...pose.position);
    const target = new THREE.Vector3(...pose.target);
    if (ortho) {
      const zoom =
        pose.projection === "orthographic" && pose.zoom
          ? pose.zoom
          : orthoZoomForDistance(pos.distanceTo(target), FOV, size.height || 600);
      controls.setLookAt(pos.x, pos.y, pos.z, target.x, target.y, target.z, false);
      controls.zoomTo(zoom, false);
    } else {
      if (pose.projection === "orthographic" && pose.zoom) {
        const dist = distanceForOrthoZoom(pose.zoom, FOV, size.height || 600);
        const dir = pos.clone().sub(target).normalize();
        pos.copy(target).addScaledVector(dir, dist);
      }
      controls.setLookAt(pos.x, pos.y, pos.z, target.x, target.y, target.z, false);
    }
    lastPose.current = { ...readPose(controls), projection };
    invalidate();

    const sync = (final: boolean) => {
      const pose = readPose(controls);
      lastPose.current = { ...pose, projection };
      const nowMs = performance.now();
      if (!final && nowMs - throttle.current < 150) return;
      throttle.current = nowMs;
      engine.store.getState().setCamera({ position: pose.position, target: pose.target, zoom: pose.zoom ?? 1, fov: FOV });
    };
    const onStart = () => {
      engine.store.getState().setCamera({ activePreset: null });
      // Grabbing the view stops auto-rotation.
      if (engine.runtime.getState().autoRotate) engine.runtime.setState({ autoRotate: false });
    };
    const onUpdate = () => sync(false);
    const onRest = () => sync(true);
    controls.addEventListener("controlstart", onStart);
    controls.addEventListener("update", onUpdate);
    controls.addEventListener("rest", onRest);
    controls.addEventListener("sleep", onRest);
    return () => {
      controls.removeEventListener("controlstart", onStart);
      controls.removeEventListener("update", onUpdate);
      controls.removeEventListener("rest", onRest);
      controls.removeEventListener("sleep", onRest);
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps -- size.height is read once for the conversion
  }, [controls, projection, engine, invalidate, readPose]);

  // Register commands for the engine API.
  useEffect(() => {
    if (!controls) return;
    const c = controls;
    const def = () => (modelId ? getModel(modelId)?.definition : undefined);
    const isOrtho = () => (controls.camera as THREE.OrthographicCamera).isOrthographicCamera === true;
    const commands: CameraCommands = {
      setPose(pose, animate) {
        const [px, py, pz] = pose.position, [tx, ty, tz] = pose.target;
        controls.setLookAt(px, py, pz, tx, ty, tz, animate);
        if (isOrtho() && pose.zoom && pose.zoom > 0) controls.zoomTo(pose.zoom, animate);
        lastPose.current = { position: pose.position, target: pose.target, zoom: pose.zoom, projection };
        invalidate();
      },
      focusBox(box, animate) {
        if (box.isEmpty()) return;
        const sphere = box.getBoundingSphere(new THREE.Sphere());
        sphere.radius = Math.max(sphere.radius * 1.15, radius * 0.01);
        controls.fitToSphere(sphere, animate);
        engine.store.getState().setCamera({ activePreset: null });
        invalidate();
      },
      reset(animate) {
        const d = def();
        if (!d) return;
        if (!commands.applyPreset(d.defaultCamera.id, animate)) applyLook(d.defaultCamera.position, d.defaultCamera.target, animate);
      },
      applyPreset(id, animate) {
        const d = def();
        const preset = d?.cameraPresets.find((p) => p.id === id) ?? (d?.defaultCamera.id === id ? d.defaultCamera : undefined);
        if (!preset) return false;
        applyLook(preset.position, preset.target, animate);
        engine.store.getState().setCamera({ activePreset: id });
        return true;
      },
      zoomBy(factor) {
        zoomByFactor(controls, factor);
        invalidate();
      },
      getPose() {
        return readPose(controls);
      },
      project(point) {
        const v = point.clone().project(controls.camera);
        return { x: ((v.x + 1) / 2) * size.width, y: ((1 - v.y) / 2) * size.height, visible: v.z > -1 && v.z < 1 };
      },
      setEnabled(enabled) {
        controls.enabled = enabled;
      },
      enter(presetId, scale) {
        const d = def();
        if (!d) return;
        const preset = (presetId && d.cameraPresets.find((p) => p.id === presetId)) || d.defaultCamera;
        const t = new THREE.Vector3(...preset.target);
        const start = new THREE.Vector3(...preset.position).sub(t).multiplyScalar(scale).add(t);
        // Allow the start pose outside the normal zoom limits for the length of the transition.
        const { minDistance, maxDistance, smoothTime } = c;
        c.minDistance = Math.min(minDistance, t.distanceTo(start) * 0.5);
        c.maxDistance = Math.max(maxDistance, t.distanceTo(start) * 2);
        c.setLookAt(start.x, start.y, start.z, t.x, t.y, t.z, false);
        c.smoothTime = 0.55;
        applyLook(preset.position, preset.target, true);
        engine.store.getState().setCamera({ activePreset: preset.id });
        const restore = () => {
          c.minDistance = minDistance;
          c.maxDistance = maxDistance;
          c.smoothTime = smoothTime;
          c.removeEventListener("rest", restore);
        };
        c.addEventListener("rest", restore);
        setTimeout(restore, 2500);
      },
      unitsPerPixel() {
        const h = size.height || 1;
        const cam = c.camera as THREE.PerspectiveCamera | THREE.OrthographicCamera;
        if ((cam as THREE.OrthographicCamera).isOrthographicCamera) {
          const o = cam as THREE.OrthographicCamera;
          return (o.top - o.bottom) / o.zoom / h;
        }
        return visibleHeight(c.distance, FOV) / h;
      },
    };
    function applyLook(position: [number, number, number], target: [number, number, number], animate: boolean) {
      // Presets are authored for landscape views (about 1.4:1 or wider); move back on narrower
      // viewports, such as portrait screens or a viewport between side panels, so the model still fits.
      const aspect = size.width / Math.max(1, size.height);
      if (aspect < PRESET_ASPECT) {
        const t = new THREE.Vector3(...target);
        const p = new THREE.Vector3(...position).sub(t).multiplyScalar(Math.min(2.2, PRESET_ASPECT / aspect)).add(t);
        position = [p.x, p.y, p.z];
      }
      c.setLookAt(...position, ...target, animate);
      if (isOrtho()) {
        const dist = new THREE.Vector3(...position).distanceTo(new THREE.Vector3(...target));
        c.zoomTo(orthoZoomForDistance(dist, FOV, size.height || 600), animate);
      }
      if (!animate) lastPose.current = { ...readPose(c), projection: engine.store.getState().camera.projection };
      invalidate();
    }
    engine.internal.camera = commands;
    return () => {
      if (engine.internal.camera === commands) engine.internal.camera = null;
    };
  }, [controls, engine, modelId, projection, radius, size, invalidate, readPose]);

  // Auto-rotate (toolbar "Rotate"): a slow turn around the target.
  useFrame((_, delta) => {
    if (!controls || !engine.runtime.getState().autoRotate) return;
    controls.rotate(Math.min(delta, 0.1) * 0.35, 0, false);
    invalidate();
  });

  const near = radius * 0.004;
  const far = radius * 80;
  const initial = lastPose.current.position;
  return (
    <>
      <PerspectiveCamera makeDefault={projection === "perspective"} fov={FOV} near={near} far={far} position={initial} />
      <OrthographicCamera makeDefault={projection === "orthographic"} near={-far} far={far} position={initial} zoom={1} />
      <CameraControls ref={setControls} makeDefault />
    </>
  );
}
