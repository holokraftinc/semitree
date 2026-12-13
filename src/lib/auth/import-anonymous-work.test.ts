import { describe, expect, it } from "vitest";
import { clonePreset, PRESETS } from "@/lib/lab/circuit";
import type { ProjectCopy } from "@/lib/projects/progress";
import {
  findImportableWork,
  groupBySource,
  importConfirmedWork,
  isUntouchedPreset,
  itemId,
  keepLocally,
  keptLocally,
  readLocalWork,
  stableHash,
  STORAGE_KEYS,
  summarize,
  type AccountWork,
  type LocalWork,
} from "./import-anonymous-work";

const mem = (init: Record<string, string> = {}) => {
  const m = new Map(Object.entries(init));
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k), m };
};

const copy = (id: string, updatedAt: string, extra: Partial<ProjectCopy> = {}): ProjectCopy => ({
  copyId: id,
  projectId: id.split("~")[0],
  name: `Project ${id}`,
  status: "in_progress",
  steps: [0, 1],
  notes: "",
  answers: {},
  startedAt: "2026-12-01T00:00:00.000Z",
  updatedAt,
  ...extra,
});

const chip = {
  format: "semitree.chip-explorer" as const,
  version: 1 as const,
  journeyLevel: 2,
  architecture: "finfet" as const,
  engine: { format: "semitree.exploration", version: 2 } as never,
  savedAt: "2026-12-10T09:00:00.000Z",
};

const emptyAccount = (): AccountWork => ({ imported: new Set(), projects: [], progress: [], designs: [] });

const edited = () => {
  const c = clonePreset(PRESETS[0]);
  c.parts = c.parts.map((p, i) => (i === 0 ? { ...p, x: p.x + 40 } : p));
  return c;
};

const local = (over: Partial<LocalWork> = {}): LocalWork => ({ chipSaves: [], circuit: null, projects: { version: 1, copies: [] }, progress: {}, ...over });

describe("reading the browser", () => {
  it("reads every source and drops anything malformed", () => {
    const s = mem({
      [STORAGE_KEYS.chipExplorer]: JSON.stringify([chip, { junk: true }]),
      [STORAGE_KEYS.circuitBuilder]: JSON.stringify(edited()),
      [STORAGE_KEYS.projects]: JSON.stringify({ version: 1, copies: [copy("half-adder", "2026-12-10T00:00:00.000Z"), { bad: 1 }] }),
      [STORAGE_KEYS.readingProgress]: JSON.stringify({ "semi:finfet": { progress: 60, completed: false, ts: 1 } }),
    });
    const w = readLocalWork(s);
    expect(w.chipSaves).toHaveLength(1);
    expect(w.circuit?.parts.length).toBeGreaterThan(0);
    expect(w.projects.copies).toHaveLength(1);
    expect(Object.keys(w.progress)).toEqual(["semi:finfet"]);
  });
  it("copes with an empty or broken store", () => {
    const w = readLocalWork(mem({ [STORAGE_KEYS.chipExplorer]: "{not json", [STORAGE_KEYS.readingProgress]: "[]" }));
    expect(w).toEqual(local());
  });
});

