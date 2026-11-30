/**
 * Die layout on a wafer: a rectangular grid of dies separated by scribe
 * lines, clipped by the wafer edge, the edge exclusion ring and the
 * orientation flat or notch. Pure geometry (millimetres, wafer centre at 0,0,
 * notch or flat at −z), shared by the wafer model and the lab UI.
 */

export interface WaferLayoutInput {
  diameter: number;
  dieW: number;
  dieH: number;
  /** Scribe line (street) width between dies. */
  scribe: number;
  /** Ring at the edge where no complete die is counted. */
  edgeExclusion: number;
  /** Primary flat length (150 mm wafers), or 0 for a notch. */
  flatLength?: number;
}

export interface DieSite {
  /** Centre, mm. */
  x: number;
  z: number;
  /** Entirely inside the usable area (a candidate good die). Otherwise a partial edge die. */
  complete: boolean;
}

export interface WaferLayout {
  dies: DieSite[];
  complete: number;
  partial: number;
  /** Grid offset that gave the most complete dies (0 or half a pitch in x and z). */
  offset: [number, number];
  /** Distance from the centre to the flat (Infinity without a flat). */
  flatDistance: number;
}

/** Distance from the centre to a flat of chord length L on a circle of radius R. */
export const flatDistance = (R: number, L?: number) => (L ? Math.sqrt(R * R - (L / 2) ** 2) : Infinity);

export function waferLayout(o: WaferLayoutInput): WaferLayout {
  const R = o.diameter / 2;
  const usable = R - o.edgeExclusion;
  const fd = flatDistance(R, o.flatLength);
  const usableFlat = fd - o.edgeExclusion;
  const px = o.dieW + o.scribe;
  const pz = o.dieH + o.scribe;
  let best: WaferLayout | null = null;
  for (const ox of [0, 0.5])
    for (const oz of [0, 0.5]) {
      const dies: DieSite[] = [];
      const nx = Math.ceil(R / px) + 1;
      const nz = Math.ceil(R / pz) + 1;
      for (let i = -nx; i <= nx; i++)
        for (let k = -nz; k <= nz; k++) {
          const x = (i + ox) * px;
          const z = (k + oz) * pz;
          const hw = o.dieW / 2;
          const hh = o.dieH / 2;
          const corners: Array<[number, number]> = [
            [x - hw, z - hh],
            [x + hw, z - hh],
            [x - hw, z + hh],
            [x + hw, z + hh],
          ];
          // Nearest point of the die to the centre decides whether any of it is on the wafer.
          const nxp = Math.max(Math.abs(x) - hw, 0);
          const nzp = Math.max(Math.abs(z) - hh, 0);
          const onWafer = Math.hypot(nxp, nzp) < R && z + hh > -fd;
          if (!onWafer) continue;
          const complete = corners.every(([cx, cz]) => Math.hypot(cx, cz) <= usable && cz >= -usableFlat);
          dies.push({ x, z, complete });
        }
      const complete = dies.filter((d) => d.complete).length;
      if (!best || complete > best.complete) best = { dies, complete, partial: dies.length - complete, offset: [ox * px, oz * pz], flatDistance: fd };
    }
  return best!;
}
