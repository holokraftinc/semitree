/**
 * Czochralski puller dimensions (mm). The melt surface sits at y = 0 and the
 * crucible is raised as the melt is used up, as real pullers do, so the
 * crystal always grows from the same height.
 */

export const CZ_SIZES = {
  150: { crucible: 406, charge: 45 },
  200: { crucible: 610, charge: 100 },
  300: { crucible: 813, charge: 300 },
} as const;
export type CzDiameter = keyof typeof CZ_SIZES;

export type CzPhase = "feedstock" | "melt" | "neck" | "growth" | "ingot";

export const RHO_SOLID = 2.33e-3; // g/mm³
export const RHO_LIQUID = 2.57e-3;
const RHO_CHUNKS = 1.3e-3; // bulk density of a pile of chunks

export interface CzLayout {
  /** Ingot radius as grown (6 mm over the wafer diameter, for grinding). */
  R: number;
  crucibleR: number;
  crucibleH: number;
  wall: number;
  chamberR: number;
  chamberBottom: number;
  chamberTop: number;
  pullR: number;
  pullTop: number;
  neckR: number;
  neckL: number;
  crownH: number;
  tailH: number;
  /** Body length when 85 % of the charge has been grown. */
  bodyFull: number;
  chargeG: number;
}

export function czLayout(d: CzDiameter): CzLayout {
  const { crucible, charge } = CZ_SIZES[d];
  const R = (d + 6) / 2;
  const crucibleR = crucible / 2;
  const crucibleH = crucible * 0.6;
  const chargeG = charge * 1000;
  const crownH = (R - 3) * Math.tan((30 * Math.PI) / 180);
  const tailH = R * 0.8;
  const crownMass = (Math.PI * R * R * crownH * RHO_SOLID) / 3;
  const bodyFull = (0.85 * chargeG - crownMass) / (RHO_SOLID * Math.PI * R * R);
  const chamberR = crucibleR + 220;
  const neckL = 150;
  return {
    R,
    crucibleR,
    crucibleH,
    wall: 14,
    chamberR,
    chamberBottom: -crucibleH - 260,
    chamberTop: 320,
    pullR: R + 120,
    pullTop: 320 + bodyFull + crownH + neckL + 450,
    neckR: 2.5,
    neckL,
    crownH,
    tailH,
    bodyFull,
    chargeG,
  };
}

export interface CzState {
  /** Inner bottom of the crucible (y). */
  crucibleBottom: number;
  meltH: number;
  /** Height of the chunk pile above the crucible bottom, and the chunk scale (1 = full size). */
  pileH: number;
  chunkScale: number;
  /** Lowest point of the seed (y). */
  seedTip: number;
  neckLen: number;
  crown: boolean;
  bodyLen: number;
  /** Fraction of the charge that has crystallised. */
  grown: number;
  /** The finished ingot lies outside the puller. */
  out: boolean;
}

/** Puller state for a phase and progress 0..1. */
export function czState(L: CzLayout, phase: CzPhase, p: number): CzState {
  const area = Math.PI * L.crucibleR * L.crucibleR;
  const pile = L.chargeG / RHO_CHUNKS / area;
  const meltFull = L.chargeG / RHO_LIQUID / area;
  const crownMass = (Math.PI * L.R * L.R * L.crownH * RHO_SOLID) / 3;
  const base = { pileH: 0, chunkScale: 0, seedTip: 260, neckLen: 0, crown: false, bodyLen: 0, grown: 0, out: false };
  const meltFor = (grownG: number) => Math.max(0, L.chargeG - grownG) / RHO_LIQUID / area;
  switch (phase) {
    case "feedstock":
      return { ...base, crucibleBottom: -pile, meltH: 0, pileH: pile, chunkScale: 1 };
    case "melt": {
      const meltH = meltFull * p;
      const pileH = pile * (1 - p);
      return { ...base, crucibleBottom: -Math.max(meltH, pileH * 0.92 + meltH * 0.08, 1), meltH, pileH, chunkScale: Math.cbrt(Math.max(0, 1 - p)) };
    }
    case "neck": {
      const dip = Math.min(1, p / 0.3);
      const neckLen = p > 0.3 ? ((p - 0.3) / 0.7) * L.neckL : 0;
      return { ...base, crucibleBottom: -meltFull, meltH: meltFull, seedTip: 260 * (1 - dip) + neckLen, neckLen };
    }
    case "growth": {
      const bodyLen = L.bodyFull * p;
      const grownG = crownMass + Math.PI * L.R * L.R * bodyLen * RHO_SOLID;
      const meltH = meltFor(grownG);
      return { ...base, crucibleBottom: -meltH, meltH, seedTip: L.neckL + L.crownH + bodyLen, neckLen: L.neckL, crown: true, bodyLen, grown: grownG / L.chargeG };
    }
    case "ingot": {
      const grownG = 0.85 * L.chargeG + (Math.PI * L.R * L.R * L.tailH * RHO_SOLID) / 3;
      const meltH = meltFor(grownG);
      return { ...base, crucibleBottom: -meltH, meltH, seedTip: 0, neckLen: L.neckL, crown: true, bodyLen: L.bodyFull, grown: grownG / L.chargeG, out: true };
    }
  }
}

/** Where the finished ingot lies (centre of its axis), outside the chamber. */
export const ingotRestPosition = (L: CzLayout): [number, number, number] => [L.chamberR + 180 + (L.bodyFull + L.crownH + L.tailH + L.neckL) / 2, L.chamberBottom + L.R + 60, 0];
