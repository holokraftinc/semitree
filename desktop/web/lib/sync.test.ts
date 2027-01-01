import { describe, expect, it } from "vitest";
import { assemble, canMerge, choicesFor, isCompiled, mergedProblem, withMerged, type Piece } from "./sync";

const pieces: Piece[] = [
  { kind: "same", text: "module m;\n" },
  { kind: "mine", base: "a\n", mine: "A\n" },
  { kind: "theirs", base: "b\n", theirs: "B\n" },
  { kind: "conflict", base: "c\n", mine: "C1\n", theirs: "C2" },
  { kind: "same", text: "endmodule\n" },
];

describe("a merged text", () => {
  it("isn't there while a place that both changed has no answer", () => {
    expect(assemble(pieces, {})).toBeNull();
    expect(assemble(pieces.filter((p) => p.kind !== "conflict"), {})).toBe("module m;\nA\nB\nendmodule\n");
  });
  it("has what was picked, and no two lines run into one", () => {
    expect(assemble(pieces, { 3: "mine" })).toBe("module m;\nA\nB\nC1\nendmodule\n");
    expect(assemble(pieces, { 3: "theirs-mine" })).toBe("module m;\nA\nB\nC2\nC1\nendmodule\n");
    expect(assemble(pieces, { 1: "base", 2: "base", 3: "base" })).toBe("module m;\na\nb\nc\nendmodule\n");
  });
  it("can't be used with conflict marks or broken settings in it", () => {
    expect(mergedProblem("a.v", "a\n<<<<<<< mine\nb\n")).toMatch(/Line 2/);
    expect(mergedProblem("a.v", "a\n=======\nb\n")).toMatch(/Line 2/);
    expect(mergedProblem("a.v", "// ======= title =======\nassign y = a << 7;\n")).toBeNull();
    expect(mergedProblem("chiplab.project.json", '{"top": "m",}')).toMatch(/JSON/);
    expect(mergedProblem("chiplab.project.json", "[]")).toMatch(/object/);
    expect(mergedProblem("chiplab.project.json", '{"top": "m"}')).toBeNull();
  });
  it("is compiled in the place of this Mac's copy", () => {
    const p = withMerged({ files: { "old.v": "x", "b.v": "y" }, top_module: "m" }, "old.v", "new.v", "z");
    expect(p.files).toEqual({ "b.v": "y", "new.v": "z" });
    expect([isCompiled("a.sv"), isCompiled("a.vhd"), isCompiled("a.md")]).toEqual([true, false, false]);
  });
});

it("offers no merge of generated files, and no second copy of a file that has only one text", () => {
  expect([canMerge(null), canMerge("overlap"), canMerge("no-base"), canMerge("generated"), canMerge("binary"), canMerge("deleted")]).toEqual([true, true, true, false, false, false]);
  expect(choicesFor("changed-both").map((c) => c.choice)).toEqual(["mine", "theirs", "both"]);
  for (const kind of ["renamed-both", "deleted-here", "deleted-there"] as const) expect(choicesFor(kind).map((c) => c.choice)).toEqual(["mine", "theirs"]);
});
