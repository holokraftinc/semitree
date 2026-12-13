"use client";

/**
 * Pan and zoom for the gate diagram, with mouse, trackpad, touch and keyboard.
 *
 * - Mouse: drag to pan, wheel to zoom at the pointer.
 * - Touch: one finger pans, two fingers pinch-zoom around their midpoint.
 * - Keyboard (diagram focused): arrows pan, + and - zoom, 0 fits.
 * - A press that doesn't move (under 6 px) is a tap: it selects what is under it.
 *
 * The transform is written straight to the SVG group (no React render per frame). Below DIAGRAM_LIMITS.labelZoom
 * the "gd-lod" class hides text, which keeps very large diagrams smooth.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { DIAGRAM_LIMITS } from "./diagram-limits";

export interface View {
  x: number;
  y: number;
  k: number;
}

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

const clampK = (k: number) => Math.min(DIAGRAM_LIMITS.maxZoom, Math.max(DIAGRAM_LIMITS.minZoom, k));
const TAP_SLOP = 6;
const PAN: Record<string, [number, number]> = { ArrowLeft: [1, 0], ArrowRight: [-1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] };

export function usePanZoom(opts: { onTap: (target: Element) => void }) {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const gRef = useRef<SVGGElement | null>(null);
  const view = useRef<View>({ x: 0, y: 0, k: 1 });
  const content = useRef<{ w: number; h: number } | null>(null);
  const [zoom, setZoom] = useState(1);
  const raf = useRef<number | null>(null);
  const onTapRef = useRef(opts.onTap);
  onTapRef.current = opts.onTap;

  const apply = useCallback(() => {
    const g = gRef.current;
    const svg = svgRef.current;
    if (!g || !svg) return;
    const { x, y, k } = view.current;
    g.setAttribute("transform", `translate(${x.toFixed(2)} ${y.toFixed(2)}) scale(${k.toFixed(4)})`);
    svg.classList.toggle("gd-lod", k < DIAGRAM_LIMITS.labelZoom);
    svg.dataset.zoom = k.toFixed(3);
    if (raf.current === null)
      raf.current = requestAnimationFrame(() => {
        raf.current = null;
        setZoom(view.current.k);
      });
  }, []);

  const size = () => {
    const r = svgRef.current?.getBoundingClientRect();
    return { w: r?.width || 1, h: r?.height || 1, left: r?.left ?? 0, top: r?.top ?? 0 };
  };

  /** Zoom by `f` around a point in SVG-element pixels (default: the centre). */
  const zoomAt = useCallback(
    (f: number, px?: number, py?: number) => {
      const s = size();
      const cx = px ?? s.w / 2;
      const cy = py ?? s.h / 2;
      const v = view.current;
      const k = clampK(v.k * f);
      const wx = (cx - v.x) / v.k;
      const wy = (cy - v.y) / v.k;
      view.current = { k, x: cx - wx * k, y: cy - wy * k };
      apply();
    },
    [apply],
  );

  /** Fits a box of the drawing (default: all of it) into the view. */
  const fitBox = useCallback(
    (b?: Box, maxK = 1.6) => {
      const c = content.current;
      const box = b ?? (c ? { x: 0, y: 0, w: c.w, h: c.h } : null);
      if (!box) return;
      const s = size();
      const pad = 16;
      const k = clampK(Math.min(maxK, (s.w - pad * 2) / Math.max(1, box.w), (s.h - pad * 2) / Math.max(1, box.h)));
      view.current = { k, x: (s.w - box.w * k) / 2 - box.x * k, y: (s.h - box.h * k) / 2 - box.y * k };
      apply();
    },
    [apply],
  );

  /** Brings a box into view if any part of it is outside, zooming out only as far as needed. */
  const ensureVisible = useCallback(
    (b: Box) => {
      const s = size();
      const v = view.current;
      const sx = b.x * v.k + v.x;
      const sy = b.y * v.k + v.y;
      const inside = sx >= 0 && sy >= 0 && sx + b.w * v.k <= s.w && sy + b.h * v.k <= s.h;
      if (inside) return;
      const fits = b.w * v.k <= s.w - 32 && b.h * v.k <= s.h - 32;
      if (fits) {
        view.current = { k: v.k, x: s.w / 2 - (b.x + b.w / 2) * v.k, y: s.h / 2 - (b.y + b.h / 2) * v.k };
        apply();
      } else fitBox(b, v.k);
    },
    [apply, fitBox],
  );

  const setContent = useCallback((w: number, h: number) => {
    content.current = { w, h };
  }, []);

  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const pointers = new Map<number, { x: number; y: number }>();
    let start: { x: number; y: number; moved: boolean; target: Element | null } | null = null;
    let pinch: { d: number; cx: number; cy: number; v: View } | null = null;
    let last: { x: number; y: number } | null = null;
    const local = (e: PointerEvent | WheelEvent) => {
      const r = svg.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    };
    const pinchState = () => {
      const [a, b] = [...pointers.values()];
      return { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2 };
    };
    const down = (e: PointerEvent) => {
      if (e.button !== 0 && e.pointerType === "mouse") return;
      const p = local(e);
      pointers.set(e.pointerId, p);
      try {
        svg.setPointerCapture(e.pointerId);
      } catch {
        /* synthetic events */
      }
      if (pointers.size === 1) {
        start = { ...p, moved: false, target: e.target as Element };
        last = p;
      } else if (pointers.size === 2) {
        const ps = pinchState();
        pinch = { ...ps, v: { ...view.current } };
        if (start) start.moved = true;
      }
    };
    const move = (e: PointerEvent) => {
      if (!pointers.has(e.pointerId)) return;
      const p = local(e);
      pointers.set(e.pointerId, p);
      if (pinch && pointers.size >= 2) {
        const ps = pinchState();
        const k = clampK(pinch.v.k * (ps.d / pinch.d));
        const wx = (pinch.cx - pinch.v.x) / pinch.v.k;
        const wy = (pinch.cy - pinch.v.y) / pinch.v.k;
        view.current = { k, x: ps.cx - wx * k, y: ps.cy - wy * k };
        apply();
        return;
      }
      if (!start || !last) return;
      if (!start.moved && Math.hypot(p.x - start.x, p.y - start.y) > TAP_SLOP) start.moved = true;
      if (start.moved) {
        view.current = { ...view.current, x: view.current.x + (p.x - last.x), y: view.current.y + (p.y - last.y) };
        apply();
      }
      last = p;
    };
    const up = (e: PointerEvent) => {
      if (!pointers.has(e.pointerId)) return;
      pointers.delete(e.pointerId);
      if (pointers.size < 2) pinch = null;
      if (pointers.size === 1) {
        // Continue panning with the finger that stays.
        const [p] = [...pointers.values()];
        last = p;
        return;
      }
      if (pointers.size === 0) {
        if (start && !start.moved && e.type === "pointerup" && start.target) onTapRef.current(start.target);
        start = null;
        last = null;
      }
    };
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const p = local(e);
      // Trackpad pinch arrives as ctrl+wheel with small deltas; a mouse wheel notch is ~100.
      const dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
      zoomAt(Math.exp(-dy * (e.ctrlKey ? 0.01 : 0.0015)), p.x, p.y);
    };
    const key = (e: KeyboardEvent) => {
      const step = 60;
      const v = view.current;
      if (e.key === "+" || e.key === "=") zoomAt(1.25);
      else if (e.key === "-" || e.key === "_") zoomAt(0.8);
      else if (e.key === "0") fitBox();
      else if (e.key in PAN) {
        const [dx, dy] = PAN[e.key];
        view.current = { ...v, x: v.x + dx * step, y: v.y + dy * step };
        apply();
      } else return;
      e.preventDefault();
    };
    svg.addEventListener("pointerdown", down);
    svg.addEventListener("pointermove", move);
    svg.addEventListener("pointerup", up);
    svg.addEventListener("pointercancel", up);
    svg.addEventListener("wheel", wheel, { passive: false });
    svg.addEventListener("keydown", key);
    return () => {
      svg.removeEventListener("pointerdown", down);
      svg.removeEventListener("pointermove", move);
      svg.removeEventListener("pointerup", up);
      svg.removeEventListener("pointercancel", up);
      svg.removeEventListener("wheel", wheel);
      svg.removeEventListener("keydown", key);
      if (raf.current !== null) cancelAnimationFrame(raf.current);
    };
  }, [apply, zoomAt, fitBox]);

  return { svgRef, gRef, zoom, zoomAt, fitBox, ensureVisible, setContent, view };
}
