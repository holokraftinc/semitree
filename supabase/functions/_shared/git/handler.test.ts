/**
 * The chip-lab-git handler against a fake GitHub (scripts/e2e/mock-github.cjs: real Git blob ids, App JWT checks,
 * scoped and expiring installation tokens) and an in-memory stand-in for the migration-21 functions (whose own
 * rules are tested in supabase/tests/015_chip_lab_git.sql).
 */
import { beforeEach, describe, expect, it } from "vitest";
import { createRequire } from "node:module";
import { hex, hmacSha256, gitBlobSha, signState, verifyState } from "./crypto.ts";
import { handleGit, type GitConfig, type GitDeps } from "./handler.ts";
import { chipToRepo, isBranchName, isProjectPath, isRepoPath, mappingError, repoToChip, selectFiles } from "./paths.ts";

const require = createRequire(import.meta.url);
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { createGitHub } = require("../../../../scripts/e2e/mock-github.cjs");

const ORIGIN = "https://semitree.in";
const FN = "https://project.supabase.co/functions/v1/chip-lab-git";
const ASHA = "00000000-0000-4000-8000-0000000000a1";
const RAVI = "00000000-0000-4000-8000-0000000000b1";
const DESIGN = "11111111-1111-4111-8111-111111111111";
const RAVI_DESIGN = "22222222-2222-4222-8222-222222222222";

type Row = Record<string, unknown>;

/** In-memory version of the migration-21 functions (same rules, without SQL). */
function fakeDb() {
  const db = {
    accounts: new Map<string, { github_user_id: number; login: string }>(),
    installations: [] as Row[],
    links: new Map<string, Row>(),
    designs: new Map<string, string>([
      [DESIGN, ASHA],
      [RAVI_DESIGN, RAVI],
    ]),
    audit: [] as Row[],
    rateOk: true,
    calls: [] as string[],
  };
  const refresh = () => {
    for (const l of db.links.values()) {
      const i = db.installations.find((x) => x.user_id === l.user_id && x.installation_id === l.installation_id);
      l.status = i && i.status === "active" && (i.repo_ids as number[]).includes(l.repo_id as number) ? "active" : "revoked";
    }
  };
  const rpc = async (fn: string, a: Record<string, unknown>): Promise<unknown> => {
    db.calls.push(fn);
    switch (fn) {
      case "chip_lab_git_rate_ok":
        return db.rateOk;
      case "chip_lab_git_context": {
        const u = a.p_user as string;
        const l = db.links.get(a.p_design as string);
        return {
          account: db.accounts.get(u) ?? null,
          installations: db.installations.filter((i) => i.user_id === u).map((i) => ({ ...i })),
          design: db.designs.get(a.p_design as string) === u,
          link: l && l.user_id === u ? structuredClone(l) : null,
        };
      }
      case "chip_lab_git_save_connection": {
        const u = a.p_user as string;
        db.accounts.set(u, { github_user_id: a.p_github_user_id as number, login: a.p_login as string });
        const list = a.p_installations as Row[];
        for (const i of db.installations.filter((x) => x.user_id === u)) {
          if (!list.some((n) => n.installation_id === i.installation_id)) Object.assign(i, { status: "revoked", repo_ids: [] });
        }
        for (const n of list) {
          const cur = db.installations.find((x) => x.user_id === u && x.installation_id === n.installation_id);
          if (cur) Object.assign(cur, n, { status: "active" });
          else db.installations.push({ ...n, user_id: u, status: "active" });
        }
        refresh();
        return null;
      }
      case "chip_lab_git_set_installation":
        for (const i of db.installations.filter((x) => x.installation_id === a.p_installation)) {
          i.status = a.p_status;
          if (a.p_status === "revoked") i.repo_ids = [];
        }
        refresh();
        return null;
      case "chip_lab_git_repos_removed":
        for (const i of db.installations.filter((x) => x.installation_id === a.p_installation)) i.repo_ids = (i.repo_ids as number[]).filter((r) => !(a.p_repo_ids as number[]).includes(r));
        refresh();
        return null;
      case "chip_lab_git_forget_github_user":
        for (const [u, acc] of db.accounts) {
          if (acc.github_user_id !== a.p_github_user_id) continue;
          db.accounts.delete(u);
          db.installations = db.installations.filter((i) => i.user_id !== u);
          for (const l of db.links.values()) if (l.user_id === u) l.status = "revoked";
        }
        return null;
      case "chip_lab_git_save_link": {
        const u = a.p_user as string;
        const l = a.p_link as Row;
        if (db.designs.get(a.p_design as string) !== u) throw new Error("No such design");
        const i = db.installations.find((x) => x.user_id === u && x.installation_id === l.installation_id && x.status === "active");
        if (!i || !(i.repo_ids as number[]).includes(l.repo_id as number)) throw new Error("not available");
        db.links.set(a.p_design as string, { ...l, design_id: a.p_design, user_id: u, base_commit: null, base_blobs: {}, status: "active", synced_at: null });
        return null;
      }
      case "chip_lab_git_update_link": {
        const l = db.links.get(a.p_design as string);
        if (!l || l.user_id !== a.p_user || l.status !== "active") throw new Error("no active link");
        const p = a.p_patch as Row;
        for (const k of ["branch", "mapping", "base_commit", "base_blobs"]) if (k in p) l[k] = p[k];
        if ("base_commit" in p) l.synced_at = new Date().toISOString();
        return null;
      }
      case "chip_lab_git_log":
        db.audit.push({ user: a.p_user, design: a.p_design, action: a.p_action, ok: a.p_ok, detail: a.p_detail, commit: a.p_commit });
        return null;
    }
    throw new Error(`unknown rpc ${fn}`);
  };
  return { db, rpc };
}

