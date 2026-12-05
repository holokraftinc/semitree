"use client";

import { Html } from "@react-three/drei";
import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { useStore } from "zustand";
import type { Engine } from "../engine";
import { estimateLabelWidth, layoutLabels, type LabelCandidate } from "./labelLayout";

/**
 * 3D annotations: component name labels (hover, selection, or all), and
 * connection indicators for the selected component. Labels are DOM elements
 * anchored to the top of each component; they follow explosions every frame
 * and are decluttered by `layoutLabels`.
 */
export function LabelSystem({ engine }: { engine: Engine }) {
  const labelsOn = useStore(engine.store, (s) => s.visualization.labels);
  const selectedId = useStore(engine.store, (s) => s.selection.selectedId);
  const hoveredId = useStore(engine.store, (s) => s.selection.hoveredId);
  const hintId = useStore(engine.store, (s) => s.selection.hintId ?? null);
  const camera = useThree((s) => s.camera);
  const size = useThree((s) => s.size);
  const [shown, setShown] = useState<Set<string>>(new Set());
  const anchors = useRef(new Map<string, THREE.Group>());
  const last = useRef(0);

  // Candidates: top-level components when labels are on, plus selection and hover.
  const candidates = useMemo(() => {
    const ids = new Set<string>();
    if (labelsOn) for (const [id, c] of engine.scene.components) if (!c.meta.parentId) ids.add(id);
    if (selectedId) ids.add(selectedId);
    if (hoveredId) ids.add(hoveredId);
    if (hintId) ids.add(hintId);
    return [...ids].filter((id) => engine.scene.components.has(id));
  }, [labelsOn, selectedId, hoveredId, hintId, engine]);

  const box = useMemo(() => new THREE.Box3(), []);
  const v = useMemo(() => new THREE.Vector3(), []);
  const corner = useMemo(() => new THREE.Vector3(), []);

  useFrame(() => {
    // Anchor positions every frame (cheap); layout at most ~10×/s.
    const measured: LabelCandidate[] = [];
    const nowMs = performance.now();
    const doLayout = nowMs - last.current > 100;
    for (const id of candidates) {
      const c = engine.scene.components.get(id);
      const g = anchors.current.get(id);
      if (!c || !g) continue;
      const visible = engine.scene.isComponentVisible(id);
      const b = engine.scene.componentBounds(id, box);
      if (!b || b.isEmpty()) continue;
      g.position.set((b.min.x + b.max.x) / 2, b.max.y, (b.min.z + b.max.z) / 2);
      if (!doLayout) continue;
      v.copy(g.position).project(camera);
      corner.copy(b.max).project(camera);
      const sx = ((v.x + 1) / 2) * size.width, sy = ((1 - v.y) / 2) * size.height;
      const minP = b.min.clone().project(camera);
      const screenSize = Math.hypot((corner.x - minP.x) * size.width * 0.5, (corner.y - minP.y) * size.height * 0.5);
      measured.push({
        id,
        x: sx,
        y: sy,
        width: estimateLabelWidth(c.meta.name),
        height: 22,
        priority: c.meta.labelPriority ?? 1,
        screenSize,
        inView: visible && v.z > -1 && v.z < 1,
        pinned: id === selectedId || id === hoveredId || id === hintId,
      });
    }
    if (doLayout) {
      last.current = nowMs;
      const next = layoutLabels(measured, size);
      setShown((prev) => (sameSet(prev, next) ? prev : next));
    }
  });

  useEffect(() => {
    engine.internal.invalidate();
  }, [candidates, engine]);

  return (
    <>
      {candidates.map((id) => {
        const c = engine.scene.components.get(id)!;
        const kind = id === selectedId ? "selected" : id === hoveredId ? "hovered" : id === hintId ? "hint" : "label";
        return (
          <group
            key={id}
            ref={(g) => {
              if (g) anchors.current.set(id, g);
              else anchors.current.delete(id);
            }}
          >
            {shown.has(id) && (
              <Html zIndexRange={[30, 0]} style={{ pointerEvents: "none" }} center={false}>
                <div className={`semitree-label semitree-label--${kind}`} data-component-label={id}>
                  {c.meta.name}
                </div>
              </Html>
            )}
          </group>
        );
      })}
      <ConnectionIndicators engine={engine} selectedId={selectedId} />
    </>
  );
}

function sameSet(a: Set<string>, b: Set<string>) {
  if (a.size !== b.size) return false;
  for (const x of a) if (!b.has(x)) return false;
  return true;
}

/** Dashed lines from the selected component to the components it connects to. */
function ConnectionIndicators({ engine, selectedId }: { engine: Engine; selectedId: string | null }) {
  const connections = useMemo(() => {
    const meta = selectedId ? engine.scene.metas.get(selectedId) : undefined;
    return (meta?.connections ?? []).filter((k) => engine.scene.components.has(k.toId));
  }, [selectedId, engine]);

  const lines = useMemo(
    () =>
      connections.map(() => {
        const geo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]);
        const mat = new THREE.LineDashedMaterial({ color: 0x5eead4, dashSize: 1, gapSize: 0.6, transparent: true, opacity: 0.9, depthTest: false });
        const line = new THREE.Line(geo, mat);
        line.renderOrder = 25;
        line.raycast = () => {};
        return line;
      }),
    [connections],
  );
  const mids = useRef<Array<THREE.Group | null>>([]);
  const a = useMemo(() => new THREE.Box3(), []);
  const b = useMemo(() => new THREE.Box3(), []);

  useEffect(
    () => () =>
      lines.forEach((l) => {
        l.geometry.dispose();
        (l.material as THREE.Material).dispose();
      }),
    [lines],
  );

  useFrame(() => {
    if (!selectedId) return;
    const from = engine.scene.componentBounds(selectedId, a);
    if (!from) return;
    const p0 = from.getCenter(new THREE.Vector3());
    const scale = from.getSize(new THREE.Vector3()).length() || 1;
    connections.forEach((k, i) => {
      const to = engine.scene.componentBounds(k.toId, b);
      const line = lines[i];
      if (!to || !line) return;
      const p1 = to.getCenter(new THREE.Vector3());
      const pos = line.geometry.getAttribute("position") as THREE.BufferAttribute;
      pos.setXYZ(0, p0.x, p0.y, p0.z);
      pos.setXYZ(1, p1.x, p1.y, p1.z);
      pos.needsUpdate = true;
      line.geometry.computeBoundingSphere();
      const mat = line.material as THREE.LineDashedMaterial;
      mat.dashSize = scale * 0.03;
      mat.gapSize = scale * 0.02;
      line.computeLineDistances();
      line.visible = engine.scene.isComponentVisible(k.toId);
      mids.current[i]?.position.copy(p0).lerp(p1, 0.5);
    });
  });

  if (!selectedId) return null;
  return (
    <>
      {lines.map((l, i) => (
        <primitive key={`line-${i}`} object={l} />
      ))}
      {connections.map((k, i) => (
        <group key={`mid-${k.toId}`} ref={(g) => void (mids.current[i] = g)}>
          <Html zIndexRange={[25, 0]} style={{ pointerEvents: "none" }}>
            <div className="semitree-label semitree-label--connection">{k.label}</div>
          </Html>
        </group>
      ))}
    </>
  );
}
