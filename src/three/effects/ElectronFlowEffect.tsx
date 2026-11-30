"use client";

import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo } from "react";
import * as THREE from "three";
import type { EffectParams, ElectronFlowSpec } from "../types";

/**
 * Electron flow: GPU-animated particles moving along lanes (custom shader,
 * one draw call). It is an illustration of where current flows, not a
 * simulation of carrier transport; the model's fidelity note says so.
 */

const vertexShader = /* glsl */ `
  attribute vec3 aFrom;
  attribute vec3 aDir;
  attribute vec3 aOffset;
  attribute float aSeed;
  uniform float uTime;
  uniform float uSpeed;
  uniform float uSize;
  uniform float uPixelRatio;
  uniform float uDensity;
  varying float vFade;
  void main() {
    float len = max(length(aDir), 1e-4);
    float t = fract(aSeed + uTime * uSpeed / len);
    vec3 p = aFrom + aDir * t + aOffset;
    // uDensity hides a share of the particles (carrier density); aSeed is uniform in 0..1.
    vFade = smoothstep(0.0, 0.08, t) * (1.0 - smoothstep(0.92, 1.0, t)) * step(aSeed, uDensity);
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    gl_Position = projectionMatrix * mv;
    gl_PointSize = uSize * uPixelRatio;
  }
`;

const fragmentShader = /* glsl */ `
  uniform vec3 uColor;
  varying float vFade;
  void main() {
    vec2 c = gl_PointCoord - 0.5;
    float d = length(c);
    if (d > 0.5) discard;
    float a = smoothstep(0.5, 0.0, d) * vFade;
    gl_FragColor = vec4(uColor * (0.7 + 0.6 * a), a);
  }
`;

export function buildElectronFlowGeometry(spec: ElectronFlowSpec, seed = 7): THREE.BufferGeometry {
  const n = spec.lanes.length * spec.particlesPerLane;
  const from = new Float32Array(n * 3), dir = new Float32Array(n * 3), off = new Float32Array(n * 3), seeds = new Float32Array(n);
  let s = seed;
  const rand = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  let i = 0;
  for (const lane of spec.lanes) {
    for (let k = 0; k < spec.particlesPerLane; k++, i++) {
      from.set(lane.from, i * 3);
      dir.set([lane.to[0] - lane.from[0], lane.to[1] - lane.from[1], lane.to[2] - lane.from[2]], i * 3);
      off.set([(rand() - 0.5) * spec.spread * 2, (rand() - 0.5) * spec.spread * 2, (rand() - 0.5) * spec.spread * 2], i * 3);
      seeds[i] = rand();
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(from.slice(), 3));
  g.setAttribute("aFrom", new THREE.BufferAttribute(from, 3));
  g.setAttribute("aDir", new THREE.BufferAttribute(dir, 3));
  g.setAttribute("aOffset", new THREE.BufferAttribute(off, 3));
  g.setAttribute("aSeed", new THREE.BufferAttribute(seeds, 1));
  // Bounds cover the lanes so frustum culling never hides moving particles.
  g.boundingSphere = new THREE.Sphere();
  const box = new THREE.Box3();
  for (const lane of spec.lanes) box.expandByPoint(new THREE.Vector3(...lane.from)).expandByPoint(new THREE.Vector3(...lane.to));
  box.expandByScalar(spec.spread * 2);
  box.getBoundingSphere(g.boundingSphere);
  return g;
}

export function ElectronFlowEffect({
  spec,
  parent,
  active,
  isVisible,
  params,
}: {
  spec: ElectronFlowSpec;
  parent: THREE.Object3D | null;
  active: boolean;
  /** Whether the component the effect is attached to is currently shown. */
  isVisible: () => boolean;
  /** Live adjustments from the host. */
  params?: () => EffectParams | undefined;
}) {
  const invalidate = useThree((s) => s.invalidate);
  const dpr = useThree((s) => s.viewport.dpr);
  const { points, material } = useMemo(() => {
    const material = new THREE.ShaderMaterial({
      name: "electron-flow",
      uniforms: {
        uTime: { value: 0 },
        uSpeed: { value: spec.speed },
        uSize: { value: spec.size },
        uPixelRatio: { value: 1 },
        uDensity: { value: 1 },
        uColor: { value: new THREE.Color(0x5eead4) },
      },
      vertexShader,
      fragmentShader,
      transparent: true,
      depthWrite: false,
      depthTest: false,
      blending: THREE.AdditiveBlending,
    });
    const points = new THREE.Points(buildElectronFlowGeometry(spec), material);
    points.name = "__electron_flow";
    points.userData.isOverlay = true;
    points.renderOrder = 20;
    points.raycast = () => {};
    return { points, material };
  }, [spec]);

  useEffect(() => {
    if (!parent) return;
    // Lanes are in model coordinates; the parent is a component whose rest position is the origin of that space.
    parent.add(points);
    return () => {
      parent.remove(points);
    };
  }, [parent, points]);

  useEffect(
    () => () => {
      points.geometry.dispose();
      material.dispose();
    },
    [points, material],
  );

  useEffect(() => {
    material.uniforms.uPixelRatio.value = dpr;
  }, [dpr, material]);

  useFrame((_, delta) => {
    const p = params?.();
    const density = p?.intensity ?? 1;
    points.visible = active && !!parent && isVisible() && density > 0;
    if (!points.visible) return;
    material.uniforms.uDensity.value = density;
    material.uniforms.uTime.value += Math.min(delta, 0.1) * (p?.rate ?? 1);
    invalidate();
  });
  return null;
}