let gh: ReturnType<typeof createGitHub>;
let fake: ReturnType<typeof fakeDb>;
let deps: GitDeps;
let config: GitConfig;
const bodies: string[] = [];

const RTL = "module alu(input [3:0] a, b, output [3:0] y);\n  assign y = a + b;\nendmodule\n";
const TB = "module alu_tb;\n  initial begin\n    $display(\"PASS: ok\");\n    $finish;\n  end\nendmodule\n";

beforeEach(() => {
  gh = createGitHub({});
  gh.addUser("asha-dev", 1001);
  gh.addUser("ravi-dev", 2002);
  const priv = gh.addRepo(
    "asha-dev/alu-core",
    {
      "README.md": "# ALU\n",
      "src/alu.sv": RTL,
      "tb/alu_tb.sv": TB,
      "scripts/build.py": "import os\nos.system('rm -rf /')\n",
      "src/link.sv": { symlink: "/etc/passwd" },
      "vendor/lib": { submodule: "c".repeat(40) },
      "docs/logo.txt": { binary: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 1, 2]) },
      "src/bad name.v": "module x; endmodule\n",
      ".github/workflows/ci.yml": "on: push\n",
    },
    { private: true, id: 501 },
  );
  gh.addRepo("asha-dev/public-counter", { "counter.v": "module counter; endmodule\n" }, { id: 502 });
  gh.addRepo("asha-dev/not-granted", { "x.v": "module x; endmodule\n" }, { id: 503, private: true });
  gh.addRepo("someone/secret", { "s.v": "module s; endmodule\n" }, { id: 600, private: true });
  gh.addInstallation(77, "asha-dev", [501, 502, 503]);
  gh.addInstallation(88, "someone", [600]);
  gh.grant("asha-dev", 77, [501, 502]); // 503 is in the installation but this user can't see it
  gh.state.authorizeAs = "asha-dev";
  void priv;
  fake = fakeDb();
  config = {
    appId: gh.state.appId,
    appSlug: "semitree-chip-lab",
    privateKey: gh.state.privateKeyPem,
    clientId: gh.state.clientId,
    clientSecret: gh.state.clientSecret,
    webhookSecret: "w".repeat(40),
    stateSecret: "s".repeat(48),
    apiUrl: "https://api.github.test",
    webUrl: "https://github.test",
    callbackUrl: `${FN}/callback`,
    allowedOrigins: [ORIGIN],
  };
  deps = {
    config,
    fetch: (u, init) => gh.fetch(u, init),
    now: () => Date.now(),
    userIdFor: async (t) => (t === "asha-session" ? ASHA : t === "ravi-session" ? RAVI : null),
    rpc: fake.rpc as GitDeps["rpc"],
  };
  bodies.length = 0;
});

