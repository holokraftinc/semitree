import { describe, expect, it } from "vitest";
import { CAREER_ROLES } from "./roles";
import { getCategory } from "@/lib/learn/curriculum";
import { getStage } from "@/lib/knowledge/supply-chain";
import { resolveLesson } from "@/lib/learn/curriculum";
import { SEGMENTS } from "@/lib/india/explorer";

describe("career roles", () => {
  it("link only to learning paths, value-chain stages and lessons that exist", () => {
    const problems: string[] = [];
    for (const r of CAREER_ROLES) {
      for (const p of r.paths) if (!getCategory(p)) problems.push(`${r.id}: unknown path ${p}`);
      if (!getStage(r.stage)) problems.push(`${r.id}: unknown stage ${r.stage}`);
      for (const ref of r.learning) if (!resolveLesson(ref)) problems.push(`${r.id}: unknown lesson ${ref}`);
      for (const sg of r.segments) if (!SEGMENTS.some((x) => x.id === sg)) problems.push(`${r.id}: unknown segment ${sg}`);
      if (r.does.length < 3 || r.skills.length < 2 || r.learning.length < 3) problems.push(`${r.id}: too thin`);
    }
    expect(problems).toEqual([]);
    // The 3D Labs and Projects sections were removed (2026-12-15): no role links to them.
    expect(JSON.stringify(CAREER_ROLES)).not.toMatch(/"\/labs?\/|"\/projects/);
    expect(new Set(CAREER_ROLES.map((r) => r.id)).size).toBe(CAREER_ROLES.length);
  });

  it("covers the nine roles in the Phase 11 brief and states no salary or vacancy", () => {
    const ids = CAREER_ROLES.map((r) => r.id);
    for (const id of ["design-engineer", "verification-engineer", "physical-design-engineer", "dft-engineer", "process-engineer", "equipment-engineer", "packaging-engineer", "test-engineer", "supply-chain-professional"]) {
      expect(ids).toContain(id);
    }
    const text = JSON.stringify(CAREER_ROLES);
    expect(text).not.toMatch(/₹|\bLPA\b|\bsalary\b|\bvacanc/i);
  });
});
