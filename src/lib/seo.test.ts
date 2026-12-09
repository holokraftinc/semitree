import { describe, expect, it } from "vitest";
import { breadcrumbLd, canonicalPath, courseLd, learningResourceLd, pageMeta } from "./seo";

describe("canonicalPath", () => {
  it("adds the trailing slash and drops query and fragment", () => {
    expect(canonicalPath("/quizzes/fab-cmp")).toBe("/quizzes/fab-cmp/");
    expect(canonicalPath("/lab/?model=finfet#x")).toBe("/lab/");
    expect(canonicalPath("/")).toBe("/");
    expect(canonicalPath("/sitemap.xml")).toBe("/sitemap.xml");
  });
});

describe("pageMeta", () => {
  it("sets canonical, Open Graph and Twitter from one source", () => {
    const m = pageMeta({ title: "Doping – Semiconductor Lesson", description: "d", path: "/semiconductors/learn/doping" });
    expect(m.alternates?.canonical).toBe("/semiconductors/learn/doping/");
    expect((m.openGraph as { url: string }).url).toBe("/semiconductors/learn/doping/");
    expect((m.openGraph as { title: string }).title).toBe("Doping – Semiconductor Lesson | Semitree");
    expect(m.robots).toBeUndefined();
  });
  it("marks noindex pages", () => {
    const m = pageMeta({ title: "t", description: "d", path: "/unsubscribe", noindex: true });
    expect(m.robots).toMatchObject({ index: false });
  });
});

describe("structured data", () => {
  it("lets the last breadcrumb omit its URL", () => {
    const ld = breadcrumbLd([{ name: "Home", path: "/" }, { name: "Quizzes" }]) as { itemListElement: Record<string, unknown>[] };
    expect(ld.itemListElement[0].item).toBe("https://semitree.in/");
    expect(ld.itemListElement[1].item).toBeUndefined();
  });
  it("never states ratings, prices or dates on learning resources and courses", () => {
    const json = JSON.stringify([
      learningResourceLd({ name: "n", description: "d", path: "/quizzes/x", type: "quiz" }),
      courseLd({ name: "n", description: "d", path: "/c", lessons: [{ name: "l", path: "/l" }] }),
    ]);
    for (const k of ["aggregateRating", "review", "offers", "datePublished", "author", "hasCourseInstance"]) expect(json).not.toContain(k);
  });
});
