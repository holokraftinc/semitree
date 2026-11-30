"use client";

import { Grid } from "@react-three/drei";
import { useMemo } from "react";
import * as THREE from "three";
import type { ModelGridSpec } from "../types";

/**
 * The lab backdrop: dark engineering background, a subtle measurement grid at
 * the model's base, and a shadow-catcher floor. Shared by every laboratory so
 * they look like one instrument.
 */
export const LAB_BACKGROUND = "#070b14";

export function SceneEnvironment({ bounds, grid }: { bounds: THREE.Box3; grid: ModelGridSpec }) {
  const { y, size } = useMemo(() => {
    if (bounds.isEmpty()) return { y: 0, size: grid.fadeDistance };
    const s = bounds.getSize(new THREE.Vector3());
    return { y: bounds.min.y, size: Math.max(s.x, s.z) * 6 };
  }, [bounds, grid.fadeDistance]);
  const eps = size * 1e-4;
  return (
    <>
      <color attach="background" args={[LAB_BACKGROUND]} />
      <fog attach="fog" args={[LAB_BACKGROUND, grid.fadeDistance * 0.6, grid.fadeDistance * 1.6]} />
      <Grid
        position={[0, y - eps * 2, 0]}
        infiniteGrid
        cellSize={grid.cellSize}
        sectionSize={grid.sectionSize}
        cellThickness={0.6}
        sectionThickness={1}
        cellColor="#1b2536"
        sectionColor="#2b3a52"
        fadeDistance={grid.fadeDistance}
        fadeStrength={1.4}
        followCamera={false}
      />
      <mesh rotation-x={-Math.PI / 2} position={[0, y - eps, 0]} receiveShadow renderOrder={-1}>
        <planeGeometry args={[size, size]} />
        <shadowMaterial transparent opacity={0.38} depthWrite={false} />
      </mesh>
    </>
  );
}
