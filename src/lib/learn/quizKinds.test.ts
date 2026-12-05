import { describe, expect, it } from "vitest";
import { ALL_QUIZZES } from "./curriculum";
import { grade, logicOutput, summarize, type CalculationQuestion, type LogicQuestion, type MatchQuestion } from "./quiz";

const logic: LogicQuestion = { id: "l", kind: "logic", prompt: "", explanation: "", inputs: { A: 1, B: 0 }, nodes: [{ id: "n1", gate: "NAND", from: ["A", "B"] }, { id: "n2", gate: "NOT", from: ["n1"] }], ask: "n2" };
const match: MatchQuestion = { id: "m", kind: "match", prompt: "", explanation: "", pairs: [{ left: "a", right: "1" }, { left: "b", right: "2" }] };
const calc: CalculationQuestion = { id: "c", kind: "calculation", prompt: "", explanation: "", answer: 0.2, tolerance: 0.005, working: "" };

describe("quiz question kinds", () => {
  it("computes a logic circuit's output from the gate definitions", () => {
    expect(logicOutput(logic)).toBe(0);
    expect(grade(logic, { kind: "logic", choice: 0 })).toBe(true);
    expect(grade(logic, { kind: "logic", choice: 1 })).toBe(false);
  });
  it("grades matching only when every pair is right", () => {
    expect(grade(match, { kind: "match", choice: { a: "1", b: "2" } })).toBe(true);
    expect(grade(match, { kind: "match", choice: { a: "2", b: "1" } })).toBe(false);
    expect(grade(match, { kind: "match", choice: { a: "1" } })).toBe(false);
  });
  it("grades a calculation within its tolerance", () => {
    expect(grade(calc, { kind: "calculation", choice: 0.2 })).toBe(true);
    expect(grade(calc, { kind: "calculation", choice: 0.203 })).toBe(true);
    expect(grade(calc, { kind: "calculation", choice: 0.21 })).toBe(false);
    expect(grade(calc, { kind: "calculation", choice: Number.NaN })).toBe(false);
  });
  it("rejects a response of the wrong kind", () => {
    expect(grade(calc, { kind: "logic", choice: 1 })).toBe(false);
  });
  it("records timing and difficulty on an attempt", () => {
    const quiz = ALL_QUIZZES.find((q) => q.id === "logic-outputs")!;
    const a = summarize(quiz, [], { seconds: 42, timed: true, timedOut: false });
    expect(a).toMatchObject({ seconds: 42, timed: true, difficulty: "medium", total: quiz.questions.length });
    expect(a.timedOut).toBeUndefined();
  });
  it("has quizzes of every difficulty and both types, with all eight kinds present", () => {
    for (const d of ["easy", "medium", "hard"]) expect(ALL_QUIZZES.some((q) => (q.difficulty ?? "medium") === d), d).toBe(true);
    expect(ALL_QUIZZES.some((q) => q.type === "topic")).toBe(true);
    expect(ALL_QUIZZES.some((q) => q.type === "module-end")).toBe(true);
    expect(new Set(ALL_QUIZZES.flatMap((q) => q.questions.map((x) => x.kind))).size).toBe(8);
  });
  it("lists the 14 manufacturing module-end quizzes", () => {
    expect(ALL_QUIZZES.filter((q) => q.id.startsWith("fab-")).length).toBe(14);
  });
});
