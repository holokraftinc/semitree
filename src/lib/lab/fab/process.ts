/**
 * A small 2.5-D process emulator for the manufacturing lab.
 *
 * The device region (1.6 × 0.8 µm) is a grid of vertical columns. Each column
 * holds the height of its silicon surface and a stack of films above it.
 * Process steps change the columns with simple geometric rules: thermal
 * oxidation grows oxide and consumes silicon, deposition adds a film whose
 * conformality sets how thickly it coats sidewalls, anisotropic etching
 * removes material straight down, isotropic etching also cuts sideways under
 * the resist, and CMP shaves everything above a plane. Implanted dopants are
 * Gaussian profiles. It is an emulator for teaching, not a TCAD simulator.
 */
import {
  DOPANTS,
  SI_CONSUMED_PER_OXIDE,
  STOPPING,
  diffusionLength,
  imageBlurSigma,
  implantRange,
  oxideThickness,
  type Dopant,
  type OxidationAmbient,
} from "./physics";

export const GRID = { nx: 160, nz: 32, dx: 10, dz: 25 } as const;
export const WIDTH = GRID.nx * GRID.dx; // 1600 nm
export const DEPTH = GRID.nz * GRID.dz; // 800 nm
/** Silicon drawn below the original surface, nm. */
export const SUBSTRATE_DEPTH = 700;
/** z of the cross-section slice (through the source and drain contacts). */
export const SLICE_Z = 300;
export const SLICE_IZ = Math.floor(SLICE_Z / GRID.dz);

/** Film materials. Silicon itself is not a film: each column stores its surface height. */
export type FilmMaterial =
  | "oxide"
  | "gate-dielectric"
  | "poly"
  | "spacer"
  | "resist"
  | "resist-exposed"
  | "ild"
  | "liner"
  | "tungsten"
  | "imd"
  | "barrier"
  | "copper"
  | "void";

export interface Segment {
  m: FilmMaterial;
  t: number;
}

export interface Implant {
  dopant: Dopant;
  dose: number; // cm⁻²
  rp: number; // nm, in silicon
  drp: number; // nm
  /** Silicon-equivalent thickness of film above the silicon, per column, at implant time. */
  mask: Float32Array;
  /** Silicon surface height per column at implant time (later oxidation or etching is ignored). */
  surface: Float32Array;
  /** Extra √(2Dt) broadening from anneals, nm. */
  spread: number;
}

export interface FabState {
  si: Float32Array;
  stacks: Segment[][];
  implants: Implant[];
  /** Substrate doping, boron, cm⁻³. */
  background: number;
  activated: boolean;
  /** Mask currently in the aligner (shown above the wafer), or null. */
  mask: MaskId | null;
  maskShift: number;
}

const N = GRID.nx * GRID.nz;
export const col = (ix: number, iz: number) => iz * GRID.nx + ix;
export const colX = (ix: number) => (ix + 0.5) * GRID.dx;
export const colZ = (iz: number) => (iz + 0.5) * GRID.dz;

export function createState(background = 1.3e15): FabState {
  return {
    si: new Float32Array(N),
    stacks: Array.from({ length: N }, () => []),
    implants: [],
    background,
    activated: true,
    mask: null,
    maskShift: 0,
  };
}

export function cloneState(s: FabState): FabState {
  return {
    ...s,
    si: s.si.slice(),
    stacks: s.stacks.map((st) => st.map((g) => ({ ...g }))),
    implants: s.implants.map((i) => ({ ...i })),
  };
}

export const filmTotal = (st: Segment[]) => st.reduce((a, g) => a + g.t, 0);
export const topOf = (s: FabState, i: number) => s.si[i] + filmTotal(s.stacks[i]);

function push(st: Segment[], m: FilmMaterial, t: number) {
  if (t <= 1e-6) return;
  const last = st[st.length - 1];
  if (last && last.m === m) last.t += t;
  else st.push({ m, t });
}

