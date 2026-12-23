/**
 * Route protection, as far as it can be checked without a browser (scripts/e2e/chip-lab-auth.e2e.cjs checks the
 * behaviour; supabase/tests/ check the database refuses visitors and other users).
 *  - every Chip Lab page is classified in CHIP_LAB_ROUTES;
 *  - every "signed-in" or "intro" page renders through ChipLabAuthGuard, and the workspace code is only loaded
 *    inside it;
 *  - only the classified pages are outside the guard, and only the public introduction is in the sitemap.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { ROUTES, safeNext } from "@/lib/auth/routes";
import { sitemapRoutes } from "@/lib/seo-sitemap/routes";
import { CHIP_LAB_ROUTES, chipLabAccess } from "./routes";

const ROOT = resolve(__dirname, "../../..");
const APP = join(ROOT, "src/app/chip-lab");

function pages(): string[] {
  const out: string[] = [];
  const walk = (d: string) => {
    for (const n of readdirSync(d)) {
      const p = join(d, n);
      if (statSync(p).isDirectory()) walk(p);
      else if (n === "page.tsx") out.push("/chip-lab/" + relative(APP, d).split(sep).filter(Boolean).map((s) => `${s}/`).join(""));
    }
  };
  walk(APP);
  return out.sort();
}

const pagesSrc = readFileSync(join(ROOT, "src/components/chip-lab/ChipLabPages.tsx"), "utf8");
/** The component a page.tsx renders (its default export's JSX root). */
const rendered = (route: string) => {
  const file = join(APP, route.replace(/^\/chip-lab\//, ""), "page.tsx");
  return /return\s+<(\w+)/.exec(readFileSync(file, "utf8"))?.[1] ?? null;
};
/** The JSX a ChipLabPages export returns. */
const body = (name: string) => new RegExp(`export function ${name}\\(\\)[\\s\\S]*?\\n}`).exec(pagesSrc)?.[0] ?? "";

describe("Chip Lab route protection", () => {
  it("every Chip Lab page is classified", () => {
    expect(pages()).toEqual(Object.keys(CHIP_LAB_ROUTES).sort());
  });

  it("signed-in and intro pages render the workspace only inside the sign-in guard", () => {
    for (const [route, access] of Object.entries(CHIP_LAB_ROUTES)) {
      if (access !== "signed-in" && access !== "intro") continue;
      const comp = rendered(route);
      expect(comp, route).toMatch(/^ChipLab\w+Page$/);
      const jsx = body(comp!);
      expect(jsx, `${route} (${comp})`).toMatch(/<ChipLabAuthGuard[\s>]/);
      expect(jsx, `${route} (${comp})`).toMatch(/<\/ChipLabAuthGuard>/);
    }
  });

  it("only the introduction page shows something to visitors instead of redirecting", () => {
    expect(body("ChipLabHomePage")).toContain("signedOut={<ChipLabIntro />}");
    expect(body("ChipLabDesignPage")).not.toContain("signedOut");
  });

  it("the workspace code is loaded lazily, never imported by the pages directly", () => {
    // Static imports of the workspace would put it in the page bundle for visitors; dynamic() keeps it behind the guard.
    expect(pagesSrc).not.toMatch(/^import .*ChipLab(Workspace|Design)["']/m);
    expect(pagesSrc).toMatch(/dynamic\(\(\) => import\("\.\/ChipLabWorkspace"\)/);
    expect(pagesSrc).toMatch(/dynamic\(\(\) => import\("\.\/ChipLabDesign"\)/);
  });

  it("classifies paths with query strings and fragments", () => {
    expect(chipLabAccess("/chip-lab/design/?id=abc")).toBe("signed-in");
    expect(chipLabAccess("/chip-lab/design")).toBe("signed-in");
    expect(chipLabAccess("/chip-lab/")).toBe("intro");
    expect(chipLabAccess("/chip-lab/shared/#t=abc")).toBe("share-link");
    expect(chipLabAccess("/chip-lab/licences/")).toBe("public");
    expect(chipLabAccess("/labs/")).toBeNull();
  });

  it("the sign-in page sends people back only to a page on this site", () => {
    expect(safeNext("/chip-lab/design/?id=abc")).toBe("/chip-lab/design/?id=abc");
    expect(safeNext("https://evil.example/chip-lab/")).toBe(ROUTES.dashboard);
    expect(safeNext("//evil.example/")).toBe(ROUTES.dashboard);
    expect(safeNext(ROUTES.chipLabSignIn)).toBe(ROUTES.dashboard);
  });

  it("only the public introduction is in the sitemap, and only when Chip Lab is on", async () => {
    expect(sitemapRoutes().filter((r) => r.path.startsWith("/chip-lab"))).toEqual([]);
    vi.resetModules();
    for (const k of ["NEXT_PUBLIC_CHIP_LAB_ENABLED", "NEXT_PUBLIC_ACCOUNTS_ENABLED"]) vi.stubEnv(k, "true");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://x");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "k");
    const on = await import("@/lib/seo-sitemap/routes");
    vi.unstubAllEnvs();
    expect(on.sitemapRoutes().map((r) => r.path).filter((p) => p.startsWith("/chip-lab"))).toEqual(["/chip-lab/"]);
  });

  it("every page but the introduction keeps the layout's noindex", () => {
    expect(readFileSync(join(APP, "layout.tsx"), "utf8")).toContain("robots: NOINDEX");
    for (const route of pages()) {
      const src = readFileSync(join(APP, route.replace(/^\/chip-lab\//, ""), "page.tsx"), "utf8");
      expect(/index: true/.test(src), route).toBe(route === "/chip-lab/");
    }
  });
});
