import { describe, expect, it } from "vitest";
import { industryConnection } from "./learningLinks";
import { CATEGORIES, lessonRefsOf } from "@/lib/learn/curriculum";

describe("industry connection for learning topics", () => {
  it("connects photolithography to equipment categories, companies and roles", () => {
    const c = industryConnection("semi:lithography")!;
    expect(c.topic).toBe("Photolithography");
    expect(c.equipment.length).toBeGreaterThan(0);
    expect(c.companies.length).toBeGreaterThan(0);
    expect(c.roles.map((r) => r.id)).toContain("process-engineer");
    expect(c.stages.map((s) => s.href)).toContain("/supply-chain/semiconductor-equipment");
  });
  it("connects packaging to ATMP and OSAT entries in India", () => {
    const c = industryConnection("semi:packaging")!;
    expect(c.segments.map((s) => s.id)).toEqual(["atmp", "osat"]);
    expect(c.indian.length).toBeGreaterThan(0);
    expect(c.indian.every((e) => e.segment === "atmp" || e.segment === "osat")).toBe(true);
    expect(c.roles.map((r) => r.id)).toContain("packaging-engineer");
  });
  it("connects VLSI to the design flow, EDA companies and design roles", () => {
    const c = industryConnection("semi:rtl")!;
    expect(c.topic).toBe("RTL design flow");
    expect(c.companies.length).toBeGreaterThan(0);
    expect(c.roles.map((r) => r.id)).toEqual(expect.arrayContaining(["design-engineer", "verification-engineer"]));
    expect(c.indian.every((e) => e.segment === "design" || e.segment === "startup")).toBe(true);
  });
  it("says so honestly when a segment has no verified Indian entry", () => {
    const c = industryConnection("semi:lithography", []);
    expect(c?.indiaEmpty).toBe(true);
    expect(c?.indian).toEqual([]);
  });
  it("never throws for any lesson in any category", () => {
    for (const cat of CATEGORIES) for (const ref of lessonRefsOf(cat)) expect(() => industryConnection(ref)).not.toThrow();
  });
});