function normalise(st: Segment[]): Segment[] {
  const out: Segment[] = [];
  for (const g of st) push(out, g.m, g.t);
  // Open voids at the top are just air.
  while (out.length && out[out.length - 1].m === "void") out.pop();
  return out;
}

/* ---------------------------------- Masks ---------------------------------- */

export type MaskId = "active" | "gate" | "contact" | "metal1" | "via" | "metal2";

type Rect = [number, number, number, number]; // x0, x1, z0, z1 (nm)

/**
 * Mask layouts for the example transistor. `clear` rectangles let light
 * through; for a dark-field mask everything outside them is chrome. The gate
 * mask is the opposite: a chrome line on a clear field.
 */
export const MASKS: Record<MaskId, { name: string; clear: Rect[]; invert?: boolean; purpose: string }> = {
  active: { name: "Active area", clear: [[350, 1250, 40, 640]], purpose: "Opens a window in the field oxide where the transistor will be built." },
  gate: { name: "Gate", clear: [[700, 900, 0, 800]], invert: true, purpose: "A chrome line that protects the gate while the polysilicon around it is etched away." },
  contact: {
    name: "Contact",
    clear: [
      [430, 590, 225, 375],
      [1010, 1170, 225, 375],
      [720, 880, 685, 775],
    ],
    purpose: "Opens holes through the insulator down to the source, drain and gate.",
  },
  metal1: {
    name: "Metal 1",
    clear: [
      [400, 620, 150, 450],
      [980, 1200, 150, 450],
      [700, 900, 665, 800],
    ],
    purpose: "Trenches for the first copper wires, one over each contact.",
  },
  via: { name: "Via 1", clear: [[1025, 1155, 235, 365]], purpose: "A hole from metal 2 down to the drain's metal 1 wire." },
  metal2: { name: "Metal 2", clear: [[980, 1600, 220, 380]], purpose: "A trench for a metal 2 wire that carries the drain signal away." },
};

/** Fraction of light the mask lets through at each column (0 or 1), with an optional overlay shift in x. */
export function maskTransmission(id: MaskId, shift = 0): Float32Array {
  const m = MASKS[id];
  const out = new Float32Array(N);
  for (let iz = 0; iz < GRID.nz; iz++)
    for (let ix = 0; ix < GRID.nx; ix++) {
      const x = colX(ix) - shift;
      const z = colZ(iz);
      const inside = m.clear.some(([x0, x1, z0, z1]) => x >= x0 && x < x1 && z >= z0 && z < z1);
      out[col(ix, iz)] = inside !== !!m.invert ? 1 : 0;
    }
  return out;
}

/** Separable Gaussian blur of a column field (sigma in nm), with edge clamping. */
export function blur(field: Float32Array, sigmaX: number, sigmaZ = sigmaX): Float32Array {
  const pass = (src: Float32Array, sigma: number, step: number, along: "x" | "z") => {
    const cells = sigma / step;
    if (cells < 0.05) return src.slice();
    const r = Math.ceil(cells * 3);
    const k = Array.from({ length: 2 * r + 1 }, (_, j) => Math.exp(-((j - r) ** 2) / (2 * cells * cells)));
    const ks = k.reduce((a, b) => a + b, 0);
    const out = new Float32Array(N);
    for (let iz = 0; iz < GRID.nz; iz++)
      for (let ix = 0; ix < GRID.nx; ix++) {
        let acc = 0;
        for (let j = -r; j <= r; j++) {
          const jx = along === "x" ? Math.min(GRID.nx - 1, Math.max(0, ix + j)) : ix;
          const jz = along === "z" ? Math.min(GRID.nz - 1, Math.max(0, iz + j)) : iz;
          acc += src[col(jx, jz)] * k[j + r];
        }
        out[col(ix, iz)] = acc / ks;
      }
    return out;
  };
  return pass(pass(field, sigmaX, GRID.dx, "x"), sigmaZ, GRID.dz, "z");
}

/* -------------------------------- Operations -------------------------------- */

