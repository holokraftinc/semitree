import { describe, expect, it } from "vitest";
import { diePerWafer } from "@/lib/calculations/semi/manufacturing";
import { waferLayout } from "@/three/models/fab/waferLayout";
import { ALL_STEPS, FlowRunner, STAGES, defaultValues, gateLength, spacerWidth, stepIndex, type FlowValues } from "./flow";
import { dopingForResistivity, implantRange, ingotLength, oxideThickness, prestonRate, resistThickness, resistivity, scheilRatio, wafersFromIngot } from "./physics";
import { GRID, SLICE_IZ, col, createState, deposit, junctionDepth, sliceRects, thicknessAt, toBoxes, topography } from "./process";
import { classifyWafer } from "./waferTest";

const runner = new FlowRunner();
const withValue = (stepId: string, param: string, v: number | string): FlowValues => {
  const values = defaultValues();
  values[stepId] = { ...values[stepId], [param]: v };
  return values;
};
const after = (id: string, values = defaultValues()) => runner.after(values, stepIndex(id));

describe("process physics", () => {
  it("Deal–Grove matches textbook values", () => {
    // Wet, 1000 °C, 1 h on (100) Si: ≈ 0.39 µm.
    expect(oxideThickness("wet", 1000, 60)).toBeGreaterThan(350);
    expect(oxideThickness("wet", 1000, 60)).toBeLessThan(430);
    // Dry is much slower; hotter and longer grow more.
    expect(oxideThickness("dry", 1000, 60)).toBeLessThan(oxideThickness("wet", 1000, 60) / 4);
    expect(oxideThickness("wet", 1100, 60)).toBeGreaterThan(oxideThickness("wet", 1000, 60));
    // Growth continues from an existing oxide (parabolic: slower when thicker).
    const x1 = oxideThickness("wet", 1000, 30);
    expect(oxideThickness("wet", 1000, 30, x1)).toBeCloseTo(oxideThickness("wet", 1000, 60), 3);
  });
  it("resist, implant, CMP and crystal relations", () => {
    expect(resistThickness(3000)).toBeCloseTo(1000);
    expect(resistThickness(6000)).toBeCloseTo(1000 / Math.SQRT2, 3);
    expect(implantRange("boron", 30).rp).toBeGreaterThan(80);
    expect(implantRange("boron", 30).rp).toBeLessThan(115);
    expect(implantRange("arsenic", 30).rp).toBeLessThan(implantRange("phosphorus", 30).rp);
    expect(prestonRate(24, 1)).toBeCloseTo(200, -1);
    // 10 Ω·cm p-type ≈ 1.3 × 10¹⁵ cm⁻³ boron.
    const na = dopingForResistivity(10, "p");
    expect(na).toBeGreaterThan(1e15);
    expect(na).toBeLessThan(1.7e15);
    expect(resistivity(na, "p")).toBeCloseTo(10, 1);
    expect(scheilRatio("boron", 0)).toBe(1);
    expect(scheilRatio("boron", 0.8)).toBeGreaterThan(1);
    expect(ingotLength(255, 306)).toBeGreaterThan(1000);
    expect(wafersFromIngot(1000, 775, 150).wafers).toBeGreaterThan(900);
  });
});

describe("cross-section emulator", () => {
  it("conformal films coat sidewalls, directional ones much less", () => {
    let s = createState();
    s = deposit(s, { material: "poly", thickness: 200, conformality: 0 });
    // Make a 200 nm wide line in the middle.
    for (let i = 0; i < s.stacks.length; i++) {
      const ix = i % GRID.nx;
      if (ix < 70 || ix >= 90) s.stacks[i] = [];
    }
    const conformal = deposit(s, { material: "spacer", thickness: 80, conformality: 1 });
    const pvd = deposit(s, { material: "spacer", thickness: 80, conformality: 0.25 });
    // 40 nm from the sidewall, the conformal film reaches high up the step.
    expect(thicknessAt(conformal, 66, SLICE_IZ, "spacer")).toBeGreaterThan(150);
    expect(thicknessAt(pvd, 66, SLICE_IZ, "spacer")).toBeLessThan(100);
  });
  it("wet etching undercuts the resist, dry etching does not", () => {
    const dry = after("etch-oxide");
    const wet = after("etch-oxide", withValue("etch-oxide", "mode", "wet"));
    const hollow = (s: typeof dry) => s.stacks.filter((st) => st.some((g) => g.m === "void")).length;
    expect(hollow(wet)).toBeGreaterThan(3 * hollow(dry) + 50);
  });
});

