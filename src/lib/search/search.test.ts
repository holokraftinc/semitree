import { describe, expect, it } from "vitest";
import { buildSearchIndex, search } from "./index";

const index = buildSearchIndex();

describe("global search", () => {
  it("indexes tools, lessons and other content types", () => {
    const types = new Set(index.map((d) => d.type));
    expect(types.has("tool")).toBe(true);
    expect(types.has("lesson")).toBe(true);
    expect(types.has("stage")).toBe(true);
    // The Projects section was removed on 2026-12-15: nothing is indexed as a project, or under a removed URL.
    expect(types.has("project")).toBe(false);
    for (const d of index) expect(d.href, d.id).not.toMatch(/^\/(lab|labs|projects)(\/|$|\?|#)/);
  });

  it("has no Microfluidics entries", () => {
    for (const d of index) {
      expect(`${d.title} ${d.href}`.toLowerCase(), d.id).not.toMatch(/microfluid/);
      expect(d.href, d.id).not.toMatch(/^\/(tools|concepts|resources|directory|hub)(\/|$)/);
    }
    expect(search("microfluidics", index)).toHaveLength(0);
    expect(search("reynolds", index)).toHaveLength(0);
  });

  it("is case-insensitive", () => {
    const lower = search("lithography", index).map((r) => r.id);
    const upper = search("LITHOGRAPHY", index).map((r) => r.id);
    expect(lower).toEqual(upper);
    expect(lower.length).toBeGreaterThan(0);
  });

  it("supports partial matches", () => {
    const results = search("lithog", index);
    expect(results.some((r) => r.title.toLowerCase().includes("lithography"))).toBe(true);
  });

  it("ranks a matching tool above a matching lesson for the same query", () => {
    const results = search("etch", index);
    const toolIdx = results.findIndex((r) => r.type === "tool");
    const lessonIdx = results.findIndex((r) => r.type === "lesson");
    expect(toolIdx).toBeGreaterThanOrEqual(0);
    expect(lessonIdx).toBeGreaterThanOrEqual(0);
    expect(toolIdx).toBeLessThan(lessonIdx);
  });

  it("finds results across types for a broad term", () => {
    const types = new Set(search("wafer", index).map((r) => r.type));
    expect(types.has("tool")).toBe(true);
    expect(types.has("stage")).toBe(true);
  });

  it("matches keyword/description text, not just titles", () => {
    const results = search("good dies", index);
    expect(results.length).toBeGreaterThan(0);
  });

  it("returns nothing for empty or non-matching queries", () => {
    expect(search("", index)).toHaveLength(0);
    expect(search("   ", index)).toHaveLength(0);
    expect(search("zzzznotathing", index)).toHaveLength(0);
  });

  it("respects the result limit", () => {
    expect(search("a", index, 3).length).toBeLessThanOrEqual(3);
  });
});
