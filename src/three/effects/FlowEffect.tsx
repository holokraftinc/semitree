"use client";

import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo } from "react";
import * as THREE from "three";
import type { EffectParams, FieldSpec, FlowPoint, FlowSpec } from "../types";

/**
 * Conceptual flow effects: particles moving along polylines (heat, signals,
 * charge carriers) and animated field lines with arrowheads. Paths are in
 * model coordinates; a point can follow a component so a path stays connected
 * when the model explodes. These are illustrations: speeds, densities and
 * colours are not measured quantities.
 */

/** Model-space offset of a component from its rest place (from SceneManager). */
export type DisplacementFn = (componentId: string, out: THREE.Vector3) => THREE.Vector3;

const tmp = new THREE.Vector3();

/** Current position of a flow point. Pure apart from `displace`. */
export function resolveFlowPoint(pt: FlowPoint, displace: DisplacementFn | null, out = new THREE.Vector3()): THREE.Vector3 {
  if (Array.isArray(pt)) return out.set(pt[0], pt[1], pt[2]);
  out.set(pt.p[0], pt.p[1], pt.p[2]);
  if (displace) out.add(displace(pt.c, tmp));
  return out;
}

/** Point at fraction `t` (0..1) of a polyline's length. Pure. */
export function pointAlong(points: THREE.Vector3[], cumulative: number[], t: number, out = new THREE.Vector3()): THREE.Vector3 {
  const total = cumulative[cumulative.length - 1];
  if (total <= 0) return out.copy(points[0]);
  const d = t * total;
  let i = 1;
  while (i < cumulative.length - 1 && cumulative[i] < d) i++;
  const seg = cumulative[i] - cumulative[i - 1] || 1;
  return out.copy(points[i - 1]).lerp(points[i], (d - cumulative[i - 1]) / seg);
}

export function cumulativeLengths(points: THREE.Vector3[]): number[] {
  const out = [0];
  for (let i = 1; i < points.length; i++) out.push(out[i - 1] + points[i].distanceTo(points[i - 1]));
  return out;
}

function seeded(seed: number) {
  let s = seed;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}

const flowVertex = /* glsl */ `
  attribute float aT;
  uniform float uSize;
  uniform float uPixelRatio;
  varying float vT;
  void main() {
    vT = aT;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mv;
    gl_PointSize = uSize * uPixelRatio;
  }
`;
const flowFragment = /* glsl */ `
  uniform vec3 uColor;
  uniform vec3 uColorEnd;
  uniform float uOpacity;
  varying float vT;
  void main() {
    float d = length(gl_PointCoord - 0.5);
    if (d > 0.5) discard;
    float fade = smoothstep(0.0, 0.06, vT) * (1.0 - smoothstep(0.94, 1.0, vT));
    float a = smoothstep(0.5, 0.05, d) * fade * uOpacity;
    vec3 c = mix(uColor, uColorEnd, vT);
    gl_FragColor = vec4(c * (0.75 + 0.5 * a), a);
  }
`;

interface EffectCommon {
  parent: THREE.Object3D | null;
  active: boolean;
  levelId: string | null;
  isVisible: () => boolean;
  displace: DisplacementFn | null;
  /** Live adjustments from the host. */
  params?: () => EffectParams | undefined;
}

function levelOk(levels: string[] | undefined, levelId: string | null) {
  return !levels || (levelId !== null && levels.includes(levelId));
}

