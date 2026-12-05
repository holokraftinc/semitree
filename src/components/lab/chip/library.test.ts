import { describe, expect, it } from "vitest";
import { getModel } from "@/three/models/registry";
import { exportExploration, type ExplorationState } from "@/three/state/explorationState";
import { defaultLayers, type ExplorerData } from "@/three/state/explorerStore";
import type { ModelDefinition } from "@/three/types";
import { chipHref, chipModelName, journeyFor } from "./journey";
import { filterLibrary, sortLibrary, type LibraryItem } from "./library";
import type { ChipExploration } from "./persistence";
import { checkCompatibility, migrateComponentId, migrateModelState, type ModelMigration } from "./restore";

const finfet = getModel("finfet")!.definition;

function stateFor(def: ModelDefinition, over: Partial<{ version: number; selected: string | null; hidden: string[]; levelId: string; mode: "solid" | "xray" | "wireframe" }> = {}): ExplorationState {
  const data = {
    model: { id: def.id, version: over.version ?? def.version, status: "loaded", progress: 1, error: null, levelId: over.levelId ?? def.levels[0]?.id ?? null },
    camera: { projection: "perspective", position: [1, 2, 3], target: [0, 0, 0], zoom: 1.5, fov: 40, activePreset: null },
    selection: { selectedId: over.selected ?? null, hoveredId: null },
    layers: { byId: defaultLayers(def), isolatedLayerId: null, selectedLayerId: null },
    animation: { explosion: 0.4, explosionDuration: 0.9, electronFlow: false },
    visualization: { mode: over.mode ?? "xray", cutaway: { enabled: true, axis: "x", offset: 0.3, flip: false }, labels: true, measurements: false, hiddenComponentIds: over.hidden ?? [], isolatedComponentId: null },
  } as unknown as ExplorerData;
  return exportExploration(data, new Date("2026-11-30T10:00:00Z"));
}

const chip = (engine: ExplorationState, journeyLevel = 5): ChipExploration => ({ format: "semitree.chip-explorer", version: 1, journeyLevel, architecture: "finfet", engine, savedAt: "2026-11-30T10:00:00Z" });

describe("restoring a saved chip exploration", () => {
  it("opens an exact match unchanged", () => {
    const c = checkCompatibility(chip(stateFor(finfet, { selected: "gate" })));
    expect(c.level).toBe("exact");
    expect(c.warnings).toEqual([]);
    expect(c.exploration?.engine.selection.selectedId).toBe("gate");
    expect(c.exploration?.engine.camera.position).toEqual([1, 2, 3]);
    expect(c.exploration?.engine.visualization.mode).toBe("xray");
    expect(c.exploration?.engine.animation.explosion).toBe(0.4);
  });

  it("migrates a view saved with an older model version, renaming parts", () => {
    const v2: ModelDefinition = { ...finfet, version: 2, components: finfet.components.map((x) => (x.id === "gate" ? { ...x, id: "gate-stack" } : x)) };
    const migrations: ModelMigration[] = [{ modelId: "finfet", from: 1, to: 2, components: { gate: "gate-stack" } }];
    const c = checkCompatibility(chip(stateFor(finfet, { selected: "gate", hidden: ["gate", "fins"] })), { getDefinition: () => v2, migrations });
    expect(c.level).toBe("migrated");
    expect(c.warnings[0]).toMatch(/updated since you saved/);
    expect(c.exploration?.engine.model.version).toBe(2);
    expect(c.exploration?.engine.selection.selectedId).toBe("gate-stack");
    expect(c.exploration?.engine.visualization.hiddenComponentIds).toEqual(["gate-stack", "fins"]);
  });

  it("warns, but still opens, when no migration path exists and parts are gone", () => {
    const v3: ModelDefinition = { ...finfet, version: 3, components: finfet.components.filter((x) => x.id !== "gate") };
    const c = checkCompatibility(chip(stateFor(finfet, { selected: "gate" })), { getDefinition: () => v3, migrations: [] });
    expect(c.level).toBe("partial");
    expect(c.warnings.join(" ")).toMatch(/may not look exactly the same/);
    expect(c.warnings.join(" ")).toMatch(/One part in this view no longer exists/);
    expect(c.exploration).toBeDefined();
  });

  it("warns about a view from a newer model version", () => {
    const c = checkCompatibility(chip(stateFor(finfet, { version: 9 })));
    expect(c.level).toBe("partial");
    expect(c.warnings[0]).toMatch(/newer version/);
  });

  it("refuses an unknown model or a newer save format", () => {
    const s = stateFor(finfet);
    expect(checkCompatibility(chip({ ...s, model: { ...s.model, id: "retired-chip" } })).level).toBe("incompatible");
    expect(checkCompatibility(chip({ ...s, version: 7 } as unknown as ExplorationState)).warnings[0]).toMatch(/newer engine/);
  });

  it("fixes the explorer level when it no longer matches the model", () => {
    const c = checkCompatibility(chip(stateFor(finfet), 1));
    expect(c.exploration?.journeyLevel).toBe(5);
    expect(c.exploration?.architecture).toBe("finfet");
  });

  it("migrates step by step and maps a note's part id", () => {
    const ms: ModelMigration[] = [
      { modelId: "finfet", from: 1, to: 2, components: { gate: "gate-stack" } },
      { modelId: "finfet", from: 2, to: 3, components: { "gate-stack": "gate-electrode", fins: null } },
    ];
    const r = migrateModelState(stateFor(finfet, { selected: "fins" }), 3, ms);
    expect(r).toMatchObject({ steps: 2, complete: true });
    expect(r.state.selection.selectedId).toBeNull();
    expect(migrateComponentId("finfet", 1, "gate", ms)).toBe("gate-electrode");
    expect(migrateComponentId("finfet", 1, "fins", ms)).toBeNull();
    expect(migrateComponentId("finfet", 1, "drain", ms)).toBe("drain");
  });
});

