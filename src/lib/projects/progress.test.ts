import { describe, expect, it } from "vitest";
import { PROJECT_STORE_KEY, emptyStore, parseStore } from "./progress";

// Project work saved in a browser while the Projects section existed (removed 2026-12-15) is still read, so it can be
// imported into an account. Nothing writes it any more.
describe("saved project work (legacy browser store)", () => {
  const copy = { copyId: "half-adder", projectId: "half-adder", name: "Half adder", status: "completed", steps: [0, 1], notes: "", answers: {}, startedAt: "2026-12-05T10:00:00.000Z", updatedAt: "2026-12-05T11:00:00.000Z" };
  it("keeps the same storage key", () => {
    expect(PROJECT_STORE_KEY).toBe("semitree.projects");
  });
  it("reads well-formed copies and drops malformed ones", () => {
    const s = parseStore(JSON.stringify({ version: 1, copies: [copy, { nonsense: true }] }));
    expect(s.copies).toHaveLength(1);
    expect(s.copies[0].name).toBe("Half adder");
  });
  it("survives broken stored data", () => {
    expect(parseStore("not json")).toEqual(emptyStore());
    expect(parseStore(null)).toEqual(emptyStore());
    expect(parseStore(JSON.stringify({ version: 2, copies: [copy] })).copies).toEqual([]);
  });
});
