"use client";

import { Grid } from "@react-three/drei";
import { useMemo } from "react";
import * as THREE from "three";
import type { ModelGridSpec } from "../types";
import { DARK_ENGINE_THEME, type EngineTheme } from "../theme";

/**
 * The lab backdrop: a plain background in the theme's colour, a subtle
 * measurement grid at the model's base, and a shadow-catcher floor. Shared by
 * every laboratory so they look like one instrument.
 */
export const LAB_BACKGROUND = DARK_ENGINE_THEME.background;

export function SceneEnvironment({
  bounds,
  grid,
  theme = DARK_ENGINE_THEME,
}: {
  bounds: THREE.Box3;
  grid: ModelGridSpec;
  theme?: EngineTheme;
}) {
  const { y, size } = useMemo(() => {
    if (bounds.isEmpty()) return { y: 0, size: grid.fadeDistance };
    const s = bounds.getSize(new THREE.Vector3());
    return { y: bounds.min.y, size: Math.max(s.x, s.z) * 6 };
  }, [bounds, grid.fadeDistance]);
  const eps = size * 1e-4;
  return (
    <>
      <color attach="background" args={[theme.background]} />
      <fog attach="fog" args={[theme.background, grid.fadeDistance * 0.6, grid.fadeDistance * 1.6]} />
      <Grid
        position={[0, y - eps * 2, 0]}
        infiniteGrid
        cellSize={grid.cellSize}
        sectionSize={grid.sectionSize}
        cellThickness={0.6}
        sectionThickness={1}
        cellColor={theme.gridCell}
        sectionColor={theme.gridSection}
        fadeDistance={grid.fadeDistance}
        fadeStrength={1.4}
        followCamera={false}
      />
      <mesh rotation-x={-Math.PI / 2} position={[0, y - eps, 0]} receiveShadow renderOrder={-1}>
        <planeGeometry args={[size, size]} />
        <shadowMaterial transparent opacity={theme.shadowOpacity} depthWrite={false} />
      </mesh>
    </>
  );
}
