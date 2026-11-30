"use client";

import { useThree } from "@react-three/fiber";
import { useEffect } from "react";
import * as THREE from "three";
import type { Engine } from "../engine";

/**
 * Raycast selection that never fights the camera:
 *  - A selection happens only on a click / tap: pointer released within
 *    6 px and 600 ms of pressing, with no second finger involved.
 *  - Clicking empty space deselects. Double-click / double-tap focuses.
 *  - Hover highlighting is mouse-only (no hover on touch).
 */
export const CLICK_MOVE_TOLERANCE_PX = 6;
export const CLICK_TIME_MS = 600;

export function isClick(down: { x: number; y: number; t: number }, up: { x: number; y: number; t: number }, multiTouch: boolean): boolean {
  if (multiTouch) return false;
  return Math.hypot(up.x - down.x, up.y - down.y) <= CLICK_MOVE_TOLERANCE_PX && up.t - down.t <= CLICK_TIME_MS;
}

export function SelectionControls({ engine }: { engine: Engine }) {
  const gl = useThree((s) => s.gl);
  const get = useThree((s) => s.get);

  useEffect(() => {
    const el = gl.domElement;
    const raycaster = new THREE.Raycaster();
    const ndc = new THREE.Vector2();
    const pointers = new Map<number, { x: number; y: number; t: number }>();
    let multiTouch = false;
    let hoverFrame = 0;
    let lastHover: PointerEvent | null = null;
    let lastTap = { t: 0, id: null as string | null };

    const pickAt = (clientX: number, clientY: number): string | null => {
      const rect = el.getBoundingClientRect();
      ndc.set(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
      const { camera } = get();
      raycaster.setFromCamera(ndc, camera);
      const cut = engine.store.getState().visualization.cutaway.enabled;
      return engine.scene.pick(raycaster, cut)?.componentId ?? null;
    };

    const onDown = (e: PointerEvent) => {
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, t: performance.now() });
      if (pointers.size > 1) multiTouch = true;
    };
    const onUp = (e: PointerEvent) => {
      const down = pointers.get(e.pointerId);
      pointers.delete(e.pointerId);
      const wasMulti = multiTouch;
      if (pointers.size === 0) multiTouch = false;
      if (!down || e.button > 0) return;
      const up = { x: e.clientX, y: e.clientY, t: performance.now() };
      if (!isClick(down, up, wasMulti)) return;
      const id = pickAt(e.clientX, e.clientY);
      const s = engine.store.getState();
      // Double tap/click on the same component focuses it.
      if (id && lastTap.id === id && up.t - lastTap.t < 350) {
        engine.api.focusComponent(id);
        lastTap = { t: 0, id: null };
        return;
      }
      lastTap = { t: up.t, id };
      s.select(id);
    };
    const onCancel = (e: PointerEvent) => {
      pointers.delete(e.pointerId);
      if (pointers.size === 0) multiTouch = false;
    };
    const onMove = (e: PointerEvent) => {
      if (e.pointerType !== "mouse" || e.buttons !== 0) return;
      lastHover = e;
      if (hoverFrame) return;
      hoverFrame = requestAnimationFrame(() => {
        hoverFrame = 0;
        if (!lastHover) return;
        const id = pickAt(lastHover.clientX, lastHover.clientY);
        engine.store.getState().hover(id);
        el.style.cursor = id ? "pointer" : "";
      });
    };
    const onLeave = () => {
      engine.store.getState().hover(null);
      el.style.cursor = "";
    };

    el.addEventListener("pointerdown", onDown);
    el.addEventListener("pointerup", onUp);
    el.addEventListener("pointercancel", onCancel);
    el.addEventListener("pointermove", onMove);
    el.addEventListener("pointerleave", onLeave);
    return () => {
      el.removeEventListener("pointerdown", onDown);
      el.removeEventListener("pointerup", onUp);
      el.removeEventListener("pointercancel", onCancel);
      el.removeEventListener("pointermove", onMove);
      el.removeEventListener("pointerleave", onLeave);
      if (hoverFrame) cancelAnimationFrame(hoverFrame);
    };
  }, [gl, get, engine]);

  return null;
}
