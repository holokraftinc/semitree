"use client";

import { Html } from "@react-three/drei";
import { useFrame } from "@react-three/fiber";
import { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { useStore } from "zustand";
import type { Engine } from "../engine";
import type { MeasurementMeta, ModelDefinition } from "../types";
import { formatLength } from "../utils/format";

/**
 * Measurement markers: dimension lines with end ticks and a value label in
 * real units (e.g. "15 mm", "7 nm"). Markers attached to a component follow
 * it when the model explodes and hide with it.
 */

/** Length of a measurement in metres. Pure. */
export function measurementMeters(m: Pick<MeasurementMeta, "from" | "to">, metersPerUnit: number): number {
  const [ax, ay, az] = m.from, [bx, by, bz] = m.to;
  return Math.hypot(bx - ax, by - ay, bz - az) * metersPerUnit;
}

/** Segment endpoints for a dimension line with ticks (pairs of points). Pure. */
export function dimensionSegments(a: THREE.Vector3, b: THREE.Vector3): THREE.Vector3[] {
  const dir = b.clone().sub(a);
  const len = dir.length() || 1;
  dir.divideScalar(len);
  const ref = Math.abs(dir.y) > 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
  const perp = new THREE.Vector3().crossVectors(dir, ref).normalize().multiplyScalar(len * 0.06);
  return [a.clone(), b.clone(), a.clone().add(perp), a.clone().sub(perp), b.clone().add(perp), b.clone().sub(perp)];
}

export function MeasurementSystem({ engine, definition }: { engine: Engine; definition: ModelDefinition }) {
  const on = useStore(engine.store, (s) => s.visualization.measurements);
  const items = useMemo(
    () =>
      definition.measurements.map((m) => {
        const geo = new THREE.BufferGeometry().setFromPoints(dimensionSegments(new THREE.Vector3(...m.from), new THREE.Vector3(...m.to)));
        const mat = new THREE.LineBasicMaterial({ color: 0xfbbf24, transparent: true, opacity: 0.95, depthTest: false });
        const seg = new THREE.LineSegments(geo, mat);
        seg.renderOrder = 28;
        seg.raycast = () => {};
        return { m, seg, text: `${m.label}: ${formatLength(measurementMeters(m, definition.units.metersPerUnit))}` };
      }),
    [definition],
  );
  const labels = useRef<Array<THREE.Group | null>>([]);
  const off = useMemo(() => new THREE.Vector3(), []);
  // DOM labels can't be hidden by three.js visibility, so track which are shown.
  const [shownKey, setShownKey] = useState("");

  useEffect(
    () => () =>
      items.forEach((i) => {
        i.seg.geometry.dispose();
        (i.seg.material as THREE.Material).dispose();
      }),
    [items],
  );

  useEffect(() => {
    engine.internal.invalidate();
  }, [on, engine]);

  useFrame(() => {
    const shown: string[] = [];
    items.forEach((it, idx) => {
      const attached = it.m.attachTo;
      const visible = on && (!attached || engine.scene.isComponentVisible(attached));
      it.seg.visible = visible;
      const g = labels.current[idx];
      if (g) g.visible = visible;
      if (!visible) return;
      shown.push(it.m.id);
      if (attached) engine.scene.componentDisplacement(attached, off);
      else off.set(0, 0, 0);
      it.seg.position.copy(off);
      if (g) {
        const [ax, ay, az] = it.m.from, [bx, by, bz] = it.m.to;
        g.position.set((ax + bx) / 2 + off.x, (ay + by) / 2 + off.y, (az + bz) / 2 + off.z);
      }
    });
    const key = shown.join(",");
    if (key !== shownKey) setShownKey(key);
  });

  if (!on) return null;
  const shownIds = new Set(shownKey.split(","));
  return (
    <>
      {items.map((it, i) => (
        <group key={it.m.id}>
          <primitive object={it.seg} />
          <group ref={(g) => void (labels.current[i] = g)}>
            {shownIds.has(it.m.id) && (
              <Html zIndexRange={[28, 0]} style={{ pointerEvents: "none" }} center>
                <div className="semitree-label semitree-label--measure" data-measurement={it.m.id}>
                  {it.text}
                </div>
              </Html>
            )}
          </group>
        </group>
      ))}
    </>
  );
}