/** Thermal oxidation. Columns whose films are all oxide (or bare silicon) oxidise; others are protected. */
export function oxidize(s: FabState, o: { ambient: OxidationAmbient; tempC: number; minutes: number }, p = 1): FabState {
  const n = cloneState(s);
  for (let i = 0; i < N; i++) {
    const st = n.stacks[i];
    if (!st.every((g) => g.m === "oxide")) continue;
    const xi = filmTotal(st);
    const x = oxideThickness(o.ambient, o.tempC, o.minutes * p, xi);
    const grow = x - xi;
    n.si[i] -= grow * SI_CONSUMED_PER_OXIDE;
    n.stacks[i] = [{ m: "oxide", t: x }];
  }
  return n;
}

/** Spin coating: the resist surface is nearly flat over small features (local maximum plus the film thickness). */
export function coatResist(s: FabState, thickness: number, p = 1): FabState {
  const n = cloneState(s);
  const tops = Float32Array.from({ length: N }, (_, i) => topOf(s, i));
  const r = 15; // ±150 nm smoothing window in x
  for (let iz = 0; iz < GRID.nz; iz++)
    for (let ix = 0; ix < GRID.nx; ix++) {
      let m = -Infinity;
      for (let j = Math.max(0, ix - r); j <= Math.min(GRID.nx - 1, ix + r); j++) m = Math.max(m, tops[col(j, iz)]);
      const i = col(ix, iz);
      const level = m + thickness * p;
      push(n.stacks[i], "resist", Math.max(level - tops[i], thickness * p * 0.6));
    }
  return n;
}

/** Soft bake drives out solvent: the resist shrinks a few percent. */
export function softBake(s: FabState, p = 1): FabState {
  const n = cloneState(s);
  for (const st of n.stacks) for (const g of st) if (g.m === "resist") g.t *= 1 - 0.04 * p;
  return n;
}

export function alignMask(s: FabState, mask: MaskId, shift = 0): FabState {
  return { ...cloneState(s), mask, maskShift: shift };
}

/**
 * Exposure. The aerial image is the mask transmission blurred by the lens;
 * resist where image × relative dose reaches the threshold becomes soluble.
 * Returns the image too, for display.
 */
export function expose(s: FabState, o: { wavelength: number; na: number; dose: number }, p = 1): FabState {
  const n = cloneState(s);
  if (!s.mask) return n;
  const image = aerialImage(s.mask, s.maskShift, o.wavelength, o.na);
  for (let i = 0; i < N; i++) {
    if (image[i] * o.dose * p < 0.5) continue;
    for (const g of n.stacks[i]) if (g.m === "resist") g.m = "resist-exposed";
  }
  return n;
}

export function aerialImage(mask: MaskId, shift: number, wavelength: number, na: number): Float32Array {
  const sigma = imageBlurSigma(wavelength, na);
  return blur(maskTransmission(mask, shift), sigma, sigma);
}

/** Development: exposed (positive) resist dissolves. */
export function develop(s: FabState, p = 1): FabState {
  const n = cloneState(s);
  for (let i = 0; i < N; i++) {
    const st = n.stacks[i];
    const total = st.filter((g) => g.m === "resist-exposed").reduce((a, g) => a + g.t, 0);
    let remove = total * p;
    for (let k = st.length - 1; k >= 0 && remove > 0; k--) {
      if (st[k].m !== "resist-exposed") continue;
      const d = Math.min(st[k].t, remove);
      st[k].t -= d;
      remove -= d;
    }
    n.stacks[i] = normalise(st.filter((g) => g.t > 1e-6));
  }
  return { ...n, mask: null };
}

export interface EtchOptions {
  /** Materials this etch removes. */
  targets: FilmMaterial[];
  /** Vertical etch depth in the target, nm (thickness plus over-etch). */
  depth: number;
  /** 1 = perfectly vertical (plasma), 0 = equal in every direction (wet). */
  anisotropy: number;
  /** Target etch rate ÷ rate in the material underneath. */
  selectivity: number;
  /** Etch rate in resist relative to the target (resist is slowly consumed by plasma). */
  resistErosion?: number;
}

