import { describe, expect, it } from "vitest";
import type { ExplorerData } from "@/three";
import { GUIDE, type GuideContext } from "./guide";
import { ARCHITECTURES, JOURNEY, journeyLevel, modelForLevel } from "./journey";
import { decodeShare, encodeShare, isChipExploration, type ChipExploration } from "./persistence";
import { niceLength } from "./scale";

/** Minimal explorer data for guide checks; only the fields the guide reads. */
function data(over: { explosion?: number; selected?: string | null; hidden?: string[]; layerVisible?: Record<string, boolean>; levelId?: string } = {}): ExplorerData {
  const byId: Record<string, { visible: boolean }> = {};
  for (const [id, v] of Object.entries(over.layerVisible ?? {})) byId[id] = { visible: v };
  return {
    model: { levelId: over.levelId ?? null },
    selection: { selectedId: over.selected ?? null },
    animation: { explosion: over.explosion ?? 0 },
    visualization: { hiddenComponentIds: over.hidden ?? [] },
    layers: { byId },
  } as unknown as ExplorerData;
}
const ctx = (journey: number, d: ExplorerData, extra: Partial<GuideContext> = {}): GuideContext => ({
  journey,
  data: d,
  cameraMoved: false,
  architecturesSeen: new Set(),
  gateStatesSeen: new Set(),
  ...extra,
});
const stepById = (id: string) => GUIDE.find((s) => s.id === id)!;

describe("chip explorer journey", () => {
  it("has six levels in order, from package to nanoscale", () => {
    expect(JOURNEY.map((l) => l.n)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(JOURNEY.map((l) => l.id)).toEqual(["package", "thermal", "interconnect", "die", "transistor", "nano"]);
  });
  it("resolves the architecture level to the chosen transistor model", () => {
    const l5 = journeyLevel(5);
    for (const a of ARCHITECTURES) expect(modelForLevel(l5, a.id)).toBe(a.id);
    expect(modelForLevel(journeyLevel(1), "gaa-nanosheet")).toBe("processor-package");
  });
  it("clamps out-of-range levels", () => {
    expect(journeyLevel(0).n).toBe(1);
    expect(journeyLevel(99).n).toBe(6);
  });
});

describe("guided tour", () => {
  it("follows the six steps of the brief", () => {
    expect(GUIDE.map((s) => s.id)).toEqual(["explore", "lid", "die", "metal", "transistor", "switching"]);
  });
  it("step 1 needs the camera moved on level 1", () => {
    const s = stepById("explore");
    expect(s.done(ctx(1, data()))).toBe(false);
    expect(s.done(ctx(1, data(), { cameraMoved: true }))).toBe(true);
    expect(s.target(ctx(3, data()))).toBe("level-1");
  });
  it("step 2 accepts hiding the layer, hiding the lid or exploding", () => {
    const s = stepById("lid");
    expect(s.done(ctx(1, data()))).toBe(false);
    expect(s.done(ctx(1, data({ layerVisible: { "heat-spreader": false } })))).toBe(true);
    expect(s.done(ctx(1, data({ hidden: ["ihs"] })))).toBe(true);
    expect(s.done(ctx(2, data({ explosion: 0.5 })))).toBe(true);
    expect(s.target(ctx(1, data()))).toBe("layer-heat-spreader");
  });
  it("step 3 needs the die (or one of its parts) selected", () => {
    const s = stepById("die");
    expect(s.done(ctx(1, data({ selected: "ihs" })))).toBe(false);
    expect(s.done(ctx(1, data({ selected: "die-beol" })))).toBe(true);
  });
  it("step 4 points to the next level, then to Explode", () => {
    const s = stepById("metal");
    expect(s.target(ctx(2, data()))).toBe("next-level");
    expect(s.target(ctx(4, data()))).toBe("explode");
    expect(s.done(ctx(4, data({ explosion: 1 })))).toBe(true);
    expect(s.done(ctx(4, data({ levelId: "separated" })))).toBe(true);
    expect(s.done(ctx(3, data({ explosion: 1 })))).toBe(false);
  });
  it("step 5 needs two architectures seen on level 5", () => {
    const s = stepById("transistor");
    expect(s.done(ctx(5, data(), { architecturesSeen: new Set(["finfet"]) }))).toBe(false);
    expect(s.done(ctx(5, data(), { architecturesSeen: new Set(["finfet", "gaa-nanosheet"]) }))).toBe(true);
    expect(s.target(ctx(5, data()))).toBe("architecture");
  });
  it("step 6 needs both gate states seen on level 6", () => {
    const s = stepById("switching");
    expect(s.done(ctx(6, data(), { gateStatesSeen: new Set(["on"]) }))).toBe(false);
    expect(s.done(ctx(6, data(), { gateStatesSeen: new Set(["on", "off"]) }))).toBe(true);
    expect(s.target(ctx(6, data()))).toBe("gate-toggle");
  });
});

describe("share links", () => {
  const sample: ChipExploration = {
    format: "semitree.chip-explorer",
    version: 1,
    journeyLevel: 5,
    architecture: "gaa-nanosheet",
    engine: { format: "semitree.exploration", version: 1, modelId: "gaa-nanosheet", note: "Gate µ ≈ 2 nm" } as unknown as ChipExploration["engine"],
    savedAt: "2026-11-29T00:00:00.000Z",
  };
  it("round-trips through a URL-safe string, including non-ASCII text", () => {
    const s = encodeShare(sample);
    expect(s).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(decodeShare(s)).toEqual(sample);
  });
  it("rejects malformed or foreign payloads", () => {
    expect(decodeShare("not base64 !!")).toBeNull();
    expect(decodeShare(encodeShare({ ...sample, format: "other" } as unknown as ChipExploration))).toBeNull();
    expect(isChipExploration(null)).toBe(false);
  });
});

describe("scale bar length", () => {
  it("picks the largest 1-2-5 step that fits", () => {
    expect(niceLength(0.0073)).toBeCloseTo(0.005);
    expect(niceLength(2.4e-8)).toBeCloseTo(2e-8);
    expect(niceLength(1e-3)).toBeCloseTo(1e-3);
    expect(niceLength(0)).toBe(0);
    expect(niceLength(Number.NaN)).toBe(0);
  });
});
