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
    for (const href of ["/", "/opportunities", "/supply-chain", "/insightsx", "/unsubscribe", undefined]) {
      expect(f.isHiddenHref(href)).toBe(false);
    }
    expect([{ href: "/opportunities" }, { href: "/insights" }].filter(f.visibleLink)).toEqual([{ href: "/opportunities" }]);
  });

  it("shows everything when both flags are on", async () => {
    const f = await load({ NEXT_PUBLIC_INSIGHTS_ENABLED: "true", NEXT_PUBLIC_NEWSLETTER_ENABLED: "true" });
    expect(f.isHiddenHref("/insights")).toBe(false);
    expect(f.isHiddenHref("/newsletter")).toBe(false);
  });

  it("flags are independent", async () => {
    const f = await load({ NEXT_PUBLIC_INSIGHTS_ENABLED: "true", NEXT_PUBLIC_NEWSLETTER_ENABLED: "" });
    expect(f.isHiddenHref("/articles/x")).toBe(false);
    expect(f.isHiddenHref("/newsletter")).toBe(true);
  });

  it("hides the 3D lab unless its flag is on", async () => {
    const off = await load({ NEXT_PUBLIC_LAB_ENABLED: "" });
    expect(off.LAB_ENABLED).toBe(false);
    expect(off.isHiddenHref("/lab")).toBe(true);
    expect(off.isHiddenHref("/lab/engine")).toBe(true);
    expect(off.isHiddenHref("/laboratory")).toBe(false);
    const on = await load({ NEXT_PUBLIC_LAB_ENABLED: "true" });
    expect(on.isHiddenHref("/lab/engine")).toBe(false);
  });

  it("always hides the retired Explore India and Industry sections", async () => {
    const f = await load({ NEXT_PUBLIC_INSIGHTS_ENABLED: "true", NEXT_PUBLIC_NEWSLETTER_ENABLED: "true", NEXT_PUBLIC_LAB_ENABLED: "true" });
    for (const href of ["/india", "/india/", "/india/states/gujarat", "/india#projects-h", "/industry", "/industry/companies/tata-electronics", "/industry/map/india/?segment=osat", "/companies", "/suppliers#x", "/ecosystem", "/events/semicon-india-2026", "/semiconductors/testing/india"]) {
      expect(f.isRetiredHref(href)).toBe(true);
      expect(f.isHiddenHref(href)).toBe(true);
    }
    for (const href of ["/opportunities", "/opportunities/careers", "/projects/industry", "/projects/india-semiconductor-map", "/semiconductors/ecosystem", "/semiconductors/testing", "/supply-chain", "/indiana", "/semiconductors/learn/india-semiconductor-mission"]) {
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