describe("example flow", () => {
  it("has ten stages with complete content", () => {
    expect(STAGES.map((s) => s.n)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    for (const st of STAGES) {
      expect(st.steps.length).toBeGreaterThan(0);
      for (const k of ["why", "output", "next"] as const) expect(st.knowledge[k].length).toBeGreaterThan(20);
      expect(st.knowledge.materials.length).toBeGreaterThan(0);
      expect(st.knowledge.equipment.length).toBeGreaterThan(0);
      expect(st.knowledge.quality.length).toBeGreaterThan(0);
      expect(st.variation.length).toBeGreaterThan(40);
      for (const step of st.steps) for (const k of ["instruction", "beginner", "engineering", "change"] as const) expect(step[k].length).toBeGreaterThan(20);
    }
  });

  it("oxidation grows oxide and consumes silicon", () => {
    const s = after("oxidize");
    const i = col(80, SLICE_IZ);
    const x = thicknessAt(s, 80, SLICE_IZ, "oxide");
    expect(x).toBeGreaterThan(180);
    expect(s.si[i]).toBeCloseTo(-0.44 * x, 0);
  });

  it("lithography and etching open a window in the oxide", () => {
    expect(thicknessAt(after("develop"), 80, SLICE_IZ, "resist")).toBe(0);
    expect(thicknessAt(after("develop"), 10, SLICE_IZ, "resist")).toBeGreaterThan(500);
    const s = after("strip");
    expect(thicknessAt(s, 80, SLICE_IZ, "oxide")).toBe(0);
    expect(thicknessAt(s, 10, SLICE_IZ, "oxide")).toBeGreaterThan(180);
    expect(s.stacks.every((st) => st.every((g) => g.m === "oxide"))).toBe(true);
  });

  it("prints a 200 nm gate with KrF but not with i-line", () => {
    expect(gateLength(after("gate-pattern"))).toBeGreaterThan(160);
    expect(gateLength(after("gate-pattern"))).toBeLessThan(240);
    expect(gateLength(after("gate-pattern", withValue("gate-pattern", "source", "i-line")))).toBe(0);
  });

  it("conformal spacer films give wider spacers", () => {
    const lp = spacerWidth(after("spacer-etch"));
    const pvd = spacerWidth(after("spacer-etch", withValue("spacer-film", "technique", "pvd")));
    expect(lp).toBeGreaterThan(40);
    expect(pvd).toBeLessThan(lp);
  });

  it("implants make n-type source/drain, blocked under the gate", () => {
    const s = after("anneal");
    expect(junctionDepth(s, col(50, SLICE_IZ))).toBeGreaterThan(20);
    expect(junctionDepth(s, col(80, SLICE_IZ))).toBe(0);
    expect(junctionDepth(s, col(10, SLICE_IZ))).toBe(0);
    // Higher energy goes deeper.
    const deep = after("anneal", withValue("sd-implant", "energy", 70));
    expect(junctionDepth(deep, col(50, SLICE_IZ))).toBeGreaterThan(junctionDepth(s, col(50, SLICE_IZ)));
    // Boron makes no n-type region.
    const b = after("anneal", withValue("sd-implant", "dopant", "boron"));
    expect(junctionDepth(b, col(50, SLICE_IZ))).toBe(0);
  });

  it("CMP flattens the insulator", () => {
    expect(topography(after("ild")).step).toBeGreaterThan(100);
    expect(topography(after("planarize")).step).toBeLessThan(5);
  });

  it("ends with tungsten contacts, copper wires and a via", () => {
    const s = after("via-m2");
    const mats = new Set(sliceRects(s).map((r) => r.m));
    for (const m of ["substrate", "n-plus", "oxide", "poly", "spacer", "ild", "tungsten", "imd", "copper", "barrier", "gate-dielectric"]) expect(mats, m).toContain(m);
    expect(mats).not.toContain("resist");
    // A tungsten plug sits above the source.
    expect(thicknessAt(s, 50, SLICE_IZ, "tungsten")).toBeGreaterThan(200);
    // Copper: metal 1 over the drain and a via + metal 2 above it.
    expect(thicknessAt(s, 110, SLICE_IZ, "copper")).toBeGreaterThan(500);
    expect(topography(s).step).toBeLessThan(5);
    const boxes = toBoxes(s);
    const count = Object.values(boxes).reduce((a, b) => a + (b?.length ?? 0) / 6, 0);
    expect(count).toBeLessThan(12000);
  });

  it("every step runs and the runner caches", () => {
    const values = defaultValues();
    const r = new FlowRunner();
    for (let i = 0; i < ALL_STEPS.length; i++) {
      const s = r.after(values, i);
      expect(s.si.length).toBe(GRID.nx * GRID.nz);
      if (ALL_STEPS[i].step.fab) expect(r.during(values, i, 0.5)).toBeTruthy();
    }
    expect(r.after(values, ALL_STEPS.length - 1)).toBe(r.after(values, ALL_STEPS.length - 1));
  });
});

describe("wafer layout and test", () => {
  it("counts complete dies close to the de Vries estimate", () => {
    for (const d of [150, 200, 300]) {
      const l = waferLayout({ diameter: d, dieW: 10, dieH: 10, scribe: 0.1, edgeExclusion: 3 });
      const est = diePerWafer({ waferDiameter: (d - 6) / 1000, dieArea: 10.1e-3 * 10.1e-3 });
      expect(est.ok).toBe(true);
      if (est.ok) expect(Math.abs(l.complete - est.value.diePerWafer) / est.value.diePerWafer).toBeLessThan(0.12);
      expect(l.partial).toBeGreaterThan(0);
    }
  });
  it("a flat removes dies", () => {
    const notch = waferLayout({ diameter: 150, dieW: 10, dieH: 10, scribe: 0.1, edgeExclusion: 3 });
    const flat = waferLayout({ diameter: 150, dieW: 10, dieH: 10, scribe: 0.1, edgeExclusion: 3, flatLength: 57.5 });
    expect(flat.complete).toBeLessThanOrEqual(notch.complete);
  });
  it("defects kill dies roughly as Poisson predicts", () => {
    const r = classifyWafer({ diameter: 300, die: 10, density: 0.3, seed: 7 });
    // Killer defects only, and 2 % parametric fails.
    const poisson = Math.exp(-r.killerDensity * r.dieAreaCm2) * 0.98;
    expect(r.yield).toBeGreaterThan(poisson - 0.1);
    expect(r.yield).toBeLessThan(poisson + 0.1);
    expect(r.bins.length).toBe(r.layout.dies.length);
    expect(r.defects.length).toBeGreaterThan(100);
    const clean = classifyWafer({ diameter: 300, die: 10, density: 0.05, seed: 7 });
    expect(clean.yield).toBeGreaterThan(r.yield);
  });
});