/** Etching. Resist protects the columns under it; isotropic etching also undercuts it. */
export function etch(s: FabState, o: EtchOptions, p = 1): FabState {
  const n = cloneState(s);
  const depth = o.depth * p;
  const removed = new Float32Array(N);
  const covered = new Uint8Array(N);
  for (let i = 0; i < N; i++) {
    const st = n.stacks[i];
    let budget = depth;
    let k = st.length - 1;
    if (k >= 0 && (st[k].m === "resist" || st[k].m === "resist-exposed")) {
      covered[i] = 1;
      st[k].t = Math.max(0, st[k].t - budget * (o.resistErosion ?? 0));
      continue;
    }
    while (budget > 1e-6) {
      if (k < 0) {
        // Into the silicon below.
        n.si[i] -= budget / o.selectivity;
        break;
      }
      const g = st[k];
      if (g.m === "void") {
        k--;
        continue;
      }
      if (o.targets.includes(g.m)) {
        const d = Math.min(g.t, budget);
        g.t -= d;
        budget -= d;
        removed[i] += d;
        if (g.t <= 1e-6) k--;
      } else {
        g.t = Math.max(0, g.t - budget / o.selectivity);
        break;
      }
    }
    n.stacks[i] = st.filter((g) => g.t > 1e-6);
  }
  const lateralFactor = 1 - o.anisotropy;
  if (lateralFactor > 0.01) {
    // Undercut: under the resist, target material within reach of an etched column is hollowed out.
    const reach = Math.max(...removed) * lateralFactor;
    const rx = Math.ceil(reach / GRID.dx);
    const rz = Math.ceil(reach / GRID.dz);
    for (let iz = 0; iz < GRID.nz; iz++)
      for (let ix = 0; ix < GRID.nx; ix++) {
        const i = col(ix, iz);
        if (!covered[i]) continue;
        let u = 0;
        for (let jz = Math.max(0, iz - rz); jz <= Math.min(GRID.nz - 1, iz + rz); jz++)
          for (let jx = Math.max(0, ix - rx); jx <= Math.min(GRID.nx - 1, ix + rx); jx++) {
            const j = col(jx, jz);
            if (covered[j] || removed[j] <= 0) continue;
            const dist = Math.hypot((jx - ix) * GRID.dx, (jz - iz) * GRID.dz);
            u = Math.max(u, removed[j] * lateralFactor - dist);
          }
        if (u <= 0) continue;
        // Hollow out target material directly under the resist, from the top down.
        const st = n.stacks[i];
        const out: Segment[] = [];
        let left = u;
        const resistAt = st.findIndex((g) => g.m === "resist" || g.m === "resist-exposed");
        for (let k = st.length - 1; k >= 0; k--) {
          const g = st[k];
          if (k < resistAt && left > 0 && o.targets.includes(g.m)) {
            const d = Math.min(g.t, left);
            left -= d;
            out.unshift({ m: g.m, t: g.t - d }, { m: "void", t: d });
          } else out.unshift(g);
        }
        n.stacks[i] = out.filter((g) => g.t > 1e-6);
      }
  }
  return n;
}

/** Resist strip (oxygen plasma ashing): removes all resist; hollows that opened to the air close. */
export function stripResist(s: FabState, p = 1): FabState {
  const n = cloneState(s);
  for (let i = 0; i < N; i++) {
    const st = n.stacks[i].map((g) => (g.m === "resist" || g.m === "resist-exposed" ? { ...g, t: g.t * (1 - p) } : g));
    n.stacks[i] = p >= 1 ? normalise(st.filter((g) => g.t > 1e-6)) : st.filter((g) => g.t > 1e-6);
  }
  return n;
}

export interface DepositOptions {
  material: FilmMaterial;
  thickness: number;
  /** Sidewall / top thickness ratio (1 = conformal). */
  conformality: number;
  /** "fill": electroplating-style bottom-up fill to a flat level above the highest point. */
  mode?: "conformal" | "fill";
}

