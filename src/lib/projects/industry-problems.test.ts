import { describe, expect, it } from "vitest";
import { INDUSTRY_PROBLEMS } from "./industry-problems";
import { getBuildProject } from "./build-projects";
import { resolveLesson } from "@/lib/learn/curriculum";
import { CAREER_ROLES } from "@/lib/careers/roles";
import { LABS } from "@/lib/learn/labLaunch";
import { SEMI_TOOLS } from "@/lib/data/semi-tools";
import { existsSync } from "node:fs";

const appDir = (href: string) => {
  const path = href.split(/[?#]/)[0].replace(/^\/|\/$/g, "");
  return path === "" ? "src/app" : `src/app/${path}`;
};

describe("industry problems", () => {
  it("covers the five problems of the brief", () => {
    expect(INDUSTRY_PROBLEMS.map((p) => p.id)).toEqual([
      "material-identification",
      "supplier-discovery",
      "equipment-maintenance",
      "packaging-visualization",
      "wafer-defect-classification",
    ]);
  });
  it("links only to projects, lessons, roles, labs, tools and pages that exist", () => {
    const labs = new Set([...Object.values(LABS).map((l) => l.href), "/labs/manufacturing/"]);
    const problems: string[] = [];
    for (const p of INDUSTRY_PROBLEMS) {
      for (const id of p.projects) if (!getBuildProject(id)) problems.push(`${p.id}: project ${id}`);
      for (const r of p.lessons) if (!resolveLesson(r)) problems.push(`${p.id}: lesson ${r}`);
      for (const r of p.roles) if (!CAREER_ROLES.some((c) => c.id === r)) problems.push(`${p.id}: role ${r}`);
      for (const l of p.labs) {
        const tool = l.href.match(/^\/semiconductors\/tools\/([^/]+)\/$/)?.[1];
        if (tool ? !SEMI_TOOLS.some((t) => t.slug === tool) : !labs.has(l.href)) problems.push(`${p.id}: lab ${l.href}`);
      }
      for (const l of p.industry) {
        const dir = appDir(l.href);
        const dynamic = /^src\/app\/supply-chain\/[^/]+$/.test(dir);
        if (!dynamic && !existsSync(dir)) problems.push(`${p.id}: page ${l.href}`);
      }
    }
    expect(problems).toEqual([]);
  });
});
