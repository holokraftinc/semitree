"use client";

import { useEffect, useState } from "react";

export interface ViewportBox {
  /** Visible height: shrinks when the on-screen keyboard opens. */
  height: number;
  width: number;
  /** How far the visible area is scrolled within the page's layout viewport (iPhone Safari moves it). */
  offsetTop: number;
  offsetLeft: number;
  /** Height of the layout viewport (window.innerHeight). */
  layoutHeight: number;
}

function read(): ViewportBox | null {
  if (typeof window === "undefined") return null;
  const vv = window.visualViewport;
  return vv
    ? { height: vv.height, width: vv.width, offsetTop: vv.offsetTop, offsetLeft: vv.offsetLeft, layoutHeight: window.innerHeight }
    : { height: window.innerHeight, width: window.innerWidth, offsetTop: 0, offsetLeft: 0, layoutHeight: window.innerHeight };
}

/** The visible part of the page, tracking the on-screen keyboard through window.visualViewport. */
export function useVisualViewport(): ViewportBox | null {
  const [box, setBox] = useState<ViewportBox | null>(null);
  useEffect(() => {
    let frame = 0;
    const update = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => setBox(read()));
    };
    update();
    const vv = window.visualViewport;
    vv?.addEventListener("resize", update);
    vv?.addEventListener("scroll", update);
    window.addEventListener("resize", update);
    return () => {
      cancelAnimationFrame(frame);
      vv?.removeEventListener("resize", update);
      vv?.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
    };
  }, []);
  return box;
}

/** Whether the keyboard is probably open: the visible area is clearly shorter than the layout viewport. */
export const keyboardLikelyOpen = (b: ViewportBox | null) => !!b && b.layoutHeight - b.height > 120;

/** True on touch-first devices (phones, tablets), where the symbol bar and keyboard handling apply. */
export function useCoarsePointer(): boolean {
  const [coarse, setCoarse] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia("(pointer: coarse), (max-width: 767px)");
    const on = () => setCoarse(mq.matches);
    on();
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  return coarse;
}
