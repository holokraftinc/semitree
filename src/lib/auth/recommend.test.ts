import { describe, expect, it } from "vitest";
import { recommend, type Catalog } from "./recommend";
import { recommendationCatalog } from "./lessonIndex";
import { INTERESTS, LEARNING_GOALS, STUDENT_STATUSES, statusOf, formFromProfile, profileUpdate, validateProfile } from "./profile";
import { CATEGORIES } from "@/lib/learn/curriculum";

const catalog: Catalog = [
  { id: "fundamentals", title: "Fundamentals", lessons: [{ slug: "a", title: "A", href: "/a/" }, { slug: "b", title: "B", href: "/b/" }] },
  { id: "vlsi-design", title: "VLSI", lessons: [{ slug: "v1", title: "V1", href: "/v1/" }] },
];
const none = new Set<string>();

describe("recommendations", () => {
  it("suggests the next unfinished lesson in each chosen interest", () => {
    const r = recommend({ interests: ["fundamentals", "vlsi"], goals: [], completed: new Set(["a"]), started: none, catalog });
    expect(r.map((x) => x.href)).toEqual(["/b/", "/v1/"]);
    expect(r[0].reason).toContain("Fundamentals");
  });
  it("continues a started lesson first", () => {
    const r = recommend({ interests: ["fundamentals"], goals: [], completed: none, started: new Set(["a"]), catalog });
    expect(r[0]).toMatchObject({ href: "/a/", reason: "Continue where you left off" });
  });
  it("adds pages for goals and never repeats a link", () => {
    const r = recommend({ interests: [], goals: ["build-projects", "vlsi-career"], completed: none, started: none, catalog });
    const links = r.map((x) => x.href);
    expect(new Set(links).size).toBe(links.length);
    expect(links).toContain("/semiconductors/tools/");
    // The Projects and 3D Labs sections were removed (2026-12-15): nothing recommends them.
    expect(links.some((h) => h.startsWith("/projects") || h.startsWith("/lab"))).toBe(false);
    expect(links).toContain("/v1/");
  });
  it("gives a start when nothing was chosen", () => {
    const r = recommend({ interests: [], goals: [], completed: none, started: none, catalog });
    expect(r.length).toBeGreaterThan(0);
    expect(r.some((x) => x.href.startsWith("/projects") || x.href.startsWith("/lab"))).toBe(false);
  });
  it("every interest and goal that maps to a category maps to a real one", () => {
    const real = new Set(CATEGORIES.map((c) => c.id));
    const cat = recommendationCatalog();
    expect(cat.map((c) => c.id).sort()).toEqual([...real].sort());
    for (const i of INTERESTS) {
      const r = recommend({ interests: [i.id], goals: [], completed: none, started: none, catalog: cat });
      expect(r[0].reason, i.id).toMatch(/Because you chose/);
    }
    for (const g of LEARNING_GOALS) {
      expect(recommend({ interests: [], goals: [g.id], completed: none, started: none, catalog: cat }).length, g.id).toBeGreaterThan(0);
    }
  });
});

describe("student status", () => {
  it("offers the three kinds of student and maps each to the student category", () => {
    const students = STUDENT_STATUSES.filter((s) => s.user_type === "student");
    expect(students.map((s) => s.stage)).toEqual(["college", "diploma", "school"]);
    expect(statusOf("student", "diploma")).toBe("diploma");
    expect(statusOf("student", "")).toBe("college");
    expect(statusOf("researcher", "")).toBe("researcher");
  });
  it("saves branch, year and stage only for students", () => {
    const f = { ...formFromProfile({ username: "asha_k" }), user_type: "student" as const, education_stage: "diploma" as const, branch: " Electronics ", current_year: "2" };
    expect(profileUpdate(f)).toMatchObject({ education_stage: "diploma", branch: "Electronics", current_year: 2 });
    expect(profileUpdate({ ...f, user_type: "researcher" })).toMatchObject({ education_stage: null, branch: null, current_year: null });
    expect(validateProfile({ ...f, current_year: "0" }).current_year).toBeTruthy();
  });
  it("keeps interests and goals chosen under the old lists", () => {
    const f = formFromProfile({ areas_of_interest: ["ai-chips", "vlsi", "nonsense"], learning_goals: ["learn-vlsi"] });
    expect(f.areas_of_interest).toEqual(["ai-chips", "vlsi"]);
    expect(f.learning_goals).toEqual(["learn-vlsi"]);
  });
});
