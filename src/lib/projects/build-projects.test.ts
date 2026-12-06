import { describe, expect, it } from "vitest";
import { BUILD_PROJECTS, EXPLORE_PROJECTS, LIBRARY_PROJECTS, PROJECT_LEVELS, projectsAt, stepHref } from "./build-projects";
import { checkQuestion, checkTarget } from "@/lib/learn/validate";
import { resolveLesson, getCategory } from "@/lib/learn/curriculum";
import { SEMI_TOOLS } from "@/lib/data/semi-tools";
import { PROJECT_FILES } from "@/content/projects";
import { readdirSync } from "node:fs";
import { resolve } from "node:path";

describe("project templates", () => {
  it("lists every JSON file in the index", () => {
    const n = readdirSync(resolve(__dirname, "../../content/projects")).filter((f) => f.endsWith(".json")).length;
    expect(PROJECT_FILES.length).toBe(n);
  });

  it("has unique ids and the 14 library projects in three levels (5, 5, 4)", () => {
    expect(new Set(BUILD_PROJECTS.map((p) => p.id)).size).toBe(BUILD_PROJECTS.length);
    expect(LIBRARY_PROJECTS).toHaveLength(14);
    expect(PROJECT_LEVELS.map((l) => projectsAt(l).length)).toEqual([5, 5, 4]);
    expect(EXPLORE_PROJECTS.length).toBeGreaterThan(0);
  });

  it("names the projects from the brief", () => {
    const ids = LIBRARY_PROJECTS.map((p) => p.id);
    for (const id of ["logic-gate", "half-adder", "full-adder", "transistor-switch", "simple-counter", "alu-4bit", "multiplexer", "register", "sram-cell", "fsm", "processor-datapath", "cache-architecture", "rtl-module", "manufacturing-flow"]) expect(ids).toContain(id);
  });

  it("gives every project the workspace parts: objective, prerequisites, components, steps, expected output, explanation and an assessment", () => {
    for (const p of LIBRARY_PROJECTS) {
      expect(p.objective.length, p.id).toBeGreaterThan(20);
      expect(p.prerequisites.length, p.id).toBeGreaterThan(0);
      expect(p.components.length, p.id).toBeGreaterThan(0);
      expect(p.steps.length, p.id).toBeGreaterThanOrEqual(3);
      expect(p.expected.length, p.id).toBeGreaterThan(20);
      expect(p.explanation.length, p.id).toBeGreaterThan(20);
      expect(p.assessment.length, p.id).toBeGreaterThanOrEqual(3);
      expect(p.view3d, p.id).toBeDefined();
      expect(p.workspace, p.id).toBeDefined();
    }
  });

  it("only links to labs, lessons, tools and topics that exist, and every question is valid", () => {
    const problems: string[] = [];
    const tools = new Set(SEMI_TOOLS.map((t) => `/semiconductors/tools/${t.slug}`));
    for (const p of BUILD_PROJECTS) {
      if (!getCategory(p.category)) problems.push(`${p.id}: unknown category ${p.category}`);
      for (const ref of [...p.lessons, ...p.prerequisites]) if (!resolveLesson(ref)) problems.push(`${p.id}: unknown lesson ${ref}`);
      if (p.view3d) problems.push(...checkTarget(p.view3d, `${p.id} view3d`));
      if (p.workspace) problems.push(...checkTarget(p.workspace, `${p.id} workspace`));
      p.steps.forEach((s, i) => {
        if (s.lab) problems.push(...checkTarget(s.lab, `${p.id} step ${i + 1}`));
        const lesson = s.href?.match(/^\/semiconductors\/learn\/([a-z0-9-]+)\/$/);
        if (s.href && !tools.has(s.href) && !(lesson && (resolveLesson(`semi:${lesson[1]}`) || resolveLesson(`learn:${lesson[1]}`)))) problems.push(`${p.id} step ${i + 1}: unknown link ${s.href}`);
        if (s.lab || s.href) expect(stepHref(s)).toMatch(/^\//);
      });
      const ids = new Set<string>();
      for (const q of p.assessment) {
        if (ids.has(q.id)) problems.push(`${p.id}: duplicate question ${q.id}`);
        ids.add(q.id);
        problems.push(...checkQuestion(q, `${p.id} ${q.id}`));
      }
    }
    expect(problems).toEqual([]);
  });
});