/**
 * Deposition. A conformal film is the surface grown outward by its thickness
 * (a dilation); a less conformal film grows less sideways.
 */
export function deposit(s: FabState, o: DepositOptions, p = 1): FabState {
  const n = cloneState(s);
  const t = o.thickness * p;
  if (t <= 0) return n;
  const tops = Float32Array.from({ length: N }, (_, i) => topOf(s, i));
  if (o.mode === "fill") {
    const level = Math.max(...tops) + t;
    for (let i = 0; i < N; i++) push(n.stacks[i], o.material, level - tops[i]);
    return n;
  }
  const a = t * o.conformality;
  const rx = Math.floor(a / GRID.dx);
  const rz = Math.floor(a / GRID.dz);
  for (let iz = 0; iz < GRID.nz; iz++)
    for (let ix = 0; ix < GRID.nx; ix++) {
      const i = col(ix, iz);
      let best = tops[i] + t;
      for (let jz = Math.max(0, iz - rz); jz <= Math.min(GRID.nz - 1, iz + rz); jz++)
        for (let jx = Math.max(0, ix - rx); jx <= Math.min(GRID.nx - 1, ix + rx); jx++) {
          const d = Math.hypot((jx - ix) * GRID.dx, (jz - iz) * GRID.dz) / Math.max(a, 1e-6);
          if (d >= 1) continue;
          best = Math.max(best, tops[col(jx, jz)] + t * Math.sqrt(1 - d * d));
        }
      push(n.stacks[i], o.material, best - tops[i]);
    }
  return n;
}

/** Ion implantation. Films above the silicon slow the ions; thick resist, gates and field oxide block them. */
export function implant(s: FabState, o: { dopant: Dopant; keV: number; dose: number }, p = 1): FabState {
  const n = cloneState(s);
  const { rp, drp } = implantRange(o.dopant, o.keV);
  const mask = new Float32Array(N);
  for (let i = 0; i < N; i++) mask[i] = s.stacks[i].reduce((a, g) => a + g.t * (STOPPING[g.m] ?? 1), 0);
  n.implants.push({ dopant: o.dopant, dose: o.dose * p, rp, drp, mask, surface: s.si.slice(), spread: 0 });
  n.activated = false;
  return n;
}

/** Anneal: repairs implant damage, activates the dopants and spreads them by √(2Dt). */
export function anneal(s: FabState, o: { tempC: number; seconds: number }, p = 1): FabState {
  const n = cloneState(s);
  n.implants = n.implants.map((im) => {
    const L = diffusionLength(im.dopant, o.tempC, o.seconds * p);
    return { ...im, spread: Math.sqrt(im.spread ** 2 + L * L) };
  });
  if (p >= 1) n.activated = true;
  return n;
}

/** CMP: everything above a plane is polished off. The plane moves from the highest point down to `toHeight`. */
export function polish(s: FabState, toHeight: number, p = 1): FabState {
  const n = cloneState(s);
  const start = Math.max(...Array.from({ length: N }, (_, i) => topOf(s, i)));
  const plane = start - (start - toHeight) * p;
  for (let i = 0; i < N; i++) {
    let excess = topOf(n, i) - plane;
    const st = n.stacks[i];
    while (excess > 1e-6 && st.length) {
      const g = st[st.length - 1];
      const d = Math.min(g.t, excess);
      g.t -= d;
      excess -= d;
      if (g.t <= 1e-6) st.pop();
    }
  }
  return n;
}

/* --------------------------------- Queries --------------------------------- */

/** Height of the top of the highest segment of a material over the whole region (or -Infinity). */
export function materialTop(s: FabState, m: FilmMaterial): number {
  let best = -Infinity;
  for (let i = 0; i < N; i++) {
    let y = s.si[i];
    for (const g of s.stacks[i]) {
      y += g.t;
      if (g.m === m) best = Math.max(best, y);
    }
  }
  return best;
}

