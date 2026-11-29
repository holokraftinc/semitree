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
    for (const href of ["/", "/india", "/industry", "/insightsx", "/unsubscribe", undefined]) {
      expect(f.isHiddenHref(href)).toBe(false);
    }
    expect([{ href: "/india" }, { href: "/insights" }].filter(f.visibleLink)).toEqual([{ href: "/india" }]);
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
});