export function FlowEffect({ spec, parent, active, levelId, isVisible, displace, params }: EffectCommon & { spec: FlowSpec }) {
  const invalidate = useThree((s) => s.invalidate);
  const dpr = useThree((s) => s.viewport.dpr);
  // Particle sizes are authored for a ~700 px viewport; shrink them on small screens so they stay dots.
  const viewScale = useThree((s) => Math.min(1, Math.max(0.5, Math.min(s.size.width, s.size.height) / 700)));
  const built = useMemo(() => {
    const rand = seeded(11);
    const n = spec.paths.length * spec.particlesPerPath;
    const positions = new Float32Array(n * 3);
    const ts = new Float32Array(n);
    const seeds = new Float32Array(n);
    const offsets = new Float32Array(n * 3);
    const pathOf = new Uint16Array(n);
    let i = 0;
    spec.paths.forEach((_, p) => {
      for (let k = 0; k < spec.particlesPerPath; k++, i++) {
        pathOf[i] = p;
        seeds[i] = (k + rand() * 0.8) / spec.particlesPerPath;
        offsets.set([(rand() - 0.5) * 2 * spec.spread, (rand() - 0.5) * 2 * spec.spread, (rand() - 0.5) * 2 * spec.spread], i * 3);
      }
    });
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3).setUsage(THREE.DynamicDrawUsage));
    geometry.setAttribute("aT", new THREE.BufferAttribute(ts, 1).setUsage(THREE.DynamicDrawUsage));
    const material = new THREE.ShaderMaterial({
      name: `flow-${spec.id}`,
      uniforms: {
        uSize: { value: spec.size },
        uPixelRatio: { value: 1 },
        uOpacity: { value: 1 },
        uColor: { value: new THREE.Color(spec.color) },
        uColorEnd: { value: new THREE.Color(spec.colorEnd ?? spec.color) },
      },
      vertexShader: flowVertex,
      fragmentShader: flowFragment,
      transparent: true,
      depthWrite: false,
      depthTest: spec.occluded ?? false,
      blending: THREE.AdditiveBlending,
    });
    const points = new THREE.Points(geometry, material);
    points.name = `__flow_${spec.id}`;
    points.userData.isOverlay = true;
    points.renderOrder = 22;
    points.frustumCulled = false;
    points.raycast = () => {};
    points.visible = false;
    const pathPoints = spec.paths.map((p) => p.map(() => new THREE.Vector3()));
    return { points, material, geometry, seeds, offsets, pathOf, pathPoints, time: { value: 0 } };
  }, [spec]);

  useEffect(() => {
    if (!parent) return;
    parent.add(built.points);
    return () => {
      parent.remove(built.points);
    };
  }, [parent, built]);
  useEffect(
    () => () => {
      built.geometry.dispose();
      built.material.dispose();
    },
    [built],
  );
  useEffect(() => {
    built.material.uniforms.uPixelRatio.value = dpr * viewScale;
  }, [dpr, viewScale, built]);

  useFrame((_, delta) => {
    const fp = params?.();
    const density = fp?.intensity ?? 1;
    const show = active && !!parent && levelOk(spec.levels, levelId) && isVisible() && density > 0;
    built.points.visible = show;
    if (!show) return;
    built.time.value += Math.min(delta, 0.1) * (fp?.rate ?? 1);
    const shown = Math.round(built.seeds.length * density);
    const cum = spec.paths.map((path, p) => {
      path.forEach((pt, j) => resolveFlowPoint(pt, displace, built.pathPoints[p][j]));
      return cumulativeLengths(built.pathPoints[p]);
    });
    const pos = built.geometry.getAttribute("position") as THREE.BufferAttribute;
    const ts = built.geometry.getAttribute("aT") as THREE.BufferAttribute;
    const v = new THREE.Vector3();
    for (let i = 0; i < built.seeds.length; i++) {
      const p = built.pathOf[i];
      const len = cum[p][cum[p].length - 1] || 1;
      const t = ((((built.seeds[i] + (built.time.value * spec.speed) / len) % 1) + 1) % 1); // negative rates run backwards
      pointAlong(built.pathPoints[p], cum[p], t, v);
      pos.setXYZ(i, v.x + built.offsets[i * 3], v.y + built.offsets[i * 3 + 1], v.z + built.offsets[i * 3 + 2]);
      // Hidden particles get t < 0, which the fragment shader fades to nothing. Spread the hidden ones across paths.
      ts.setX(i, (i * 0.618034) % 1 < shown / built.seeds.length ? t : -1);
    }
    pos.needsUpdate = true;
    ts.needsUpdate = true;
    invalidate();
  });
  return null;
}

