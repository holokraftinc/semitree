import { describe, expect, it } from "vitest";
import { applyResolutions, localChanges, planPull } from "./git-state";
import { diffLines, hasConflictMarkers, hunks, merge3, splitLines } from "./merge";
import { gitBlobSha } from "../../../../supabase/functions/_shared/git/crypto.ts";
import type { FetchResult } from "./git-client";

const lines = (n: number, tag = "") => Array.from({ length: n }, (_, i) => `line ${i + 1}${tag}\n`).join("");

describe("line diff", () => {
  it("finds added and removed lines", () => {
    const d = diffLines("a\nb\nc\n", "a\nB\nc\nd\n");
    expect(d.map((l) => `${l.kind}:${l.text.trim()}`)).toEqual(["same:a", "del:b", "add:B", "same:c", "add:d"]);
    expect(hunks(diffLines(lines(40), lines(40).replace("line 20\n", "line twenty\n")), 2)).toHaveLength(1);
  });
  it("handles a file without a final newline and empty files", () => {
    expect(splitLines("a\nb")).toEqual(["a\n", "b"]);
    expect(diffLines("", "x\n")).toEqual([{ kind: "add", text: "x\n", a: null, b: 1 }]);
  });
  it("is fast enough for large files", () => {
    const a = lines(8000);
    const b = a.replace("line 100\n", "changed\n").replace("line 7000\n", "");
    const t = performance.now();
    const d = diffLines(a, b);
    expect(performance.now() - t).toBeLessThan(1500);
    expect(d.filter((l) => l.kind !== "same")).toHaveLength(3);
  });
});

describe("three-way merge", () => {
  const base = "module m;\n  wire a;\n  wire b;\n  wire c;\nendmodule\n";
  it("combines edits to different lines", () => {
    const mine = base.replace("wire a;", "wire a_mine;");
    const theirs = base.replace("wire c;", "wire c_theirs;");
    expect(merge3(base, mine, theirs)).toEqual({ text: "module m;\n  wire a_mine;\n  wire b;\n  wire c_theirs;\nendmodule\n", conflicts: 0 });
  });
  it("marks edits to the same lines as a conflict, keeping both", () => {
    const r = merge3(base, base.replace("wire b;", "wire b1;"), base.replace("wire b;", "wire b2;"), "repository (main)");
    expect(r.conflicts).toBe(1);
    expect(r.text).toContain("<<<<<<< this design\n  wire b1;\n=======\n  wire b2;\n>>>>>>> repository (main)\n");
    expect(hasConflictMarkers(r.text)).toBe(true);
    expect(hasConflictMarkers(base)).toBe(false);
  });
  it("takes identical edits once", () => {
    const both = base.replace("wire b;", "wire bb;");
    expect(merge3(base, both, both).conflicts).toBe(0);
  });
});

