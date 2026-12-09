import fs from "node:fs";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import type { SitemapRoute } from "./routes";

// The lab is on for the live site; switch it on so its routes are generated.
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

const PRIVATE = ["/account/", "/dashboard/", "/profile/", "/unsubscribe/", "/lab/engine/", "/tools/preview/"];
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
      expect(p.startsWith("/semiconductors/learn/quiz/") && p !== "/semiconductors/learn/quiz/", `${p} is an alias`).toBe(false);
      expect(/^\/lab\/(chip|engine|electronics\/.|manufacturing\/?)/.test(p), `${p} is an old lab alias`).toBe(false);
    }
  });

  it("cover every page route that is not explicitly excluded", () => {
    const unclassified = appRoutePatterns().filter((pattern) => {
      if (pattern in excluded) return false;
      const re = patternRe(pattern);
      return !routes.some((r) => re.test(r.path));
    });
    // Feature-flagged sections are generated only when their flag is on (all on in tests);
    // anything left here is a new page nobody has classified for search yet.
    expect(unclassified, "add these to sitemapRoutes() or SEO_EXCLUDED_ROUTES").toEqual([]);
  });

  it("include the main public sections", () => {
    const paths = new Set(routes.map((r) => r.path));
    for (const p of ["/", "/semiconductors/learn/", "/lab/", "/projects/", "/quizzes/", "/opportunities/careers/", "/semiconductors/glossary/", "/about/"]) {
      expect(paths.has(p), p).toBe(true);
    }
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
