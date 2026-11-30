import type { Vec3 } from "../../types";

/**
 * Schematic floor plan of a four-core processor (mm). Block sizes and places
 * show organisation, not any real product's layout.
 */
export interface Block {
  x0: number;
  x1: number;
  z0: number;
  z1: number;
  /** Height above the die surface (exaggerated so blocks read in 3D). */
  h: number;
}

export const DIE_TOP = 0.6;
export const DIE = { x0: -12, x1: 12, z0: -8, z1: 8 } as const;
export const BOARD = { x0: -15, x1: 15, z0: -10.5, z1: 16, t: 0.8 } as const;

export const CORE_W = 4.8;
export const coreX0 = (i: number) => -11 + i * 5.3;

/** Blocks inside core `i`, keyed by role. */
export function coreBlocks(i: number): Record<"l2" | "l1i" | "l1d" | "control" | "registers" | "alu", Block> {
  const x0 = coreX0(i), x1 = x0 + CORE_W, xm = (x0 + x1) / 2;
  return {
    l2: { x0: x0 + 0.2, x1: x1 - 0.2, z0: -7.6, z1: -6.1, h: 0.45 },
    l1i: { x0: x0 + 0.2, x1: xm - 0.1, z0: -5.9, z1: -4.6, h: 0.6 },
    l1d: { x0: xm + 0.1, x1: x1 - 0.2, z0: -5.9, z1: -4.6, h: 0.6 },
    control: { x0: x0 + 0.2, x1: x1 - 0.2, z0: -4.4, z1: -2.7, h: 0.8 },
    registers: { x0: x0 + 0.2, x1: xm - 0.1, z0: -2.5, z1: -0.9, h: 0.7 },
    alu: { x0: xm + 0.1, x1: x1 - 0.2, z0: -2.5, z1: -0.9, h: 1.0 },
  };
}
export const CORE_FRAME = (i: number): Block => ({ x0: coreX0(i), x1: coreX0(i) + CORE_W, z0: -7.8, z1: -0.7, h: 0.12 });

export const L3: Block = { x0: -11, x1: 9.9, z0: 1.4, z1: 4.0, h: 0.5 };
export const MC: Block = { x0: -11, x1: -3.5, z0: 4.8, z1: 7.5, h: 0.7 };
export const DRAM = [
  { x0: -12.5, x1: -8.5, z0: 10.5, z1: 14.5, h: 1.1 },
  { x0: -7.5, x1: -3.5, z0: 10.5, z1: 14.5, h: 1.1 },
] as const;

/** Ring bus: a rectangular loop between the cores and the L3, raised slightly. */
export const RING = { x0: -11.4, x1: 10.3, z0: -0.35, z1: 0.95, w: 0.32, h: 0.25 } as const;

export const centre = (b: Block, lift = 0.15): Vec3 => [(b.x0 + b.x1) / 2, DIE_TOP + b.h + lift, (b.z0 + b.z1) / 2];
/** Point on the ring bus nearest x (front or back rail). */
export const onRing = (x: number, rail: "core" | "cache"): Vec3 => [x, DIE_TOP + RING.h + 0.15, rail === "core" ? RING.z0 + RING.w / 2 : RING.z1 - RING.w / 2];
