import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { diffEvents, EngineEvents } from "../events/engineEvents";
import { getModel, validateDefinition, listModels } from "../models/registry";
import { createExplorerStore, snapshot } from "../state/explorerStore";
import { AnimatedValue } from "../systems/AnimationSystem";
import { cumulativeOffset, explosionOffset } from "../systems/ExplosionSystem";
import { layoutLabels, MIN_COMPONENT_PX, type LabelCandidate } from "../systems/labelLayout";
import { layerViews, layersAtDefault } from "../systems/LayerSystem";
import { resolveVisibility, subtreeIds } from "../systems/VisibilitySystem";
import { cutPosition, updateCutPlane } from "../effects/CutawayEffect";
import { formatLength } from "../utils/format";
import { fitDistance, orthoZoomForDistance, distanceForOrthoZoom } from "../utils/cameraUtils";
import { measurementMeters } from "../systems/MeasurementSystem";
import { isClick } from "../controls/SelectionControls";
import type { ModelDefinition } from "../types";

const finfet = getModel("finfet")!;
const pkg = getModel("flip-chip-bga")!;

describe("registry", () => {
  it("registers the models with valid definitions", () => {
    expect(listModels().map((m) => m.id)).toEqual(expect.arrayContaining(["finfet", "flip-chip-bga"]));
    for (const m of listModels()) expect(validateDefinition(m)).toEqual([]);
  });

  it("catches broken definitions", () => {
    const bad: ModelDefinition = {
      ...finfet.definition,
      components: [
        ...finfet.definition.components,
        { ...finfet.definition.components[0], id: "orphan", parentId: "nope", layerId: "missing" },
        { ...finfet.definition.components[0] },
      ],
      supportedModes: ["xray"],
    };
    const problems = validateDefinition(bad);
    expect(problems.some((p) => p.includes("nope"))).toBe(true);
    expect(problems.some((p) => p.includes("missing"))).toBe(true);
    expect(problems.some((p) => /duplicate/i.test(p))).toBe(true);
    expect(problems.some((p) => /solid/i.test(p))).toBe(true);
  });

  it("every component has the required metadata", () => {
    for (const m of [finfet, pkg]) {
      for (const c of m.components.values()) {
        expect(c.name && c.description && c.category && c.material).toBeTruthy();
        expect(typeof c.selectable).toBe("boolean");
        expect(Array.isArray(c.childIds)).toBe(true);
      }
    }
  });
});

describe("events", () => {
  it("diffs store changes into engine events", () => {
    const store = createExplorerStore();
    store.getState().beginModel(finfet.definition);
    const prev = snapshot(store.getState());
    const s = store.getState();
    s.select("gate");
    s.setLayerVisible("contacts", false);
    s.setMode("xray");
    s.setCamera({ position: [9, 9, 9] });
    s.setLevel(finfet.definition, "channel");
    s.setExplosion(0.5);
    const names = diffEvents(prev, snapshot(store.getState()), (id) => finfet.components.get(id)).map(([n]) => n);
    expect(names).toContain("onComponentSelected");
    expect(names).toContain("onLayerVisibilityChanged");
    expect(names).toContain("onExplosionChanged");
    expect(names).toContain("onVisualizationModeChanged");
    expect(names).toContain("onCameraChanged");
    expect(names).toContain("onExplorationLevelChanged");
  });

  it("emits deselect, and nothing across a model switch", () => {
    const store = createExplorerStore();
    store.getState().beginModel(finfet.definition);
    store.getState().select("gate");
    const prev = snapshot(store.getState());
    store.getState().select(null);
    expect(diffEvents(prev, snapshot(store.getState()), () => undefined)).toEqual([
      ["onComponentDeselected", { componentId: "gate" }],
    ]);
    store.getState().beginModel(pkg.definition);
    expect(diffEvents(prev, snapshot(store.getState()), () => undefined)).toEqual([]);
  });

  it("keeps emitting when a handler throws", () => {
    const ev = new EngineEvents();
    const seen: number[] = [];
    const orig = console.error;
    console.error = () => {};
    ev.on("onExplosionChanged", () => {
      throw new Error("boom");
    });
    ev.on("onExplosionChanged", (p) => seen.push(p.factor));
    ev.emit("onExplosionChanged", { factor: 0.3 });
    console.error = orig;
    expect(seen).toEqual([0.3]);
  });
});

describe("explosion and animation", () => {
  it("offsets along the normalised direction by distance × factor", () => {
    const off = explosionOffset({ explode: { direction: [0, 2, 0], distance: 10 } }, 0.5);
    expect(off).toEqual([0, 5, 0]);
    expect(explosionOffset({ explode: { direction: [0, 1, 0], distance: 10 } }, 3)[1]).toBe(10);
  });

  it("children ride along with their parent", () => {
    const lidTop = cumulativeOffset("lid-top", pkg.components, 1);
    const lid = cumulativeOffset("lid", pkg.components, 1);
    const own = explosionOffset(pkg.components.get("lid-top")!, 1);
    expect(lidTop[1]).toBeCloseTo(lid[1] + own[1]);
  });

  it("animates, settles and reverses mid-way", () => {
    const a = new AnimatedValue(0, 1);
    a.set(1);
    a.tick(0.5);
    const mid = a.value;
    expect(mid).toBeGreaterThan(0);
    expect(mid).toBeLessThan(1);
    a.set(0);
    expect(a.value).toBeCloseTo(mid);
    for (let i = 0; i < 100 && a.tick(0.05); i++);
    expect(a.value).toBe(0);
    expect(a.animating).toBe(false);
  });
});

