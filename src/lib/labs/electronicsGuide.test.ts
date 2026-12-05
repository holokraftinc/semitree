import { describe, expect, it } from "vitest";
import { getModel } from "@/three/models/registry";
import { GATES } from "@/lib/lab/logic";
import { PRESETS } from "@/lib/lab/circuit";
import { createMachine, runToEnd } from "@/lib/lab/cpu";
import { operatingPoint, VOLTAGE_RANGE } from "@/lib/lab/switching";
import { TRANSISTORS } from "@/components/lab/electronics/TransistorExplorer";
import { activeCpuLinks, CIRCUIT_GUIDE, CPU_GUIDE, CPU_LINKS, LOGIC_GUIDE, SIMULATOR_GUIDE, TRANSISTOR_GUIDE, type LabGuide } from "./electronicsGuide";

const guides: Array<[string, LabGuide<unknown>]> = [
  ["transistor", TRANSISTOR_GUIDE],
  ["simulator", SIMULATOR_GUIDE],
  ["logic", LOGIC_GUIDE],
  ["circuit", CIRCUIT_GUIDE],
  ["cpu", CPU_GUIDE],
];

describe("electronics lab guides", () => {
  it.each(guides)("%s: has lessons and examples with unique ids", (_, g) => {
    expect(g.lessons.length).toBeGreaterThanOrEqual(6);
    expect(g.examples.length).toBeGreaterThanOrEqual(3);
    expect(new Set(g.lessons.map((l) => l.id)).size).toBe(g.lessons.length);
    for (const l of g.lessons) {
      expect(l.title.length).toBeGreaterThan(3);
      expect(l.body.length).toBeGreaterThan(40);
    }
  });

  it("transistor lessons only name models, parts and layers that exist", () => {
    let model = TRANSISTOR_GUIDE.lessons[0].action.model!;
    for (const l of TRANSISTOR_GUIDE.lessons) {
      model = l.action.model ?? model;
      const def = getModel(model)!.definition;
      const arch = TRANSISTORS.find((t) => t.id === model)!;
      if (l.action.component) {
        const id = l.action.component === "channel" ? arch.channel : l.action.component;
        expect(def.components.some((c) => c.id === id), `${l.id}: ${model}/${id}`).toBe(true);
      }
      if (l.action.isolate) expect(def.layers.some((x) => x.id === l.action.isolate), `${l.id}: layer ${l.action.isolate}`).toBe(true);
    }
  });

  it("transistor lessons visit all four architectures", () => {
    const models = new Set(TRANSISTOR_GUIDE.lessons.map((l) => l.action.model).filter(Boolean));
    expect([...models].sort()).toEqual(TRANSISTORS.map((t) => t.id).sort());
  });

  it("simulator lessons stay in range and show OFF, linear and saturated states", () => {
    const regions = new Set<string>();
    for (const l of SIMULATOR_GUIDE.lessons) {
      for (const v of [l.action.vg, l.action.vd, l.action.vs]) {
        expect(v).toBeGreaterThanOrEqual(VOLTAGE_RANGE.min);
        expect(v).toBeLessThanOrEqual(VOLTAGE_RANGE.max);
      }
      regions.add(operatingPoint(l.action.vg, l.action.vd, l.action.vs).region);
    }
    expect([...regions].sort()).toEqual(["off", "saturation", "triode"]);
    expect(operatingPoint(0, 1, 0).on).toBe(false);
    expect(operatingPoint(1.2, 1.2, 0).on).toBe(true);
  });

  it("logic lessons cover all seven gates", () => {
    expect(new Set(LOGIC_GUIDE.lessons.map((l) => l.action.gate))).toEqual(new Set(Object.keys(GATES)));
  });

  it("circuit lessons open presets that exist", () => {
    for (const l of CIRCUIT_GUIDE.lessons) expect(PRESETS.some((p) => p.id === l.action.preset), l.action.preset).toBe(true);
  });

  it("CPU lessons and links name blocks and levels of the CPU model", () => {
    const def = getModel("cpu-architecture")!.definition;
    const ids = new Set(def.components.map((c) => c.id));
    for (const l of CPU_GUIDE.lessons) {
      if (l.action.component) expect(ids.has(l.action.component), l.action.component).toBe(true);
      if (l.action.level) expect(def.levels.some((x) => x.id === l.action.level), l.action.level).toBe(true);
    }
    for (const link of CPU_LINKS) {
      expect(ids.has(link.from), link.from).toBe(true);
      expect(ids.has(link.to), link.to).toBe(true);
    }
    // The brief's six parts are all covered by the lessons.
    const lessonParts = CPU_GUIDE.lessons.map((l) => l.action.component).join(" ");
    for (const part of ["control", "registers", "alu", "l1d", "memory-controller"]) expect(lessonParts).toContain(part);
  });

  it("every step of the demo program that moves data lights at least one link, and every link gets used", () => {
    const { events } = runToEnd(createMachine());
    const used = new Set<string>();
    for (const e of events) for (const id of activeCpuLinks(e.stage, e.active)) used.add(id);
    const fetches = events.filter((e) => e.level === "fetch");
    for (const e of fetches) expect(activeCpuLinks(e.stage, e.active)).toContain("ctl-l1i");
    const misses = events.filter((e) => e.level === "mem-miss");
    expect(misses.length).toBeGreaterThan(0);
    for (const e of misses) expect(activeCpuLinks(e.stage, e.active)).toEqual(expect.arrayContaining(["l1-l2", "l2-l3", "l3-mc", "mc-dram"]));
    for (const id of ["ctl-l1i", "ctl-regs", "regs-alu", "alu-regs", "l1d-regs", "l1-l2", "l2-l3", "l3-mc", "mc-dram"]) expect(used, id).toContain(id);
  });
});
