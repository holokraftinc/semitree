"use client";

import { TransformControls as DreiTransformControls } from "@react-three/drei";
import { useEffect, useState } from "react";
import type * as THREE from "three";
import { useStore } from "zustand";
import type { Engine } from "../engine";

/**
 * Developer tool: move the selected component with a gizmo (translate / rotate),
 * for authoring model layouts and explode directions. Camera input pauses
 * while dragging. Changes are not saved; the new local position is logged so
 * it can be copied into the model definition.
 */
export function TransformControls({ engine, mode = "translate" }: { engine: Engine; mode?: "translate" | "rotate" }) {
  const selectedId = useStore(engine.store, (s) => s.selection.selectedId);
  const [object, setObject] = useState<THREE.Object3D | null>(null);

  useEffect(() => {
    setObject(selectedId ? engine.scene.components.get(selectedId)?.node ?? null : null);
  }, [selectedId, engine]);

  if (!object) return null;
  return (
    <DreiTransformControls
      object={object}
      mode={mode}
      size={0.8}
      onMouseDown={() => engine.internal.camera?.setEnabled(false)}
      onMouseUp={() => {
        engine.internal.camera?.setEnabled(true);
        const c = selectedId ? engine.scene.components.get(selectedId) : undefined;
        if (c) {
          // Keep explosion relative to the new place.
          c.restPosition.copy(c.node.position);
          console.info(`[semitree/three] ${selectedId} position`, c.node.position.toArray(), "rotation", c.node.rotation.toArray());
        }
      }}
    />
  );
}
