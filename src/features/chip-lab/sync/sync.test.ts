import { beforeEach, describe, expect, it, vi } from "vitest";
import cases from "./merge-cases.json";
import type { Committed, FileChange, Manifest } from "./contract";
import { identify, mergeProjects, type FileState, type Side } from "./merge";
import { changesOf, SyncClient, treeHash } from "./sync-client";
import { sha256Hex } from "../project-workspace/file-types";

const state = (line: string): FileState => {
  const [id, path, content] = line.split(" ");
  return { id, path, content };
};
const line = (f: FileState) => `${f.id} ${f.path} ${f.content}`;

describe("putting two copies together", () => {
  it.each(cases)("$name", (c) => {
    const { files, conflicts } = mergeProjects(c.base.map(state), c.mine.map(state), c.theirs.map(state), c.prefer as Side | undefined);
    expect(files.map(line)).toEqual(c.merged);
    expect(conflicts.map((x) => `${x.kind} ${x.path}`)).toEqual(c.conflicts);
  });

  it("never drops a side's edit without calling it a conflict", () => {
    // Every combination of what can happen to one file on each side.
    const base = state("1 a.v A");
    const options = [undefined, base, state("1 b.v A"), state("1 a.v X"), state("1 a.v Y"), state("1 b.v X")];
    for (const mine of options)
      for (const theirs of options) {
        const r = mergeProjects([base], mine ? [mine] : [], theirs ? [theirs] : []);
        const out = r.files[0];
        for (const side of [mine, theirs]) if (side && side.content !== "A" && !r.conflicts.length) expect(out?.content).toBe(side.content);
        for (const side of [mine, theirs]) if (side && side.path !== "a.v" && !r.conflicts.length) expect(out?.path).toBe(side.path);
      }
  });
});

describe("finding out which file is which", () => {
  const base = ["1 a.v A", "2 b.v B"].map(state);
  const ids = (files: Record<string, string>, renamed = {}) => identify(base, files, renamed, () => "new").map((f) => `${f.id} ${f.path}`);
  it("by name, by the noted rename, by the very same text, and otherwise as new", () => {
    expect(ids({ "a.v": "A2", "b.v": "B" })).toEqual(["1 a.v", "2 b.v"]);
    expect(ids({ "x.v": "A", "b.v": "B" })).toEqual(["2 b.v", "1 x.v"]);
    expect(ids({ "x.v": "changed too", "b.v": "B" }, { "x.v": "a.v" })).toEqual(["2 b.v", "1 x.v"]);
    expect(ids({ "x.v": "other", "b.v": "B" })).toEqual(["2 b.v", "new x.v"]);
    expect(ids({ "a.v": "B", "b.v": "A" }, { "a.v": "b.v", "b.v": "a.v" })).toEqual(["2 a.v", "1 b.v"]);
    expect(ids({ "a.v": "A", "copy.v": "A", "b.v": "B" })).toEqual(["1 a.v", "2 b.v", "new copy.v"]);
  });
});

const sha = (t: string) => sha256Hex(t);
async function manifest(files: Record<string, string>, revision = 1): Promise<Manifest> {
  const list = await Promise.all(Object.entries(files).map(async ([path, text], i) => ({ file_id: `f${i + 1}`, revision_id: `r${i + 1}`, path, sha256: await sha(text), bytes: text.length, storage_path: null })));
  return { status: "ok", project_id: "p", manifest_id: `m${revision}`, parent_id: null, revision, current_revision: revision, name: "P", files: list } as unknown as Manifest;
}

describe("what is sent", () => {
  it("only what changed, each with the revision it was made from", async () => {
    const m = await manifest({ "a.v": "A", "b.v": "B", "c.v": "C" });
    m.files.push({ file_id: "big", revision_id: "rb", path: "rom.hex", sha256: "0", bytes: 9e6, storage_path: "x" });
    const got = await changesOf(m, { "a.v": "A2", "d.v": "B", "e.v": "E" });
    expect(got.map(({ revision_id: _, ...c }: FileChange) => c)).toEqual([
      { op: "put", file_id: "f1", base_revision_id: "r1", path: "a.v", sha256: await sha("A2"), content: "A2" },
      { op: "rename", file_id: "f2", base_revision_id: "r2", path: "d.v" },
      { op: "put", file_id: expect.any(String), base_revision_id: null, path: "e.v", sha256: await sha("E"), content: "E" },
      { op: "delete", file_id: "f3", base_revision_id: "r3" },
    ]);
  });
  it("a tree's hash doesn't depend on the order of the files", async () => {
    const [a, b] = [{ path: "a.v", sha256: "1" }, { path: "B.v", sha256: "2" }];
    expect(await treeHash([a, b])).toBe(await treeHash([b, a]));
    expect(await treeHash([a, b])).toBe(await sha("B.v\n2\na.v\n1\n"));
  });
});

