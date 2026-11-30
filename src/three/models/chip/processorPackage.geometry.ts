/**
 * Dimensions (mm) for the 2.5D processor package. Shared by the builder, the
 * metadata (measurements, flow paths) and tests, so they can never disagree.
 *
 * Proportions follow a typical large processor with a silicon interposer and
 * two memory stacks. Bump, ball and through-silicon-via counts are reduced
 * (real parts have tens of thousands), and thin films are drawn thicker so
 * they stay visible. The model is "proportional", not to scale.
 */
export const CPU = {
  pcb: { size: 62, thickness: 1.6, pad: 0.035 },
  ball: { pitch: 1.0, count: 43, depopulate: 9, diameter: 0.6, height: 0.5 },
  substrate: { size: 45, mask: 0.02, buildUp: 0.25, core: 0.8, corner: 0.6 },
  c4: { pitch: 0.5, diameter: 0.2, height: 0.09 },
  interposer: { x: 32, z: 24, thickness: 0.1, rdl: 0.012 },
  microbump: { pitch: 0.4, diameter: 0.12, height: 0.04 },
  die: { x: 14, z: 20, beol: 0.04, silicon: 0.6 },
  hbm: { x: 7, z: 10, gapToDie: 1.2, base: 0.12, dram: 0.13, dramCount: 4 },
  tim: 0.1,
  lid: { size: 40, top: 1.5, wall: 2, sealant: 0.05 },
  cap: { l: 1.0, w: 0.5, h: 0.5 },
} as const;

/** Y levels (mm), bottom up. y = 0 is the top of the circuit board. */
export const CPU_Y = (() => {
  const s = CPU.substrate;
  const subBottom = CPU.pcb.pad + CPU.ball.height;
  const maskBottomTop = subBottom + s.mask;
  const buildUpBottomTop = maskBottomTop + s.buildUp;
  const coreTop = buildUpBottomTop + s.core;
  const buildUpTopTop = coreTop + s.buildUp;
  const subTop = buildUpTopTop + s.mask;
  const interposerBottom = subTop + CPU.c4.height;
  const interposerTop = interposerBottom + CPU.interposer.thickness;
  const dieBottom = interposerTop + CPU.microbump.height;
  const beolTop = dieBottom + CPU.die.beol;
  const dieTop = beolTop + CPU.die.silicon;
  const timTop = dieTop + CPU.tim;
  const lidTop = timTop + CPU.lid.top;
  return { subBottom, maskBottomTop, buildUpBottomTop, coreTop, buildUpTopTop, subTop, interposerBottom, interposerTop, dieBottom, beolTop, dieTop, timTop, lidTop };
})();

/** Centre X of each memory stack. */
export const HBM_X = [-(CPU.die.x / 2 + CPU.hbm.gapToDie + CPU.hbm.x / 2), CPU.die.x / 2 + CPU.hbm.gapToDie + CPU.hbm.x / 2] as const;

/** Rectangular grid of XZ points centred on (cx, cz). */
export function rectGrid(nx: number, nz: number, pitch: number, y: number, cx = 0, cz = 0, skip?: (i: number, j: number) => boolean): [number, number, number][] {
  const out: [number, number, number][] = [];
  for (let i = 0; i < nx; i++) {
    for (let j = 0; j < nz; j++) {
      if (skip?.(i, j)) continue;
      out.push([cx + (i - (nx - 1) / 2) * pitch, y, cz + (j - (nz - 1) / 2) * pitch]);
    }
  }
  return out;
}

/** Number of bumps that fit a footprint at a pitch (inset by half a pitch). */
export const fit = (span: number, pitch: number) => Math.max(1, Math.floor(span / pitch));
