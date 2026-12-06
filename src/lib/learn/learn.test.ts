import { readdirSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { LESSON_FILES, QUIZ_FILES } from "@/content/learn";
import { CATEGORIES, GLOSSARY, QUIZZES, STRUCTURED_LESSONS, getReference, resolveLesson } from "./curriculum";
import { checkTarget, validateCurriculum } from "./validate";
import { labHref, parseLaunch } from "./labLaunch";
import { grade, orderScore, shuffled, summarize, type ProcessOrder, type Quiz } from "./quiz";
import { anonymousRecorder } from "./recorder";
import { listModels } from "@/three/models/registry";

const dir = resolve(__dirname, "../../content/learn");

describe("learning content", () => {
  it("has no broken references", () => {
    expect(validateCurriculum()).toEqual([]);
  });

  it("resolves every lesson and glossary reference on 3D model components", () => {
    const broken: string[] = [];
    let count = 0;
    for (const def of listModels()) {
      for (const c of def.components) {
        for (const ref of c.content?.lessons ?? []) {
          count++;
          if (!resolveLesson(ref)) broken.push(`${def.id}/${c.id}: lesson ${ref}`);
        }
        for (const id of c.content?.glossary ?? []) {
          count++;
          if (!GLOSSARY.some((g) => g.id === id)) broken.push(`${def.id}/${c.id}: glossary ${id}`);
        }
      }
    }
    expect(broken).toEqual([]);
    expect(count).toBeGreaterThan(0);
  });

  it("lists every lesson and quiz file in the index", () => {
    expect(readdirSync(resolve(dir, "lessons")).filter((f) => f.endsWith(".json")).length).toBe(LESSON_FILES.length);
    expect(readdirSync(resolve(dir, "quizzes")).filter((f) => f.endsWith(".json")).length).toBe(QUIZ_FILES.length);
    expect(STRUCTURED_LESSONS.length).toBe(LESSON_FILES.length);
    expect(QUIZZES.length).toBe(QUIZ_FILES.length);
  });

  it("covers the eleven categories (A to I from the brief, then J and K) with paths, modules and a sample quiz each", () => {
    expect(CATEGORIES.map((c) => c.letter).join("")).toBe("ABCDEFGHIJK");
    for (const c of CATEGORIES) {
      const items = c.paths.flatMap((p) => p.modules.flatMap((m) => m.items));
      expect(items.some((i) => i.type === "lesson"), c.id).toBe(true);
      expect(items.some((i) => i.type === "quiz"), c.id).toBe(true);
    }
  });

  it("uses every quiz question kind", () => {
    const kinds = new Set(QUIZZES.flatMap((q) => q.questions.map((x) => x.kind)));
    expect([...kinds].sort()).toEqual(["calculation", "identify", "logic", "match", "mcq", "model", "order", "true-false"]);
  });

  it("gives glossary entries both explanations and a source", () => {
    expect(GLOSSARY.length).toBeGreaterThanOrEqual(50);
    for (const g of GLOSSARY) expect(g.references.length, g.id).toBeGreaterThan(0);
  });

  it("resolves existing lessons as well as new ones", () => {
    expect(resolveLesson("semi:mosfet")?.href).toBe("/semiconductors/learn/mosfet/");
    expect(resolveLesson("learn:finfet")?.href).toBe("/semiconductors/learn/finfet/");
    expect(resolveLesson("semi:no-such-lesson")).toBeUndefined();
  });

  it("catches a bad lab target", () => {
    expect(checkTarget({ lab: "transistors", model: "finfet", component: "fins" }, "t")).toEqual([]);
    expect(checkTarget({ lab: "transistors", model: "finfet", component: "nope" }, "t")).not.toEqual([]);
    expect(checkTarget({ lab: "logic", preset: "NAND" }, "t")).toEqual([]);
    expect(checkTarget({ lab: "logic", preset: "XYZ" }, "t")).not.toEqual([]);
    expect(checkTarget({ lab: "cross-section", step: "no-such-step" }, "t")).not.toEqual([]);
  });
});

describe("lab launch links", () => {
  it("round-trips a target and context", () => {
    const href = labHref({ lab: "transistors", model: "finfet", component: "fins", level: "assembled" }, { from: "finfet", title: "FinFET", task: "Find the fins" });
    expect(href.startsWith("/labs/transistor/?")).toBe(true);
    const l = parseLaunch(href.split("?")[1]);
    expect(l).toEqual({ model: "finfet", component: "fins", level: "assembled", step: undefined, preset: undefined, context: { from: "finfet", title: "FinFET", task: "Find the fins" } });
  });

  it("drops unsafe ids", () => {
    const l = parseLaunch("?model=<script>&component=a%20b&from=../x");
    expect(l.model).toBeUndefined();
    expect(l.component).toBeUndefined();
    expect(l.context.from).toBeUndefined();
  });
});

describe("quiz engine", () => {
  const order: ProcessOrder = { id: "o", kind: "order", prompt: "", explanation: "", items: ["a", "b", "c", "d"] };

  it("grades each kind", () => {
    expect(grade({ id: "m", kind: "mcq", prompt: "", explanation: "", options: ["x", "y"], answer: 1 }, { kind: "mcq", choice: 1 })).toBe(true);
    expect(grade({ id: "t", kind: "true-false", prompt: "", explanation: "", answer: false }, { kind: "true-false", choice: true })).toBe(false);
    expect(grade({ id: "i", kind: "identify", prompt: "", explanation: "", scene: { type: "cross-section", step: "x" }, answer: ["oxide"] }, { kind: "identify", choice: "oxide" })).toBe(true);
    expect(grade(order, { kind: "order", choice: ["a", "b", "c", "d"] })).toBe(true);
    expect(grade(order, { kind: "order", choice: ["b", "a", "c", "d"] })).toBe(false);
    expect(orderScore(order, ["b", "a", "c", "d"])).toBe(0.5);
    const model = { id: "q", kind: "model" as const, prompt: "", explanation: "", modelId: "finfet", answer: ["fins"] };
    expect(grade(model, { kind: "model", choice: "fin-2", ancestors: ["fins"] })).toBe(true);
    expect(grade(model, { kind: "model", choice: "gate" })).toBe(false);
  });

  it("shuffles deterministically and never into the solved order", () => {
    expect(shuffled(order.items, "s")).toEqual(shuffled(order.items, "s"));
    for (const seed of ["a", "b", "c", "d", "e", "f"]) expect(shuffled(order.items, seed)).not.toEqual(order.items);
    expect([...shuffled(order.items, "z")].sort()).toEqual(order.items);
  });

  it("summarizes and does not save anonymous attempts", async () => {
    const quiz: Quiz = { id: "x", title: "", summary: "", category: "fundamentals", sample: true, questions: [order] };
    const a = summarize(quiz, [{ questionId: "o", response: { kind: "order", choice: order.items }, correct: true }]);
    expect([a.score, a.total]).toEqual([1, 1]);
    expect(anonymousRecorder.canSave).toBe(false);
    expect((await anonymousRecorder.saveAttempt(a)).saved).toBe(false);
  });

  it("offers beginner, intermediate and advanced paths", () => {
    const paths = CATEGORIES.flatMap((c) => c.paths);
    for (const lv of ["beginner", "intermediate", "advanced"]) expect(paths.some((p) => p.level === lv), lv).toBe(true);
  });

  it("has the three example 10-step paths", () => {
    const featured = CATEGORIES.flatMap((c) => c.paths).filter((p) => p.featured && p.id.startsWith("path-"));
    expect(featured.map((p) => p.id).sort()).toEqual(["path-beginner", "path-manufacturing", "path-vlsi"]);
    for (const p of featured) expect(p.modules.length, p.id).toBe(10);
  });

  it("links the manufacturing path steps to the manufacturing lab lessons", () => {
    const mfg = CATEGORIES.flatMap((c) => c.paths).find((p) => p.id === "path-manufacturing")!;
    const labs = mfg.modules.flatMap((m) => m.items).flatMap((i) => (i.type === "activity" ? [labHref(i.activity.lab)] : []));
    expect(labs).toContain("/labs/manufacturing/photolithography/");
    expect(labs.length).toBe(10);
  });

  it("gives every India lesson sources that are web pages", () => {
    const india = STRUCTURED_LESSONS.filter((l) => l.category === "india");
    expect(india.length).toBeGreaterThanOrEqual(5);
    for (const l of india) for (const r of l.references) expect(getReference(r)?.url, `${l.slug} ${r}`).toMatch(/^https:\/\//);
  });
});