const fieldVertex = /* glsl */ `
  attribute float aDist;
  varying float vDist;
  void main() {
    vDist = aDist;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;
const fieldFragment = /* glsl */ `
  uniform vec3 uColor;
  uniform float uTime;
  uniform float uDash;
  uniform float uStrength;
  varying float vDist;
  void main() {
    // Moving dashes show the field direction; arrowheads carry aDist < 0 and stay solid.
    float on = vDist < 0.0 ? 1.0 : step(0.45, fract(vDist / uDash - uTime));
    gl_FragColor = vec4(uColor, (0.35 + 0.55 * on) * uStrength);
  }
`;

/** Line segments (pairs) for field lines plus arrowheads. `aDist` is the distance along each line, -1 for arrowheads. */
export function buildFieldSegments(lines: THREE.Vector3[][], arrow: number): { positions: number[]; dist: number[] } {
  const positions: number[] = [];
  const dist: number[] = [];
  const up = new THREE.Vector3(0, 1, 0), side = new THREE.Vector3(1, 0, 0);
  for (const line of lines) {
    let d = 0;
    for (let i = 1; i < line.length; i++) {
      const a = line[i - 1], b = line[i];
      positions.push(a.x, a.y, a.z, b.x, b.y, b.z);
      dist.push(d, d + a.distanceTo(b));
      d += a.distanceTo(b);
    }
    if (line.length >= 2 && arrow > 0) {
      const tip = line[line.length - 1];
      const dir = tip.clone().sub(line[line.length - 2]).normalize();
      const perp = new THREE.Vector3().crossVectors(dir, Math.abs(dir.y) > 0.9 ? side : up).normalize();
      for (const s of [1, -1]) {
        const wing = tip.clone().addScaledVector(dir, -arrow).addScaledVector(perp, (s * arrow) / 2);
        positions.push(tip.x, tip.y, tip.z, wing.x, wing.y, wing.z);
        dist.push(-1, -1);
      }
    }
  }
  return { positions, dist };
}

export function FieldEffect({ spec, parent, active, levelId, isVisible, displace, params }: EffectCommon & { spec: FieldSpec }) {
  const invalidate = useThree((s) => s.invalidate);
  const built = useMemo(() => {
    const geometry = new THREE.BufferGeometry();
    const material = new THREE.ShaderMaterial({
      name: `field-${spec.id}`,
      uniforms: { uColor: { value: new THREE.Color(spec.color) }, uTime: { value: 0 }, uDash: { value: spec.arrow * 1.6 }, uStrength: { value: 1 } },
      vertexShader: fieldVertex,
      fragmentShader: fieldFragment,
      transparent: true,
      depthWrite: false,
      depthTest: false,
    });
    const lines = new THREE.LineSegments(geometry, material);
    lines.name = `__field_${spec.id}`;
    lines.userData.isOverlay = true;
    lines.renderOrder = 21;
    lines.frustumCulled = false;
    lines.raycast = () => {};
    lines.visible = false;
    return { lines, geometry, material, last: "" };
  }, [spec]);

  useEffect(() => {
    if (!parent) return;
    parent.add(built.lines);
    return () => {
      parent.remove(built.lines);
    };
  }, [parent, built]);
  useEffect(
    () => () => {
      built.geometry.dispose();
      built.material.dispose();
    },
    [built],
  );

  useFrame((_, delta) => {
    const fp = params?.();
    const strength = fp?.intensity ?? 1;
    const show = active && !!parent && levelOk(spec.levels, levelId) && isVisible() && strength > 0.02;
    built.lines.visible = show;
    if (!show) return;
    const pts = spec.lines.map((l) => l.map((pt) => resolveFlowPoint(pt, displace)));
    const key = pts.map((l) => l.map((v) => `${v.x.toFixed(3)},${v.y.toFixed(3)},${v.z.toFixed(3)}`).join(";")).join("|");
    if (key !== built.last) {
      const { positions, dist } = buildFieldSegments(pts, spec.arrow);
      built.geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
      built.geometry.setAttribute("aDist", new THREE.Float32BufferAttribute(dist, 1));
      built.last = key;
    }
    built.material.uniforms.uStrength.value = strength;
    built.material.uniforms.uTime.value += Math.min(delta, 0.1) * 0.8 * (fp?.rate ?? 1);
    invalidate();
  });
  return null;
}

