import { describe, expect, it } from "vitest";
import { BUILD_PROJECTS, PROJECT_LEVELS, projectsAt, stepHref } from "./build-projects";
import { checkTarget } from "@/lib/learn/validate";
import { resolveLesson, getCategory } from "@/lib/learn/curriculum";
import { SEMI_TOOLS } from "@/lib/data/semi-tools";

describe("hands-on projects", () => {
  it("has unique ids and projects at every level", () => {
    expect(new Set(BUILD_PROJECTS.map((p) => p.id)).size).toBe(BUILD_PROJECTS.length);
    for (const l of PROJECT_LEVELS) expect(projectsAt(l).length).toBeGreaterThan(0);
  });

  it("only links to labs, lessons, tools and topics that exist", () => {
    const problems: string[] = [];
    const tools = new Set(SEMI_TOOLS.map((t) => `/semiconductors/tools/${t.slug}`));
    for (const p of BUILD_PROJECTS) {
      if (!getCategory(p.category)) problems.push(`${p.id}: unknown category ${p.category}`);
      for (const ref of p.lessons) if (!resolveLesson(ref)) problems.push(`${p.id}: unknown lesson ${ref}`);
      p.steps.forEach((s, i) => {
        if (s.lab) problems.push(...checkTarget(s.lab, `${p.id} step ${i + 1}`));
        if (s.href && !tools.has(s.href)) problems.push(`${p.id} step ${i + 1}: unknown link ${s.href}`);
        if (s.lab || s.href) expect(stepHref(s)).toMatch(/^\//);
      });
    }
    expect(problems).toEqual([]);
  });
});