/** An account that keeps one file and answers as the database does, with a connection that can fail. */
function account() {
  const done = new Map<string, Committed>();
  const now = { revision: 1, commits: 0, text: "A" };
  /** What happens to the next requests: "lost" before they arrive, "unheard" after they were carried out. */
  const line: ("lost" | "unheard" | "expired" | "late" | null)[] = [];
  const late: (() => void)[] = [];
  const calls: string[] = [];
  const answer = async (name: string, a: Record<string, unknown>) => {
    if (name === "chip_lab_sync_register_device") return { status: "ok" };
    if (name === "chip_lab_sync_manifest") return manifest({ "a.v": now.text }, now.revision);
    if (name === "chip_lab_sync_operation") return done.has(a.p_operation as string) ? { status: "ok", state: "committed", response: done.get(a.p_operation as string) } : { status: "ok", state: "unknown" };
    if (name !== "chip_lab_sync_commit") throw new Error(name);
    const before = done.get(a.p_operation as string);
    if (before) return { ...before, replayed: true };
    if (a.p_base_revision !== now.revision) return { status: "conflict", code: "stale_base", revision: now.revision };
    const [c] = a.p_changes as { content: string; sha256: string }[];
    now.commits++;
    if (c) now.text = c.content;
    const r = { status: "committed", project_id: "p", revision: ++now.revision, manifest_id: `m${now.revision}`, files: c ? [{ file_id: "f1", revision_id: `r-${now.revision}`, path: "a.v", sha256: c.sha256, storage_path: null, deleted: false }] : [] } as unknown as Committed;
    done.set(a.p_operation as string, r);
    return r;
  };
  const rpc = (name: string, a: Record<string, unknown>) => ({
    abortSignal: async () => {
      calls.push(name.replace("chip_lab_sync_", ""));
      const fault = name === "chip_lab_sync_commit" ? line.shift() : null;
      if (fault === "expired") return { data: null, error: { code: "PGRST301", message: "JWT expired" }, status: 401 };
      if (fault === "late") late.push(() => void answer(name, a));
      if (fault === "lost" || fault === "late") return { data: null, error: { message: "TypeError: Failed to fetch" }, status: 0 };
      const data = await answer(name, a);
      return fault === "unheard" ? { data: null, error: { message: "TypeError: Failed to fetch" }, status: 0 } : { data, error: null, status: 200 };
    },
  });
  const auth = { refreshSession: vi.fn(async () => ({ data: { session: {} } })) };
  return { db: { rpc, auth } as never, now, line, late, calls, auth };
}

describe("a commit whose answer is lost", () => {
  beforeEach(() => void vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] }));
  const run = async <T>(p: Promise<T>) => {
    let settled = false;
    void p.finally(() => (settled = true));
    while (!settled) {
      // Hashing happens outside the pretended time.
      await new Promise((r) => setImmediate(r));
      await vi.advanceTimersByTimeAsync(300);
    }
    return p;
  };

  it("is sent again as the same operation, and carried out once", async () => {
    const a = account();
    const client = new SyncClient(a.db);
    a.line.push("unheard", "lost");
    expect(await run(client.save("p", 1, { files: { "a.v": "B" } }))).toMatchObject({ status: "committed", revision: 2, replayed: true });
    expect(a.now).toMatchObject({ commits: 1, text: "B" });
  });

  it("is asked about before the next save, which goes on from it", async () => {
    const a = account();
    const client = new SyncClient(a.db);
    a.line.push("unheard", "lost", "lost");
    expect(await run(client.save("p", 1, { files: { "a.v": "B" } }))).toMatchObject({ status: "error", code: "offline" });
    // The page still believes in revision 1.
    expect(await run(client.save("p", 1, { files: { "a.v": "C" } }))).toMatchObject({ status: "committed", revision: 3 });
    expect(a.now).toMatchObject({ commits: 2, text: "C" });
  });

  it("isn't taken for somebody else's work if it arrives after all", async () => {
    const a = account();
    const client = new SyncClient(a.db);
    a.line.push("lost", "lost", "late");
    expect(await run(client.save("p", 1, { files: { "a.v": "B" } }))).toMatchObject({ status: "error" });
    const real = a.db as unknown as { rpc: (n: string, x: Record<string, unknown>) => unknown };
    const { rpc } = real;
    // It arrives between the question and the next commit.
    real.rpc = (n, x) => {
      if (n === "chip_lab_sync_commit") a.late.splice(0).forEach((f) => f());
      return rpc(n, x);
    };
    expect(await run(client.save("p", 1, { files: { "a.v": "C" } }))).toMatchObject({ status: "committed", revision: 3 });
    expect(a.now.text).toBe("C");
  });

  it("renews a session that ran out, and somebody else's change is a conflict", async () => {
    const a = account();
    const client = new SyncClient(a.db);
    a.line.push("expired");
    expect(await run(client.save("p", 1, { files: { "a.v": "B" } }))).toMatchObject({ status: "committed", revision: 2 });
    expect(a.auth.refreshSession).toHaveBeenCalledTimes(1);
    a.now.revision = 9;
    expect(await run(client.save("p", 2, { files: { "a.v": "C" } }))).toMatchObject({ status: "conflict", revision: 9 });
    expect(a.now.text).toBe("B");
  });
});

describe("renames noted by the editor", () => {
  it("are followed over several steps and back", () => {
    const client = new SyncClient(account().db);
    client.noteRename("p", "a.v", "b.v");
    client.noteRename("p", "b.v", "rtl/b.v");
    expect(client.renames("p")).toEqual({ "rtl/b.v": "a.v" });
    client.noteRename("p", "rtl/b.v", "a.v");
    expect(client.renames("p")).toEqual({});
  });
});
