import { describe, expect, it } from "vitest";
import { createExplorerStore, snapshot } from "../state/explorerStore";
import { exportExploration, explorationToData, parseExploration, EXPLORATION_FORMAT } from "../state/explorationState";
import { getModel } from "../models/registry";

const finfet = getModel("finfet")!.definition;
const pkg = getModel("flip-chip-bga")!.definition;

function loadedStore() {
  const store = createExplorerStore();
  store.getState().beginModel(finfet);
  store.getState().setModelLoaded();
  return store;
}

describe("explorer store", () => {
  it("starts a model with default layers and the first level", () => {
    const s = loadedStore().getState();
    expect(s.model).toMatchObject({ id: "finfet", status: "loaded", levelId: "device" });
    expect(Object.keys(s.layers.byId).sort()).toEqual(finfet.layers.map((l) => l.id).sort());
    expect(Object.values(s.layers.byId).every((l) => l.visible && l.opacity === 1)).toBe(true);
  });

  it("applies a level's visible layers", () => {
    const store = loadedStore();
    store.getState().setLevel(finfet, "channel");
    const byId = store.getState().layers.byId;
    expect(byId.channel.visible).toBe(true);
    expect(byId.contacts.visible).toBe(false);
    expect(byId["gate-stack"].visible).toBe(false);
  });

  it("isolates and restores layers", () => {
    const store = loadedStore();
    store.getState().setLayerVisible("channel", false);
    store.getState().isolateLayer("channel");
    expect(store.getState().layers.isolatedLayerId).toBe("channel");
    expect(store.getState().layers.byId.channel.visible).toBe(true);
    store.getState().setLayerOpacity("substrate", 2);
    expect(store.getState().layers.byId.substrate.opacity).toBe(1);
    store.getState().hideComponent("fin-1");
    store.getState().restoreLayers(finfet);
    expect(store.getState().layers.isolatedLayerId).toBeNull();
    expect(store.getState().visualization.hiddenComponentIds).toEqual([]);
  });

  it("hiding the selected component clears the selection", () => {
    const store = loadedStore();
    store.getState().select("gate");
    store.getState().hideComponent("gate");
    expect(store.getState().selection.selectedId).toBeNull();
  });

  it("clamps explosion and cutaway offset", () => {
    const store = loadedStore();
    store.getState().setExplosion(5);
    store.getState().setCutaway({ offset: -3 });
    expect(store.getState().animation.explosion).toBe(1);
    expect(store.getState().visualization.cutaway.offset).toBe(0);
  });
});

describe("explosion, section and lesson state", () => {
  it("separates layers individually and assembles everything again", () => {
    const store = loadedStore();
    store.getState().setLayerExplosion("gate-stack", 1);
    store.getState().setLayerExplosion("contacts", 0.5);
    expect(store.getState().animation.layerExplosion).toEqual({ "gate-stack": 1, contacts: 0.5 });
    store.getState().setLayerExplosion("contacts", 0);
    expect(store.getState().animation.layerExplosion).toEqual({ "gate-stack": 1 });
    store.getState().setExplosion(0.6);
    store.getState().resetExplosion();
    expect(store.getState().animation).toMatchObject({ explosion: 0, layerExplosion: {} });
  });

  it("clamps the section thickness", () => {
    const store = loadedStore();
    store.getState().setCutaway({ style: "section", thickness: 0 });
    expect(store.getState().visualization.cutaway.thickness).toBe(0.01);
    store.getState().setCutaway({ thickness: 7 });
    expect(store.getState().visualization.cutaway.thickness).toBe(1);
  });

  it("keeps the lesson step across model switches and drops a step without a lesson", () => {
    const store = loadedStore();
    store.getState().setLesson("semi:what-is-a-transistor", 2);
    store.getState().beginModel(pkg);
    expect(store.getState().lesson).toEqual({ lessonId: "semi:what-is-a-transistor", step: 2 });
    store.getState().setLesson(null, 4);
    expect(store.getState().lesson).toEqual({ lessonId: null, step: null });
  });
});

