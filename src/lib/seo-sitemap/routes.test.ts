import fs from "node:fs";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import type { SitemapRoute } from "./routes";

// The old 3D lab switch, set the way the live build used to set it: it must no longer bring anything back.
process.env.NEXT_PUBLIC_LAB_ENABLED = "true";

let routes: SitemapRoute[] = [];
let excluded: Record<string, string> = {};

beforeAll(async () => {
  const mod = await import("./routes");
  routes = mod.sitemapRoutes();
  excluded = mod.SEO_EXCLUDED_ROUTES;
});

/** Every app route pattern that has a page.tsx, e.g. "/quizzes/[id]". */
function appRoutePatterns(): string[] {
  const root = path.resolve(__dirname, "../../app");
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (e.isDirectory()) walk(path.join(dir, e.name));
      else if (e.name === "page.tsx") {
        const rel = path.relative(root, dir).split(path.sep).join("/");
        out.push(rel ? `/${rel}` : "/");
      }
    }
  };
  walk(root);
  return out.sort();
}

const patternRe = (pattern: string) =>
  new RegExp("^" + (pattern === "/" ? "/" : pattern.replace(/\[[^\]]+\]/g, "[^/]+") + "/") + "$");

const PRIVATE = ["/account/", "/dashboard/", "/profile/", "/unsubscribe/", "/chip-lab/"];
// The 3D Labs and Projects sections were removed on 2026-12-15.
const REMOVED = ["/lab/", "/labs/", "/projects/"];
const RETIRED = ["/india/", "/industry/", "/companies/", "/suppliers/", "/ecosystem/", "/events/", "/semiconductors/testing/india/"];

describe("sitemap routes", () => {
  it("are canonical: trailing slash, no query or fragment, unique", () => {
    const paths = routes.map((r) => r.path);
    expect(new Set(paths).size).toBe(paths.length);
    for (const p of paths) {
      expect(p, p).toMatch(/^\/([a-z0-9-]+\/)*$/);
    }
  });

  it("never include private, preview, alias or retired areas", () => {
    for (const { path: p } of routes) {
      expect(PRIVATE.some((x) => p.startsWith(x)), `${p} is private`).toBe(false);
      expect(RETIRED.some((x) => p.startsWith(x)), `${p} is retired`).toBe(false);
      expect(REMOVED.some((x) => p.startsWith(x)), `${p} belongs to a removed section`).toBe(false);
      expect(p.startsWith("/semiconductors/learn/quiz/") && p !== "/semiconductors/learn/quiz/", `${p} is an alias`).toBe(false);
    }
  });

  it("cover every page route that is not explicitly excluded", () => {
    const unclassified = appRoutePatterns().filter((pattern) => {
      if (pattern in excluded) return false;
      // The public Chip Lab introduction is listed only while Chip Lab is on (src/lib/chip-lab/routes.test.ts checks it).
      if (pattern === "/chip-lab") return false;
      const re = patternRe(pattern);
      return !routes.some((r) => re.test(r.path));
    });
    // Feature-flagged sections are generated only when their flag is on (all on in tests);
    // anything left here is a new page nobody has classified for search yet.
    expect(unclassified, "add these to sitemapRoutes() or SEO_EXCLUDED_ROUTES").toEqual([]);
  });

  it("include the main public sections", () => {
    const paths = new Set(routes.map((r) => r.path));
    for (const p of ["/", "/semiconductors/learn/", "/manufacturing/", "/quizzes/", "/opportunities/careers/", "/semiconductors/glossary/", "/about/"]) {
      expect(paths.has(p), p).toBe(true);
    }
  });

  it("forward the removed 3D Labs and Projects URLs only to pages that are in the sitemap", async () => {
    const { LABS_AND_PROJECTS_FORWARDS, FAB_LESSON_FORWARDS } = await import("@/lib/removed/labs-and-projects");
    const paths = new Set(routes.map((r) => r.path));
    const targets = [...Object.values(LABS_AND_PROJECTS_FORWARDS).map((f) => f.to), ...Object.values(FAB_LESSON_FORWARDS).map((s) => `/manufacturing/${s}/`)];
    for (const t of targets) expect(paths.has(t), t).toBe(true);
    // Never the homepage: each forward must be a meaningful replacement.
    expect(targets).not.toContain("/");
    // Every forward has its page, and is excluded from the sitemap.
    for (const from of Object.keys(LABS_AND_PROJECTS_FORWARDS)) expect(from.replace(/\/$/, "") in excluded, from).toBe(true);
  });

  it("stays well under the 50,000-URL limit of a single sitemap file", () => {
    // At 45,000, split into a sitemap index with Next's generateSitemaps().
    expect(routes.length).toBeLessThan(45000);
  });

  it("list existing source files for every entry", () => {
    const repo = path.resolve(__dirname, "../../..");
    for (const r of routes) {
      const existing = r.sources.filter((s) => fs.existsSync(path.join(repo, s)));
      expect(existing.length, `${r.path} has no existing source`).toBeGreaterThan(0);
    }
  });
});
