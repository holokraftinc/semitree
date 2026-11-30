import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { cumulativeLengths, pointAlong, resolveFlowPoint, buildFieldSegments } from "../effects/FlowEffect";
import { SceneManager } from "../core/SceneManager";
import { getModel, listModels, validateDefinition } from "../models/registry";
import { createExplorerStore, snapshot } from "../state/explorerStore";
import { indexComponents } from "../utils/modelUtils";
import { DIE, DIE_Y, viaSites } from "../models/chip/dieStack.geometry";
import { CPU_Y } from "../models/chip/processorPackage.geometry";

const PHASE2 = ["processor-package", "die-stack", "planar-mosfet", "finfet", "gaa-nanosheet", "gaa-nanowire", "nano-channel", "cpu-architecture"];

async function buildOf(id: string): Promise<THREE.Object3D> {
  const def = getModel(id)!.definition;
  if (def.asset.kind === "procedural") return (await def.asset.load()).build();
  const mod = await import("../models/transistor/finfet.build");
  return mod.build();
}

describe("chip explorer models", () => {
  it("are all registered and valid", () => {
    const ids = listModels().map((m) => m.id);
    for (const id of PHASE2) {
      expect(ids).toContain(id);
      expect(validateDefinition(getModel(id)!.definition)).toEqual([]);
    }
  });

  it.each(PHASE2)("%s: builder has every component and every selectable part has education text", async (id) => {
    const m = getModel(id)!;
    const nodes = indexComponents(await buildOf(id), new Set(m.components.keys()));
    expect([...m.components.keys()].filter((k) => !nodes.has(k))).toEqual([]);
    const missing = [...m.components.values()].filter((c) => c.selectable && !c.edu).map((c) => c.id);
    expect(missing).toEqual([]);
    for (const c of m.components.values()) {
      if (!c.edu) continue;
      expect(c.edu.beginner.length).toBeGreaterThan(10);
      expect(c.edu.engineering.length).toBeGreaterThan(10);
      expect(c.edu.purpose.length).toBeGreaterThan(5);
    }
  });

  it("the three transistor architectures share component ids for the core parts", () => {
    for (const id of ["planar-mosfet", "finfet", "gaa-nanosheet", "gaa-nanowire"]) {
      const comps = getModel(id)!.components;
      for (const k of ["source", "drain", "gate", "gate-dielectric", "gate-metal", "substrate"]) expect(comps.has(k)).toBe(true);
      expect(getModel(id)!.definition.levels.map((l) => l.id)).toEqual(["device", "gate-stack", "channel"]);
    }
  });

  it("package levels: interconnect hides the lid; thermal sets a cross-section", () => {
    const def = getModel("processor-package")!.definition;
    const store = createExplorerStore();
    store.getState().beginModel(def);
    store.getState().setLevel(def, "interconnect");
    expect(store.getState().layers.byId["heat-spreader"].visible).toBe(false);
    expect(store.getState().layers.byId.interposer.visible).toBe(true);
    store.getState().setLevel(def, "thermal");
    expect(store.getState().visualization.cutaway.enabled).toBe(true);
    store.getState().setLevel(def, "package");
    expect(store.getState().visualization.cutaway.enabled).toBe(false);
  });

  it("the package stack is ordered bottom to top", () => {
    const ys = [CPU_Y.subBottom, CPU_Y.subTop, CPU_Y.interposerBottom, CPU_Y.interposerTop, CPU_Y.dieBottom, CPU_Y.dieTop, CPU_Y.timTop, CPU_Y.lidTop];
    for (let i = 1; i < ys.length; i++) expect(ys[i]).toBeGreaterThan(ys[i - 1]);
  });

  it("die stack pitches never shrink going up, and vias connect real crossings", () => {
    for (let i = 1; i < DIE.levels.length; i++) expect(DIE.levels[i].pitch).toBeGreaterThanOrEqual(DIE.levels[i - 1].pitch);
    for (let i = 1; i < DIE_Y.levels.length; i++) expect(DIE_Y.levels[i].lineBottom).toBeCloseTo(DIE_Y.levels[i - 1].viaTop);
    expect(viaSites(1).length).toBeGreaterThan(10);
    expect(viaSites(8)).toEqual([]);
  });

  it("gate off hides the inversion layer", () => {
    const def = getModel("nano-channel")!.definition;
    const store = createExplorerStore();
    store.getState().beginModel(def);
    store.getState().setLevel(def, "off");
    expect(store.getState().layers.byId.inversion.visible).toBe(false);
  });
});

describe("flow effects", () => {
  it("walks a polyline by arc length", () => {
    const pts = [new THREE.Vector3(0, 0, 0), new THREE.Vector3(10, 0, 0), new THREE.Vector3(10, 10, 0)];
    const cum = cumulativeLengths(pts);
    expect(cum).toEqual([0, 10, 20]);
    expect(pointAlong(pts, cum, 0.25).toArray()).toEqual([5, 0, 0]);
    expect(pointAlong(pts, cum, 0.75).toArray()).toEqual([10, 5, 0]);
  });

  it("flow points follow their component when the model explodes", async () => {
    const m = getModel("processor-package")!;
    const scene = new SceneManager();
    scene.attach(await buildOf("processor-package"), m.definition, m.components);
    const store = createExplorerStore();
    store.getState().beginModel(m.definition);
    scene.apply(snapshot(store.getState()), 1);
    const displace = (id: string, out: THREE.Vector3) => scene.componentDisplacement(id, out);
    const p = resolveFlowPoint({ p: [0, 0, 0], c: "ihs-top" }, displace);
    // ihs moves 10 and its top plate a further 0.8 at full explosion.
    expect(p.y).toBeCloseTo(10.8);
    expect(resolveFlowPoint([1, 2, 3], displace).toArray()).toEqual([1, 2, 3]);
  });

  it("builds field line segments with two-segment arrowheads", () => {
    const { positions, dist } = buildFieldSegments([[new THREE.Vector3(0, 10, 0), new THREE.Vector3(0, 0, 0)]], 1);
    expect(positions.length / 3).toBe(6);
    expect(dist.filter((d) => d < 0).length).toBe(4);
  });
});