describe("what is offered for import", () => {
  it("offers nothing for an empty browser", () => {
    expect(findImportableWork(local(), emptyAccount())).toEqual([]);
  });

  it("ignores an untouched circuit builder preset", () => {
    expect(isUntouchedPreset(clonePreset(PRESETS[0]))).toBe(true);
    const flipped = clonePreset(PRESETS[0]);
    flipped.parts = flipped.parts.map((p) => (p.kind === "input" ? { ...p, value: 1 } : p));
    expect(isUntouchedPreset(flipped)).toBe(true);
    expect(isUntouchedPreset(edited())).toBe(false);
    expect(findImportableWork(local({ circuit: clonePreset(PRESETS[0]) }), emptyAccount())).toEqual([]);
  });

  it("offers each kind of browser work with a stable key", () => {
    const items = findImportableWork(
      local({
        chipSaves: [chip],
        circuit: edited(),
        projects: { version: 1, copies: [copy("half-adder", "2026-12-10T00:00:00.000Z")] },
        progress: { "semi:finfet": { progress: 60, completed: false, ts: 1 }, "semi:mosfet": { progress: 10, completed: true, ts: 1 } },
      }),
      emptyAccount(),
    );
    expect(items.map((i) => i.source).sort()).toEqual(["chip-explorer", "circuit-builder", "projects", "reading-progress", "reading-progress"]);
    expect(items.every((i) => i.status === "new")).toBe(true);
    expect(items.every((i) => /^[A-Za-z0-9_.:~/-]{1,200}$/.test(i.key))).toBe(true);
    // Same browser state → same keys, so nothing is imported twice.
    const again = findImportableWork(local({ chipSaves: [chip], circuit: edited() }), emptyAccount());
    expect(again.map(itemId)).toEqual(items.filter((i) => i.source === "chip-explorer" || i.source === "circuit-builder").map(itemId));
    expect(groupBySource(items).map((g) => g.source)).toEqual(["circuit-builder", "chip-explorer", "projects", "reading-progress"]);
  });

  it("never offers something already imported or kept in the browser", () => {
    const l = local({ chipSaves: [chip], circuit: edited() });
    const items = findImportableWork(l, emptyAccount());
    const account = { ...emptyAccount(), imported: new Set(items.map(itemId)) };
    expect(findImportableWork(l, account)).toEqual([]);
  });

  it("does not offer a circuit the account already has", () => {
    const l = local({ circuit: edited() });
    const [item] = findImportableWork(l, emptyAccount());
    expect(findImportableWork(l, { ...emptyAccount(), designs: [{ client_id: item.key }] })).toEqual([]);
  });

  it("never offers an older project copy over a newer account copy", () => {
    const l = local({ projects: { version: 1, copies: [copy("half-adder", "2026-12-10T00:00:00.000Z"), copy("transistor-switch", "2026-12-12T00:00:00.000Z")] } });
    const account = {
      ...emptyAccount(),
      projects: [
        { copy_id: "half-adder", client_updated_at: "2026-12-11T00:00:00+00:00" },
        { copy_id: "transistor-switch", client_updated_at: "2026-12-11T00:00:00+00:00" },
      ],
    };
    const items = findImportableWork(l, account);
    expect(items).toHaveLength(1);
    expect(items[0].title).toBe("Project transistor-switch");
    expect(items[0].status).toBe("newer");
  });

  it("offers reading progress only when it is clearly ahead of the account", () => {
    const l = local({
      progress: {
        "semi:a": { progress: 50, completed: false, ts: 1 }, // account has 45: noise
        "semi:b": { progress: 80, completed: false, ts: 1 }, // account has 40: offered
        "semi:c": { progress: 30, completed: false, ts: 1 }, // account has 60: account ahead
        "semi:d": { progress: 95, completed: true, ts: 1 }, // completion beats 92
        "bad key": { progress: 90, completed: false, ts: 1 },
      },
    });
    const account = {
      ...emptyAccount(),
      progress: [
        { module_id: "semi", lesson_id: "a", completion_percentage: 45, status: "in_progress" },
        { module_id: "semi", lesson_id: "b", completion_percentage: 40, status: "in_progress" },
        { module_id: "semi", lesson_id: "c", completion_percentage: 60, status: "in_progress" },
        { module_id: "semi", lesson_id: "d", completion_percentage: 92, status: "in_progress" },
      ],
    };
    const items = findImportableWork(l, account);
    expect(items.map((i) => (i.payload as { lesson: string }).lesson).sort()).toEqual(["b", "d"]);
  });
});

describe("choices kept in this browser", () => {
  it("remembers items kept locally, per account", () => {
    const s = mem();
    keepLocally(s, "user-a", ["projects|x@1"]);
    keepLocally(s, "user-a", ["projects|y@1", "projects|x@1"]);
    expect([...keptLocally(s, "user-a")].sort()).toEqual(["projects|x@1", "projects|y@1"]);
    expect(keptLocally(s, "user-b").size).toBe(0);
  });
});

describe("importing", () => {
  it("imports only the confirmed items and logs each one", async () => {
    const calls: Array<[string, string, unknown]> = [];
    const chain = (table: string, op: string, value: unknown, result: unknown) => {
      calls.push([table, op, value]);
      const p = Promise.resolve(result);
      return Object.assign(p, { select: () => Object.assign(p, { single: () => p, maybeSingle: () => p }) });
    };
    const db = {
      from: (table: string) => ({
        insert: (v: unknown) => chain(table, "insert", v, { data: { id: "new-id" }, error: null }),
        upsert: (v: unknown) => chain(table, "upsert", v, { data: null, error: null }),
      }),
      rpc: (name: string, args: unknown) => (calls.push(["rpc", name, args]), Promise.resolve({ error: null })),
    } as never;
    const items = findImportableWork(
      local({ circuit: edited(), projects: { version: 1, copies: [copy("half-adder", "2026-12-10T00:00:00.000Z")] }, progress: { "semi:finfet": { progress: 70, completed: false, ts: 1 } } }),
      emptyAccount(),
    );
    const confirmed = items.filter((i) => i.source !== "reading-progress");
    const results = await importConfirmedWork(db, confirmed);
    expect(calls.some((c) => c[0] === "rpc")).toBe(false);
    expect(calls.filter((c) => c[0] === "chip_lab_designs")).toHaveLength(1);
    // The project upsert came back with no row: the account's copy is newer, so it is reported as kept.
    expect(results.find((r) => r.item.source === "projects")?.outcome).toBe("kept-newer-account-copy");
    expect(calls.filter((c) => c[0] === "anonymous_imports")).toHaveLength(2);
    expect(summarize(results)).toBe("1 item imported, 1 skipped because your account already had a newer copy.");
  });
});

describe("keys", () => {
  it("hashes stably", () => {
    expect(stableHash("abc")).toBe(stableHash("abc"));
    expect(stableHash("abc")).not.toBe(stableHash("abd"));
    expect(stableHash("")).toMatch(/^[0-9a-f]{16}$/);
  });
});
