import { describe, expect, it } from "vitest";
import { getModel } from "@/three/models/registry";
import { allActivities, CHECKED, indiaConnection, INDIA_MODELS } from "./chipConnections";

const CHIP_MODELS = ["processor-package", "die-stack", "planar-mosfet", "finfet", "gaa-nanosheet", "nano-channel"];

describe("India connections for Inside a Chip", () => {
  it("covers every component of the six journey models (a link or an explicit none)", () => {
    for (const id of CHIP_MODELS) {
      expect(INDIA_MODELS).toContain(id);
      for (const c of getModel(id)!.definition.components) expect(indiaConnection(id, c.id), `${id}/${c.id}`).not.toBeUndefined();
    }
  });

  it("gives every activity a public https source and a status", () => {
    for (const a of allActivities()) {
      expect(a.source.url, a.id).toMatch(/^https:\/\//);
      expect(a.status.length, a.id).toBeGreaterThan(3);
    }
    expect(CHECKED).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("does not link FinFET or GAA transistors to an Indian fab", () => {
    for (const id of ["finfet", "gaa-nanosheet"]) {
      const c = indiaConnection(id, "gate")!;
      expect(c.segments.map((s) => s.id)).toEqual(["chip-design"]);
      expect(c.note).toMatch(/FinFET or gate-all-around/);
    }
    expect(indiaConnection("planar-mosfet", "gate")!.segments.map((s) => s.id)).toContain("wafer-fab");
    expect(indiaConnection("processor-package", "pcb")).toBeNull();
  });
});