describe("explorer links for notes", () => {
  it("finds the journey level for a model and level", () => {
    expect(journeyFor("processor-package", "thermal")?.level.id).toBe("thermal");
    expect(journeyFor("gaa-nanosheet", "device")).toMatchObject({ architecture: "gaa-nanosheet" });
    expect(journeyFor("nano-channel", "off")?.level.n).toBe(6);
    expect(journeyFor("not-a-chip")).toBeNull();
  });
  it("links to a part on the right level", () => {
    expect(chipHref({ modelId: "finfet", levelId: "device", componentId: "gate" })).toBe("/labs/inside-a-chip/?level=transistor&model=finfet&component=gate");
    expect(chipHref({ modelId: "die-stack" })).toBe("/labs/inside-a-chip/?level=die");
    expect(chipModelName("nano-channel")).toBe("Nanoscale channel");
  });
});

const item = (over: Partial<LibraryItem>): LibraryItem => ({
  id: "x",
  title: "Untitled",
  description: null,
  model_id: "finfet",
  exploration_level: "device",
  selected_component_id: null,
  thumbnail_url: null,
  created_at: "2026-11-01T00:00:00Z",
  updated_at: "2026-11-01T00:00:00Z",
  revision: 1,
  journeyLevel: 5,
  ...over,
});

describe("library list", () => {
  const items = [
    item({ id: "a", title: "Package heat path", model_id: "processor-package", journeyLevel: 2, updated_at: "2026-11-20T00:00:00Z" }),
    item({ id: "b", title: "FinFET gate", description: "Three-sided gate", updated_at: "2026-11-29T00:00:00Z" }),
    item({ id: "c", title: "Copper wiring", model_id: "die-stack", journeyLevel: 4, updated_at: "2026-11-10T00:00:00Z" }),
  ];
  it("searches titles, descriptions and chip names", () => {
    expect(filterLibrary(items, { query: "gate" }).map((i) => i.id)).toEqual(["b"]);
    expect(filterLibrary(items, { query: "silicon die" }).map((i) => i.id)).toEqual(["c"]);
    expect(filterLibrary(items, { query: "three-sided" }).map((i) => i.id)).toEqual(["b"]);
  });
  it("filters by chip and level", () => {
    expect(filterLibrary(items, { modelId: "processor-package" }).map((i) => i.id)).toEqual(["a"]);
    expect(filterLibrary(items, { journeyLevel: 4 }).map((i) => i.id)).toEqual(["c"]);
  });
  it("sorts by last change, oldest, title or level", () => {
    expect(sortLibrary(items, "recent").map((i) => i.id)).toEqual(["b", "a", "c"]);
    expect(sortLibrary(items, "oldest").map((i) => i.id)).toEqual(["c", "a", "b"]);
    expect(sortLibrary(items, "title").map((i) => i.id)).toEqual(["c", "b", "a"]);
    expect(sortLibrary(items, "level").map((i) => i.id)).toEqual(["a", "c", "b"]);
  });
});
