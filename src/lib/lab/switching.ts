import { mosfetDrainCurrent } from "@/lib/calculations/semi/devices";

/**
 * Educational n-channel MOSFET switching model for the transistor lab.
 *
 * It is NOT a SPICE-grade device model. It combines textbook relationships:
 *
 * 1. Long-channel square law (the site's `mosfetDrainCurrent`):
 *    triode   Id = k·[Vov·Vds − Vds²/2]
 *    saturation Id = ½·k·Vov² · (1 + λ·(Vds − Vov))   (channel-length modulation added here)
 *    with k = μ·Cox·W/L.
 * 2. A smoothed overdrive, as in EKV / BSIM-style interpolation, so the
 *    current falls off exponentially below threshold instead of jumping to 0:
 *    Vov,eff = 2·n·Vt · ln(1 + exp((Vgs − Vth) / (2·n·Vt)))
 *    Below threshold this gives Id ∝ exp((Vgs − Vth)/(n·Vt)), a subthreshold
 *    swing of n·Vt·ln10 per decade (≈ 60 mV/dec × n at 300 K).
 * 3. The device is symmetric: if Vd < Vs the terminals swap roles and the
 *    current reverses.
 *
 * Left out: velocity saturation, DIBL, mobility degradation, series
 * resistance, body effect, quantum confinement, temperature dependence and
 * every capacitance (so there are no switching delays).
 */

export interface DeviceParams {
  /** Threshold voltage, V. */
  vth: number;
  /** Subthreshold ideality factor n (≥ 1). */
  n: number;
  /** Electron mobility in the channel, m²/(V·s). */
  mobility: number;
  /** Equivalent oxide thickness, m. */
  eot: number;
  /** Channel width / length. */
  widthToLength: number;
  /** Channel length, m (for the lateral field and carrier speed). */
  length: number;
  /** Channel-length modulation, 1/V. */
  lambda: number;
  /** Thermal voltage kT/q, V. */
  vt: number;
}

const EPS_OX = 3.9 * 8.854e-12;

/** Indicative values for a short-channel logic device, used by the lab. */
export const DEFAULT_DEVICE: DeviceParams = {
  vth: 0.35,
  n: 1.3,
  mobility: 0.025,
  eot: 1e-9,
  widthToLength: 2,
  length: 36e-9,
  lambda: 0.15,
  vt: 0.02585,
};

export const VOLTAGE_RANGE = { min: 0, max: 1.2 } as const;

export type Region = "off" | "triode" | "saturation";

export interface OperatingPoint {
  vgs: number;
  vds: number;
  /** True when drain and source swapped roles (Vd < Vs). */
  reversed: boolean;
  /** Drain current, A; positive = conventional current drain → source. */
  id: number;
  region: Region;
  /** Gate above threshold (relative to the effective source). */
  on: boolean;
  /** Smoothed overdrive, V. */
  vovEff: number;
  /** Inversion charge per area, C/m² (≈ Cox·Vov,eff at the source end). */
  inversionCharge: number;
  /** Vertical field across the gate dielectric, V/m (approximate: (Vgs − Vth/2)/EOT, floored at 0). */
  oxideField: number;
  /** Average lateral field along the channel, V/m. */
  lateralField: number;
  /** Mean electron drift speed implied by Id = W·Qinv·v, m/s. */
  electronSpeed: number;
}

export function oxideCapacitance(p: DeviceParams): number {
  return EPS_OX / p.eot;
}

/** Smooth overdrive: ≈ Vgs − Vth above threshold, exponentially small below. */
export function smoothOverdrive(vgs: number, p: DeviceParams): number {
  const a = 2 * p.n * p.vt;
  const x = (vgs - p.vth) / a;
  // ln(1 + e^x) without overflow.
  const softplus = x > 30 ? x : Math.log1p(Math.exp(x));
  return a * softplus;
}

