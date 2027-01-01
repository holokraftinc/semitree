/* eslint-disable */
/**
 * Chip Lab final acceptance test (Phase 6): the whole workflow, end to end, for one student, then a second student
 * trying to reach it, then sign-out. Every step is checked against the database as well as the page.
 *
 *   npm run build:accounts-e2e && npm run e2e:chip-lab-acceptance      (ONLY=<regex>, SHOTS_DIR=<dir>, RESULTS_JSON=<file>)
 *
 * Runs against the static site, mock-supabase.cjs (the real migrations, RLS policies and functions on a throwaway
 * PostgreSQL, a fake Google consent screen) with the REAL chip-lab-git handler, and mock-github.cjs standing in for
 * GitHub. The 14 steps of the Phase 6 brief:
 *   1 Google sign-in  2 create a project  3 design  4 testbench  5 compile  6 simulate  7 assertions  8 waveform
 *   9 coverage  10 connect a repository  11 commit  12 specification  13 verification history  14 export
 * plus session restore, private access between two students, sign-out, accessibility (axe) and phone layout.
 * What this can't show (real Google, real GitHub, the hosted database, real phones) is listed in
 * docs/CHIP_LAB_ACCEPTANCE.md.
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

  const waitFor = async (fn, what, tries = 80) => {
    for (let i = 0; i < tries; i++) {
      const v = await fn();
      if (v) return v;
      await new Promise((r) => setTimeout(r, 250));
    }
    throw new Error(`timed out waiting for ${what}`);
  };
  const openProject = async (page, pid, t = "") => {
    const target = `${BASE}/chip-lab/project/?id=${pid}${t ? `#${t}` : ""}`;
    const samePage = page.url().split("#")[0] === target.split("#")[0];
    await page.goto(target, { waitUntil: "domcontentloaded" });
    if (samePage) await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForSelector("[data-testid=project-workspace]", { timeout: 20000 });
    if (t) await page.waitForSelector(`[data-testid=project-section-${t}]`);
  };
  const tab = async (page, t) => {
    await page.click(`[data-testid=project-tab-${t}]`);
    await page.waitForSelector(`[data-testid=project-section-${t}]`);
  };
  const download = async (page, selector) => {
    const [d] = await Promise.all([page.waitForEvent("download", { timeout: 15000 }).catch(() => Promise.reject(new Error(`no download from ${selector}`))), page.click(selector)]);
    return { name: d.suggestedFilename(), bytes: fs.readFileSync(await d.path()) };
  };
  const rest = async (token, p, init = {}) => {
    const r = await fetch(`${mock.url}${p}`, { ...init, headers: { apikey: ANON_KEY, authorization: `Bearer ${token}`, "content-type": "application/json", ...(init.headers ?? {}) } });
    return { status: r.status, text: await r.text() };
  };
  const AXE = fs.readFileSync(require.resolve("axe-core/axe.min.js"), "utf8");
  /** Serious and critical accessibility problems on the page (axe-core, WCAG 2.1 A and AA rules). */
  const axe = async (page) => {
    await page.addScriptTag({ content: AXE });
    return page.evaluate(async () => {
      const r = await window.axe.run(document, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] } });
      // The code editor's scroller is flagged as a scroll area with nothing focusable, but its text area (contenteditable)
      // takes keyboard focus; axe doesn't count contenteditable. Only that one known false finding is dropped.
      const editorScroller = (v) => v.id === "scrollable-region-focusable" && v.nodes.every((n) => /cm-scroller/.test(n.html));
      return r.violations.filter((v) => (v.impact === "serious" || v.impact === "critical") && !editorScroller(v)).map((v) => `${v.id} (${v.impact}): ${v.nodes.length}× e.g. ${v.nodes[0].target.join(" ")} ${v.nodes.map((n) => n.html.slice(0, 140)).join(" ~ ")}`);
    });
  };
  const axeFindings = {};

  const COUNTER =
    "module counter #(parameter int N = 4) (\n    input  logic clk, rst, en,\n    output logic [N-1:0] q\n);\n    always_ff @(posedge clk) begin\n        if (rst) q <= '0;\n        else if (en) q <= q + 1'b1;\n    end\nendmodule\n";
  const TB =
    "`timescale 1ns/1ps\nmodule counter_tb;\n    logic clk = 0, rst = 1, en = 0;\n    logic [3:0] q;\n    counter dut (.clk, .rst, .en, .q);\n    always #5 clk = ~clk;\n    initial begin\n        $dumpfile(\"wave.vcd\"); $dumpvars(0, counter_tb);\n        @(negedge clk) rst = 0;\n        a_reset: assert (q == 0) else $error(\"q after reset was %0d\", q);\n        en = 1;\n        repeat (5) @(negedge clk);\n        a_five: assert (q == 5) else $error(\"q was %0d\", q);\n        if (q == 5) $display(\"PASS: counts to five\"); else $display(\"FAIL: q=%0d\", q);\n        en = 0;\n        repeat (2) @(negedge clk);\n        if (q == 5) $display(\"PASS: holds when disabled\"); else $display(\"FAIL: hold q=%0d\", q);\n        $finish;\n    end\nendmodule\n";

  gh.addUser("gita-dev", 3003);
  gh.addUser("ravi-dev", 2002);
  gh.addRepo("gita-dev/counter-ip", { "README.md": "# Counter IP\n" }, { private: true, id: 701 });
  gh.addRepo("ravi-dev/private-core", { "core.v": "module core; endmodule\n" }, { private: true, id: 801 });
  gh.addInstallation(91, "gita-dev", [701]);
  gh.addInstallation(92, "ravi-dev", [801]);
  gh.grant("gita-dev", 91, [701]);
  gh.grant("ravi-dev", 92, [801]);
  gh.state.authorizeAs = "gita-dev";
  const seenBodies = [];
  const collect = (p) =>
    p.on("response", async (r) => {
      if (r.url().startsWith(`${mock.url}/functions/`)) seenBodies.push(`${r.url()} ${await r.text().catch(() => "")}`);
    });

  console.log(`Chip Lab acceptance e2e against ${BASE} (GitHub stand-in at ${GH})`);
  // Another student's existing design, made before the test starts: it must come through untouched.
  const ctxR = await newContext();
  const pr = await ctxR.newPage();
  await signIn(pr, "ravi.accept@example.test", "ravi_accept");
  const raviDesign = await createDesign(pr, "Ravi's ALU");
  const raviFilesBefore = JSON.stringify((await designRow(raviDesign)).files);
  const designsBefore = (await sql("select count(*)::int n from public.chip_lab_designs"))[0].n;

  // bypassCSP only so the accessibility checker (axe-core) can be injected; the CSP itself is tested by e2e:security.
  const ctx = await newContext({ bypassCSP: true });
  const page = await ctx.newPage();
  collect(page);
  const gita = watchToken(page);
  let id;
  let runCount = 0;
  let commit1;

  await run("1. sign in with Google; the session is restored after a reload and in a new tab", async () => {
    await go(page, "/chip-lab/");
    await page.waitForSelector("[data-testid=chip-lab-start]", { timeout: 20000 });
    await page.click("[data-testid=chip-lab-start]");
    await page.waitForSelector("[data-testid=google-sign-in]", { timeout: 20000 });
    await page.click("[data-testid=google-sign-in]");
    await page.waitForURL(/\/account\/onboarding\//, { timeout: 20000 });
    const u = (await sql("select u.id from auth.users u where email = 'google.learner@example.test'"))[0];
    assert(u, "no Google account made");
    await sql("update public.profiles set username = 'gita_learner', onboarding_completed = true where id = $1", [u.id]);
    await go(page, "/chip-lab/");
    await page.waitForSelector("[data-testid=new-design-form]", { timeout: 20000 });
    const decline = page.locator("[data-testid=location-decline]");
    if (await decline.isVisible().catch(() => false)) await decline.click({ timeout: 2000 }).catch(() => {}); // answerLocation may have been faster
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForSelector("[data-testid=new-design-form]", { timeout: 20000 });
    const p2 = await ctx.newPage();
    await go(p2, "/chip-lab/");
    await p2.waitForSelector("[data-testid=new-design-form]", { timeout: 20000 });
    await p2.close();
    axeFindings["Chip Lab home"] = await axe(page);
    await shot(page, "acc-01-home");
    return `Google account ${u.id.slice(0, 8)}…, session kept after reload and in a second tab`;
  });

  await run("2–4. create a project, write a SystemVerilog design and a self-checking testbench with assertions", async () => {
    id = await createDesign(page, "Counter IP");
    for (const p of await page.$$eval("[data-testid=explorer-file]", (els) => els.map((e) => e.getAttribute("data-path")))) {
      await page.click(`[data-testid=explorer-file][data-path="${p}"]`);
      await page.click("[data-testid=explorer-delete]");
      await page.click("[data-testid=ws-delete-dialog-confirm]");
    }
    await newFile(page, "rtl/counter.sv", COUNTER);
    await newFile(page, "tb/counter_tb.sv", TB);
    await page.waitForSelector("[data-testid=tb-row][data-path='tb/counter_tb.sv']");
    await save(page);
    const files = (await designRow(id)).files;
    assert(files["rtl/counter.sv"] === COUNTER && files["tb/counter_tb.sv"] === TB, Object.keys(files).join());
    axeFindings["Design workspace"] = await axe(page);
    return `project ${id.slice(0, 8)}…, files: ${Object.keys(files).sort().join(", ")}`;
  });

  await run("5. compile: clean, recorded against the saved revision", async () => {
    const cls = await compile(page);
    runCount++;
    assert(cls === "ok" || cls === "success" || cls === "clean", `compile class ${cls}`);
    const r = await lastRun(id, runCount);
    assert(r.kind === "compile" && r.status === "success" && r.design_revision === (await designRow(id)).revision, JSON.stringify({ k: r.kind, s: r.status, rev: r.design_revision }));
    return `compile ${cls}, revision ${r.design_revision}`;
  });

  await run("6–7. simulate the testbench: PASS with both self-checks, both immediate assertions counted as passed", async () => {
    const s = await tbRun(page, "tb/counter_tb.sv");
    runCount++;
    assert(s.outcome === "completed" && s.verdict === "PASS", JSON.stringify(s));
    const r = await lastRun(id, runCount);
    assert(r.testbench === "tb/counter_tb.sv" && r.verdict === "PASS", JSON.stringify({ tb: r.testbench, v: r.verdict }));
    const a = await waitFor(async () => {
      const rows = await sql("select label, kind, status, pass_count, fail_count from public.chip_lab_run_assertions where run_id = $1 order by label", [r.id]);
      return rows.length ? rows : null;
    }, "assertion rows");
    const named = a.filter((x) => /a_reset|a_five/.test(x.label));
    assert(named.length === 2 && named.every((x) => x.status === "passed" && x.kind === "immediate" && x.pass_count >= 1 && x.fail_count === 0), JSON.stringify(a));
    await shot(page, "acc-02-simulated");
    return `PASS; assertions ${a.map((x) => `${x.label} ${x.status} (${x.pass_count} pass, ${x.fail_count} fail)`).join(", ")}`;
  });

  await run("8. open the waveform of that run: real signals from the simulation", async () => {
    await openWaves(page);
    const names = await page.$$eval("[data-testid=wx-row]", (els) => els.map((e) => e.getAttribute("data-path") || e.textContent));
    assert(names.some((n) => /q/.test(n)) && names.some((n) => /clk/.test(n)), names.slice(0, 10).join());
    const r = await lastRun(id, runCount);
    assert(r.wave_path && r.wave_bytes > 0, "waveform not stored");
    await shot(page, "acc-03-waveform");
    return `${names.length} rows shown; stored ${r.wave_bytes} bytes (gzip)`;
  });

  await run("9. coverage: toggle and assertion coverage shown apart; what the engine can't measure says so; no combined number", async () => {
    await page.click("[data-testid=output-tab-coverage]");
    await page.waitForSelector("[data-testid=cov-root]");
    assert((await page.getAttribute("[data-testid=cov-category][data-category=code]", "data-measured")) === "true", "code coverage not measured");
    assert((await page.getAttribute("[data-testid=cov-category][data-category=functional]", "data-measured")) === "false", "functional shown as measured");
    const text = await page.innerText("[data-testid=cov-root]");
    assert(!/overall|total coverage/i.test(text), "a combined number is shown");
    const rows = await sql("select metric, category, covered, total from public.chip_lab_run_coverage where design_id = $1 order by metric", [id]);
    assert(rows.some((x) => x.metric === "toggle") && rows.some((x) => x.metric === "assertion"), JSON.stringify(rows));
    return rows.map((x) => `${x.category}/${x.metric} ${x.covered}/${x.total}`).join(", ");
  });

  await run("10. connect GitHub and link a private repository; nothing is overwritten and only ids are stored", async () => {
    await openGit(page);
    await Promise.all([page.waitForURL(/#git=connected/, { timeout: 20000 }), page.click("[data-testid=git-connect-btn]")]);
    await ready(page);
    assert((await openGit(page)) === "connected", "not connected");
    await page.waitForSelector('[data-testid=git-repo][data-repo="gita-dev/counter-ip"]');
    const repos = await page.$$eval("[data-testid=git-repo]", (els) => els.map((e) => e.getAttribute("data-repo")));
    assert(repos.join() === "gita-dev/counter-ip", `offered ${repos.join()}`);
    await page.check('[data-testid=git-repo][data-repo="gita-dev/counter-ip"]');
    await page.fill("[data-testid=git-map-repo] >> nth=0", "rtl/");
    await page.fill("[data-testid=git-map-chip] >> nth=0", "rtl/");
    await page.click("[data-testid=git-map-add]");
    await page.fill("[data-testid=git-map-repo] >> nth=1", "tb/");
    await page.fill("[data-testid=git-map-chip] >> nth=1", "tb/");
    await page.click("[data-testid=git-link-btn]");
    await page.waitForSelector("[data-testid=git-panel][data-state=linked]", { timeout: 20000 });
    await idleGit(page);
    const files = (await designRow(id)).files;
    assert(files["rtl/counter.sv"] === COUNTER && files["tb/counter_tb.sv"] === TB, "linking changed the design's files");
    const cols = (await sql("select column_name from information_schema.columns where table_schema = 'public' and table_name in ('chip_lab_repo_links','chip_lab_github_installations') and column_name ~* 'token|secret|password'")).map((c) => c.column_name);
    assert(!cols.length, `credential columns: ${cols.join()}`);
    assert(gh.state.userTokens.size === 0, "GitHub user token not revoked");
    return "linked gita-dev/counter-ip (rtl/, tb/); files unchanged; no credential columns; user token revoked";
  });

  await run("11. commit and push the design; later runs record that commit", async () => {
    await page.click("[data-testid=git-tab-changes]");
    await page.waitForSelector('[data-testid=git-change][data-path="rtl/counter.sv"]', { timeout: 15000 });
    await page.fill("[data-testid=git-message]", "Add counter and testbench");
    await page.click("[data-testid=git-commit]");
    await idleGit(page);
    const msg = await gitMsg(page);
    assert(/Committed [0-9a-f]{7} and pushed 2 files to main/.test(msg), msg);
    assert(gh.fileAt(701, "main", "rtl/counter.sv") === COUNTER && gh.fileAt(701, "main", "tb/counter_tb.sv") === TB, "not on GitHub");
    commit1 = gh.state.repos.get(701).refs.get("main");
    assert((await linkOf(id)).base_commit === commit1, "link base not moved");
    const s = await tbRun(page, "tb/counter_tb.sv");
    runCount++;
    assert(s.verdict === "PASS", JSON.stringify(s));
    const r = await lastRun(id, runCount);
    assert(r.git_commit === commit1 && r.git_dirty === false && r.git_repo === "gita-dev/counter-ip", JSON.stringify({ c: r.git_commit, d: r.git_dirty }));
    await shot(page, "acc-04-committed");
    return `commit ${commit1.slice(0, 7)} pushed; the next run is tied to it`;
  });

  let specId;
  await run("12. write a specification and upload one; link it to the design file and the testbench", async () => {
    await openProject(page, id, "specs");
    await page.click("[data-testid=spec-new-open]");
    await page.fill("[data-testid=spec-new-title]", "Counter behaviour");
    await page.fill("[data-testid=spec-new-body]", "# Counter\nCounts up by one on each rising clock edge while en is high.\nHolds its value while en is low.\nReset clears it to 0.");
    await page.click("[data-testid=spec-new-create]");
    specId = await waitFor(async () => (await sql("select id from public.chip_lab_specs where design_id = $1 and title = 'Counter behaviour'", [id]))[0]?.id, "spec row");
    await page.click("[data-testid=spec-new-open]");
    await page.fill("[data-testid=spec-new-title]", "Interface");
    await page.check("[data-testid=spec-new-mode-upload]");
    await page.setInputFiles("[data-testid=spec-new-file]", { name: "interface.md", mimeType: "text/markdown", buffer: Buffer.from("# Interface\n\n| Port | Dir |\n|---|---|\n| clk | in |\n| q | out |\n") });
    await page.click("[data-testid=spec-new-create]");
    const up = await waitFor(async () => (await sql("select v.body, v.file_path from public.chip_lab_spec_versions v join public.chip_lab_specs s on s.id = v.spec_id where s.design_id = $1 and s.title = 'Interface'", [id]))[0], "uploaded spec");
    assert(up.body.includes("| clk | in |") && up.file_path, JSON.stringify(up).slice(0, 200));
    await openProject(page, id, "specs");
    await page.click(`[data-testid=spec-list-item][data-spec-id="${specId}"]`);
    await page.waitForSelector(`[data-testid=spec-detail][data-spec-id="${specId}"]`);
    await page.click(`[data-testid=spec-link-design-file][data-path="rtl/counter.sv"]`);
    await waitFor(async () => (await sql("select count(*)::int n from public.chip_lab_spec_links where spec_id = $1", [specId]))[0].n === 1, "file link");
    await page.waitForSelector(`[data-testid=spec-link-design-file][data-path="rtl/counter.sv"]:checked`);
    await page.click(`[data-testid=spec-link-testbench][data-path="tb/counter_tb.sv"]`);
    await waitFor(async () => (await sql("select count(*)::int n from public.chip_lab_spec_links where spec_id = $1", [specId]))[0].n === 2, "testbench link");
    axeFindings["Project: specifications"] = await axe(page);
    await shot(page, "acc-05-specs");
    return "written spec + uploaded Markdown spec (stored privately); linked to rtl/counter.sv and tb/counter_tb.sv";
  });

  await run("13. verification history: every run shows its revision, commit and testbench; traceability stops at 'not reviewed'", async () => {
    await openProject(page, id, "results");
    const rows = await page.$$("[data-testid=result-row]");
    assert(rows.length === runCount, `${rows.length} rows, ${runCount} runs`);
    const src = await page.innerText("[data-testid=result-row] >> nth=0 >> [data-testid=result-source]");
    assert(/revision \d+/.test(src) && src.includes(commit1.slice(0, 7)), src);
    await page.selectOption("[data-testid=results-filter-commit]", commit1);
    const byCommit = await page.$$("[data-testid=result-row]");
    assert(byCommit.length === 1, `${byCommit.length} runs for the commit`);
    await tab(page, "trace");
    const row = await page.waitForSelector(`[data-testid=trace-row][data-spec-id="${specId}"]`);
    const state = await row.getAttribute("data-state");
    assert(state === "passing-unreviewed", state);
    const body = await page.innerText("body");
    assert(!/\bVerified\b/.test(body), "the page says Verified");
    axeFindings["Project: traceability"] = await axe(page);
    return `${rows.length} runs listed, 1 for commit ${commit1.slice(0, 7)}; trace state ${state}`;
  });

  await run("14. make a verification report and export reports and files (PDF, CSV, JSON, text, zip)", async () => {
    await openProject(page, id, "results");
    await page.selectOption("[data-testid=results-filter-kind]", "simulate");
    const sims = await page.$$eval("[data-testid=result-row]", (els) => els.map((e) => e.getAttribute("data-run-id")));
    await page.check(`[data-testid=result-row][data-run-id="${sims[0]}"] [data-testid=result-pick]`);
    await page.click("[data-testid=results-make-report]");
    await page.fill("[data-testid=report-title]", "Release 0.1 evidence");
    await page.check(`[data-testid=report-spec][data-spec-id="${specId}"] [data-testid=report-spec-include]`);
    await page.selectOption(`[data-testid=report-spec][data-spec-id="${specId}"] [data-testid=report-spec-judgement]`, "partly-covered");
    await page.click("[data-testid=report-create]");
    await page.waitForFunction(() => /Made the verification report/.test(document.querySelector("[data-testid=results-message]")?.innerText ?? "") || document.querySelector("[data-testid=report-make-error]"), null, { timeout: 15000 });
    const rep = (await sql("select snapshot from public.chip_lab_verification_reports where design_id = $1", [id]))[0];
    assert(rep && rep.snapshot.runs[0].git_commit === commit1, JSON.stringify(rep && rep.snapshot.runs[0]).slice(0, 300));
    const pdf = await download(page, "[data-testid=report-row] [data-testid=report-download-pdf]");
    assert(pdf.bytes.subarray(0, 5).toString() === "%PDF-", "report pdf");
    const got = [pdf.name];
    await openProject(page, id, "exports");
    for (const f of ["json", "csv", "txt"]) got.push((await download(page, `[data-testid=export-sim] [data-testid=export-sim-${f}]`)).name);
    await openProject(page, id, "exports");
    const meta = JSON.parse((await download(page, "[data-testid=export-metadata-json]")).bytes.toString());
    assert(meta.repository && /counter-ip/.test(JSON.stringify(meta.repository)), JSON.stringify(meta.repository));
    const zip = await download(page, "[data-testid=export-files-zip]");
    assert(zip.bytes.toString("latin1").includes("rtl/counter.sv"), "zip");
    got.push("metadata.json", zip.name);
    axeFindings["Project: exports"] = await axe(page);
    await shot(page, "acc-06-exports");
    return got.join(", ");
  });

  await run("the project page overview ties it together: repository, branch, latest results, activity", async () => {
    await openProject(page, id, "overview");
    const repo = await page.innerText("[data-testid=overview-repo]");
    const branch = await page.innerText("[data-testid=overview-branch]");
    const sim = await page.innerText("[data-testid=overview-sim]");
    assert(/counter-ip/.test(repo) && /main/.test(branch) && /PASS|pass/i.test(sim), JSON.stringify({ repo, branch, sim }));
    const items = (await page.$$eval("[data-testid=activity-item]", (els) => els.map((e) => e.innerText))).join("\n");
    for (const s of ["Release 0.1 evidence", "Counter behaviour"]) assert(items.includes(s), `activity misses ${s}`);
    axeFindings["Project: overview"] = await axe(page);
    await shot(page, "acc-07-overview");
    return `${repo.trim()} @ ${branch.trim()}; ${sim.trim().split("\n")[0]}`;
  });

  await run("no GitHub token ever reached the page, its storage or the database", async () => {
    const tokens = gh.state.issued;
    assert(tokens.length > 3, `only ${tokens.length} tokens issued`);
    assert(!seenBodies.some((b) => /gh[su]_[0-9a-f]{20}/.test(b)), "token-shaped text in a response");
    const haystack = seenBodies.join("\n") + (await page.content()) + JSON.stringify(await page.evaluate(() => ({ ...localStorage })));
    const leaked = tokens.filter((t) => haystack.includes(t));
    assert(!leaked.length, `leaked ${leaked.length}`);
    const dump = JSON.stringify(await sql("select * from public.chip_lab_repo_links")) + JSON.stringify(await sql("select * from public.chip_lab_github_installations"));
    assert(!tokens.some((t) => dump.includes(t)), "token in the database");
    return `${tokens.length} GitHub tokens issued during the run, none seen by the browser or stored`;
  });

  await run("a second student reaches none of it: pages, tables, stored files, the Git function, his own data intact", async () => {
    const ravi = watchToken(pr);
    await go(pr, "/chip-lab/");
    await pr.waitForSelector("[data-testid=new-design-form]", { timeout: 20000 });
    await go(pr, `/chip-lab/project/?id=${id}`);
    await pr.waitForSelector("[data-testid=project-missing]", { timeout: 15000 });
    await go(pr, `/chip-lab/design/?id=${id}`);
    await pr.waitForSelector("text=/not found|couldn.t find|doesn.t exist|no design/i", { timeout: 15000 });
    await go(pr, "/chip-lab/");
    await pr.waitForSelector("[data-testid=new-design-form]", { timeout: 20000 });
    const t = await waitFor(async () => ravi.token, "Ravi's token");
    const tables = ["chip_lab_designs", "chip_lab_design_versions", "chip_lab_runs", "chip_lab_run_assertions", "chip_lab_run_coverage", "chip_lab_repo_links", "chip_lab_github_installations", "chip_lab_specs", "chip_lab_spec_versions", "chip_lab_artifacts", "chip_lab_verification_reports", "chip_lab_shares"];
    for (const tbl of tables) {
      const r = await rest(t, `/rest/v1/${tbl}?select=*&design_id=eq.${id}`.replace(`&design_id=eq.${id}`, tbl === "chip_lab_designs" ? `&id=eq.${id}` : tbl === "chip_lab_github_installations" || tbl === "chip_lab_shares" ? "" : `&design_id=eq.${id}`));
      if (tbl === "chip_lab_github_installations" || tbl === "chip_lab_shares") {
        assert(r.status === 200 && !r.text.includes("gita") && !r.text.includes(id), `${tbl}: ${r.text.slice(0, 120)}`);
      } else assert(r.status === 200 && r.text === "[]", `${tbl}: ${r.status} ${r.text.slice(0, 120)}`);
    }
    const run1 = (await runsOf(id)).find((r) => r.log_path);
    const wave = (await runsOf(id)).find((r) => r.wave_path);
    const doc = (await sql("select file_path from public.chip_lab_spec_versions where design_id = $1 and file_path is not null", [id]))[0];
    const tries = [["chip-lab-logs", run1 && run1.log_path], ["chip-lab-waves", wave && wave.wave_path], ["chip-lab-documents", doc && doc.file_path]];
    const codes = [];
    for (const [bucket, p] of tries) {
      assert(p, `no stored ${bucket} file to try`);
      const r = await fetch(`${mock.url}/storage/v1/object/authenticated/${bucket}/${p}`, { headers: { apikey: ANON_KEY, authorization: `Bearer ${t}` } });
      const s = await fetch(`${mock.url}/storage/v1/object/sign/${bucket}`, { method: "POST", headers: { apikey: ANON_KEY, authorization: `Bearer ${t}`, "content-type": "application/json" }, body: JSON.stringify({ expiresIn: 60, paths: [p] }) });
      const sBody = await s.text();
      assert(r.status >= 400, `${bucket} read allowed (${r.status})`);
      assert(!/"signedURL":"\//.test(sBody), `${bucket} signed link made: ${sBody.slice(0, 120)}`);
      codes.push(`${bucket} ${r.status}`);
    }
    // "status" answers about the caller's own GitHub connection (he has none), never about her design.
    const st = await callFn(t, { action: "status", designId: id });
    assert(!JSON.stringify(st.body).includes("counter-ip") && !(st.body && st.body.link), `status leaked her link: ${JSON.stringify(st.body).slice(0, 160)}`);
    for (const action of ["fetch", "history", "branches", "remote-status"]) {
      const r = await callFn(t, { action, designId: id });
      assert(r.status >= 400 || (r.body && r.body.ok === false), `${action}: ${r.status} ${JSON.stringify(r.body).slice(0, 120)}`);
      assert(!JSON.stringify(r.body).includes("counter-ip"), `${action} leaked the repository`);
    }
    const upd = await rest(t, `/rest/v1/chip_lab_designs?id=eq.${id}`, { method: "PATCH", body: JSON.stringify({ name: "hacked" }), headers: { prefer: "return=representation" } });
    assert((await designRow(id)).name === "Counter IP", "renamed by another user");
    assert(JSON.stringify((await designRow(raviDesign)).files) === raviFilesBefore, "Ravi's design changed");
    return `${tables.length} tables show nothing of hers; storage refused (${codes.join(", ")}); Git function refused; update reached nothing (${upd.status})`;
  });

  await run("no broken links: every link on the Chip Lab pages visited opens a page", async () => {
    const hrefs = new Set();
    for (const url of ["/chip-lab/", `/chip-lab/design/?id=${id}`, `/chip-lab/project/?id=${id}`, "/chip-lab/licences/"]) {
      await go(page, url);
      await page.waitForLoadState("networkidle").catch(() => {});
      for (const h of await page.$$eval("a[href]", (as) => as.map((a) => a.href))) hrefs.add(h.split("#")[0]);
    }
    const internal = [...hrefs].filter((h) => h.startsWith(BASE));
    const broken = [];
    for (const h of internal) {
      const r = await fetch(h);
      if (r.status !== 200) broken.push(`${h.slice(BASE.length)} ${r.status}`);
    }
    assert(!broken.length, broken.join(", "));
    return `${internal.length} internal links, all open`;
  });

  await run("sign out: the Chip Lab pages ask to sign in again and the old session is gone from the browser", async () => {
    await go(page, "/chip-lab/");
    await page.waitForSelector("[data-testid=chip-lab-sign-out]", { timeout: 20000 });
    await page.click("[data-testid=chip-lab-sign-out]");
    await page.waitForURL((u) => u.pathname === "/", { timeout: 20000 });
    await go(page, `/chip-lab/project/?id=${id}`);
    await page.waitForURL((u) => !u.pathname.startsWith("/chip-lab/project"), { timeout: 20000 }).catch(() => {});
    const onProject = page.url().includes("/chip-lab/project/") && (await page.locator("[data-testid=project-workspace]").count());
    assert(!onProject, `project still open after sign-out at ${page.url()}`);
    const cookies = (await ctx.cookies()).filter((c) => /auth-token/.test(c.name) && c.value);
    assert(!cookies.length, `session cookies left: ${cookies.map((c) => c.name).join()}`);
    return `sent to ${new URL(page.url()).pathname}; no session cookie left`;
  });

  await run("phone layout: home, design and project pages fit the screen (Pixel 7)", async () => {
    const pctx = await newContext({ ...devices["Pixel 7"] });
    const p = await pctx.newPage();
    await signIn(p, "phone.accept@example.test", "phone_accept");
    const pid = await createDesign(p, "Phone check");
    const sizes = [];
    for (const [label, url] of [["home", "/chip-lab/"], ["design", `/chip-lab/design/?id=${pid}`], ["project", `/chip-lab/project/?id=${pid}`]]) {
      await go(p, url);
      await p.waitForSelector(label === "home" ? "[data-testid=new-design-form]" : label === "design" ? "[data-testid=hdl-workspace][data-ready=true]" : "[data-testid=project-workspace]", { timeout: 30000 });
      const over = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      sizes.push(`${label} ${over}px`);
      assert(over <= 1, `${label} overflows by ${over}px`);
      await shot(p, `acc-08-phone-${label}`);
    }
    await pctx.close();
    return sizes.join(", ");
  });

  await run("accessibility: no serious or critical axe findings on the pages visited", async () => {
    const bad = Object.entries(axeFindings).filter(([, v]) => v.length);
    assert(!bad.length, bad.map(([k, v]) => `${k}: ${v.join("; ")}`).join(" | "));
    return `${Object.keys(axeFindings).length} pages checked`;
  });

  await run("existing designs and data: nothing deleted", async () => {
    const n = (await sql("select count(*)::int n from public.chip_lab_designs"))[0].n;
    assert(n >= designsBefore + 2, `${n} designs, ${designsBefore} before`);
    assert(await designRow(raviDesign), "Ravi's design gone");
    return `${n} designs (${designsBefore} before the test)`;
  });

  await run("no page errors", async () => {
    assert(!errors.length, errors.slice(0, 5).join("\n"));
  });

  await browser.close();
  server.close();
  ghServer.close();
  await mock.stop();
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  if (process.env.RESULTS_JSON) fs.writeFileSync(process.env.RESULTS_JSON, JSON.stringify(results, null, 2));
  process.exit(failed.length ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