async function call(action: string, extra: Record<string, unknown> = {}, session = "asha-session") {
  const res = await handleGit(new Request(FN, { method: "POST", headers: { origin: ORIGIN, authorization: `Bearer ${session}`, "content-type": "application/json" }, body: JSON.stringify({ action, designId: DESIGN, ...extra }) }), deps);
  const text = await res.text();
  bodies.push(text);
  return { status: res.status, body: JSON.parse(text) };
}

async function connect(as = "asha-dev", session = "asha-session") {
  gh.state.authorizeAs = as;
  const start = await call("connect-start", { returnPath: "/chip-lab/design/?id=" + DESIGN, origin: ORIGIN }, session);
  const authorize = new URL(start.body.authorizeUrl);
  const consent = await gh.handle("GET", authorize.pathname + authorize.search, {}, {});
  const back = new URL(consent.headers.location);
  const res = await handleGit(new Request(back.toString(), { method: "GET" }), deps);
  return res.headers.get("location") ?? "";
}

async function linkAndImport(repoId = 501, mapping = [{ repo: "", chip: "" }]) {
  await connect();
  const l = await call("link", { installationId: 77, repoId, mapping });
  expect(l.status).toBe(200);
  const f = await call("fetch");
  const s = await call("synced", { commit: f.body.commit, paths: f.body.files.map((x: { repoPath: string }) => x.repoPath) });
  return { fetch: f.body, synced: s.body };
}

const noTokenLeaked = () => {
  for (const t of gh.state.issued as string[]) for (const b of bodies) expect(b.includes(t)).toBe(false);
};

