import { afterEach, describe, expect, it, vi } from "vitest";

async function load(env: Record<string, string>) {
  vi.resetModules();
  for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
  return import("./features");
}

afterEach(() => vi.unstubAllEnvs());

describe("feature flags", () => {
  it("hides insights and newsletter links when both flags are off", async () => {
    const f = await load({ NEXT_PUBLIC_INSIGHTS_ENABLED: "", NEXT_PUBLIC_NEWSLETTER_ENABLED: "" });
    for (const href of ["/insights", "/insights/news", "/articles/x", "/blog", "/cms/news", "/newsletter", "/newsletter/issue-1"]) {
      expect(f.isHiddenHref(href)).toBe(true);
    }
    for (const href of ["/", "/submit", "/supply-chain", "/insightsx", "/unsubscribe", undefined]) {
      expect(f.isHiddenHref(href)).toBe(false);
    }
    expect([{ href: "/supply-chain" }, { href: "/insights" }].filter(f.visibleLink)).toEqual([{ href: "/supply-chain" }]);
  });

  it("shows everything when both flags are on", async () => {
    const f = await load({ NEXT_PUBLIC_INSIGHTS_ENABLED: "true", NEXT_PUBLIC_NEWSLETTER_ENABLED: "true" });
    expect(f.isHiddenHref("/insights")).toBe(false);
    expect(f.isHiddenHref("/newsletter")).toBe(false);
  });

  it("hides Opportunities unless its flag is on", async () => {
    const pages = ["/opportunities", "/opportunities/", "/opportunities#problems-h", "/opportunities/careers#rtl", "/opportunities/student/", "/opportunities/problems/x"];
    const off = await load({ NEXT_PUBLIC_OPPORTUNITIES_ENABLED: "" });
    for (const href of pages) expect(off.isHiddenHref(href), href).toBe(true);
    for (const href of ["/opportunitiesx", "/submit", "/supply-chain", "/quizzes"]) expect(off.isHiddenHref(href), href).toBe(false);
    const on = await load({ NEXT_PUBLIC_OPPORTUNITIES_ENABLED: "true" });
    for (const href of pages) expect(on.isHiddenHref(href), href).toBe(false);
  });

  it("with Opportunities off, the nav, sitemap, search, bookmarks and recommendations have no link into it", async () => {
    await load({ NEXT_PUBLIC_OPPORTUNITIES_ENABLED: "" });
    const [nav, seo, search, ws, rec] = await Promise.all([import("@/components/layout/nav-items"), import("./seo-sitemap/routes"), import("./search"), import("./auth/workspace"), import("./auth/recommend")]);
    expect(JSON.stringify([nav.PRIMARY_NAV, nav.SECONDARY_NAV])).not.toMatch(/opportunit/i);
    expect(nav.PRIMARY_NAV.map((n) => n.label)).toEqual(expect.arrayContaining(["Learn", "Quizzes"]));
    expect(seo.sitemapRoutes().filter((r) => r.path.startsWith("/opportunities"))).toEqual([]);
    expect(search.buildSearchIndex().filter((d) => d.href.startsWith("/opportunities"))).toEqual([]);
    expect(ws.classifyPage("/opportunities/")).toBeNull();
    expect(ws.resolveBookmark("industry_resource", "/opportunities/careers/", { lessons: {} })).toEqual({ title: "Careers", href: null });
    const r = rec.recommend({ interests: [], goals: ["india-careers"], completed: new Set(), started: new Set(), catalog: [] });
    expect(r.map((x) => x.href)).toContain("/semiconductors/learn/india-equipment-and-skills/");
    expect(JSON.stringify(r)).not.toContain("/opportunities");
  });

  it("flags are independent", async () => {
    const f = await load({ NEXT_PUBLIC_INSIGHTS_ENABLED: "true", NEXT_PUBLIC_NEWSLETTER_ENABLED: "" });
    expect(f.isHiddenHref("/articles/x")).toBe(false);
    expect(f.isHiddenHref("/newsletter")).toBe(true);
  });

  it("always hides the removed 3D Labs and Projects sections, whatever the old lab flag says", async () => {
    const f = await load({ NEXT_PUBLIC_LAB_ENABLED: "true", NEXT_PUBLIC_CHIP_LAB_ENABLED: "true", NEXT_PUBLIC_ACCOUNTS_ENABLED: "true", NEXT_PUBLIC_SUPABASE_URL: "http://x", NEXT_PUBLIC_SUPABASE_ANON_KEY: "k" });
    expect("LAB_ENABLED" in f).toBe(false);
    for (const href of ["/lab", "/lab/", "/lab/engine", "/lab/packaging/?model=x", "/labs", "/labs/inside-a-chip/", "/labs/manufacturing/photolithography/", "/projects", "/projects/", "/projects#beginner", "/projects/build/half-adder/", "/projects/industry", "/projects/india-semiconductor-map", "/dashboard/projects/", "/dashboard/explorations/", "/dashboard/library/"]) {
      expect(f.isLabsOrProjectsHref(href), href).toBe(true);
      expect(f.isHiddenHref(href), href).toBe(true);
    }
    // Chip Lab, its saved designs and the rest of the dashboard are not affected.
    for (const href of ["/chip-lab", "/chip-lab/design/", "/chip-lab/shared/", "/laboratory", "/projectsx", "/dashboard/", "/dashboard/notes/", "/dashboard/quizzes/", "/manufacturing", "/semiconductors/packaging", "/quizzes/fab-photolithography/"]) {
      expect(f.isLabsOrProjectsHref(href), href).toBe(false);
      expect(f.isHiddenHref(href), href).toBe(false);
    }
  });

  it("always hides the retired Explore India and Industry sections", async () => {
    const f = await load({ NEXT_PUBLIC_INSIGHTS_ENABLED: "true", NEXT_PUBLIC_NEWSLETTER_ENABLED: "true", NEXT_PUBLIC_LAB_ENABLED: "true" });
    for (const href of ["/india", "/india/", "/india/states/gujarat", "/india#projects-h", "/industry", "/industry/companies/tata-electronics", "/industry/map/india/?segment=osat", "/companies", "/suppliers#x", "/ecosystem", "/events/semicon-india-2026", "/semiconductors/testing/india"]) {
      expect(f.isRetiredHref(href)).toBe(true);
      expect(f.isHiddenHref(href)).toBe(true);
    }
    for (const href of ["/opportunities", "/opportunities/careers", "/semiconductors/ecosystem", "/semiconductors/testing", "/supply-chain", "/indiana", "/semiconductors/learn/india-semiconductor-mission"]) {
      expect(f.isHiddenHref(href)).toBe(false);
    }
  });

  it("treats removed Microfluidics URLs as hidden and keeps /learn", async () => {
    const f = await load({});
    for (const href of ["/learn/microfluidics", "/learn/reynolds-number", "/concepts/pdms", "/tools", "/tools/reynolds-number", "/resources", "/directory", "/hub"]) {
      expect(f.isHiddenHref(href), href).toBe(true);
    }
    for (const href of ["/learn", "/semiconductors/learn", "/semiconductors/tools", "/semiconductors/glossary", "/learnx"]) {
      expect(f.isHiddenHref(href), href).toBe(false);
    }
  });
});
