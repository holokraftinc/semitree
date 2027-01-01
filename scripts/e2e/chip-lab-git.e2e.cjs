/* eslint-disable */
/**
 * Browser acceptance test for Chip Lab source control (Phase 4: Git and GitHub).
 *
 *   npm run build:accounts-e2e && npm run e2e:chip-lab-git      (ONLY=<regex>, SHOTS_DIR=<dir>)
 *
 * The static site, mock-supabase.cjs (real migrations, RLS and service-role functions on a throwaway PostgreSQL)
 * running the REAL chip-lab-git handler (bundled from supabase/functions/_shared/git), and mock-github.cjs standing
 * in for GitHub (App JWT checks, scoped expiring installation tokens, OAuth, real Git blob ids, fast-forward-only
 * pushes). Covers: connect, private and public import, folder mapping, runs tied to commits, diff, commit and push,
 * pull, a refused push when the branch moved, a merge conflict, branches, history, unauthorized access, expired and
 * revoked access, webhooks, a large repository, unlink and disconnect, and that no GitHub token reaches the page.
 */
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const { chromium, devices } = require("playwright");
const os = require("node:os");
const { answerLocation } = require("./answer-location.cjs");
const { startMockSupabase, registerFunction } = require("./mock-supabase.cjs");
const { createGitHub } = require("./mock-github.cjs");

const OUT = path.resolve(__dirname, "../../out");
const MOCK_PORT = 54398;
const ANON_KEY = "e2e-anon-key";
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".glb": "model/gltf-binary", ".svg": "image/svg+xml", ".txt": "text/plain", ".png": "image/png", ".ico": "image/x-icon", ".woff2": "font/woff2", ".webp": "image/webp", ".wasm": "application/wasm", ".mjs": "text/javascript", ".gz": "application/gzip" };

function serve() {
  const server = http.createServer((req, res) => {
    const p = decodeURIComponent(new URL(req.url, "http://x").pathname);
    let file = path.join(OUT, p);
    if (!file.startsWith(OUT)) return res.writeHead(403).end();
    if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, "index.html");
    if (!fs.existsSync(file)) {
      const nf = path.join(OUT, "404.html");
      res.writeHead(404, { "content-type": "text/html" });
      return fs.existsSync(nf) ? fs.createReadStream(nf).pipe(res) : res.end("not found");
    }
    res.writeHead(200, { "content-type": TYPES[path.extname(file)] ?? "application/octet-stream" });
    fs.createReadStream(file).pipe(res);
  });
  return new Promise((r) => server.listen(0, "127.0.0.1", () => r(server)));
}

const results = [];
async function step(name, fn) {
  const t = Date.now();
  try {
    const detail = await fn();
    results.push({ name, ok: true, detail, ms: Date.now() - t });
    console.log(`  ✓ ${name}${detail ? ` — ${detail}` : ""}`);
  } catch (err) {
    results.push({ name, ok: false, detail: String(err && err.message ? err.message : err), ms: Date.now() - t });
    console.log(`  ✗ ${name} — ${err && err.message ? err.message : err}`);
  }
}
const assert = (cond, msg) => {
  if (!cond) throw new Error(msg);
};
const SHOTS = process.env.SHOTS_DIR;
async function shot(page, name) {
  if (!SHOTS) return;
  fs.mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage: false });
}