describe("exploration export / import", () => {
  it("round-trips the full state", () => {
    const store = loadedStore();
    const a = store.getState();
    a.select("gate-metal");
    a.setLayerVisible("contacts", false);
    a.setLayerOpacity("substrate", 0.4);
    a.setExplosion(0.7);
    a.setMode("xray");
    a.setCutaway({ enabled: true, axis: "z", offset: 0.3, flip: true });
    a.hideComponent("fin-2");
    a.setCamera({ position: [1, 2, 3], target: [4, 5, 6], projection: "orthographic", zoom: 2.5 });

    const json = JSON.stringify(exportExploration(snapshot(store.getState())));
    const parsed = parseExploration(json);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.state.format).toBe(EXPLORATION_FORMAT);
    const { data, warnings } = explorationToData(parsed.state, finfet);
    expect(warnings).toEqual([]);
    expect(data.selection.selectedId).toBe("gate-metal");
    expect(data.layers.byId.contacts.visible).toBe(false);
    expect(data.layers.byId.substrate.opacity).toBeCloseTo(0.4);
    expect(data.animation.explosion).toBeCloseTo(0.7);
    expect(data.visualization.mode).toBe("xray");
    expect(data.visualization.cutaway).toEqual({ enabled: true, axis: "z", offset: 0.3, flip: true, style: "cut", thickness: 0.12 });
    expect(data.visualization.hiddenComponentIds).toEqual(["fin-2"]);
    expect(data.camera).toMatchObject({ position: [1, 2, 3], target: [4, 5, 6], projection: "orthographic", zoom: 2.5 });
  });

  it("round-trips the v2 additions: separated layers, section, explosion duration, lesson step", () => {
    const store = loadedStore();
    const a = store.getState();
    a.setLayerExplosion("gate-stack", 0.8);
    a.setLayerExplosion("no-such-layer", 1);
    a.setExplosionDuration(1.4);
    a.setCutaway({ enabled: true, style: "section", thickness: 0.2, axis: "y", offset: 0.4 });
    a.setLesson("learn:finfet-basics", 3);

    const parsed = parseExploration(JSON.stringify(exportExploration(snapshot(store.getState()))));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.state.version).toBe(2);
    expect(parsed.warnings).toEqual([]);
    const { data, warnings } = explorationToData(parsed.state, finfet);
    expect(warnings).toEqual([]);
    expect(data.animation.layerExplosion).toEqual({ "gate-stack": 0.8 });
    expect(data.animation.explosionDuration).toBeCloseTo(1.4);
    expect(data.visualization.cutaway).toMatchObject({ style: "section", thickness: 0.2, axis: "y" });
    expect(data.lesson).toEqual({ lessonId: "learn:finfet-basics", step: 3 });
  });

  it("migrates a v1 exploration to v2 with defaults and a warning", () => {
    const store = loadedStore();
    store.getState().setExplosion(0.5);
    const v2 = exportExploration(snapshot(store.getState()));
    // Rebuild the v1 shape: no explosion config, no section fields, no lesson.
    const v1: Record<string, unknown> = {
      ...v2,
      version: 1,
      animation: { explosion: 0.5, electronFlow: false },
      visualization: { ...v2.visualization, cutaway: { enabled: false, axis: "x", offset: 0.5, flip: false } },
    };
    delete v1.lesson;
    const r = parseExploration(JSON.stringify(v1));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.state.version).toBe(2);
    expect(r.warnings).toEqual(["Upgraded from exploration format v1."]);
    expect(r.state.animation).toEqual({ explosion: 0.5, explosionDuration: 0.9, layerExplosion: {}, electronFlow: false });
    expect(r.state.visualization.cutaway).toMatchObject({ style: "cut", thickness: 0.12 });
    expect(r.state.lesson).toEqual({ lessonId: null, step: null });
  });

  it("drops a separated layer the model no longer has, with a warning", () => {
    const state = exportExploration(snapshot(loadedStore().getState()));
    state.animation.layerExplosion = { ghost: 1, substrate: 0.5 };
    const { data, warnings } = explorationToData(state, finfet);
    expect(data.animation.layerExplosion).toEqual({ substrate: 0.5 });
    expect(warnings).toEqual(['Unknown separated layer "ghost" ignored.']);
  });

  it("refuses to export with no model", () => {
    expect(() => exportExploration(snapshot(createExplorerStore().getState()))).toThrow();
  });

  it.each([
    ["not json", "{"],
    ["wrong format", { format: "other", version: 1 }],
    ["newer version", { format: EXPLORATION_FORMAT, version: 99 }],
    ["number", 42],
  ])("rejects %s without throwing", (_name, input) => {
    const r = parseExploration(input);
    expect(r.ok).toBe(false);
  });

  it("drops unknown ids and unsupported modes with warnings", () => {
    const store = loadedStore();
    const state = exportExploration(snapshot(store.getState()));
    state.selection.selectedId = "no-such-part";
    state.visualization.hiddenComponentIds = ["ghost", "fin-1"];
    state.layers.byId["ghost-layer"] = { visible: false, opacity: 1, highlighted: false };
    state.model.version = 0;
    const { data, warnings } = explorationToData(state, finfet);
    expect(data.selection.selectedId).toBeNull();
    expect(data.visualization.hiddenComponentIds).toEqual(["fin-1"]);
    expect(data.layers.byId["ghost-layer"]).toBeUndefined();
    expect(warnings.length).toBe(4);
  });

  it("rejects an exploration for another model", () => {
    const store = loadedStore();
    const state = exportExploration(snapshot(store.getState()));
    expect(() => explorationToData(state, pkg)).toThrow();
  });
});
