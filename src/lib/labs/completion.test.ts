import { describe, expect, it } from "vitest";
import { buildCompletion, isLabCompletion, localCompletions } from "./completion";

describe("lab completion event", () => {
  it("records every step as done or skipped, the levels visited and the duration", () => {
    const c = buildCompletion({ labId: "inside-a-chip", stepIds: ["a", "b", "c"], doneIds: ["a", "c"], levelsVisited: [3, 1, 1, 2], startedAt: 0, now: 125_400 });
    expect(c.steps).toEqual([{ id: "a", done: true }, { id: "b", done: false }, { id: "c", done: true }]);
    expect(c.levelsVisited).toEqual([1, 2, 3]);
    expect(c.durationSeconds).toBe(125);
    expect(c.completedAt).toBe("1970-01-01T00:02:05.400Z");
    expect(isLabCompletion(JSON.parse(JSON.stringify(c)))).toBe(true);
  });

  it("reads stored completions defensively", () => {
    expect(localCompletions({ getItem: () => "not json" })).toEqual([]);
    expect(localCompletions({ getItem: () => JSON.stringify([{ format: "x" }]) })).toEqual([]);
    expect(localCompletions(null)).toEqual([]);
  });
});