/** Highest point and step height (highest minus lowest top). */
export function topography(s: FabState): { max: number; min: number; step: number } {
  let max = -Infinity;
  let min = Infinity;
  for (let i = 0; i < N; i++) {
    const t = topOf(s, i);
    max = Math.max(max, t);
    min = Math.min(min, t);
  }
  return { max, min, step: max - min };
}

/** Thickness of a material in one column. */
export function thicknessAt(s: FabState, ix: number, iz: number, m: FilmMaterial): number {
  return s.stacks[col(ix, iz)].filter((g) => g.m === m).reduce((a, g) => a + g.t, 0);
}

/** Net doping (cm⁻³, positive = n-type) in a column at height y (model coordinates; silicon is below its surface height). */
export function netDoping(s: FabState, i: number, y: number): number {
  let n = -s.background;
  for (const im of s.implants) {
    const sigma = Math.hypot(im.drp, im.spread);
    const d = im.surface[i] - y; // depth below the silicon surface at implant time
    const centre = im.rp - im.mask[i];
    if (d < 0) continue;
    const c = (im.dose / (Math.sqrt(2 * Math.PI) * sigma * 1e-7)) * Math.exp(-((d - centre) ** 2) / (2 * sigma * sigma));
    n += DOPANTS[im.dopant].type === "n" ? c : -c;
  }
  return n;
}

/**
 * Net doping with lateral straggle: the per-column profiles are blurred
 * sideways by ≈ 0.75·ΔRp plus the anneal spread. Returns a function of
 * (column, y) where y is the height in model coordinates (negative in silicon).
 */
export function dopingField(s: FabState, heights: number[]): Float32Array[] {
  // One field per depth sample, each blurred laterally.
  const lateral = s.implants.length ? Math.max(...s.implants.map((im) => 0.75 * Math.hypot(im.drp, im.spread))) : 0;
  return heights.map((y) => {
    const f = new Float32Array(N);
    for (let i = 0; i < N; i++) f[i] = signedLog(netDoping(s, i, y));
    return lateral > 1 ? blur(f, lateral, lateral) : f;
  });
}

/** Signed log10 magnitude: +18 means 10¹⁸ cm⁻³ n-type, −15 means 10¹⁵ p-type. */
export function signedLog(v: number): number {
  const a = Math.abs(v);
  return a < 1 ? 0 : Math.sign(v) * Math.log10(a);
}

/** Junction depth (nm below the silicon surface) in a column: where the doping turns from n to p. 0 if the column is p-type at the surface. */
export function junctionDepth(s: FabState, i: number, maxDepth = 500, step = 2): number {
  const surf = s.si[i];
  if (netDoping(s, i, surf - 0.5) <= 0) return 0;
  for (let d = step; d <= maxDepth; d += step) if (netDoping(s, i, surf - d) <= 0) return d;
  return maxDepth;
}

/* ------------------------------ Geometry export ------------------------------ */

/** Material ids used in exported geometry: films plus the doped silicon regions. */
export type RenderMaterial = Exclude<FilmMaterial, "void"> | "substrate" | "n-plus";

/** Films thinner than this are drawn at this thickness so they stay visible (nm). */
export const MIN_DRAWN_NM = 8;

/**
 * Column intervals for drawing: per column, the (y0, y1, material) runs from
 * the bottom of the substrate to the top film, with thin films drawn at
 * MIN_DRAWN_NM. Doped regions use a laterally blurred junction depth.
 */
export function columnRuns(s: FabState): Array<Array<{ m: RenderMaterial; y0: number; y1: number }>> {
  const xj = junctionDepths(s);
  const runs: Array<Array<{ m: RenderMaterial; y0: number; y1: number }>> = [];
  for (let i = 0; i < N; i++) {
    const r: Array<{ m: RenderMaterial; y0: number; y1: number }> = [];
    const si = s.si[i];
    if (xj[i] > 0.5) {
      r.push({ m: "substrate", y0: -SUBSTRATE_DEPTH, y1: si - xj[i] });
      r.push({ m: "n-plus", y0: si - xj[i], y1: si });
    } else r.push({ m: "substrate", y0: -SUBSTRATE_DEPTH, y1: si });
    let y = si;
    for (const g of s.stacks[i]) {
      const t = Math.max(g.t, MIN_DRAWN_NM);
      if (g.m !== "void") r.push({ m: g.m, y0: y, y1: y + t });
      y += t;
    }
    runs.push(r);
  }
  return runs;
}

