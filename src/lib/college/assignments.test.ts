import { describe, expect, it } from "vitest";
import { asFiles, checkAssignment, fileNameOk, fromLocalInput, handedIn, lateBy, lateRule, missingFiles, moduleHeader, readPorts, shownStatus, span, stateOf, toLocalInput } from "./assignments";

const at = (s: string) => Date.parse(s);

describe("assignment rules", () => {
  it("tells what an assignment is right now", () => {
    const a = { status: "scheduled", available_from: "2027-01-10T00:00:00Z", due_at: "2027-01-20T00:00:00Z", late_until: null };
    expect(shownStatus(a, at("2027-01-09T00:00:00Z"))).toBe("scheduled");
    expect(shownStatus(a, at("2027-01-11T00:00:00Z"))).toBe("published");
    expect(shownStatus(a, at("2027-01-21T00:00:00Z"))).toBe("ended");
    expect(shownStatus({ ...a, late_until: "2027-01-22T00:00:00Z" }, at("2027-01-21T00:00:00Z"))).toBe("published");
    expect(shownStatus({ ...a, status: "draft" }, at("2027-01-21T00:00:00Z"))).toBe("draft");
  });
  it("tells where a student is", () => {
    expect(stateOf({ versions: 0, submission: null, started: false })).toBe("not_started");
    expect(stateOf({ versions: 0, submission: null, started: true })).toBe("started");
    expect(stateOf({ versions: 1, submission: "returned", started: true })).toBe("returned");
  });
  it("counts started days late and the marks they cost", () => {
    const due = "2027-01-20T00:00:00Z";
    expect(lateBy(due, "2027-01-20T00:00:00Z", 10, 20)).toEqual({ days: 0, off: 0 });
    expect(lateBy(due, "2027-01-20T00:01:00Z", 10, 20)).toEqual({ days: 1, off: 2 });
    expect(lateBy(due, "2027-01-21T00:01:00Z", 10, 20)).toEqual({ days: 2, off: 4 });
    expect(lateBy(due, "2027-03-20T00:00:00Z", 10, 20).off).toBe(20);
    expect(lateBy(null, "2027-03-20T00:00:00Z", 10, 20)).toEqual({ days: 0, off: 0 });
    expect(lateRule({ due_at: due, late_until: null, late_penalty: 0 }, (s) => s)).toMatch(/isn't accepted/);
  });
  it("writes spans of time", () => {
    expect(span(30_000)).toBe("less than a minute");
    expect(span(60_000)).toBe("1 minute");
    expect(span(3_660_000)).toBe("1 hour 1 minute");
    expect(span(2 * 86_400_000 + 3 * 3_600_000)).toBe("2 days 3 hours");
  });
});

describe("ports", () => {
  it("reads a pasted module header", () => {
    expect(readPorts("module counter (\n  input wire clk, rst, // clock\n  input [3:0] a, b,\n  output reg [7:0] q\n);")).toEqual([
      { name: "clk", direction: "input", width: 1 },
      { name: "rst", direction: "input", width: 1 },
      { name: "a", direction: "input", width: 4 },
      { name: "b", direction: "input", width: 4 },
      { name: "q", direction: "output", width: 8 },
    ]);
  });
  it("says which part it can't read", () => {
    expect(readPorts("input clk, output [N-1:0] q")).toBe("output [N-1:0] q");
    expect(readPorts("clk, rst")).toBe("clk");
  });
  it("writes a header", () => {
    expect(moduleHeader("m", [{ name: "a", direction: "input", width: 1 }, { name: "y", direction: "output", width: 4 }])).toBe("module m (\n  input a,\n  output [3:0] y\n);");
  });
});

describe("files", () => {
  it("keeps only text, and names the missing files", () => {
    expect(asFiles({ a: "x", b: 1 })).toEqual({ a: "x" });
    expect(asFiles(null)).toEqual({});
    expect(missingFiles(["a.v", "b.v"], { "a.v": "x", "b.v": "  " })).toEqual(["b.v"]);
    expect(handedIn(["a.v"], ["a.v", "b.v", "chiplab.project.json"])).toEqual(["a.v", "chiplab.project.json"]);
    expect(handedIn([], ["a.v", "b.v"])).toEqual(["a.v", "b.v"]);
  });
  it("refuses unsafe names", () => {
    expect(fileNameOk("rtl/counter.v")).toBe(true);
    for (const p of ["../x.v", "/x.v", "a b.v", ""]) expect(fileNameOk(p)).toBe(false);
  });
});

it("takes local times to the database and back", () => {
  const iso = fromLocalInput("2027-01-20T09:30")!;
  expect(toLocalInput(iso)).toBe("2027-01-20T09:30");
  expect(fromLocalInput("")).toBeNull();
  expect(toLocalInput(null)).toBe("");
});

it("finds what is missing before publishing", () => {
  const v = { title: "", type_id: "write_module", description: "", instructions: "", learning_objective: "", difficulty: null, topic_id: null, section_id: null, top_module: "1x", ports: [], expected_behaviour: "", timing_requirements: "", design_constraints: "", sample_tests: [], starter_files: {}, max_marks: 0, max_versions: 0, late_penalty: 0, submission_format: "files", submission_files: ["../a.v"], status: "published", available_from: null, due_at: "2027-01-01T00:00:00Z", late_until: null };
  const p = { test_cases: [], hidden_files: {}, solution_files: {}, answer_key: "", marking_notes: null };
  const fields = checkAssignment(v, p, at("2027-01-02T00:00:00Z")).map((x) => x.field);
  for (const f of ["title", "instructions", "top_module", "max_marks", "max_versions", "submission_files"]) expect(fields).toContain(f);
  expect(checkAssignment({ ...v, title: "Counter", instructions: "I", top_module: null, max_marks: 5, max_versions: 1, submission_files: [], due_at: null }, p, 0)).toEqual([]);
});
