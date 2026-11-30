import { describe, expect, it } from "vitest";
import { CMOS, GATES, GATE_TYPES, layoutNetwork, simulateCmos, truthTable, type Bit } from "./logic";

const EXPECTED: Record<string, number[]> = {
  NOT: [1, 0],
  AND: [0, 0, 0, 1],
  OR: [0, 1, 1, 1],
  NAND: [1, 1, 1, 0],
  NOR: [1, 0, 0, 0],
  XOR: [0, 1, 1, 0],
  XNOR: [1, 0, 0, 1],
};

describe("logic gates", () => {
  it.each(GATE_TYPES)("%s has the correct truth table", (t) => {
    const rows = truthTable(t);
    expect(rows.map((r) => r.output)).toEqual(EXPECTED[t]);
    expect(rows.length).toBe(1 << GATES[t].arity);
  });
  it("lists inputs in binary order", () => {
    expect(truthTable("AND").map((r) => r.inputs.join(""))).toEqual(["00", "01", "10", "11"]);
  });
});

describe("CMOS switch-level implementations", () => {
  it.each(GATE_TYPES)("%s: transistor network agrees with the truth table, with no float or contention", (t) => {
    for (const row of truthTable(t)) {
      const r = simulateCmos(t, row.inputs);
      expect(r.output).toBe(row.output);
      for (const s of r.stages) expect(s.pullUpOn !== s.pullDownOn).toBe(true);
    }
  });
  it("uses the textbook transistor counts", () => {
    expect(Object.fromEntries(GATE_TYPES.map((t) => [t, CMOS[t].transistorCount]))).toEqual({ NOT: 2, AND: 6, OR: 6, NAND: 4, NOR: 4, XOR: 12, XNOR: 12 });
  });
  it("highlights only transistors on a complete path", () => {
    // NAND with A=1, B=0: NA is on but NB is off, so the series pull-down carries nothing; PB pulls up.
    const r = simulateCmos("NAND", [1, 0] as Bit[]);
    expect([...r.stages[0].onIds].sort()).toEqual(["NA", "PB"]);
    expect([...r.stages[0].pathIds]).toEqual(["PB"]);
    const both = simulateCmos("NAND", [1, 1]);
    expect([...both.stages[0].pathIds].sort()).toEqual(["NA", "NB"]);
  });
  it("lays out series vertically and parallel side by side", () => {
    const nand = CMOS.NAND.stages[0];
    const up = layoutNetwork(nand.pullUp), down = layoutNetwork(nand.pullDown);
    expect([up.cols, up.rows]).toEqual([2, 1]);
    expect([down.cols, down.rows]).toEqual([1, 2]);
    const xor = layoutNetwork(CMOS.XOR.stages[2].pullDown);
    expect([xor.cols, xor.rows]).toEqual([2, 2]);
    expect(xor.fets).toHaveLength(4);
  });
});
