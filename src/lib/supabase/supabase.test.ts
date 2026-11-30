import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { explorationRow, snapshotOf } from "./explorations";
import type { ExplorationState } from "@/three/state/explorationState";

const state: ExplorationState = {
  format: "semitree.exploration",
  version: 1,
  engineVersion: "1.0.0",
  exportedAt: "2026-11-30T00:00:00.000Z",
  model: { id: "finfet", version: 1, levelId: "device" },
  camera: { projection: "perspective", position: [1, 2, 3], target: [0, 0, 0], zoom: 1, fov: 40 },
  selection: { selectedId: "fins" },
  layers: { byId: {}, isolatedLayerId: null, selectedLayerId: null },
  animation: { explosion: 0.4, electronFlow: false },
  visualization: { mode: "realistic", cutaway: { enabled: false, axis: "x", offset: 0.5, flip: false }, labels: true, measurements: false, hiddenComponentIds: [], isolatedComponentId: null },
} as unknown as ExplorationState;

describe("saved explorations", () => {
  it("stores a model reference and the engine snapshot, never a user id", () => {
    const row = explorationRow(state, { title: "  My FinFET  " });
    expect(row).not.toHaveProperty("user_id");
    expect(row.title).toBe("My FinFET");
    expect([row.model_id, row.model_version, row.exploration_level, row.selected_component_id]).toEqual(["finfet", 1, "device", "fins"]);
    expect((row.snapshot as { format: string }).format).toBe("semitree.exploration");
    expect(snapshotOf({ snapshot: row.snapshot })).toEqual(state);
  });
  it("rejects other formats", () => {
    expect(() => explorationRow({ ...state, format: "x" } as unknown as ExplorationState, { title: "t" })).toThrow();
    expect(snapshotOf({ snapshot: { format: "x" } })).toBeNull();
  });
});

describe("credentials", () => {
  it("no service-role key or secret is referenced from front-end code", () => {
    const root = resolve(__dirname, "../..");
    const hits: string[] = [];
    const walk = (d: string) => {
      for (const f of readdirSync(d)) {
        const p = join(d, f);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.(ts|tsx|js|mjs)$/.test(f) && !f.endsWith(".test.ts")) {
          const s = readFileSync(p, "utf8");
          if (/service_role|SERVICE_ROLE|SUPABASE_SECRET|sb_secret_/.test(s)) hits.push(p);
        }
      }
    };
    walk(root);
    expect(hits).toEqual([]);
  });
});