/** Junction depth per column with a little lateral smoothing (lateral straggle). */
export function junctionDepths(s: FabState): Float32Array {
  const raw = new Float32Array(N);
  if (!s.implants.some((im) => DOPANTS[im.dopant].type === "n")) return raw;
  for (let i = 0; i < N; i++) raw[i] = junctionDepth(s, i);
  const lateral = Math.max(...s.implants.map((im) => 0.75 * Math.hypot(im.drp, im.spread)));
  const out = lateral > 1 ? blur(raw, lateral, lateral) : raw;
  // Quantise so neighbouring columns merge into fewer boxes.
  for (let i = 0; i < N; i++) out[i] = out[i] < 2 ? 0 : Math.round(out[i] / 4) * 4;
  return out;
}

type Rect2 = { m: RenderMaterial; x0: number; x1: number; y0: number; y1: number };

/** Runs of one grid row merged along x into rectangles (x0, x1, y0, y1), rounded to 0.5 nm. */
function rowRects(runs: ReturnType<typeof columnRuns>, iz: number): Rect2[] {
  const out: Rect2[] = [];
  const q = (v: number) => Math.round(v * 2) / 2;
  let open = new Map<string, number>();
  for (let ix = 0; ix <= GRID.nx; ix++) {
    const next = new Map<string, number>();
    if (ix < GRID.nx)
      for (const r of runs[col(ix, iz)]) {
        if (r.y1 - r.y0 < 0.25) continue;
        const key = `${r.m}|${q(r.y0)}|${q(r.y1)}`;
        next.set(key, open.get(key) ?? ix);
      }
    for (const [key, start] of open)
      if (next.get(key) !== start) {
        const [m, y0, y1] = key.split("|");
        out.push({ m: m as RenderMaterial, x0: start * GRID.dx, x1: ix * GRID.dx, y0: Number(y0), y1: Number(y1) });
      }
    open = next;
  }
  return out;
}

/** Boxes for the 3D model per material, as flat arrays [x0, x1, y0, y1, z0, z1, …] in nm. */
export function toBoxes(s: FabState): Partial<Record<RenderMaterial, number[]>> {
  const runs = columnRuns(s);
  const out: Partial<Record<RenderMaterial, number[]>> = {};
  for (let iz = 0; iz < GRID.nz; iz++)
    for (const r of rowRects(runs, iz)) (out[r.m] ??= []).push(r.x0, r.x1, r.y0, r.y1, iz * GRID.dz, (iz + 1) * GRID.dz);
  return out;
}

/** Cross-section rectangles along x at one z row (for the 2D view). */
export function sliceRects(s: FabState, iz = SLICE_IZ): Rect2[] {
  return rowRects(columnRuns(s), iz);
}

/** Donor and acceptor concentrations (cm⁻³) along depth below the silicon surface of one column. */
export function dopantProfiles(s: FabState, i: number, depths: number[]): { donors: number[]; acceptors: number[] } {
  const donors: number[] = [];
  const acceptors: number[] = [];
  for (const d of depths) {
    const y = s.si[i] - d;
    let n = 0;
    let p = s.background;
    for (const im of s.implants) {
      const sigma = Math.hypot(im.drp, im.spread);
      const depth = im.surface[i] - y;
      if (depth < 0) continue;
      const c = (im.dose / (Math.sqrt(2 * Math.PI) * sigma * 1e-7)) * Math.exp(-((depth - (im.rp - im.mask[i])) ** 2) / (2 * sigma * sigma));
      if (DOPANTS[im.dopant].type === "n") n += c;
      else p += c;
    }
    donors.push(n);
    acceptors.push(p);
  }
  return { donors, acceptors };
}
