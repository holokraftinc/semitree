import { describe, expect, it } from "vitest";
import { attemptsFromActivity, classifyPage, mergeActivity, pathProgress, resolveBookmark, revisionLessons, topicResults, type QuizInfo } from "./workspace";
import { recommend, type Catalog } from "./recommend";
import { quizInfo, workspaceData, lessonIndex } from "./lessonIndex";

const quizzes: Record<string, QuizInfo> = {
  q1: { title: "Transistors", category: "transistors", categoryTitle: "Transistors" },
  q2: { title: "Fabs", category: "manufacturing", categoryTitle: "Manufacturing" },
};
const catalog: Catalog = [
  { id: "transistors", title: "Transistors", lessons: [{ slug: "t1", title: "T1", href: "/t1/" }, { slug: "t2", title: "T2", href: "/t2/" }] },
  { id: "manufacturing", title: "Manufacturing", lessons: [{ slug: "m1", title: "M1", href: "/m1/" }] },
];
const row = (id: string, quiz: string, score: number, total: number, at: string, answers?: Array<{ q: string; correct: boolean }>) => ({ id, resource_id: quiz, created_at: at, metadata: { score, total, finishedAt: at, answers } });

describe("bookmarks", () => {
  it("classifies pages that can be bookmarked", () => {
    expect(classifyPage("/quizzes/logic-outputs")).toMatchObject({ type: "quiz", id: "logic-outputs" });
    // The 3D Labs and Projects sections were removed (2026-12-15): their old pages are not bookmarkable.
    expect(classifyPage("/labs/cpu/")).toBeNull();
    expect(classifyPage("/projects/build/half-adder/")).toBeNull();
    expect(classifyPage("/supply-chain/")).toMatchObject({ type: "industry_resource" });
    expect(classifyPage("/")).toBeNull();
    expect(classifyPage("/labs/")).toBeNull();
    expect(classifyPage("/dashboard/")).toBeNull();
    expect(classifyPage("/semiconductors/learn/finfet/")).toBeNull();
  });
  it("resolves every kind to a title and link", () => {
    const lessons = lessonIndex();
    expect(resolveBookmark("lesson", "learn:finfet", { lessons }).href).toBe("/semiconductors/learn/finfet/");
    // Old bookmarks of removed sections keep a readable title and link nowhere.
    expect(resolveBookmark("project", "half-adder", { lessons })).toEqual({ title: "Half adder", href: null });
    expect(resolveBookmark("quiz", "logic-outputs", { lessons }).href).toBe("/quizzes/logic-outputs/");
    expect(resolveBookmark("lab", "/labs/cpu/", { lessons })).toEqual({ title: "Cpu", href: null });
    expect(resolveBookmark("model_component", "finfet:gate", { lessons, component: (m, c) => ({ title: `${m} ${c}` }) })).toEqual({ title: "finfet gate", href: null });
    expect(resolveBookmark("industry_resource", "/supply-chain/", { lessons }).href).toBe("/supply-chain/");
  });
  it("every bookmarkable kind has a bookmark button somewhere or a page", () => {
    const d = workspaceData();
    expect(Object.keys(d.quizzes).length).toBeGreaterThanOrEqual(30);
    for (const id of Object.keys(quizInfo())) expect(d.lessons[`quiz:${id}`], id).toBeTruthy();
    expect(Object.keys(d.lessons).some((k) => k.startsWith("project:"))).toBe(false);
  });
});

describe("quiz history", () => {
  const rows = [row("a", "q1", 1, 4, "2026-12-01T10:00:00Z", [{ q: "1", correct: true }, { q: "2", correct: false }, { q: "3", correct: false }, { q: "4", correct: false }]), row("b", "q2", 3, 3, "2026-12-02T10:00:00Z"), row("c", "q1", 2, 4, "2026-12-03T10:00:00Z")];
  it("lists attempts newest first with accuracy", () => {
    const a = attemptsFromActivity(rows, quizzes);
    expect(a.map((x) => x.id)).toEqual(["c", "b", "a"]);
    expect(a[0].accuracy).toBe(0.5);
    expect(a[2].wrongIds).toEqual(["2", "3", "4"]);
  });
  it("counts right and wrong per topic, weakest first, and suggests revision for weak topics only", () => {
    const a = attemptsFromActivity(rows, quizzes);
    const t = topicResults(a, quizzes);
    expect(t.map((x) => x.category)).toEqual(["transistors", "manufacturing"]);
    expect(t[0]).toMatchObject({ correct: 3, incorrect: 5 });
    const rev = revisionLessons(t, catalog, new Set(["t1"]));
    expect(rev.map((r) => r.slug)).toEqual(["t2"]);
  });
  it("copes with odd metadata", () => {
    const a = attemptsFromActivity([{ id: "x", resource_id: "unknown", created_at: "2026-12-01T00:00:00Z", metadata: null }], quizzes);
    expect(a[0]).toMatchObject({ score: 0, total: 1, title: "Unknown" });
  });
});

describe("learning paths and activity", () => {
  it("counts finished lessons and names the next one", () => {
    const p = pathProgress(catalog, new Set(["t1"]), new Set(["t1", "t2"]));
    expect(p[0]).toMatchObject({ id: "transistors", done: 1, total: 2, pct: 50, next: { title: "T2" } });
  });
  it("merges activity newest first and drops bad dates", () => {
    const m = mergeActivity([{ key: "a", at: "2026-12-01T00:00:00Z", text: "a" }, { key: "b", at: "2026-12-03T00:00:00Z", text: "b" }, { key: "c", at: "nope", text: "c" }], 5);
    expect(m.map((x) => x.key)).toEqual(["b", "a"]);
  });
});

describe("recommendations use level and quiz results", () => {
  const none = new Set<string>();
  it("revises weak quiz topics first", () => {
    const r = recommend({ interests: ["manufacturing"], goals: [], weakCategories: ["transistors"], completed: none, started: none, catalog });
    expect(r[0]).toMatchObject({ href: "/t1/" });
    expect(r[0].reason).toMatch(/under 70%/);
  });
  it("starts a school student with the basics", () => {
    const cat: Catalog = [{ id: "fundamentals", title: "Fundamentals", lessons: [{ slug: "f", title: "F", href: "/f/" }] }, ...catalog];
    const r = recommend({ interests: ["manufacturing"], goals: [], stage: "school", level: "advanced", completed: none, started: none, catalog: cat });
    expect(r[0].href).toBe("/f/");
    expect(r.some((x) => x.key === "advanced-projects")).toBe(false);
  });
});
