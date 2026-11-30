/** WebGL capability detection (no three.js needed). */
export type WebGLSupport = "webgl2" | "webgl1" | "none";

export function detectWebGL(): WebGLSupport {
  if (typeof document === "undefined") return "none";
  try {
    const canvas = document.createElement("canvas");
    const gl2 = canvas.getContext("webgl2");
    if (gl2) {
      gl2.getExtension("WEBGL_lose_context")?.loseContext();
      return "webgl2";
    }
    const gl1 = canvas.getContext("webgl") || canvas.getContext("experimental-webgl");
    if (gl1) return "webgl1";
  } catch {
    // fall through
  }
  return "none";
}

export type QualityTier = "high" | "medium" | "low";

/** Initial quality guess from device hints; refined at runtime by frame timing. */
export function detectInitialQuality(): QualityTier {
  if (typeof window === "undefined") return "medium";
  const nav = navigator as Navigator & { deviceMemory?: number };
  const coarse = window.matchMedia?.("(pointer: coarse)").matches ?? false;
  const small = Math.min(window.innerWidth, window.innerHeight) < 600;
  const memory = nav.deviceMemory ?? 8;
  const cores = nav.hardwareConcurrency ?? 8;
  if (memory <= 2 || cores <= 2) return "low";
  if (coarse || small || memory <= 4 || cores <= 4) return "medium";
  return "high";
}

export const QUALITY_DPR: Record<QualityTier, [number, number]> = {
  high: [1, 2],
  medium: [1, 1.5],
  low: [1, 1],
};