export function operatingPoint(vg: number, vd: number, vs: number, p: DeviceParams = DEFAULT_DEVICE): OperatingPoint {
  const reversed = vd < vs;
  const src = reversed ? vd : vs;
  const drn = reversed ? vs : vd;
  const vgs = vg - src;
  const vds = drn - src;
  const cox = oxideCapacitance(p);
  const vovEff = smoothOverdrive(vgs, p);
  // Reuse the site's documented square law with the smoothed overdrive (vth = 0, vgs = Vov,eff).
  const r = mosfetDrainCurrent({ mobility: p.mobility, oxideCapacitance: cox, widthToLength: p.widthToLength, vgs: vovEff, vth: 0, vds });
  let current = r.ok ? r.value.current : 0;
  const sat = vds >= vovEff;
  if (sat) current *= 1 + p.lambda * (vds - vovEff);
  const on = vgs > p.vth;
  const region: Region = !on ? "off" : sat ? "saturation" : "triode";
  const inversionCharge = cox * vovEff;
  const width = p.widthToLength * p.length;
  const electronSpeed = inversionCharge > 0 ? current / (width * inversionCharge) : 0;
  return {
    vgs,
    vds,
    reversed,
    id: reversed ? -current : current,
    region,
    on,
    vovEff,
    inversionCharge,
    oxideField: Math.max(0, vgs - p.vth / 2) / p.eot,
    lateralField: Math.abs(vd - vs) / p.length,
    electronSpeed,
  };
}

/** Id–Vds curve for one gate voltage (source at 0 V). */
export function outputCurve(vgs: number, p: DeviceParams = DEFAULT_DEVICE, points = 61, vmax: number = VOLTAGE_RANGE.max): Array<[number, number]> {
  return Array.from({ length: points }, (_, i) => {
    const vds = (vmax * i) / (points - 1);
    return [vds, operatingPoint(vgs, vds, 0, p).id] as [number, number];
  });
}

/** Id–Vgs curve at one drain voltage (source at 0 V). */
export function transferCurve(vds: number, p: DeviceParams = DEFAULT_DEVICE, points = 61, vmax: number = VOLTAGE_RANGE.max): Array<[number, number]> {
  return Array.from({ length: points }, (_, i) => {
    const vgs = (vmax * i) / (points - 1);
    return [vgs, operatingPoint(vgs, vds, 0, p).id] as [number, number];
  });
}

/** Subthreshold swing of the model, V/decade. */
export function modelSwing(p: DeviceParams = DEFAULT_DEVICE): number {
  return p.n * p.vt * Math.LN10;
}

export interface Visual {
  /** 0..1 inversion-layer density shown in 3D. */
  density: number;
  /** Signed speed multiplier for the carrier animation (negative = reversed). */
  rate: number;
  /** 0..1 gate-field strength. */
  gateField: number;
  /** 0..1 drain–source field strength. */
  drainField: number;
}

/** Map an operating point onto 0..1 animation parameters. Display scaling only. */
export function visualFor(op: OperatingPoint, p: DeviceParams = DEFAULT_DEVICE, speed = 1): Visual {
  const vmax = VOLTAGE_RANGE.max;
  const qmax = oxideCapacitance(p) * smoothOverdrive(vmax, p);
  // Square root so weak inversion stays faintly visible.
  const density = Math.min(1, Math.sqrt(op.inversionCharge / qmax));
  const vmaxSpeed = operatingPoint(vmax, vmax, 0, p).electronSpeed || 1;
  const s = Math.min(1.6, op.electronSpeed / vmaxSpeed);
  const moving = Math.abs(op.vds) > 1e-3 && density > 0.03;
  return {
    density: density < 0.03 ? 0 : density,
    rate: moving ? (op.reversed ? -1 : 1) * Math.max(0.15, s) * 1.4 * speed : 0,
    gateField: Math.min(1, op.oxideField / ((vmax - p.vth / 2) / p.eot)),
    drainField: Math.min(1, op.lateralField / (vmax / p.length)),
  };
}

/** Format a current with an SI prefix, e.g. 0.000372 → "372 µA". */
export function formatCurrent(a: number): string {
  const v = Math.abs(a);
  if (v < 1e-15) return "0 A";
  const units: Array<[number, string]> = [[1, "A"], [1e-3, "mA"], [1e-6, "µA"], [1e-9, "nA"], [1e-12, "pA"], [1e-15, "fA"]];
  const [f, u] = units.find(([f]) => v >= f) ?? units[units.length - 1];
  const x = a / f;
  return `${Math.abs(x) >= 100 ? x.toFixed(0) : Math.abs(x) >= 10 ? x.toFixed(1) : x.toFixed(2)} ${u}`;
}
