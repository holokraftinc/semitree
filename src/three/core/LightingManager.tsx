"use client";

import { Environment, Lightformer } from "@react-three/drei";
import { useLayoutEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import type { QualityTier } from "../utils/webgl";

/**
 * LightingManager: the shared "engineering lab" lighting rig, scaled to the
 * model. Ambient + hemisphere fill, a shadow-casting key light, fill and rim
 * lights, and a procedural studio environment for reflections on metals
 * (generated on the GPU from light formers, no HDR download).
 */
export function LightingManager({
  bounds,
  quality,
  mode = "dark",
}: {
  bounds: THREE.Box3;
  quality: QualityTier;
  /** Backdrop the rig is tuned for: a light backdrop needs more neutral fill and less coloured rim light. */
  mode?: "light" | "dark";
}) {
  const { center, radius } = useMemo(() => {
    const sphere = bounds.isEmpty() ? new THREE.Sphere(new THREE.Vector3(), 10) : bounds.getBoundingSphere(new THREE.Sphere());
    return { center: sphere.center.clone(), radius: Math.max(sphere.radius, 1e-3) };
  }, [bounds]);
  const key = useRef<THREE.DirectionalLight>(null);
  const target = useMemo(() => new THREE.Object3D(), []);

  useLayoutEffect(() => {
    target.position.copy(center);
    target.updateMatrixWorld();
    const light = key.current;
    if (!light) return;
    light.target = target;
    const cam = light.shadow.camera;
    const r = radius * 1.4;
    cam.left = -r;
    cam.right = r;
    cam.top = r;
    cam.bottom = -r;
    cam.near = radius * 0.1;
    cam.far = radius * 8;
    cam.updateProjectionMatrix();
    light.shadow.bias = -0.0004;
    light.shadow.normalBias = radius * 0.004;
    light.shadow.needsUpdate = true;
  }, [center, radius, target]);

  const isLight = mode === "light";
  const shadows = quality !== "low";
  const mapSize = quality === "high" ? 2048 : 1024;
  const at = (x: number, y: number, z: number): [number, number, number] => [
    center.x + x * radius,
    center.y + y * radius,
    center.z + z * radius,
  ];

  return (
    <>
      <primitive object={target} />
      <ambientLight intensity={isLight ? 0.38 : 0.22} />
      {isLight ? <hemisphereLight args={[0xffffff, 0xcbd5e1, 0.75]} /> : <hemisphereLight args={[0xc7d2fe, 0x0b1220, 0.45]} />}
      <directionalLight
        ref={key}
        position={at(1.6, 2.6, 1.9)}
        intensity={2.4}
        castShadow={shadows}
        shadow-mapSize-width={mapSize}
        shadow-mapSize-height={mapSize}
      />
      <directionalLight position={at(-2, 1, -1.2)} intensity={isLight ? 0.6 : 0.55} color={isLight ? 0xf1f5f9 : 0xbfdbfe} />
      <directionalLight position={at(0, 1.2, -2.6)} intensity={isLight ? 0.45 : 0.8} color={isLight ? 0xe2e8f0 : 0x99f6e4} />
      {quality !== "low" && (
        <Environment resolution={quality === "high" ? 256 : 128} frames={1} background={false}>
          <Lightformer form="rect" intensity={2.2} position={[0, 5, -6]} scale={[10, 4, 1]} color="#e2e8f0" />
          <Lightformer form="rect" intensity={1.2} position={[-6, 2, 2]} rotation-y={Math.PI / 2} scale={[8, 3, 1]} color="#93c5fd" />
          <Lightformer form="rect" intensity={1.0} position={[6, 1, 2]} rotation-y={-Math.PI / 2} scale={[8, 3, 1]} color="#5eead4" />
          <Lightformer form="ring" intensity={1.5} position={[0, 6, 4]} scale={3} color="#ffffff" />
        </Environment>
      )}
    </>
  );
}
