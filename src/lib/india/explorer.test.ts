import { describe, expect, it } from "vitest";
import { countBy, explorerEntries, filterEntries, SEGMENTS } from "./explorer";

describe("India explorer entries", () => {
  const entries = explorerEntries();
  it("gives every entry a segment, a status and a source or an honest null", () => {
    for (const e of entries) {
      expect(SEGMENTS.some((s) => s.id === e.segment)).toBe(true);
      expect(e.name).toBeTruthy();
      if (e.status !== "listed") {
        // A facility project must carry an official source and a verification date.
        expect(e.source?.url).toMatch(/^https:\/\//);
        expect(e.lastVerified).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      }
    }
  });
  it("has unique ids", () => {
    expect(new Set(entries.map((e) => e.id)).size).toBe(entries.length);
  });
  it("distinguishes operational from under-construction facilities", () => {
    expect(filterEntries(entries, { status: "operational" }).length).toBeGreaterThan(0);
    expect(filterEntries(entries, { status: "under-construction" }).length).toBeGreaterThan(0);
  });
  it("filters by segment and counts", () => {
    const osat = filterEntries(entries, { segment: "osat" });
    expect(osat.every((e) => e.segment === "osat")).toBe(true);
    expect(countBy(entries, (e) => e.segment).osat).toBe(osat.length);
  });
});
