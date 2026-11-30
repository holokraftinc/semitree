import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { getModel, listModels, validateDefinition } from "../models/registry";
import { indexComponents } from "../utils/modelUtils";
import { ModelManager, stableStringify } from "../core/ModelManager";
import { waferLayout } from "../models/fab/waferLayout";
import { czLayout, czState } from "../models/fab/crystalGrowth.geometry";
import { mergedBoxes } from "../models/fab/boxGeometry";
import type { ModelParams } from "../types";

const FAB = ["process-cell", ...[150, 200, 300].flatMap((d) => [`crystal-growth-${d}`, `wafer-prep-${d}`, `wafer-${d}`])];

async function buildOf(id: string, params?: ModelParams): Promise<THREE.Object3D> {
  const def = getModel(id)!.definition;
  if (def.asset.kind !== "procedural") throw new Error("procedural expected");
  return (await def.asset.load()).build({ ...(def.defaultParams ?? {}), ...(params ?? {}) });
}
const meshCount = (o: THREE.Object3D) => {
  let n = 0;
  o.traverse((c) => {
    if ((c as THREE.Mesh).isMesh) n++;
  });
  return n;
};

describe("manufacturing models", () => {
  it("are registered and valid", () => {
    const ids = listModels("manufacturing").map((m) => m.id);
    for (const id of FAB) {
      expect(ids).toContain(id);
      expect(validateDefinition(getModel(id)!.definition)).toEqual([]);
      expect(getModel(id)!.definition.defaultParams).toBeTruthy();
    }
  });

  it.each(FAB)("%s: builder has every component and education text", async (id) => {
    const m = getModel(id)!;
    const nodes = indexComponents(await buildOf(id), new Set(m.components.keys()));
    expect([...m.components.keys()].filter((k) => !nodes.has(k))).toEqual([]);
    for (const c of m.components.values()) {
      expect(c.edu?.beginner.length, c.id).toBeGreaterThan(10);
      expect(c.edu?.engineering.length, c.id).toBeGreaterThan(10);
    }
  });

  it("crystal puller: every phase builds, the melt falls as the crystal grows", async () => {
    for (const phase of ["feedstock", "melt", "neck", "growth", "ingot"]) for (const progress of [0, 0.5, 1]) expect(meshCount(await buildOf("crystal-growth-300", { phase, progress }))).toBeGreaterThan(5);
    const L = czLayout(300);
    expect(czState(L, "growth", 1).meltH).toBeLessThan(czState(L, "growth", 0).meltH * 0.3);
    expect(czState(L, "growth", 1).grown).toBeCloseTo(0.85, 2);
    expect(L.bodyFull).toBeGreaterThan(1000);
  });

  it("wafer prep: every phase builds", async () => {
    for (const phase of ["shape", "slice", "edge", "lap", "etch", "polish", "clean"]) for (const progress of [0, 0.5, 1]) expect(meshCount(await buildOf("wafer-prep-200", { phase, progress }))).toBeGreaterThan(0);
  });

  it("wafer: explore and test modes", async () => {
    const explore = await buildOf("wafer-300");
    expect(explore.getObjectByName("dies")!.children.length).toBeGreaterThan(0);
    const l = waferLayout({ diameter: 300, dieW: 10, dieH: 10, scribe: 0.1, edgeExclusion: 2 });
    const bins = l.dies.map((d, i) => (!d.complete ? "e" : i % 7 === 0 ? "f" : "p")).join("");
    const test = await buildOf("wafer-300", { mode: "test", bins, defects: [0, 0, 0, 10, 10, 1], probe: 5, head: true });
    expect(test.getObjectByName("dies-fail")!.children.length).toBe(1);
    expect(test.getObjectByName("probe-card")!.children.length).toBe(2);
    expect(test.getObjectByName("defects-pattern")!.children.length).toBe(1);
    // 150 mm uses a flat.
    expect(meshCount(await buildOf("wafer-150"))).toBeGreaterThan(5);
  });

  it("process cell builds from boxes and shows the mask and pad", async () => {
    const o = await buildOf("process-cell", { boxes: { substrate: [0, 1600, -700, 0, 0, 800], oxide: [0, 1600, 0, 100, 0, 800] }, mask: { rects: [350, 1250, 40, 640], invert: false, shift: 0 }, pad: true });
    expect(o.getObjectByName("field-oxide")!.children.length).toBe(1);
    expect(o.getObjectByName("photomask")!.children.length).toBe(2);
    expect(o.getObjectByName("cmp-pad")!.children.length).toBe(1);
    const g = mergedBoxes([0, 1, 0, 1, 0, 1, 2, 3, 0, 1, 0, 1]);
    expect(g.getAttribute("position").count).toBe(72);
  });

  it("parametric cache keys are stable and value-based", async () => {
    expect(stableStringify({ b: 1, a: [1, { y: 2, x: 1 }] })).toBe(stableStringify({ a: [1, { x: 1, y: 2 }], b: 1 }));
    const def = getModel("wafer-prep-150")!.definition;
    const mm = new ModelManager(4);
    const a = await mm.instantiate(def, undefined, { phase: "slice", progress: 0.5 });
    const b = await mm.instantiate(def, undefined, { progress: 0.5, phase: "slice" });
    expect(b.fromCache).toBe(true);
    const c = await mm.instantiate(def, undefined, { phase: "slice", progress: 0.6 });
    expect(c.fromCache).toBe(false);
    expect(a.root).not.toBe(b.root);
  });
});