(async () => {
  if (!fs.existsSync(path.join(OUT, "chip-lab/design/index.html"))) {
    console.error("out/chip-lab/design/ is missing: build with accounts and Chip Lab on first (npm run build:accounts-e2e).");
    process.exit(2);
  }
  const mock = await startMockSupabase(MOCK_PORT);
  const server = await serve();
  const BASE = `http://127.0.0.1:${server.address().port}`;
  const gh = createGitHub({});
  const ghServer = await gh.listen(0);
  const GH = `http://127.0.0.1:${ghServer.address().port}`;
  const WEBHOOK_SECRET = "e2e-webhook-secret-0123456789abcdef";
  const bundle = path.join(os.tmpdir(), `chip-lab-git-${process.pid}.cjs`);
  require("esbuild").buildSync({ entryPoints: [path.resolve(__dirname, "../../supabase/functions/_shared/git/handler.ts")], bundle: true, platform: "node", format: "cjs", outfile: bundle, logLevel: "silent" });
  const { handleGit } = require(bundle);
  const gitConfig = {
    appId: gh.state.appId,
    appSlug: "semitree-chip-lab",
    privateKey: gh.state.privateKeyPem,
    clientId: gh.state.clientId,
    clientSecret: gh.state.clientSecret,
    webhookSecret: WEBHOOK_SECRET,
    stateSecret: "e2e-state-secret-".padEnd(48, "x"),
    apiUrl: GH,
    webUrl: GH,
    callbackUrl: `${mock.url}/functions/v1/chip-lab-git/callback`,
    allowedOrigins: [BASE],
  };
  registerFunction("chip-lab-git", (req, h) => handleGit(req, { config: gitConfig, fetch: (u, i) => fetch(u, i), now: () => Date.now(), userIdFor: h.userIdFor, rpc: h.rpc }));
  const browser = await chromium.launch();
  const errors = [];
  const watch = (p) => {
    if (process.env.DEBUG_E2E) {
      p.on("console", (m) => console.log(`    [console ${m.type()}] ${m.text().slice(0, 300)}`));
      p.on("response", (r) => r.status() >= 400 && console.log(`    [${r.status()}] ${r.url()}`));
    }
    p.on("pageerror", (e) => errors.push(`${p.url()}: ${e.message}`));
    p.on("console", (m) => m.type() === "error" && !/Failed to load resource|status of 40[0-9]/.test(m.text()) && errors.push(`${p.url()}: ${m.text()}`));
  };
  const newContext = async (opts = {}) => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true, ...opts });
    await ctx.addInitScript(() => {
      try {
        if (!localStorage.getItem("semitree.chip-lab.autosave")) localStorage.setItem("semitree.chip-lab.autosave", "off");
      } catch {}
    });
    ctx.on("page", watch);
    ctx.on("page", answerLocation);
    return ctx;
  };
  const sql = async (q, args) => (await mock.pool.query(q, args)).rows;
  const go = (page, p) => page.goto(BASE + p, { waitUntil: "domcontentloaded" });
  const lastEmail = (to) => [...mock.emails].reverse().find((e) => e.to === to && e.kind === "otp");
  const mod = process.platform === "darwin" ? "Meta" : "Control";
  const ONLY = process.env.ONLY ? new RegExp(process.env.ONLY) : null;
  const run = (name, fn) => (ONLY && !ONLY.test(name) ? Promise.resolve() : step(name, fn));

  async function signIn(page, email, username) {
    await go(page, "/chip-lab/");
    await page.waitForSelector("[data-testid=chip-lab-start]", { timeout: 20000 });
    await page.click("[data-testid=chip-lab-start]");
    await page.waitForSelector("[data-testid=email-code-form]", { timeout: 20000 });
    await page.fill("[data-testid=code-email]", email);
    await page.click("[data-testid=email-send-code]");
    await page.waitForSelector("[data-testid=email-verify-form]");
    await page.fill("[data-testid=code-input]", lastEmail(email).code);
    await page.click("[data-testid=email-verify]");
    await page.waitForURL(/\/account\/onboarding\//, { timeout: 20000 });
    await sql("update public.profiles set username = $2, onboarding_completed = true where id = (select id from auth.users where email = $1)", [email, username]);
    await go(page, "/chip-lab/");
    await page.waitForSelector("[data-testid=new-design-form]", { timeout: 20000 });
    // The location question (asked once after sign-up) would cover the screenshots: decline it.
    const decline = page.locator("[data-testid=location-decline]");
    if (await decline.isVisible().catch(() => false)) await decline.click({ timeout: 2000 }).catch(() => {}); // answerLocation may have been faster
  }
  const ready = (page) => page.waitForSelector("[data-testid=hdl-workspace][data-ready=true]", { timeout: 30000 });
  async function createDesign(page, name, template = "") {
    await go(page, "/chip-lab/");
    await page.waitForSelector("[data-testid=new-design-form]", { timeout: 20000 });
    await page.fill("[data-testid=new-design-name]", name);
    if (template) await page.selectOption("[data-testid=new-design-template]", template);
    await page.click("[data-testid=new-design-create]");
    await page.waitForURL(/\/chip-lab\/design\/\?id=/, { timeout: 15000 });
    await ready(page);
    return new URL(page.url()).searchParams.get("id");
  }
  const openDesign = async (page, id) => {
    await go(page, `/chip-lab/design/?id=${id}`);
    await ready(page);
  };
  const designRow = async (id) => (await sql("select * from public.chip_lab_designs where id = $1", [id]))[0];
  const runsOf = (id) => sql("select * from public.chip_lab_runs where design_id = $1 order by created_at", [id]);
  const activePath = (page) => page.getAttribute("[data-testid=ws-editor]", "data-path");
  const editorText = (page) => page.evaluate(() => document.querySelector("[data-testid=ws-editor] .cm-content").cmTile.view.state.doc.toString());
  /** Replaces the active file's text as one edit, as typing or a paste would. */
  const setText = (page, text) =>
    page.evaluate((t) => {
      const v = document.querySelector("[data-testid=ws-editor] .cm-content").cmTile.view;
      v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: t }, userEvent: "input.paste" });
    }, text);
  const openFile = async (page, p) => {
    await page.click(`[data-testid=explorer-file][data-path="${p}"]`);
    await page.waitForSelector(`[data-testid=ws-editor][data-path="${p}"]`);
  };
  async function newFile(page, p, text) {
    await page.click("[data-testid=explorer-new-file]");
    await page.waitForSelector("[data-testid=ws-file-dialog] [data-testid=ws-dialog-name]");
    await page.selectOption("[data-testid=ws-dialog-folder]", "");
    await page.fill("[data-testid=ws-dialog-name]", p);
    await page.click("[data-testid=ws-dialog-ok]");
    await page.waitForSelector(`[data-testid=ws-editor][data-path="${p}"]`);
    if (text !== undefined) await setText(page, text);
  }
  const save = async (page) => {
    await page.click("[data-testid=ws-save]");
    await page.waitForSelector("[data-testid=ws-save-status][data-kind=saved]", { timeout: 15000 });
  };
  const idle = (page, timeout = 60000) => page.waitForFunction(() => !document.querySelector("[data-testid=ws-stop]"), null, { timeout });
  async function compile(page) {
    await page.click("[data-testid=ws-compile]");
    await page.waitForSelector("[data-testid=ws-stop]", { timeout: 5000 }).catch(() => {});
    await idle(page);
    await page.click("[data-testid=output-tab-compile]");
    await page.waitForSelector("[data-testid=ws-compile-class]");
    return page.getAttribute("[data-testid=ws-compile-class]", "data-class");
  }
  async function simulate(page) {
    await page.click("[data-testid=ws-simulate]");
    await page.waitForSelector("[data-testid=ws-stop]", { timeout: 5000 }).catch(() => {});
    await idle(page);
    await page.click("[data-testid=output-tab-simulation]");
    await page.waitForSelector("[data-testid=ws-sim-status]");
    return {
      outcome: await page.getAttribute("[data-testid=ws-sim-status]", "data-outcome"),
      verdict: (await page.locator("[data-testid=ws-sim-verdict]").count()) ? await page.getAttribute("[data-testid=ws-sim-verdict]", "data-verdict") : null,
    };
  }
  const waitRuns = async (id, n) => {
    for (let i = 0; i < 50; i++) {
      const r = await runsOf(id);
      if (r.length >= n) return r;
      await new Promise((res) => setTimeout(res, 200));
    }
    throw new Error(`expected ${n} runs`);
  };

  const tbRun = async (page, p) => {
    await page.click(`[data-testid=tb-row][data-path="${p}"] [data-testid=tb-run]`);
    await page.waitForSelector("[data-testid=ws-stop]", { timeout: 5000 }).catch(() => {});
    await idle(page, 90000);
    await page.click("[data-testid=output-tab-simulation]");
    await page.waitForSelector("[data-testid=ws-sim-status]");
    return {
      outcome: await page.getAttribute("[data-testid=ws-sim-status]", "data-outcome"),
      verdict: (await page.locator("[data-testid=ws-sim-verdict]").count()) ? await page.getAttribute("[data-testid=ws-sim-verdict]", "data-verdict") : null,
    };
  };
  const lastRun = async (designId, n) => {
    const r = await waitRuns(designId, n);
    return r[r.length - 1];
  };
  const openWaves = async (page) => {
    await page.click("[data-testid=output-tab-waveform]");
    await page.waitForSelector("[data-testid=wx-root]", { timeout: 30000 });
  };
  const viewOf = async (page) => ({
    start: Number(await page.getAttribute("[data-testid=wx-plot]", "data-view-start")),
    end: Number(await page.getAttribute("[data-testid=wx-plot]", "data-view-end")),
  });
  const plotClick = async (page, frac, opts = {}) => {
    await page.locator("[data-testid=wx-plot]").scrollIntoViewIfNeeded();
    const box = await page.locator("[data-testid=wx-plot]").boundingBox();
    if (opts.shift) await page.keyboard.down("Shift");
    await page.mouse.click(box.x + box.width * frac, box.y + 10);
    if (opts.shift) await page.keyboard.up("Shift");
  };

  // ---------------------------------------------------------------- Git helpers
  const openGit = async (page) => {
    if (!(await page.locator("[data-testid=git-panel]").count())) await page.click("[data-testid=ws-git-toggle]");
    await page.waitForSelector("[data-testid=git-panel]:not([data-state=loading])", { timeout: 20000 });
    return page.getAttribute("[data-testid=git-panel]", "data-state");
  };
  const idleGit = (page, timeout = 30000) => page.waitForFunction(() => !document.querySelector("[data-testid=git-busy]"), null, { timeout });
  const gitMsg = async (page) => ((await page.locator("[data-testid=git-msg]").count()) ? (await page.textContent("[data-testid=git-msg]")).trim() : "");
  const waitBranch = async (page, name) => {
    try {
      await page.waitForFunction((n) => document.querySelector("[data-testid=git-branch]")?.textContent === n, name, { timeout: 20000 });
    } catch {
      throw new Error(`branch is ${await page.textContent("[data-testid=git-branch]").catch(() => "?")}, message: ${await gitMsg(page)}`);
    }
  };
  const linkOf = async (id) => (await sql("select * from public.chip_lab_repo_links where design_id = $1", [id]))[0];
  const headOf = (repoId, branch = "main") => gh.state.repos.get(repoId).refs.get(branch);
  const fnUrl = `${mock.url}/functions/v1/chip-lab-git`;
  /** The page's own session token, as its requests to Semitree carry it (the site keeps the session in cookies). */
  const watchToken = (page) => {
    const box = { token: null };
    page.on("request", (r) => {
      const h = r.headers().authorization;
      if (h && h.startsWith("Bearer ey") && r.url().startsWith(mock.url)) box.token = h.slice(7);
    });
    return box;
  };
  const callFn = async (token, body) => {
    const r = await fetch(fnUrl, { method: "POST", headers: { authorization: `Bearer ${token}`, origin: BASE, "content-type": "application/json", apikey: ANON_KEY }, body: JSON.stringify(body) });
    return { status: r.status, body: await r.json().catch(() => null) };
  };
  const ALU = "module alu (\n    input  [3:0] a, b,\n    output [3:0] y\n);\n    assign y = a + b;\nendmodule\n";
  const ALU_TB =
    "module alu_tb;\n    reg  [3:0] a, b;\n    wire [3:0] y;\n    alu dut (.a(a), .b(b), .y(y));\n    initial begin\n        a = 4'd3; b = 4'd4; #1;\n        if (y == 4'd7) $display(\"PASS: 3+4=7\");\n        else $display(\"FAIL: got %0d\", y);\n        $finish;\n    end\nendmodule\n";

  // A private and a public repository in Asha's account, one the app can see but Asha wasn't granted, and someone
  // else's private repository in another installation.
  gh.addUser("asha-dev", 1001);
  gh.addUser("ravi-dev", 2002);
  gh.addRepo(
    "asha-dev/alu-core",
    {
      "README.md": "# ALU core\n",
      "src/alu.sv": ALU,
      "tb/alu_tb.sv": ALU_TB,
      "docs/spec.md": "# Spec\n\n4-bit adder.\n",
      "scripts/build.py": "import os\nos.system('echo never run')\n",
      "src/vendor_link.sv": { symlink: "../../etc/passwd" },
      "docs/diagram.txt": { binary: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 1]) },
    },
    { private: true, id: 501 },
  );
  gh.addRepo("asha-dev/counter-public", { "counter.v": "module counter; endmodule\n" }, { id: 502 });
  gh.addRepo("asha-dev/not-granted", { "x.v": "module x; endmodule\n" }, { id: 503, private: true });
  const bigFiles = { "README.md": "# Big SoC\n" };
  for (let i = 0; i < 90; i++) bigFiles[`rtl/block_${String(i).padStart(3, "0")}.v`] = `module block_${i}; endmodule\n`;
  for (let i = 0; i < 60; i++) bigFiles[`docs/note_${i}.md`] = `# Note ${i}\n`;
  gh.addRepo("asha-dev/big-soc", bigFiles, { id: 504 });
  gh.addRepo("someone/secret", { "s.v": "module s; endmodule\n" }, { id: 600, private: true });
  gh.addInstallation(77, "asha-dev", [501, 502, 503, 504]);
  gh.addInstallation(88, "someone", [600]);
  gh.grant("asha-dev", 77, [501, 502, 504]);
  gh.state.authorizeAs = "asha-dev";
  gh.state.truncateAt = 120;

  // Every response the browser gets from Semitree's functions, to check no GitHub token ever reaches the page.
  const seenBodies = [];
  const collect = (p) =>
    p.on("response", async (r) => {
      if (r.url().startsWith(`${mock.url}/functions/`)) seenBodies.push(`${r.url()} ${await r.text().catch(() => "")}`);
    });

  console.log(`Chip Lab Git e2e against ${BASE} (GitHub stand-in at ${GH})`);
  const email = "asha.git@example.test";
  const ctx = await newContext();
  const page = await ctx.newPage();
  collect(page);
  let id;
  let runCount = 0;

  await run("Source control asks to connect GitHub, and explains what access it asks for", async () => {
    await signIn(page, email, "asha_git");
    id = await createDesign(page, "ALU from GitHub");
    const state = await openGit(page);
    assert(state === "disconnected", state);
    const text = await page.textContent("[data-testid=git-connect]");
    assert(/only the contents of repositories you choose/.test(text) && /never stores a GitHub password or token/.test(text), text);
    await shot(page, "git-01-connect");
    return "Connect GitHub offered";
  });

  await run("connecting goes through GitHub's sign-in; only ids are stored and the GitHub user token is revoked", async () => {
    await Promise.all([page.waitForURL(/#git=connected/, { timeout: 20000 }), page.click("[data-testid=git-connect-btn]")]);
    await ready(page);
    const state = await openGit(page);
    assert(state === "connected", state);
    assert((await gitMsg(page)).includes("GitHub is connected"), await gitMsg(page));
    assert(!page.url().includes("#git="), "the result stays in the address: " + page.url());
    await page.waitForSelector("[data-testid=git-repo]");
    const repos = await page.$$eval("[data-testid=git-repo]", (els) => els.map((e) => e.getAttribute("data-repo")));
    assert(repos.sort().join() === "asha-dev/alu-core,asha-dev/big-soc,asha-dev/counter-public", repos.join());
    const inst = (await sql("select repo_ids, status from public.chip_lab_github_installations"))[0];
    assert(inst.status === "active" && inst.repo_ids.map(Number).sort().join() === "501,502,504", JSON.stringify(inst));
    assert(gh.state.userTokens.size === 0, "the GitHub user token was not revoked");
    await shot(page, "git-02-repos");
    return `repositories offered: ${repos.join(", ")} (not-granted and someone/secret hidden)`;
  });

  await run("import a private repository with a folder mapping; links, binaries and scripts are skipped, never run", async () => {
    await page.check('[data-testid=git-repo][data-repo="asha-dev/alu-core"]');
    await page.fill("[data-testid=git-map-repo] >> nth=0", "src/");
    await page.fill("[data-testid=git-map-chip] >> nth=0", "rtl/");
    await page.click("[data-testid=git-map-add]");
    await page.fill("[data-testid=git-map-repo] >> nth=1", "tb/");
    await page.fill("[data-testid=git-map-chip] >> nth=1", "tb/");
    await page.click("[data-testid=git-map-add]");
    await page.fill("[data-testid=git-map-repo] >> nth=2", "docs/");
    await page.fill("[data-testid=git-map-chip] >> nth=2", "specs/");
    await page.click("[data-testid=git-link-btn]");
    await page.waitForSelector("[data-testid=git-panel][data-state=linked]", { timeout: 20000 });
    await idleGit(page);
    await page.waitForSelector("[data-testid=ws-save-status][data-kind=saved]", { timeout: 15000 });
    const msg = await gitMsg(page);
    assert(/In step with/.test(msg) && /vendor_link\.sv \(symbolic link/.test(msg) && /diagram\.txt \(not a text file\)/.test(msg), msg);
    const files = (await designRow(id)).files;
    assert(files["rtl/alu.sv"] === ALU && files["tb/alu_tb.sv"] === ALU_TB && files["specs/spec.md"], Object.keys(files).join());
    assert(!Object.keys(files).some((p) => /build\.py|vendor_link|diagram/.test(p)), Object.keys(files).join());
    const l = await linkOf(id);
    assert(l.private && l.branch === "main" && l.base_commit === headOf(501) && Object.keys(l.base_blobs).length === 3, JSON.stringify(l));
    const branch = await page.textContent("[data-testid=ws-git-branch]");
    assert(branch.trim() === "main", branch);
    await shot(page, "git-03-imported");
    return `imported ${Object.keys(files).length} files at ${l.base_commit.slice(0, 7)}`;
  });

  await run("a testbench run records the commit it ran; a run with unsaved edits is marked as having uncommitted changes", async () => {
    const s = await tbRun(page, "tb/alu_tb.sv");
    runCount++;
    assert(s.outcome === "completed" && s.verdict === "PASS", JSON.stringify(s));
    let r = await lastRun(id, runCount);
    assert(r.git_repo === "asha-dev/alu-core" && r.git_branch === "main" && r.git_commit === headOf(501) && r.git_dirty === false, JSON.stringify({ repo: r.git_repo, c: r.git_commit, d: r.git_dirty }));
    await page.click("[data-testid=output-tab-history]");
    await page.waitForSelector("[data-testid=ws-history-git]");
    const label = await page.textContent("[data-testid=ws-history-git] >> nth=0");
    assert(label.includes(`main @ ${headOf(501).slice(0, 7)}`), label);
    await openFile(page, "rtl/alu.sv");
    await setText(page, ALU.replace("a + b", "a + b + 0"));
    await compile(page);
    runCount++;
    r = await lastRun(id, runCount);
    assert(r.git_commit === headOf(501) && r.git_dirty === true, JSON.stringify({ c: r.git_commit, d: r.git_dirty }));
    return `runs tied to ${r.git_commit.slice(0, 7)}; the edited run says "uncommitted changes"`;
  });

  let firstCommit;
  await run("changes list with a line diff, then commit and push (saved first, attributed to the student's GitHub account)", async () => {
    await page.click("[data-testid=git-tab-changes]");
    await page.waitForSelector('[data-testid=git-change][data-path="rtl/alu.sv"][data-kind=modified]', { timeout: 15000 });
    await page.click('[data-testid=git-change][data-path="rtl/alu.sv"]');
    await page.waitForSelector("[data-testid=git-diff] [data-kind=add]");
    const adds = await page.$$eval("[data-testid=git-diff] [data-kind=add]", (els) => els.map((e) => e.textContent));
    const dels = await page.$$eval("[data-testid=git-diff] [data-kind=del]", (els) => els.map((e) => e.textContent));
    assert(adds.length === 1 && adds[0].includes("a + b + 0") && dels.length === 1 && dels[0].includes("a + b;"), JSON.stringify({ adds, dels }));
    const untracked = await page.textContent("[data-testid=git-untracked]");
    assert(/alu_from_github\.v/.test(untracked), untracked);
    await shot(page, "git-04-diff");
    await page.fill("[data-testid=git-message]", "Make the adder explicit");
    await page.click("[data-testid=git-commit]");
    await idleGit(page);
    const msg = await gitMsg(page);
    assert(/Committed [0-9a-f]{7} and pushed 1 file to main/.test(msg), msg);
    assert(gh.fileAt(501, "main", "src/alu.sv").includes("a + b + 0"), "not pushed");
    firstCommit = headOf(501);
    const c = gh.state.objects.get(firstCommit);
    assert(c.message === "Make the adder explicit" && c.author.name === "asha-dev" && /1001\+asha-dev@users\.noreply\.github\.com/.test(c.author.email), JSON.stringify(c.author));
    assert((await linkOf(id)).base_commit === firstCommit, "base not moved");
    assert((await page.getAttribute("[data-testid=ws-save-status]", "data-kind")) === "saved", "the design wasn't saved first");
    await page.waitForSelector("[data-testid=git-clean]");
    return `pushed ${firstCommit.slice(0, 7)}`;
  });

  await run("pull brings in a teammate's commit; the design is saved and the sync point moves", async () => {
    gh.pushAs(501, "main", { "tb/alu_tb.sv": ALU_TB.replace("a = 4'd3; b = 4'd4;", "a = 4'd2; b = 4'd5;") }, "Teammate: new vector");
    await page.click("[data-testid=git-check]");
    await page.waitForSelector("[data-testid=git-sync][data-state=remote-ahead]");
    const sync = await page.textContent("[data-testid=git-sync]");
    assert(/1 new commit on GitHub/.test(sync), sync);
    await page.click("[data-testid=git-pull]");
    await idleGit(page);
    await page.waitForSelector("[data-testid=git-sync][data-state=up-to-date]", { timeout: 15000 });
    const files = (await designRow(id)).files;
    assert(files["tb/alu_tb.sv"].includes("a = 4'd2; b = 4'd5;"), "pull not saved");
    assert((await linkOf(id)).base_commit === headOf(501), "sync point not moved");
    return (await gitMsg(page)).slice(0, 80);
  });

  await run("commit is refused when the branch moved on GitHub; nothing is overwritten on either side", async () => {
    gh.pushAs(501, "main", { "README.md": "# ALU core\n\nBy the team.\n" }, "Teammate: readme");
    const remoteBefore = headOf(501);
    await openFile(page, "specs/spec.md");
    await setText(page, "# Spec\n\n4-bit adder, wraps at 16.\n");
    await page.click("[data-testid=git-tab-changes]");
    await page.waitForSelector('[data-testid=git-change][data-path="specs/spec.md"]', { timeout: 15000 });
    await page.fill("[data-testid=git-message]", "Spec: wrap-around");
    await page.click("[data-testid=git-commit]");
    await idleGit(page);
    const msg = await gitMsg(page);
    assert(/new commits on GitHub\. Pull first/.test(msg) && (await page.locator("[data-testid=git-msg-pull]").count()) === 1, msg);
    assert(headOf(501) === remoteBefore, "GitHub changed");
    assert((await designRow(id)).files["specs/spec.md"].includes("wraps at 16"), "local change lost");
    await page.click("[data-testid=git-msg-pull]");
    await idleGit(page);
    await page.waitForSelector('[data-testid=git-change][data-path="specs/spec.md"]', { timeout: 15000 });
    await page.fill("[data-testid=git-message]", "Spec: wrap-around");
    await page.click("[data-testid=git-commit]");
    await idleGit(page);
    assert(/Committed/.test(await gitMsg(page)), await gitMsg(page));
    assert(gh.fileAt(501, "main", "docs/spec.md").includes("wraps at 16") && gh.fileAt(501, "main", "README.md").includes("By the team"), "push lost something");
    return "refused, pulled, pushed";
  });

  await run("merge conflict: both sides changed the same line; markers can't be accepted; the resolution is saved and pushed", async () => {
    gh.pushAs(501, "main", { "src/alu.sv": ALU.replace("a + b", "b + a") }, "Teammate: swap operands");
    await openFile(page, "rtl/alu.sv");
    const mine = (await editorText(page)).replace("a + b + 0", "a + b + 4'd0");
    await setText(page, mine);
    await page.click("[data-testid=git-pull]");
    await page.waitForSelector('[data-testid=git-conflict][data-path="rtl/alu.sv"]', { timeout: 20000 });
    assert((await page.isDisabled("[data-testid=git-finish-pull]")), "finish allowed before resolving");
    assert((await editorText(page)).includes("4'd0"), "the editor changed before resolving");
    await page.click("[data-testid=git-edit-merge]");
    const merged = await page.inputValue("[data-testid=git-merge-text]");
    assert(merged.includes("<<<<<<< this design") && merged.includes("b + a") && merged.includes("4'd0"), merged);
    assert(await page.isDisabled("[data-testid=git-merge-accept]"), "markers accepted");
    await shot(page, "git-05-conflict");
    const resolved = merged.replace(/<<<<<<< this design\n[\s\S]*?=======\n([\s\S]*?)>>>>>>> [^\n]*\n/, "    assign y = b + a + 4'd0;\n");
    await page.fill("[data-testid=git-merge-text]", resolved);
    await page.click("[data-testid=git-merge-accept]");
    await page.click("[data-testid=git-finish-pull]");
    await idleGit(page);
    await page.waitForSelector("[data-testid=git-conflicts]", { state: "detached" });
    const saved = (await designRow(id)).files["rtl/alu.sv"];
    assert(saved.includes("assign y = b + a + 4'd0;") && !saved.includes("<<<<"), saved);
    await page.waitForSelector('[data-testid=git-change][data-path="rtl/alu.sv"]', { timeout: 15000 });
    await page.fill("[data-testid=git-message]", "Merge: keep both edits");
    await page.click("[data-testid=git-commit]");
    await idleGit(page);
    assert(gh.fileAt(501, "main", "src/alu.sv").includes("b + a + 4'd0"), gh.fileAt(501, "main", "src/alu.sv"));
    return "conflict resolved by hand and pushed";
  });

  await run("branches: create from the current commit, switch, commit there; main is untouched; switch back", async () => {
    await page.click("[data-testid=git-tab-branches]");
    await page.waitForSelector('[data-testid=git-branch-row][data-branch="main"]');
    await page.fill("[data-testid=git-new-branch]", "feature/subtract");
    await page.click("[data-testid=git-create-branch]");
    await idleGit(page);
    await waitBranch(page, "feature/subtract");
    assert((await linkOf(id)).branch === "feature/subtract", "link not switched");
    await openFile(page, "rtl/alu.sv");
    await setText(page, (await editorText(page)).replace("b + a + 4'd0", "a - b"));
    await page.click("[data-testid=git-tab-changes]");
    await page.waitForSelector('[data-testid=git-change][data-path="rtl/alu.sv"]', { timeout: 15000 });
    await page.fill("[data-testid=git-message]", "Try subtraction");
    await page.click("[data-testid=git-commit]");
    await idleGit(page);
    assert(gh.fileAt(501, "feature/subtract", "src/alu.sv").includes("a - b") && gh.fileAt(501, "main", "src/alu.sv").includes("b + a"), "branches mixed up");
    await page.click("[data-testid=git-tab-branches]");
    await page.click('[data-testid=git-branch-row][data-branch="main"] [data-testid=git-switch]');
    await idleGit(page);
    await waitBranch(page, "main");
    await page.waitForSelector("[data-testid=ws-save-status][data-kind=saved]");
    const f = (await designRow(id)).files["rtl/alu.sv"];
    assert(f.includes("b + a + 4'd0") && !f.includes("a - b"), f);
    await shot(page, "git-06-branches");
    return "feature/subtract has the change, main does not";
  });

  await run("history and commit details: message, author, changed files mapped to project paths, diff", async () => {
    await page.click("[data-testid=git-tab-history]");
    await page.waitForSelector("[data-testid=git-commit-row]");
    const rows = await page.$$eval("[data-testid=git-commit-row]", (els) => els.map((e) => e.textContent));
    assert(rows[0].includes("Merge: keep both edits") && rows.some((r) => r.includes("Teammate: swap operands")), rows.slice(0, 3).join(" | "));
    await page.click("[data-testid=git-commit-row] >> nth=0");
    await page.waitForSelector("[data-testid=git-commit-detail] [data-testid=git-commit-file]");
    const file = await page.textContent("[data-testid=git-commit-file] summary");
    assert(file.includes("src/alu.sv → rtl/alu.sv"), file);
    await page.click("[data-testid=git-commit-file] summary");
    await shot(page, "git-07-history");
    return `${rows.length} commits listed`;
  });

  await run("unauthorized access: another student can't use or even see this design's repository", async () => {
    const other = await newContext();
    const p2 = await other.newPage();
    collect(p2);
    const seenToken = watchToken(p2);
    await signIn(p2, "ravi.git@example.test", "ravi_git");
    const tok = seenToken.token;
    assert(tok, "no session token seen");
    const r1 = await callFn(tok, { action: "fetch", designId: id });
    const r2 = await callFn(tok, { action: "commit", designId: id, message: "evil", expectedHead: headOf(501), changes: [{ path: "rtl/alu.sv", text: "module alu; endmodule\n" }] });
    const r3 = await callFn(tok, { action: "repos", designId: id });
    const r4 = await callFn("not-a-session", { action: "status" });
    const uid = (await sql("select id from auth.users where email = $1", ["ravi.git@example.test"]))[0].id;
    const c = await mock.pool.connect();
    let seen;
    try {
      await c.query("begin");
      await c.query("set local role authenticated");
      await c.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: uid, role: "authenticated" })]);
      // Ravi's own refused calls are in his own audit log (without the design); nothing of Asha's is visible.
      seen = (await c.query("select (select count(*) from public.chip_lab_repo_links) + (select count(*) from public.chip_lab_github_installations) + (select count(*) from public.chip_lab_git_audit where design_id is not null or user_id <> $1) n", [uid])).rows[0].n;
      await c.query("rollback");
    } finally {
      c.release();
    }
    await other.close();
    assert(r1.status === 404 && r2.status === 404 && r3.body.error === "not_connected" && r4.status === 401 && Number(seen) === 0, JSON.stringify({ r1, r2, r3, r4: r4.status, seen }));
    assert(gh.fileAt(501, "main", "src/alu.sv").includes("b + a"), "the other student changed GitHub");
    return "fetch 404, commit 404, repos not_connected, no session 401, 0 rows visible";
  });

  await run("expired GitHub tokens don't matter (a fresh one per request); a suspended installation stops access and says so", async () => {
    gh.expireTokens();
    await page.click("[data-testid=git-check]");
    await page.waitForSelector("[data-testid=git-sync]");
    gh.state.installations.get(77).suspended = true;
    await page.click("[data-testid=git-pull]");
    await idleGit(page);
    const msg = await gitMsg(page);
    assert(/GitHub no longer allows access/.test(msg), msg);
    await page.waitForSelector("[data-testid=git-panel][data-state=revoked]", { timeout: 15000 });
    await page.waitForFunction(() => /access withdrawn/.test(document.querySelector("[data-testid=ws-git-branch]")?.textContent ?? ""));
    const l = await linkOf(id);
    assert(l.status === "revoked", l.status);
    assert((await designRow(id)).files["rtl/alu.sv"].includes("b + a"), "design changed");
    await shot(page, "git-08-revoked");
    return "suspended → link revoked, design untouched";
  });

  await run("reconnecting after the installation is restored brings the link back", async () => {
    gh.state.installations.get(77).suspended = false;
    await Promise.all([page.waitForURL(/#git=connected/, { timeout: 20000 }), page.click("[data-testid=git-reconnect]")]);
    await ready(page);
    const state = await openGit(page);
    assert(state === "linked", state);
    assert((await linkOf(id)).status === "active", "still revoked");
    return "link active again";
  });

  await run("GitHub webhooks: an unsigned call is refused; removing the repository from the app revokes the link", async () => {
    const crypto = require("node:crypto");
    const send = async (event, payload, secret = WEBHOOK_SECRET) => {
      const raw = JSON.stringify(payload);
      const sig = "sha256=" + crypto.createHmac("sha256", secret).update(raw).digest("hex");
      const r = await fetch(`${fnUrl}/webhook`, { method: "POST", headers: { "x-github-event": event, "x-hub-signature-256": sig, "content-type": "application/json" }, body: raw });
      return r.status;
    };
    const bad = await send("installation", { action: "deleted", installation: { id: 77 } }, "wrong-secret");
    assert(bad === 401 && (await linkOf(id)).status === "active", `bad signature: ${bad}`);
    const ok = await send("installation_repositories", { action: "removed", installation: { id: 77 }, repositories_removed: [{ id: 501 }] });
    assert(ok === 202 && (await linkOf(id)).status === "revoked", `removed: ${ok}`);
    // Restore for the next checks (as if the student added it back on GitHub and reconnected).
    await sql("update public.chip_lab_github_installations set repo_ids = '{501,502,504}'");
    await sql("update public.chip_lab_repo_links set status = 'active'");
    return "401 for a forged webhook, link revoked by a signed one";
  });

  await run("large repository: a tree too big for one answer is read folder by folder; the 64-file limit is enforced without changing anything", async () => {
    const id2 = await createDesign(page, "Big SoC");
    await openGit(page);
    await page.waitForSelector("[data-testid=git-repo]");
    await page.check('[data-testid=git-repo][data-repo="asha-dev/big-soc"]');
    await page.click("[data-testid=git-link-btn]");
    await idleGit(page);
    let msg = await gitMsg(page);
    assert(/too large to read in one go/.test(msg), msg);
    await page.click("[data-testid=git-tab-repository]");
    await page.fill("[data-testid=git-map-repo] >> nth=0", "rtl/");
    await page.fill("[data-testid=git-map-chip] >> nth=0", "rtl/");
    await page.click("[data-testid=git-save-mapping]");
    await idleGit(page);
    await page.click("[data-testid=git-pull]");
    await idleGit(page);
    msg = await gitMsg(page);
    assert(/a design holds at most 64 files/.test(msg) || /project file limit/.test(msg), msg);
    const files = (await designRow(id2)).files;
    assert(Object.keys(files).length <= 64, String(Object.keys(files).length));
    await openDesign(page, id);
    return `${msg.slice(0, 120)}…`;
  });

  await run("unlink the repository (files kept), then disconnect GitHub (Semitree forgets the account)", async () => {
    await openGit(page);
    await page.click("[data-testid=git-tab-repository]");
    await page.click("[data-testid=git-unlink]");
    await page.click("[data-testid=git-confirm-confirm]");
    await page.waitForSelector("[data-testid=git-panel][data-state=connected]", { timeout: 15000 });
    assert(!(await linkOf(id)) && (await designRow(id)).files["rtl/alu.sv"], "unlink failed or files lost");
    await page.click("[data-testid=git-disconnect]");
    await page.click("[data-testid=git-confirm-confirm]");
    await page.waitForSelector("[data-testid=git-panel][data-state=disconnected]", { timeout: 15000 });
    const left = (await sql("select (select count(*) from public.chip_lab_github_accounts) + (select count(*) from public.chip_lab_github_installations) n"))[0].n;
    assert(Number(left) === 0, `rows left: ${left}`);
    const audit = (await sql("select action from public.chip_lab_git_audit order by id")).map((r) => r.action);
    assert(["connect", "link", "fetch", "synced", "commit", "create-branch", "switch-branch", "unlink", "disconnect-github"].every((a) => audit.includes(a)), audit.join());
    return `audit log: ${[...new Set(audit)].join(", ")}`;
  });

  await run("no GitHub token ever reached the browser, the page, its storage or the database", async () => {
    const tokens = gh.state.issued;
    assert(tokens.length > 10, `only ${tokens.length} tokens issued`);
    const pageText = (await page.content()) + JSON.stringify(await page.evaluate(() => ({ ...localStorage, ...sessionStorage })));
    const db = JSON.stringify(await sql("select (select json_agg(t) from public.chip_lab_git_audit t) a, (select json_agg(t) from public.chip_lab_repo_links t) l, (select json_agg(t) from public.chip_lab_runs t) r"));
    const leaks = tokens.filter((t) => seenBodies.some((b) => b.includes(t)) || pageText.includes(t) || db.includes(t));
    assert(leaks.length === 0, `${leaks.length} token(s) leaked`);
    assert(!seenBodies.some((b) => /gh[su]_[0-9a-f]{20}/.test(b)), "token-shaped text in a response");
    return `${tokens.length} tokens issued by GitHub, ${seenBodies.length} responses checked, none leaked`;
  });

  await run("no page errors", async () => {
    assert(!errors.length, errors.slice(0, 5).join("\n"));
  });

  await browser.close();
  server.close();
  ghServer.close();
  fs.unlinkSync(bundle);
  await mock.stop();
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  if (process.env.RESULTS_JSON) fs.writeFileSync(process.env.RESULTS_JSON, JSON.stringify(results, null, 2));
  process.exit(failed.length ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
