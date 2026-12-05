"use client";

import { useMemo, useSyncExternalStore } from "react";
import { DARK_ENGINE_THEME, LIGHT_ENGINE_THEME, type EngineTheme } from "@/three";

/**
 * The 3D scene theme for Semitree's labs, taken from the site's design tokens
 * (`--lab-canvas`, `--lab-grid`, `--lab-grid-section` in globals.css) and the
 * visitor's light/dark setting, so the lab follows the rest of the site.
 * The engine itself never reads site CSS: this hook passes plain colours in.
 */
const QUERY = "(prefers-color-scheme: dark)";

function subscribe(onChange: () => void) {
  const mq = window.matchMedia(QUERY);
  mq.addEventListener("change", onChange);
  return () => mq.removeEventListener("change", onChange);
}

const isDark = () => window.matchMedia(QUERY).matches;

/** "241 245 249" → "rgb(241, 245, 249)" (the form Three.js colours accept). */
function tokenColor(style: CSSStyleDeclaration, name: string, fallback: string): string {
  const raw = style.getPropertyValue(name).trim();
  const parts = raw.split(/\s+/).map(Number);
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) return fallback;
  return `rgb(${parts.join(", ")})`;
}

export function useLabTheme(): EngineTheme {
  const dark = useSyncExternalStore(subscribe, isDark, () => false);
  return useMemo(() => {
    const base = dark ? DARK_ENGINE_THEME : LIGHT_ENGINE_THEME;
    if (typeof window === "undefined") return base;
    const style = getComputedStyle(document.documentElement);
    return {
      ...base,
      background: tokenColor(style, "--lab-canvas", base.background),
      gridCell: tokenColor(style, "--lab-grid", base.gridCell),
      gridSection: tokenColor(style, "--lab-grid-section", base.gridSection),
    };
  }, [dark]);
}