describe("paths and mapping", () => {
  it("accepts only plain paths and non-overlapping folder pairs", () => {
    expect(isRepoPath("src/alu.sv")).toBe(true);
    for (const bad of ["../x", "/abs", "a//b", "a/./b", "a\\b", "a/", "x\u0000"]) expect(isRepoPath(bad)).toBe(false);
    expect(isProjectPath("rtl/alu.sv")).toBe(true);
    expect(isProjectPath("rtl/.hidden")).toBe(false);
    expect(mappingError([{ repo: "src/", chip: "rtl/" }, { repo: "tb/", chip: "testbench/" }])).toBeNull();
    expect(mappingError([{ repo: "", chip: "" }, { repo: "tb/", chip: "tb/" }])).toMatch(/overlap/);
    expect(mappingError([{ repo: "src/", chip: "rtl/" }, { repo: "lib/", chip: "rtl/x/" }])).toMatch(/overlap/);
    expect(mappingError([{ repo: "../", chip: "" }])).toMatch(/isn't a repository folder/);
    expect(mappingError([])).toMatch(/at least one/);
  });
  it("maps files both ways", () => {
    const m = [{ repo: "hw/src/", chip: "rtl/" }, { repo: "hw/tb/", chip: "tb/" }];
    expect(repoToChip("hw/src/alu.sv", m)).toBe("rtl/alu.sv");
    expect(repoToChip("docs/x.md", m)).toBeNull();
    expect(chipToRepo("tb/alu_tb.sv", m)).toBe("hw/tb/alu_tb.sv");
    expect(chipToRepo("notes.md", m)).toBeNull();
  });
  it("checks branch names", () => {
    for (const ok of ["main", "feature/alu-v2", "fix_1.2"]) expect(isBranchName(ok)).toBe(true);
    for (const bad of ["", "-x", "a..b", "a/.b", "x.lock", "a b", "HEAD", "a/", "x~1", "a^", "x:y"]) expect(isBranchName(bad)).toBe(false);
  });
  it("keeps within the project limits", () => {
    const entries = Array.from({ length: 80 }, (_, i) => ({ path: `src/m${String(i).padStart(2, "0")}.v`, mode: "100644", type: "blob", sha: "a".repeat(40), size: 10 }));
    const s = selectFiles(entries, [{ repo: "", chip: "" }]);
    expect(s.files).toHaveLength(64);
    expect(s.skipped.filter((x) => x.reason === "limit")).toHaveLength(16);
  });
});

describe("crypto", () => {
  it("computes Git blob ids exactly as Git does", async () => {
    expect(await gitBlobSha("hello\n")).toBe("ce013625030ba8dba906f756967f9e9ca394464a");
    expect(await gitBlobSha(RTL)).toBe(gh.blobSha(Buffer.from(RTL)));
  });
  it("refuses a tampered or expired connect state", async () => {
    const s = await signState("k".repeat(40), { u: ASHA, exp: 2000 });
    expect(await verifyState("k".repeat(40), s, 1000)).toMatchObject({ u: ASHA });
    expect(await verifyState("k".repeat(40), s, 3000)).toBeNull();
    const [body, sig] = s.split(".");
    const forged = Buffer.from(JSON.stringify({ u: RAVI, exp: 2000 })).toString("base64url");
    expect(await verifyState("k".repeat(40), `${forged}.${sig}`, 1000)).toBeNull();
    expect(await verifyState("other".repeat(10), `${body}.${sig}`, 1000)).toBeNull();
  });
});

describe("chip-lab-git handler", () => {
  it("needs a signed-in student and an allowed origin", async () => {
    expect((await call("status", {}, "nobody")).status).toBe(401);
    const res = await handleGit(new Request(FN, { method: "POST", headers: { origin: "https://evil.example", authorization: "Bearer asha-session" }, body: "{}" }), deps);
    expect(res.status).toBe(403);
  });

  it("says when GitHub isn't set up yet", async () => {
    deps.config = { ...config, privateKey: "" };
    expect((await call("status")).body.configured).toBe(false);
    expect((await call("repos")).body.error).toBe("not_configured");
  });

  it("connects: proves installation access, stores ids only and revokes the GitHub user token", async () => {
    const loc = await connect();
    expect(loc).toBe(`${ORIGIN}/chip-lab/design/?id=${DESIGN}#git=connected`);
    expect(gh.state.userTokens.size).toBe(0); // revoked on GitHub
    const inst = fake.db.installations.find((i) => i.installation_id === 77)!;
    expect(inst.repo_ids).toEqual([501, 502]);
    expect(JSON.stringify(fake.db)).not.toMatch(/gh[us]_/); // no token anywhere in what is stored
    const s = await call("status");
    expect(s.body).toMatchObject({ connected: true, login: "asha-dev" });
    noTokenLeaked();
  });

  it("refuses a forged callback state", async () => {
    const res = await handleGit(new Request(`${FN}/callback?code=x&state=bad.sig`), deps);
    expect(res.headers.get("location")).toBe(`${ORIGIN}/chip-lab/#git=error-state`);
    expect(fake.db.accounts.size).toBe(0);
  });

  it("lists only the repositories this GitHub user can access", async () => {
    await connect();
    const r = await call("repos");
    expect(r.body.repos.map((x: { fullName: string }) => x.fullName).sort()).toEqual(["asha-dev/alu-core", "asha-dev/public-counter"]);
    expect(r.body.repos.find((x: { id: number }) => x.id === 501).private).toBe(true);
  });

  it("refuses a repository the user wasn't granted, or someone else's design", async () => {
    await connect();
    expect((await call("link", { installationId: 77, repoId: 503 })).body.error).toBe("no_access");
    expect((await call("link", { installationId: 88, repoId: 600 })).body.error).toBe("no_access");
    expect((await call("link", { installationId: 77, repoId: 501, designId: RAVI_DESIGN })).status).toBe(404);
    expect((await call("fetch", {}, "ravi-session")).status).toBe(404);
  });

  it("imports a private repository's text files, skipping links, submodules, binaries, scripts and odd names", async () => {
    const { fetch, synced } = await linkAndImport(501);
    const paths = fetch.files.map((f: { chipPath: string }) => f.chipPath).sort();
    expect(paths).toEqual(["README.md", "src/alu.sv", "tb/alu_tb.sv"]);
    expect(fetch.files.find((f: { chipPath: string }) => f.chipPath === "src/alu.sv").text).toBe(RTL);
    const reasons = Object.fromEntries(fetch.skipped.map((s: { path: string; reason: string }) => [s.path, s.reason]));
    expect(reasons).toMatchObject({ "src/link.sv": "symlink", "vendor/lib": "submodule", "scripts/build.py": "type", "src/bad name.v": "name", "docs/logo.txt": "binary", ".github/workflows/ci.yml": "name" });
    // The skipped binary is not part of the base, so it can never look "deleted" in the design.
    expect(Object.keys(synced.baseBlobs).sort()).toEqual(["README.md", "src/alu.sv", "tb/alu_tb.sv"]);
    expect(fake.db.links.get(DESIGN)!.base_commit).toBe(fetch.commit);
    noTokenLeaked();
  });

  it("imports a public repository and maps folders", async () => {
    gh.pushAs(502, "main", { "hw/rtl/top.v": "module top; endmodule\n", "hw/tb/top_tb.v": "module top_tb; endmodule\n" });
    await connect();
    await call("link", { installationId: 77, repoId: 502, mapping: [{ repo: "hw/rtl/", chip: "src/" }, { repo: "hw/tb/", chip: "testbench/" }] });
    const f = await call("fetch");
    expect(f.body.files.map((x: { chipPath: string }) => x.chipPath).sort()).toEqual(["src/top.v", "testbench/top_tb.v"]);
    // Files the browser already has (same blob id) are not downloaded again.
    const again = await call("fetch", { have: f.body.files.map((x: { sha: string }) => x.sha) });
    expect(again.body.files.every((x: { text: string | null }) => x.text === null)).toBe(true);
  });

  it("commits and pushes, fast-forward only; a moved branch is never overwritten", async () => {
    const { fetch } = await linkAndImport(501);
    const changed = RTL.replace("a + b", "a - b");
    const ok = await call("commit", { message: "Subtract instead", expectedHead: fetch.commit, changes: [{ path: "src/alu.sv", text: changed }, { path: "spec/new.md", text: "# Spec\n" }] });
    expect(ok.status).toBe(200);
    expect(gh.fileAt(501, "main", "src/alu.sv")).toBe(changed);
    expect(gh.fileAt(501, "main", "spec/new.md")).toBe("# Spec\n");
    expect(fake.db.links.get(DESIGN)!.base_commit).toBe(ok.body.commit);
    // The commit is attributed to the student's GitHub account.
    const h = await call("history");
    expect(h.body.commits[0]).toMatchObject({ sha: ok.body.commit, message: "Subtract instead", author: "asha-dev" });

    gh.pushAs(501, "main", { "src/alu.sv": RTL.replace("a + b", "a ^ b") }, "Teammate change");
    const stale = await call("commit", { message: "Mine", expectedHead: ok.body.commit, changes: [{ path: "src/alu.sv", text: "module alu; endmodule\n" }] });
    expect(stale.status).toBe(409);
    expect(stale.body.error).toBe("remote_moved");
    expect(gh.fileAt(501, "main", "src/alu.sv")).toContain("a ^ b");
    const rs = await call("remote-status");
    expect(rs.body).toMatchObject({ state: "remote-ahead", remoteCommits: 1 });
  });

  it("deletes files, and refuses paths outside the mapping", async () => {
    const { fetch } = await linkAndImport(501, [{ repo: "src/", chip: "rtl/" }]);
    expect((await call("commit", { message: "x", expectedHead: fetch.commit, changes: [{ path: "notes.md", text: "x" }] })).body.reason).toBe("path");
    const del = await call("commit", { message: "Remove alu", expectedHead: fetch.commit, changes: [{ path: "rtl/alu.sv", text: null }] });
    expect(del.status).toBe(200);
    expect(gh.fileAt(501, "main", "src/alu.sv")).toBeNull();
  });

  it("never overwrites a repository file the design didn't take", async () => {
    const { fetch } = await linkAndImport(501);
    // docs/logo.txt was skipped (binary): a design file of the same name must not replace it.
    const r = await call("commit", { message: "x", expectedHead: fetch.commit, changes: [{ path: "docs/logo.txt", text: "not a logo" }] });
    expect(r.status).toBe(409);
    expect(r.body).toMatchObject({ error: "conflict", reason: "remote_file", path: "docs/logo.txt" });
  });

  it("refuses to push to a protected branch", async () => {
    const { fetch } = await linkAndImport(501);
    gh.state.repos.get(501).protected.add("main");
    const r = await call("commit", { message: "x", expectedHead: fetch.commit, changes: [{ path: "src/alu.sv", text: "module alu; endmodule\n" }] });
    expect(r.body.error).toBe("branch_protected");
  });

  it("lists, creates and switches branches", async () => {
    const { fetch } = await linkAndImport(501);
    expect((await call("create-branch", { name: "feature/sub" })).status).toBe(200);
    expect((await call("create-branch", { name: "feature/sub" })).body.error).toBe("branch_exists");
    expect((await call("create-branch", { name: "../evil" })).body.error).toBe("bad_request");
    const b = await call("branches");
    expect(b.body.branches.map((x: { name: string }) => x.name).sort()).toEqual(["feature/sub", "main"]);
    const sw = await call("switch-branch", { branch: "feature/sub" });
    expect(sw.body).toMatchObject({ branch: "feature/sub", head: fetch.commit });
    const ok = await call("commit", { message: "On the branch", expectedHead: fetch.commit, changes: [{ path: "src/alu.sv", text: "module alu; endmodule\n" }] });
    expect(ok.status).toBe(200);
    expect(gh.fileAt(501, "feature/sub", "src/alu.sv")).toBe("module alu; endmodule\n");
    expect(gh.fileAt(501, "main", "src/alu.sv")).toBe(RTL);
    expect((await call("switch-branch", { branch: "nope" })).status).toBe(404);
  });

  it("shows commit details with changed files mapped to project paths", async () => {
    const { fetch } = await linkAndImport(501, [{ repo: "src/", chip: "rtl/" }, { repo: "tb/", chip: "tb/" }]);
    const c = await call("commit", { message: "Edit", expectedHead: fetch.commit, changes: [{ path: "rtl/alu.sv", text: RTL + "// note\n" }] });
    const d = await call("commit-detail", { sha: c.body.commit });
    expect(d.body.files).toEqual([expect.objectContaining({ path: "src/alu.sv", chipPath: "rtl/alu.sv", status: "modified", additions: 1 })]);
    expect(d.body.parents).toEqual([fetch.commit]);
  });

  it("returns merge-base contents only from the linked repository", async () => {
    const { synced } = await linkAndImport(501);
    const sha = synced.baseBlobs["src/alu.sv"];
    const other = gh.putBlob("secret content\n");
    const r = await call("blobs", { shas: [sha, other.replace(/.$/, "0")] });
    expect(r.body.blobs[sha]).toBe(RTL);
  });

  it("stops at a suspended or deleted installation and revokes the link", async () => {
    await linkAndImport(501);
    gh.state.installations.get(77).suspended = true;
    const r = await call("fetch");
    expect(r.status).toBe(410);
    expect(r.body.error).toBe("installation_revoked");
    expect(fake.db.links.get(DESIGN)!.status).toBe("revoked");
    expect((await call("fetch")).body.error).toBe("link_revoked");
  });

  it("stops when the repository is removed from the installation", async () => {
    await linkAndImport(501);
    gh.state.installations.get(77).repos.delete(501);
    expect((await call("history")).body.error).toBe("installation_revoked");
    expect(fake.db.installations.find((i) => i.installation_id === 77)!.repo_ids).toEqual([502]);
  });

  it("mints a fresh token per request, so expired installation tokens don't matter", async () => {
    await linkAndImport(501);
    gh.expireTokens();
    expect((await call("history")).status).toBe(200);
  });

  it("reports a wrong App key as a GitHub sign-in failure without detail", async () => {
    await connect();
    const other = createGitHub({});
    deps.config = { ...config, privateKey: other.state.privateKeyPem };
    const r = await call("repos");
    expect(r.status).toBe(502);
    expect(r.body).toEqual({ error: "github_unauthorized" });
  });

  it("applies the rate limit and audits actions", async () => {
    await linkAndImport(501);
    expect(fake.db.audit.map((a) => a.action)).toEqual(expect.arrayContaining(["connect-start", "link", "fetch", "synced"]));
    expect(fake.db.audit.every((a) => !JSON.stringify(a).match(/gh[us]_/))).toBe(true);
    fake.db.rateOk = false;
    const r = await call("history");
    expect(r.status).toBe(429);
    expect(r.body.error).toBe("rate_limited");
  });

  it("handles a large repository: walks mapped folders when GitHub truncates the tree", async () => {
    gh.state.truncateAt = 3;
    await connect();
    await call("link", { installationId: 77, repoId: 501 });
    expect((await call("fetch")).body.error).toBe("repo_too_large");
    await call("set-mapping", { mapping: [{ repo: "src/", chip: "rtl/" }] });
    const f = await call("fetch");
    expect(f.status).toBe(200);
    expect(f.body.files.map((x: { chipPath: string }) => x.chipPath)).toEqual(["rtl/alu.sv"]);
  });

  it("accepts only signed webhooks and revokes on uninstall, repository removal and authorization revoke", async () => {
    await linkAndImport(501);
    const hook = async (event: string, payload: unknown, secret = config.webhookSecret) => {
      const raw = JSON.stringify(payload);
      const sig = "sha256=" + hex(await hmacSha256(secret, raw));
      return handleGit(new Request(`${FN}/webhook`, { method: "POST", headers: { "x-github-event": event, "x-hub-signature-256": sig }, body: raw }), deps);
    };
    expect((await hook("installation", { action: "deleted", installation: { id: 77 } }, "wrong-secret")).status).toBe(401);
    expect(fake.db.links.get(DESIGN)!.status).toBe("active");
    expect((await hook("installation_repositories", { action: "removed", installation: { id: 77 }, repositories_removed: [{ id: 501 }] })).status).toBe(202);
    expect(fake.db.links.get(DESIGN)!.status).toBe("revoked");
    await hook("installation", { action: "deleted", installation: { id: 77 } });
    expect(fake.db.installations.find((i) => i.installation_id === 77)!.status).toBe("revoked");
    await hook("github_app_authorization", { action: "revoked", sender: { id: 1001 } });
    expect(fake.db.accounts.size).toBe(0);
  });
});
