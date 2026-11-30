/**
 * Dimensions (nm) for a small section of a die's wiring stack: the silicon,
 * the device layer, and eight copper levels from fine local wiring (M1) to the
 * thick power grid (M7–M8). Pitches follow the general shape of an advanced
 * node (they grow with height) but are not any one foundry's numbers; real
 * stacks have 12–18 levels and the top levels are several µm thick.
 */
export interface MetalLevelSpec {
  n: number;
  /** Line pitch (nm). */
  pitch: number;
  /** Line width (nm). */
  width: number;
  /** Line thickness (nm). */
  thickness: number;
  /** Lines run along X or Z. */
  dir: "x" | "z";
  /** Height of the via layer above this level (nm). 0 for the top. */
  via: number;
}

export const DIE = {
  x: 1600,
  z: 1200,
  substrate: 360,
  device: { sti: 70, gateHeight: 60, gatePitch: 50, gateLength: 16, contactGap: 40 },
  /** Gap between the device layer and M1 (contacts run through it). */
  contactHeight: 50,
  passivation: 60,
  levels: [
    { n: 1, pitch: 40, width: 20, thickness: 40, dir: "x", via: 40 },
    { n: 2, pitch: 40, width: 20, thickness: 40, dir: "z", via: 40 },
    { n: 3, pitch: 48, width: 24, thickness: 48, dir: "x", via: 48 },
    { n: 4, pitch: 64, width: 32, thickness: 60, dir: "z", via: 60 },
    { n: 5, pitch: 80, width: 40, thickness: 80, dir: "x", via: 90 },
    { n: 6, pitch: 160, width: 80, thickness: 160, dir: "z", via: 180 },
    { n: 7, pitch: 400, width: 180, thickness: 380, dir: "x", via: 320 },
    { n: 8, pitch: 400, width: 180, thickness: 380, dir: "z", via: 0 },
  ] satisfies MetalLevelSpec[],
} as const;

export interface LevelY {
  n: number;
  /** Bottom of the line layer. */
  lineBottom: number;
  lineTop: number;
  /** Top of the via layer above (equals lineTop for M8). */
  viaTop: number;
}

/** Y extents of every level, bottom up. y = 0 is the silicon surface. */
export const DIE_Y = (() => {
  const deviceTop = DIE.device.gateHeight;
  let y = deviceTop + DIE.contactHeight;
  const levels: LevelY[] = [];
  for (const l of DIE.levels) {
    const lineBottom = y;
    const lineTop = y + l.thickness;
    const viaTop = lineTop + l.via;
    levels.push({ n: l.n, lineBottom, lineTop, viaTop });
    y = viaTop;
  }
  const stackTop = y;
  return { deviceTop, m1Bottom: deviceTop + DIE.contactHeight, levels, stackTop, passivationTop: stackTop + DIE.passivation };
})();

/** Centre coordinates of the lines of one level across the footprint. */
export function lineCentres(spec: Pick<MetalLevelSpec, "pitch" | "dir">): number[] {
  const span = spec.dir === "x" ? DIE.z : DIE.x; // lines along X are spaced in Z
  const n = Math.floor(span / spec.pitch);
  const first = -((n - 1) / 2) * spec.pitch;
  return Array.from({ length: n }, (_, i) => first + i * spec.pitch);
}

/** Deterministic pseudo-random generator for via placement. */
export function rng(seed: number) {
  let s = seed;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}

/** Via sites between level `n` and `n + 1`: a subset of line crossings. */
export function viaSites(n: number, density = 0.22): Array<[number, number]> {
  const lower = DIE.levels[n - 1], upper = DIE.levels[n];
  if (!upper) return [];
  const lc = lineCentres(lower), uc = lineCentres(upper);
  const r = rng(1000 + n * 31);
  const out: Array<[number, number]> = [];
  for (const a of lc) {
    for (const b of uc) {
      if (r() > density) continue;
      // Lines along X are at fixed Z; lines along Z at fixed X.
      out.push(lower.dir === "x" ? [b, a] : [a, b]);
    }
  }
  return out;
}

/** X/Z of a power-grid via stack (M8 down to M1), on the grid crossings. */
export const POWER_STACKS: Array<[number, number]> = [
  [-200, -400],
  [200, 0],
  [600, 400],
  [-600, 0],
  [200, 400],
];
