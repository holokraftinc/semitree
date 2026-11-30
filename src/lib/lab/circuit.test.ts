import { describe, expect, it } from "vitest";
import { canConnect, circuitTruthTable, clonePreset, evaluate, evaluateGate, PRESETS, type Circuit } from "./circuit";

const preset = (id: string) => clonePreset(PRESETS.find((p) => p.id === id)!);
const set = (c: Circuit, vals: Record<string, 0 | 1>): Circuit => ({ ...c, parts: c.parts.map((p) => (p.id in vals ? { ...p, value: vals[p.id] } : p)) });

describe("circuit evaluation", () => {
  it("three-valued gates resolve when an input dominates", () => {
    expect(evaluateGate("AND", [0, "X"])).toBe(0);
    expect(evaluateGate("AND", [1, "X"])).toBe("X");
    expect(evaluateGate("OR", [1, "X"])).toBe(1);
    expect(evaluateGate("XOR", [1, "X"])).toBe("X");
  });
  it("half adder truth table", () => {
    const t = circuitTruthTable(preset("half-adder"))!;
    expect(t.rows.map((r) => r.out.join(""))).toEqual(["00", "10", "10", "01"]);
  });
  it("full adder adds three bits", () => {
    const t = circuitTruthTable(preset("full-adder"))!;
    for (const r of t.rows) {
      const sum = r.in[0] + r.in[1] + r.in[2];
      expect(r.out).toEqual([sum & 1, sum >> 1]);
    }
  });
  it("multiplexer selects D0 or D1", () => {
    const t = circuitTruthTable(preset("mux"))!; // inputs D0, D1, Select
    for (const r of t.rows) expect(r.out[0]).toBe(r.in[2] ? r.in[1] : r.in[0]);
  });
  it("NAND-only circuit gives NAND and AND", () => {
    const t = circuitTruthTable(preset("nand-universal"))!;
    expect(t.rows.map((r) => r.out.join(""))).toEqual(["10", "10", "10", "01"]);
  });
  it("SR latch sets, resets and remembers", () => {
    let c = preset("sr-latch");
    let e = evaluate(set(c, { s: 1, r: 0 }));
    expect([e.values.q, e.stable]).toEqual([1, true]);
    e = evaluate(set(c, { s: 0, r: 0 }), e.values);
    expect(e.values.q).toBe(1);
    e = evaluate(set(c, { s: 0, r: 1 }), e.values);
    expect(e.values.q).toBe(0);
    e = evaluate(set(c, { s: 0, r: 0 }), e.values);
    expect(e.values.q).toBe(0);
    expect(e.values.qn).toBe(1);
    c = set(c, { s: 0, r: 0 });
    expect(evaluate(c).stable).toBe(true);
  });
  it("detects an oscillating ring", () => {
    const c: Circuit = { parts: [{ id: "n", kind: "NOT", x: 0, y: 0 }, { id: "l", kind: "output", x: 0, y: 0 }], wires: [{ id: "w1", from: "n", to: "n", port: 0 }, { id: "w2", from: "n", to: "l", port: 0 }] };
    const e = evaluate(c);
    expect(e.stable).toBe(false);
    expect(e.values.l).toBe("X");
  });
  it("unconnected inputs read as unknown, and lamps without wires show Z", () => {
    const c: Circuit = { parts: [{ id: "g", kind: "AND", x: 0, y: 0 }, { id: "l", kind: "output", x: 0, y: 0 }], wires: [] };
    expect(evaluate(c).values.l).toBe("Z");
    expect(evaluate({ ...c, wires: [{ id: "w", from: "g", to: "l", port: 0 }] }).values.l).toBe("X");
  });
  it("refuses invalid wires", () => {
    const c = preset("half-adder");
    expect(canConnect(c, "s", "x", 0)).toMatch(/lamp/);
    expect(canConnect(c, "a", "x", 0)).toMatch(/already/);
    expect(canConnect(c, "a", "x", 3)).toMatch(/no such/);
  });
});
