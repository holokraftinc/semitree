/**
 * Wafer inspection and test emulation: random defects on the wafer, each
 * with a type and a chance of killing the die it lands on, and a bin for
 * every die. Illustrative statistics, not data from a real fab.
 */
import { waferLayout, type WaferLayout } from "@/three/models/fab/waferLayout";
import { WAFER_SPEC, type WaferDiameter } from "./physics";

export type DefectType = "particle" | "pattern" | "scratch" | "residue";
export const DEFECT_TYPES: Record<DefectType, { name: string; share: number; kill: number; about: string }> = {
  particle: { name: "Particle", share: 0.55, kill: 0.7, about: "Dust or flakes from tools, chemicals or people. Can block a pattern or short two wires." },
  pattern: { name: "Pattern defect", share: 0.25, kill: 0.9, about: "A missing, bridged or misshapen feature from lithography or etch." },
  scratch: { name: "Scratch", share: 0.08, kill: 1, about: "Damage, often from CMP or handling. Usually kills every die it crosses." },
  residue: { name: "Residue", share: 0.12, kill: 0.3, about: "Leftover resist, slurry or polymer. Often harmless, sometimes not." },
};

export type Bin = "pass" | "defect" | "parametric" | "edge";
export const BINS: Record<Bin, { name: string; about: string }> = {
  pass: { name: "Pass (bin 1)", about: "Passed every test. Goes on to packaging." },
  defect: { name: "Fail: functional", about: "Failed a functional test, here because a killer defect landed on it." },
  parametric: { name: "Fail: parametric", about: "Works but out of spec (speed, leakage or power), from process variation." },
  edge: { name: "Edge die (incomplete)", about: "Cut off by the wafer edge or edge exclusion. Not tested." },
};

export interface Defect {
  x: number;
  z: number;
  type: DefectType;
  killer: boolean;
}

export interface WaferTestResult {
  layout: WaferLayout;
  bins: Bin[];
  defects: Defect[];
  /** Good dies ÷ complete dies. */
  yield: number;
  counts: Record<Bin, number>;
  /** Density of defects that kill a die (per cm²). */
  killerDensity: number;
  dieAreaCm2: number;
}

/** Small deterministic PRNG (mulberry32). */
export function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const PARAMETRIC_FAIL = 0.02;

export function classifyWafer(o: { diameter: WaferDiameter; die: number; density: number; seed?: number; scribe?: number }): WaferTestResult {
  const spec = WAFER_SPEC[o.diameter];
  const layout = waferLayout({ diameter: o.diameter, dieW: o.die, dieH: o.die, scribe: o.scribe ?? 0.1, edgeExclusion: spec.typicalEdgeExclusionMm, flatLength: spec.flatLengthMm });
  const rand = rng(o.seed ?? 1);
  const R = o.diameter / 2;
  const areaCm2 = Math.PI * (R / 10) ** 2;
  const n = Math.round(o.density * areaCm2);
  const types = Object.entries(DEFECT_TYPES) as Array<[DefectType, (typeof DEFECT_TYPES)[DefectType]]>;
  const defects: Defect[] = [];
  for (let k = 0; k < n; k++) {
    const r = R * Math.sqrt(rand());
    const th = rand() * 2 * Math.PI;
    let u = rand();
    let type: DefectType = "particle";
    for (const [id, t] of types) {
      if (u < t.share) {
        type = id;
        break;
      }
      u -= t.share;
    }
    defects.push({ x: r * Math.cos(th), z: r * Math.sin(th), type, killer: rand() < DEFECT_TYPES[type].kill });
  }
  const h = o.die / 2;
  const bins: Bin[] = layout.dies.map((d) => {
    if (!d.complete) return "edge";
    if (defects.some((f) => f.killer && Math.abs(f.x - d.x) <= h && Math.abs(f.z - d.z) <= h)) return "defect";
    return rand() < PARAMETRIC_FAIL ? "parametric" : "pass";
  });
  const counts = { pass: 0, defect: 0, parametric: 0, edge: 0 } as Record<Bin, number>;
  for (const b of bins) counts[b]++;
  const killShare = types.reduce((a, [, t]) => a + t.share * t.kill, 0);
  return { layout, bins, defects, yield: counts.pass / Math.max(1, layout.complete), counts, killerDensity: o.density * killShare, dieAreaCm2: (o.die / 10) ** 2 };
}
