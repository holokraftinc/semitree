import { describe, expect, it } from "vitest";
import { mosfetDrainCurrent } from "@/lib/calculations/semi/devices";
import { DEFAULT_DEVICE as P, formatCurrent, modelSwing, operatingPoint, oxideCapacitance, outputCurve, smoothOverdrive, transferCurve, visualFor } from "./switching";

describe("switching model", () => {
  it("is off with no gate voltage and on above threshold", () => {
    const off = operatingPoint(0, 1, 0);
    const on = operatingPoint(1, 1, 0);
    expect(off.region).toBe("off");
    expect(on.on).toBe(true);
    expect(on.id / off.id).toBeGreaterThan(1e4);
  });
  it("gives an indicative on-current of a few hundred µA", () => {
    const id = operatingPoint(1.2, 1.2, 0).id;
    expect(id).toBeGreaterThan(1e-4);
    expect(id).toBeLessThan(2e-3);
  });
  it("matches the site's square law well above threshold (before λ)", () => {
    const vgs = 1.1, vds = 0.2;
    const sq = mosfetDrainCurrent({ mobility: P.mobility, oxideCapacitance: oxideCapacitance(P), widthToLength: P.widthToLength, vgs, vth: P.vth, vds });
    expect(sq.ok).toBe(true);
    if (sq.ok) expect(operatingPoint(vgs, vds, 0).id).toBeCloseTo(sq.value.current, 5);
    expect(operatingPoint(vgs, vds, 0).region).toBe("triode");
  });
  it("saturates: current barely grows with Vds past Vdsat", () => {
    const a = operatingPoint(0.8, 0.8, 0).id, b = operatingPoint(0.8, 1.2, 0).id;
    expect(operatingPoint(0.8, 1.2, 0).region).toBe("saturation");
    expect(b / a).toBeGreaterThan(1);
    expect(b / a).toBeLessThan(1.15);
  });
  it("has the textbook subthreshold swing", () => {
    const i1 = operatingPoint(0.1, 1, 0).id, i2 = operatingPoint(0.2, 1, 0).id;
    const swing = 0.1 / Math.log10(i2 / i1);
    expect(swing).toBeCloseTo(modelSwing(), 2);
    expect(modelSwing()).toBeCloseTo(0.0774, 3);
  });
  it("smooth overdrive tends to Vgs − Vth above threshold", () => {
    expect(smoothOverdrive(1.2, P)).toBeCloseTo(1.2 - P.vth, 2);
    expect(smoothOverdrive(0, P)).toBeLessThan(0.01);
  });
  it("is continuous and monotonic in Vgs and Vds", () => {
    const t = transferCurve(1);
    for (let i = 1; i < t.length; i++) expect(t[i][1]).toBeGreaterThanOrEqual(t[i - 1][1]);
    const o = outputCurve(1);
    for (let i = 1; i < o.length; i++) expect(o[i][1]).toBeGreaterThanOrEqual(o[i - 1][1]);
    expect(o[0][1]).toBe(0);
  });
  it("reverses the current when the drain is below the source", () => {
    const fwd = operatingPoint(1.2, 0.6, 0), rev = operatingPoint(1.2, 0, 0.6);
    expect(rev.reversed).toBe(true);
    expect(rev.id).toBeCloseTo(-fwd.id, 12);
    expect(rev.id).toBeLessThan(0);
    expect(visualFor(rev).rate).toBeLessThan(0);
  });
  it("source voltage acts through Vgs", () => {
    expect(operatingPoint(1, 1, 0.8).region).toBe("off");
    expect(operatingPoint(1, 1, 0.8).vgs).toBeCloseTo(0.2);
  });
  it("maps to animation parameters within 0..1", () => {
    const off = visualFor(operatingPoint(0, 1, 0));
    expect(off.density).toBe(0);
    expect(off.rate).toBe(0);
    expect(off.drainField).toBeCloseTo(1 / 1.2, 3);
    const on = visualFor(operatingPoint(1.2, 1.2, 0));
    expect(on.density).toBeCloseTo(1, 3);
    expect(on.gateField).toBeCloseTo(1, 3);
    expect(visualFor(operatingPoint(1.2, 0, 0)).rate).toBe(0);
  });
  it("formats currents with prefixes", () => {
    expect(formatCurrent(3.72e-4)).toBe("372 µA");
    expect(formatCurrent(1.5e-9)).toBe("1.50 nA");
    expect(formatCurrent(0)).toBe("0 A");
  });
});