describe("local changes and pulls", () => {
  const mapping = [{ repo: "src/", chip: "rtl/" }];
  const remote = (commit: string, files: { repoPath: string; chipPath: string; text: string; sha: string }[]): FetchResult => ({ commit, branch: "main", files: files.map((f) => ({ ...f, size: f.text.length })), skipped: [], skippedCount: 0 });

  it("lists added, modified and deleted files, and files outside the mapping", async () => {
    const baseBlobs = { "src/a.v": await gitBlobSha("A\n"), "src/b.v": await gitBlobSha("B\n"), "src/gone.v": await gitBlobSha("G\n") };
    const s = await localChanges({ "rtl/a.v": "A\n", "rtl/b.v": "B changed\n", "rtl/new.v": "N\n", "notes.md": "x" }, baseBlobs, mapping);
    expect(s.changes.map((c) => `${c.kind}:${c.chipPath}`)).toEqual(["deleted:rtl/gone.v", "modified:rtl/b.v", "added:rtl/new.v"].sort((x, y) => (x.split(":")[1] < y.split(":")[1] ? -1 : 1)));
    expect(s.untracked).toEqual(["notes.md"]);
  });

  it("pulls remote changes into unchanged files and keeps local-only edits", async () => {
    const A = "A\n";
    const B = "B\n";
    const baseBlobs = { "src/a.v": await gitBlobSha(A), "src/b.v": await gitBlobSha(B), "src/old.v": await gitBlobSha("old\n") };
    const files = { "rtl/a.v": A, "rtl/b.v": "B mine\n", "rtl/old.v": "old\n", "rtl/local.v": "L\n" };
    const r = remote("c".repeat(40), [
      { repoPath: "src/a.v", chipPath: "rtl/a.v", text: "A remote\n", sha: await gitBlobSha("A remote\n") },
      { repoPath: "src/b.v", chipPath: "rtl/b.v", text: B, sha: await gitBlobSha(B) },
      { repoPath: "src/c.v", chipPath: "rtl/c.v", text: "C\n", sha: await gitBlobSha("C\n") },
    ]);
    const plan = await planPull(files, baseBlobs, mapping, r, async () => ({}), "repository");
    expect(plan.conflicts).toEqual([]);
    expect(plan.files).toEqual({ "rtl/a.v": "A remote\n", "rtl/b.v": "B mine\n", "rtl/c.v": "C\n", "rtl/local.v": "L\n" });
    expect(plan).toMatchObject({ updated: ["rtl/a.v"], added: ["rtl/c.v"], removed: ["rtl/old.v"] });
  });

  it("merges both-side edits to different lines and reports overlapping ones as conflicts", async () => {
    const base = "l1\nl2\nl3\nl4\nl5\n";
    const baseSha = await gitBlobSha(base);
    const baseBlobs = { "src/x.v": baseSha, "src/y.v": baseSha };
    const files = { "rtl/x.v": base.replace("l1", "mine1"), "rtl/y.v": base.replace("l3", "mine3") };
    const theirsX = base.replace("l5", "theirs5");
    const theirsY = base.replace("l3", "theirs3");
    const r = remote("d".repeat(40), [
      { repoPath: "src/x.v", chipPath: "rtl/x.v", text: theirsX, sha: await gitBlobSha(theirsX) },
      { repoPath: "src/y.v", chipPath: "rtl/y.v", text: theirsY, sha: await gitBlobSha(theirsY) },
    ]);
    const asked: string[][] = [];
    const plan = await planPull(files, baseBlobs, mapping, r, async (shas) => (asked.push(shas), Object.fromEntries(shas.map((s) => [s, base]))), "repository");
    expect(asked).toEqual([[baseSha]]);
    expect(plan.merged).toEqual(["rtl/x.v"]);
    expect(plan.files["rtl/x.v"]).toBe("mine1\nl2\nl3\nl4\ntheirs5\n");
    expect(plan.conflicts).toHaveLength(1);
    expect(plan.conflicts[0]).toMatchObject({ chipPath: "rtl/y.v", kind: "both-changed", conflicts: 1 });
    // Until resolved the design keeps its own text; a resolution picks one side or a merged text.
    expect(plan.files["rtl/y.v"]).toBe(files["rtl/y.v"]);
    expect(applyResolutions(plan, { "rtl/y.v": { kind: "theirs" } })["rtl/y.v"]).toBe(theirsY);
    expect(() => applyResolutions(plan, {})).toThrow();
  });

  it("reports a file changed here but deleted in the repository", async () => {
    const baseBlobs = { "src/x.v": await gitBlobSha("x\n") };
    const plan = await planPull({ "rtl/x.v": "x mine\n" }, baseBlobs, mapping, remote("e".repeat(40), []), async () => ({}), "repository");
    expect(plan.conflicts[0]).toMatchObject({ kind: "changed-here-deleted-there", mine: "x mine\n", theirs: null });
    expect(applyResolutions(plan, { "rtl/x.v": { kind: "theirs" } })).toEqual({});
  });

  it("treats an import into a design with files of the same name as conflicts, never overwriting", async () => {
    const r = remote("f".repeat(40), [{ repoPath: "src/top.v", chipPath: "rtl/top.v", text: "module top; endmodule\n", sha: await gitBlobSha("module top; endmodule\n") }]);
    const plan = await planPull({ "rtl/top.v": "module top(input a); endmodule\n" }, {}, mapping, r, async () => ({}), "repository");
    expect(plan.conflicts[0]).toMatchObject({ kind: "both-added" });
    expect(plan.files["rtl/top.v"]).toBe("module top(input a); endmodule\n");
  });

  it("doesn't treat files the repository skipped as deleted", async () => {
    const baseBlobs = { "src/big.v": await gitBlobSha("big\n") };
    const r = { ...remote("a".repeat(40), []), skipped: [{ path: "src/big.v", reason: "too-large" }], skippedCount: 1 };
    const plan = await planPull({ "rtl/big.v": "big\n" }, baseBlobs, mapping, r, async () => ({}), "repository");
    expect(plan.removed).toEqual([]);
    expect(plan.files["rtl/big.v"]).toBe("big\n");
  });
});
