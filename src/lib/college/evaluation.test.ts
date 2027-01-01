import { describe, expect, it } from "vitest";
import { caseProblem, nextLook, outcomeLabel, testStatus, withPrinted, type TestResult } from "./evaluation";

const result = (v: Partial<TestResult>): TestResult => ({ n: 1, name: "A", status: "failed", marks: 0, max: 1, good: 0, bad: 1, mode: "compare", show: false, expected: "", output: "q=1\n", detail: "", ms: 1, ...v });

describe("automatic evaluation", () => {
  it("checks a test case like the database", () => {
    const ok = { name: "A", testbench: "tb.v" };
    expect(caseProblem({ name: "A" }, [])).toBeNull();
    expect(caseProblem(ok, ["tb.v"])).toBeNull();
    expect(caseProblem({ ...ok, args: "+CASE=3", seconds: 30 }, ["tb.v"])).toBeNull();
    expect(caseProblem(ok, [])).toMatch(/private testbenches/);
    expect(caseProblem({ ...ok, seconds: 31 }, ["tb.v"])).toMatch(/30 seconds/);
    for (const args of ["-v", "+A;rm", "CASE"]) expect(caseProblem({ ...ok, args }, ["tb.v"])).toMatch(/\+CASE=3/);
  });
  it("takes over printed output only where it differs, and never a cut one", () => {
    const cases = [{ name: "A", testbench: "t.v", expected: "old" }, { name: "B", testbench: "t.v", expected: "b" }, { name: "A" }, { name: "C", testbench: "t.v" }];
    const r = withPrinted(cases, [result({}), result({ name: "B", status: "passed", output: "b" }), result({ name: "C", output: "x".repeat(20000) })]);
    expect(r).toEqual({ changed: 1, cases: [{ ...cases[0], expected: "q=1\n" }, cases[1], cases[2], cases[3]] });
  });
  it("never words our failure as the student's", () => {
    expect(outcomeLabel({ outcome: "platform_failure", marks: null })).toEqual({ label: "Not evaluated", tone: "warning" });
    expect(outcomeLabel({ outcome: "graded", marks: 7.5, auto_marks: 10 })).toEqual({ label: "7.5 of 10", tone: "warning" });
    expect(testStatus("timeout").label).toBe("Took too long");
  });
  it("looks less and less often, and stops", () => {
    expect([0, 10, 30, 60].map(nextLook)).toEqual([3000, 8000, 20000, null]);
  });
});
