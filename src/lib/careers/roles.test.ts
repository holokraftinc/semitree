import { describe, expect, it } from "vitest";
import { CAREER_ROLES } from "./roles";
import { getCategory } from "@/lib/learn/curriculum";
import { getStage } from "@/lib/knowledge/supply-chain";
import { LABS } from "@/lib/learn/labLaunch";

describe("career roles", () => {
  it("link only to learning paths, value-chain stages and labs that exist", () => {
    const labHrefs = new Set([...Object.values(LABS).map((l) => l.href), "/labs/manufacturing/"]);
    const problems: string[] = [];
    for (const r of CAREER_ROLES) {
      for (const p of r.paths) if (!getCategory(p)) problems.push(`${r.id}: unknown path ${p}`);
      if (!getStage(r.stage)) problems.push(`${r.id}: unknown stage ${r.stage}`);
      if (!labHrefs.has(r.lab.href)) problems.push(`${r.id}: unknown lab ${r.lab.href}`);
    }
    expect(problems).toEqual([]);
    expect(new Set(CAREER_ROLES.map((r) => r.id)).size).toBe(CAREER_ROLES.length);
  });
});
