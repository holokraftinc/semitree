import { describe, expect, it } from "vitest";
import { BUILD_PROJECTS, getBuildProject } from "./build-projects";
import { MAX_THUMBNAIL_CHARS, answerQuestion, duplicateCopy, emptyStore, getCopy, mergeStores, parseStore, readiness, shareText, startProject, submitCopy, summarizeProgress, toggleStep, updateCopy } from "./progress";
import type { QuizAttempt } from "@/lib/learn/quiz";

const p = getBuildProject("half-adder")!;
const T0 = "2026-12-05T10:00:00.000Z";
const T1 = "2026-12-05T11:00:00.000Z";

describe("project progress", () => {
  it("starts a project once and keeps the first copy", () => {
    const a = startProject(emptyStore(), p, T0);
    const b = startProject(a.store, p, T1);
    expect(b.store.copies).toHaveLength(1);
    expect(b.copy.startedAt).toBe(T0);
  });

  it("saves ticked steps, notes and a name, and clips long notes", () => {
    let s = startProject(emptyStore(), p, T0).store;
    s = toggleStep(s, p.id, 1);
    s = toggleStep(s, p.id, 0);
    s = updateCopy(s, p.id, { notes: "x".repeat(9000), name: "  My half adder " }, T1);
    const c = getCopy(s, p.id)!;
    expect(c.steps).toEqual([0, 1]);
    expect(c.notes).toHaveLength(5000);
    expect(c.name).toBe("My half adder");
    expect(c.updatedAt).toBe(T1);
    expect(toggleStep(s, p.id, 0).copies[0].steps).toEqual([1]);
  });

  it("refuses oversized thumbnails", () => {
    let s = startProject(emptyStore(), p, T0).store;
    s = updateCopy(s, p.id, { thumbnail: "data:image/png;base64,AAAA" });
    expect(getCopy(s, p.id)!.thumbnail).toBeDefined();
    s = updateCopy(s, p.id, { thumbnail: "x".repeat(MAX_THUMBNAIL_CHARS + 1) });
    expect(getCopy(s, p.id)!.thumbnail).toBe("data:image/png;base64,AAAA");
  });

  it("duplicates a copy under a new id, clearing answers and submission", () => {
    let s = startProject(emptyStore(), p, T0).store;
    s = toggleStep(s, p.id, 0);
    s = updateCopy(s, p.id, { notes: "keep me" });
    const d = duplicateCopy(s, p.id, T1)!;
    expect(d.copy.copyId).toBe(`${p.id}~2`);
    expect(d.copy.notes).toBe("keep me");
    expect(d.copy.steps).toEqual([0]);
    expect(d.copy.answers).toEqual({});
    const d2 = duplicateCopy(d.store, p.id, T1)!;
    expect(d2.copy.copyId).toBe(`${p.id}~3`);
    expect(d2.store.copies).toHaveLength(3);
    expect(duplicateCopy(s, "nope")).toBeUndefined();
  });

  it("only lets a finished copy be submitted, and reopens it when edited", () => {
    let s = startProject(emptyStore(), p, T0).store;
    const early = submitCopy(s, p.id);
    expect(early.ok).toBe(false);
    expect(early.reason).toMatch(/steps not ticked/);
    for (let i = 0; i < p.steps.length; i++) s = toggleStep(s, p.id, i);
    for (const q of p.assessment) {
      const resp = q.kind === "mcq" ? { kind: "mcq" as const, choice: q.answer } : q.kind === "logic" ? { kind: "logic" as const, choice: 0 as const } : null;
      if (resp) s = answerQuestion(s, p.id, q, resp);
    }
    expect(readiness(getCopy(s, p.id)!, p).ready).toBe(true);
    const done = submitCopy(s, p.id, T1);
    expect(done.ok).toBe(true);
    expect(getCopy(done.store, p.id)!.status).toBe("completed");
    const edited = updateCopy(done.store, p.id, { notes: "more" }, T1);
    expect(getCopy(edited, p.id)!.status).toBe("in_progress");
    expect(getCopy(edited, p.id)!.submittedAt).toBeUndefined();
  });

  it("answers each assessment question once and grades it", () => {
    const q = p.assessment.find((x) => x.kind === "mcq")!;
    let s = startProject(emptyStore(), p, T0).store;
    s = answerQuestion(s, p.id, q, { kind: "mcq", choice: q.kind === "mcq" ? (q.answer + 1) % q.options.length : 0 });
    expect(getCopy(s, p.id)!.answers[q.id].correct).toBe(false);
    s = answerQuestion(s, p.id, q, { kind: "mcq", choice: q.kind === "mcq" ? q.answer : 0 });
    expect(getCopy(s, p.id)!.answers[q.id].correct).toBe(false);
  });

  it("survives broken stored data", () => {
    expect(parseStore("not json").copies).toEqual([]);
    expect(parseStore(JSON.stringify({ version: 2, copies: [] })).copies).toEqual([]);
    const s = startProject(emptyStore(), p, T0).store;
    const raw = JSON.parse(JSON.stringify(s));
    raw.copies.push({ nonsense: true });
    expect(parseStore(JSON.stringify(raw)).copies).toHaveLength(1);
  });

  it("merges stores copy by copy, keeping the newer and never dropping one", () => {
    const a = startProject(emptyStore(), p, T0).store;
    const b = updateCopy(a, p.id, { notes: "newer" }, T1);
    const other = startProject(emptyStore(), getBuildProject("multiplexer")!, T0).store;
    const m = mergeStores(mergeStores(a, other), b);
    expect(m.copies).toHaveLength(2);
    expect(getCopy(m, p.id)!.notes).toBe("newer");
    expect(getCopy(mergeStores(b, a), p.id)!.notes).toBe("newer");
  });

  it("writes a share text without personal details", () => {
    const s = startProject(emptyStore(), p, T0).store;
    const t = shareText(getCopy(s, p.id)!, p, "https://semitree.in/projects/build/half-adder/");
    expect(t).toContain(p.title);
    expect(t).toContain("https://semitree.in/projects/build/half-adder/");
    expect(t).not.toContain(getCopy(s, p.id)!.notes || "\u0000");
  });

  it("summarises started and completed projects, quiz attempts, mastery and weak areas", () => {
    let s = startProject(emptyStore(), p, T0).store;
    s = startProject(s, getBuildProject("multiplexer")!, T0).store;
    s = { ...s, copies: s.copies.map((c) => (c.projectId === p.id ? { ...c, status: "completed" as const } : c)) };
    const att = (quizId: string, score: number, at: string): QuizAttempt => ({ quizId, answers: [], score, total: 10, finishedAt: at });
    const cat = (id: string) => ({ qa: "fundamentals", qb: "transistors" })[id];
    const sum = summarizeProgress(s, [att("qa", 9, "2026-12-01"), att("qa", 5, "2026-12-02"), att("qb", 10, "2026-12-03"), att("qb", 4, "2026-12-04"), att("other", 1, "2026-12-05")], cat);
    expect(sum.projectsStarted).toBe(2);
    expect(sum.projectsCompleted).toBe(1);
    expect(sum.quizAttempts).toBe(5);
    expect(sum.mastered.sort()).toEqual(["fundamentals", "transistors"]);
    expect(sum.needsWork.sort()).toEqual(["fundamentals", "transistors"]);
    expect(sum.topics.find((t) => t.category === "fundamentals")!.projectsDone).toBe(1);
    expect(sum.averageAccuracy).toBeCloseTo((0.9 + 0.5 + 1 + 0.4 + 0.1) / 5);
  });

  it("starts nothing for an empty store", () => {
    const sum = summarizeProgress(emptyStore(), [], () => undefined);
    expect(sum).toMatchObject({ projectsStarted: 0, projectsCompleted: 0, quizAttempts: 0, mastered: [], needsWork: [] });
    expect(BUILD_PROJECTS.length).toBeGreaterThan(14);
  });
});