describe("visibility and layers", () => {
  const base = () => {
    const store = createExplorerStore();
    store.getState().beginModel(finfet.definition);
    return store;
  };

  it("hiding a parent hides its subtree", () => {
    const store = base();
    store.getState().hideComponent("fins");
    const v = resolveVisibility(finfet.components, store.getState().layers, store.getState().visualization);
    expect(v.get("fin-1")!.visible).toBe(false);
    expect(v.get("gate")!.visible).toBe(true);
  });

  it("isolating a component shows only its subtree", () => {
    const store = base();
    store.getState().isolateComponent("gate");
    const v = resolveVisibility(finfet.components, store.getState().layers, store.getState().visualization);
    for (const id of subtreeIds("gate", finfet.components)) expect(v.get(id)!.visible).toBe(true);
    expect(v.get("substrate")!.visible).toBe(false);
  });

  it("layer isolation and zero opacity hide other layers", () => {
    const store = base();
    store.getState().isolateLayer("channel");
    let v = resolveVisibility(finfet.components, store.getState().layers, store.getState().visualization);
    expect(v.get("fin-2")!.visible).toBe(true);
    expect(v.get("substrate")!.visible).toBe(false);
    store.getState().isolateLayer(null);
    store.getState().setLayerOpacity("channel", 0);
    v = resolveVisibility(finfet.components, store.getState().layers, store.getState().visualization);
    expect(v.get("fin-2")!.visible).toBe(false);
  });

  it("layer views are ordered and report defaults", () => {
    const store = base();
    const views = layerViews(finfet.definition, store.getState().layers);
    expect(views.length).toBe(finfet.definition.layers.length);
    expect(layersAtDefault(finfet.definition, store.getState().layers)).toBe(true);
    store.getState().setLayerVisible("contacts", false);
    expect(layersAtDefault(finfet.definition, store.getState().layers)).toBe(false);
  });
});

describe("labels, measurements, formatting", () => {
  const cand = (id: string, x: number, priority = 1, extra: Partial<LabelCandidate> = {}): LabelCandidate => ({
    id, x, y: 100, width: 80, height: 20, priority, screenSize: 100, inView: true, pinned: false, ...extra,
  });

  it("drops overlapping, tiny and off-screen labels but keeps pinned ones", () => {
    const shown = layoutLabels(
      [
        cand("a", 100, 3),
        cand("b", 120, 1),
        cand("c", 400, 1, { screenSize: MIN_COMPONENT_PX - 1 }),
        cand("d", 5000, 1),
        cand("e", 300, 0, { pinned: true, screenSize: 1 }),
      ],
      { width: 800, height: 600 },
    );
    expect([...shown].sort()).toEqual(["a", "e"]);
  });

  it("measures in metres and formats with units", () => {
    expect(measurementMeters({ from: [-10, 0, 0], to: [10, 0, 0] }, 1e-9)).toBeCloseTo(20e-9);
    expect(formatLength(20e-9)).toBe("20 nm");
    expect(formatLength(0.8e-3)).toBe("800 µm");
    expect(formatLength(15e-3)).toBe("15 mm");
    expect(formatLength(100e-9)).toBe("100 nm");
    expect(formatLength(1.5)).toBe("1.5 m");
  });
});

describe("cutaway and camera maths", () => {
  const bounds = new THREE.Box3(new THREE.Vector3(-10, 0, -5), new THREE.Vector3(10, 20, 5));

  it("keeps the side below the cut, or the other side when flipped", () => {
    const plane = new THREE.Plane();
    const cut = { enabled: true, axis: "x" as const, offset: 0.75, flip: false };
    expect(cutPosition(bounds, cut)).toBe(5);
    updateCutPlane(plane, bounds, cut);
    expect(plane.distanceToPoint(new THREE.Vector3(0, 0, 0))).toBeGreaterThan(0);
    expect(plane.distanceToPoint(new THREE.Vector3(8, 0, 0))).toBeLessThan(0);
    updateCutPlane(plane, bounds, { ...cut, flip: true });
    expect(plane.distanceToPoint(new THREE.Vector3(8, 0, 0))).toBeGreaterThan(0);
  });

  it("orthographic zoom and distance convert both ways", () => {
    const z = orthoZoomForDistance(200, 40, 800);
    expect(distanceForOrthoZoom(z, 40, 800)).toBeCloseTo(200);
    expect(fitDistance(10, 40, 1)).toBeGreaterThan(10);
  });

  it("treats small quick movements as clicks, drags and pinches as camera input", () => {
    const d = { x: 0, y: 0, t: 0 };
    expect(isClick(d, { x: 3, y: 3, t: 200 }, false)).toBe(true);
    expect(isClick(d, { x: 30, y: 0, t: 200 }, false)).toBe(false);
    expect(isClick(d, { x: 0, y: 0, t: 900 }, false)).toBe(false);
    expect(isClick(d, { x: 0, y: 0, t: 100 }, true)).toBe(false);
  });
});
