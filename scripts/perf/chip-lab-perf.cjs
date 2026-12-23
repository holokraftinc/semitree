/* eslint-disable */
/**
 * Chip Lab performance measurements (Phase 6). Not a pass/fail suite: it measures and prints, and fails only when a
 * run gives a wrong answer (a crash, a missing waveform, a lost run) or the page freezes.
 *
 *   npm run build:accounts-e2e && npm run perf:chip-lab      (PERF_JSON=<file> to keep the numbers, ONLY=<regex>)
 *
 * Same stack as the browser tests: static site, mock-supabase.cjs (real migrations on a local PostgreSQL), the real
 * Git handler and mock-github.cjs. Numbers are from this machine (see the printed CPU line); the hosted database and
 * real GitHub are not involved, so network latency is not included.
 */
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const { chromium, devices } = require("playwright");
const os = require("node:os");
const { startMockSupabase, registerFunction } = require("../e2e/mock-supabase.cjs");
const { createGitHub } = require("../e2e/mock-github.cjs");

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
    if (await decline.isVisible().catch(() => false)) await decline.click();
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

  const os2 = require("node:os");
  const metrics = [];
  const note = (scenario, measure, value, unit, detail = "") => {
    metrics.push({ scenario, measure, value, unit, detail });
    console.log(`    · ${measure}: ${value} ${unit}${detail ? ` (${detail})` : ""}`);
  };
  const heapMB = async (page) => {
    const c = await page.context().newCDPSession(page);
    await c.send("HeapProfiler.collectGarbage").catch(() => {});
    await c.send("Performance.enable");
    const m = (await c.send("Performance.getMetrics")).metrics;
    await c.detach();
    return Math.round((m.find((x) => x.name === "JSHeapUsedSize").value / 1048576) * 10) / 10;
  };
  /** Starts watching the main thread: the longest gap between animation frames while `fn` runs. */
  const frameGap = async (page, fn) => {
    await page.evaluate(() => {
      window.__gap = { max: 0, last: performance.now(), on: true, frames: 0 };
      const tick = (t) => {
        const g = window.__gap;
        if (!g.on) return;
        g.max = Math.max(g.max, t - g.last);
        g.last = t;
        g.frames++;
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
    const t0 = Date.now();
    await fn();
    const ms = Date.now() - t0;
    const g = await page.evaluate(() => {
      window.__gap.on = false;
      return { max: Math.round(window.__gap.max), frames: window.__gap.frames };
    });
    return { ms, maxGap: g.max, frames: g.frames };
  };
  const timed = async (fn) => {
    const t = Date.now();
    const v = await fn();
    return { ms: Date.now() - t, v };
  };
  const seed = async (designId, files, testbench) => {
    const cfg = JSON.parse((await designRow(designId)).files["chiplab.project.json"] || "{}");
    if (testbench) cfg.testbench = testbench;
    await sql("update public.chip_lab_designs set files = $2::jsonb where id = $1", [designId, JSON.stringify({ ...files, "chiplab.project.json": JSON.stringify(cfg, null, 2) })]);
  };
  const block = (i, lines) => {
    let s = `module blk_${i} (input logic clk, input logic [15:0] a, output logic [15:0] y);\n  logic [15:0] r [0:${lines - 1}];\n`;
    for (let k = 0; k < lines; k++) s += `  always_ff @(posedge clk) r[${k}] <= ${k === 0 ? "a" : `r[${k - 1}]`} ^ 16'h${(k * 2654435761 % 65536).toString(16).padStart(4, "0")};\n`;
    return s + `  assign y = r[${lines - 1}];\nendmodule\n`;
  };

  console.log(`Chip Lab performance on ${os2.cpus().length}× ${os2.cpus()[0].model.trim()}, ${Math.round(os2.totalmem() / 2 ** 30)} GB RAM, Chromium ${browser.version()}`);
  const ctx = await newContext();
  const page = await ctx.newPage();
  await signIn(page, "perf.main@example.test", "perf_main");

  await run("large project: 62 files, about 940,000 characters (near the 64-file, 1,000,000-byte limit), and a save over the limit refused clearly", async () => {
    const id = await createDesign(page, "Large SoC");
    const files = {};
    let chars = 0;
    for (let i = 0; i < 60; i++) {
      files[`rtl/blk_${String(i).padStart(2, "0")}.sv`] = block(i, 280);
      chars += files[`rtl/blk_${String(i).padStart(2, "0")}.sv`].length;
    }
    let top = "module soc_top (input logic clk, input logic [15:0] a, output logic [15:0] y);\n";
    for (let i = 0; i < 60; i++) top += `  logic [15:0] y${i};\n  blk_${i} u${i} (.clk, .a(${i ? `y${i - 1}` : "a"}), .y(y${i}));\n`;
    files["rtl/soc_top.sv"] = top + "  assign y = y59;\nendmodule\n";
    files["tb/soc_tb.sv"] = "module soc_tb;\n  logic clk = 0; logic [15:0] a = 0, y;\n  soc_top dut (.clk, .a, .y);\n  always #5 clk = ~clk;\n  initial begin\n    repeat (20) @(posedge clk) a <= a + 1;\n    #1;\n    if (a == 20) $display(\"PASS: 20 cycles ran\"); else $display(\"FAIL: a=%0d\", a);\n    $finish;\n  end\nendmodule\n";
    chars += files["rtl/soc_top.sv"].length + files["tb/soc_tb.sv"].length;
    await seed(id, files, "tb/soc_tb.sv");
    const open = await timed(() => openDesign(page, id));
    note("large project", "open in the editor", open.ms, "ms", `${Object.keys(files).length} files, ${chars.toLocaleString("en")} characters`);
    await openFile(page, "rtl/blk_00.sv");
    await setText(page, files["rtl/blk_00.sv"] + "// edit\n");
    const sv = await timed(() => save(page));
    note("large project", "save a new version", sv.ms, "ms", `stored row ${(await sql("select pg_column_size(files) n from public.chip_lab_designs where id = $1", [id]))[0].n} bytes compressed`);
    const g = await frameGap(page, async () => {
      const s = await tbRun(page, "tb/soc_tb.sv");
      assert(s.outcome === "completed" && s.verdict === "PASS", JSON.stringify(s));
    });
    note("large project", "compile + simulate the testbench", g.ms, "ms", `longest main-thread pause ${g.maxGap} ms`);
    note("large project", "page memory after (JS heap)", await heapMB(page), "MB");
    // One more big file takes the project over 1,000,000 bytes: the save is refused with a plain message, nothing stored.
    const revBefore = (await designRow(id)).revision;
    await newFile(page, "rtl/extra.sv", block(99, 1100));
    await page.click("[data-testid=ws-save]");
    const refusal = await (await page.waitForSelector("text=/too large to save/", { timeout: 10000 })).innerText();
    assert((await designRow(id)).revision === revBefore, "an over-limit project was stored");
    note("large project", "save over the limit", "refused", "", refusal.slice(0, 160));
    assert(g.maxGap < 1000, `page froze for ${g.maxGap} ms`);
    return `open ${open.ms} ms, save ${sv.ms} ms, run ${g.ms} ms, max pause ${g.maxGap} ms`;
  });

  await run("large testbench: 3,500 self-checks in one file (about 475,000 characters; one file may hold 500,000)", async () => {
    const id = await createDesign(page, "Big testbench");
    let body = "";
    for (let i = 0; i < 3500; i++) body += `    a = 16'd${i}; b = 16'd${(i * 7) % 65536}; #1; if (y === 16'(${i} + ${(i * 7) % 65536})) $display("PASS: case ${i}"); else $display("FAIL: case ${i} y=%0d", y);\n`;
    const tbText = `module add_tb;\n  logic [15:0] a, b, y;\n  add dut (.a, .b, .y);\n  initial begin\n${body}    $finish;\n  end\nendmodule\n`;
    await seed(id, { "rtl/add.sv": "module add (input logic [15:0] a, b, output logic [15:0] y);\n  assign y = a + b;\nendmodule\n", "tb/add_tb.sv": tbText }, "tb/add_tb.sv");
    await openDesign(page, id);
    const g = await frameGap(page, async () => {
      const s = await tbRun(page, "tb/add_tb.sv");
      if (!(s.outcome === "completed" && s.verdict === "PASS")) throw new Error(`${JSON.stringify(s)}: ${(await page.innerText("[data-testid=workspace-output]").catch(() => "")).slice(0, 400)}`);
    });
    const r = (await runsOf(id)).pop();
    const passed = r.summary?.verdict?.passed;
    note("large testbench", "compile + simulate + show 3,500 checks", g.ms, "ms", `${tbText.length.toLocaleString("en")} characters; ${passed} checks passed recorded; longest pause ${g.maxGap} ms`);
    assert(passed === 3500, `recorded ${passed} passed`);
    assert(g.maxGap < 1500, `page froze for ${g.maxGap} ms`);
    return `${g.ms} ms, max pause ${g.maxGap} ms`;
  });

  let waveId;
  await run("large waveform: 40,000 clock cycles of four 64-bit signals (under the 32 MB waveform limit), opened and zoomed", async () => {
    waveId = await createDesign(page, "Big waveform");
    const design = "module churn (input logic clk, output logic [63:0] c0, c1, c2, c3);\n  always_ff @(posedge clk) begin c0 <= c0 + 1; c1 <= c1 + 64'h9E3779B97F4A7C15; c2 <= {c2[62:0], c2[63] ^ c2[61]}; c3 <= c3 ^ (c0 << 3); end\n  initial begin c0 = 0; c1 = 1; c2 = 64'hACE1; c3 = 0; end\nendmodule\n";
    const tbText = "`timescale 1ns/1ps\nmodule churn_tb;\n  logic clk = 0; logic [63:0] c0, c1, c2, c3;\n  churn dut (.clk, .c0, .c1, .c2, .c3);\n  always #1 clk = ~clk;\n  initial begin\n    $dumpfile(\"w.vcd\"); $dumpvars(0, churn_tb);\n    #80000;\n    if (c0 == 40000) $display(\"PASS: 40000 cycles\"); else $display(\"FAIL: c0=%0d\", c0);\n    $finish;\n  end\nendmodule\n";
    await seed(waveId, { "rtl/churn.sv": design, "tb/churn_tb.sv": tbText }, "tb/churn_tb.sv");
    await openDesign(page, waveId);
    const before = await heapMB(page);
    const g = await frameGap(page, async () => {
      const s = await tbRun(page, "tb/churn_tb.sv");
      assert(s.outcome === "completed" && s.verdict === "PASS", JSON.stringify(s));
    });
    const r = (await runsOf(waveId)).pop();
    const stored = r.wave_path ? (await sql("select (metadata->>'size')::bigint n from storage.objects where bucket_id = 'chip-lab-waves' and name = $1", [r.wave_path]))[0]?.n : null;
    note("large waveform", "simulate and store the waveform", g.ms, "ms", `VCD ${(r.wave_bytes / 1048576).toFixed(1)} MB, stored ${stored ? `${(Number(stored) / 1048576).toFixed(1)} MB gzip` : "not stored"}; longest pause ${g.maxGap} ms`);
    assert(stored, "waveform not stored");
    const w = await frameGap(page, async () => {
      await openWaves(page);
      await page.waitForSelector("[data-testid=wx-row]", { timeout: 60000 });
    });
    note("large waveform", "open the waveform", w.ms, "ms", `longest pause ${w.maxGap} ms`);
    const z = await frameGap(page, async () => {
      await page.locator("[data-testid=wx-plot]").scrollIntoViewIfNeeded();
      const box = await page.locator("[data-testid=wx-plot]").boundingBox();
      await page.mouse.move(box.x + box.width / 2, box.y + 20);
      for (let i = 0; i < 10; i++) {
        await page.keyboard.down("Control");
        await page.mouse.wheel(0, -300);
        await page.keyboard.up("Control");
        await page.waitForTimeout(60);
      }
    });
    note("large waveform", "zoom in 10 steps", z.ms, "ms", `longest pause ${z.maxGap} ms`);
    const after = await heapMB(page);
    note("large waveform", "page memory before / after (JS heap)", `${before} / ${after}`, "MB", "the parsed waveform lives in a separate worker");
    assert(g.maxGap < 1000 && w.maxGap < 1500, `pauses ${g.maxGap}/${w.maxGap} ms`);
    return `sim ${g.ms} ms, open ${w.ms} ms, zoom ${z.ms} ms; heap ${before}→${after} MB`;
  });

  await run("repeated runs: 15 testbench runs in a row; time per run and memory growth", async () => {
    const id = await createDesign(page, "Repeat runs");
    await seed(id, { "rtl/inv.sv": "module inv (input logic a, output logic y);\n  assign y = ~a;\nendmodule\n", "tb/inv_tb.sv": "module inv_tb;\n  logic a, y;\n  inv dut (.a, .y);\n  initial begin\n    $dumpfile(\"w.vcd\"); $dumpvars(0, inv_tb);\n    a = 0; #1; if (y) $display(\"PASS: 0\"); else $display(\"FAIL: 0\");\n    a = 1; #1; if (!y) $display(\"PASS: 1\"); else $display(\"FAIL: 1\");\n    $finish;\n  end\nendmodule\n" }, "tb/inv_tb.sv");
    await openDesign(page, id);
    await tbRun(page, "tb/inv_tb.sv");
    const h0 = await heapMB(page);
    const times = [];
    for (let i = 0; i < 15; i++) {
      const t = await timed(() => tbRun(page, "tb/inv_tb.sv"));
      assert(t.v.verdict === "PASS", JSON.stringify(t.v));
      times.push(t.ms);
    }
    const h1 = await heapMB(page);
    const n = (await runsOf(id)).length;
    times.sort((a, b) => a - b);
    note("repeated runs", "time per run (median / slowest)", `${times[7]} / ${times[14]}`, "ms");
    note("repeated runs", "page memory after 1 run / after 16 runs", `${h0} / ${h1}`, "MB");
    assert(n === 16, `${n} runs recorded`);
    return `median ${times[7]} ms; heap ${h0}→${h1} MB; ${n} runs recorded`;
  });

  await run("large Git repository: 2,000 files, 300 of them HDL, imported through the source-control panel", async () => {
    gh.addUser("perf-dev", 4004);
    const big = { "README.md": "# Big\n" };
    // 300 HDL files: 60 in rtl/core/ (the folder mapped into the design), 240 elsewhere.
    for (let i = 0; i < 300; i++) big[`rtl/${i < 60 ? "core" : "other"}/m_${String(i).padStart(3, "0")}.v`] = `module m_${i}(input a, output y);\n  assign y = ~a;\nendmodule\n`;
    for (let i = 0; i < 1500; i++) big[`docs/n_${i}.md`] = `# Note ${i}\n`;
    for (let i = 0; i < 199; i++) big[`scripts/s_${i}.py`] = "print('never run')\n";
    gh.addRepo("perf-dev/big-repo", big, { id: 901 });
    gh.addInstallation(93, "perf-dev", [901]);
    gh.grant("perf-dev", 93, [901]);
    gh.state.authorizeAs = "perf-dev";
    gh.state.truncateAt = 100000;
    const id = await createDesign(page, "From a big repository");
    await openGit(page);
    await Promise.all([page.waitForURL(/#git=connected/, { timeout: 20000 }), page.click("[data-testid=git-connect-btn]")]);
    await ready(page);
    await openGit(page);
    await page.check('[data-testid=git-repo][data-repo="perf-dev/big-repo"]');
    await page.fill("[data-testid=git-map-repo] >> nth=0", "rtl/core/");
    await page.fill("[data-testid=git-map-chip] >> nth=0", "rtl/");
    const t = await frameGap(page, async () => {
      await page.click("[data-testid=git-link-btn]");
      await page.waitForSelector("[data-testid=git-panel][data-state=linked]", { timeout: 60000 });
      await idleGit(page, 120000);
    });
    const files = Object.keys((await designRow(id)).files).filter((p) => p.startsWith("rtl/"));
    const msg = await gitMsg(page);
    note("large Git repository", "link and import", t.ms, "ms", `${files.length} files imported from 2,000; longest pause ${t.maxGap} ms`);
    assert(files.length === 60, `${files.length} files imported: ${msg.slice(0, 200)}`);
    return `${t.ms} ms; ${files.length} files in the design; message: ${msg.slice(0, 100)}`;
  });

  // ---------------------------------------------------------------- Phase 5: sizes, structure, saving, long runs
  /** Milliseconds the page's main thread has worked since the first reading (one session per page keeps the count). */
  const cdp = new WeakMap();
  const cpuMs = async (page) => {
    if (!cdp.has(page)) {
      const c = await page.context().newCDPSession(page);
      await c.send("Performance.enable");
      cdp.set(page, c);
    }
    const m = (await cdp.get(page).send("Performance.getMetrics")).metrics;
    return m.find((x) => x.name === "TaskDuration").value * 1000;
  };
  /** Types n characters one by one; the time from each key to the next drawn frame. */
  const typing = async (page, n = 40) => {
    await page.evaluate(() => {
      const v = document.querySelector("[data-testid=ws-editor] .cm-content").cmTile.view;
      v.focus();
      v.dispatch({ selection: { anchor: v.state.doc.length } });
      window.__keys = [];
      document.addEventListener("keydown", (window.__onKey = () => { const t = performance.now(); requestAnimationFrame(() => setTimeout(() => window.__keys.push(performance.now() - t))); }), true);
    });
    for (let i = 0; i < n; i++) await page.keyboard.type("/ab c"[i % 5], { delay: 40 });
    await page.waitForTimeout(600); // what is recomputed a moment after typing stops
    const k = await page.evaluate(() => { document.removeEventListener("keydown", window.__onKey, true); return window.__keys.sort((a, b) => a - b); });
    return { median: Math.round(k[Math.floor(k.length / 2)]), p95: Math.round(k[Math.floor(k.length * 0.95)]), worst: Math.round(k[k.length - 1]) };
  };
  const chain = (n, lines) => {
    const files = {};
    for (let i = 0; i < n; i++) files[`rtl/blk_${i}.sv`] = block(i, lines);
    let top = "module soc_top (input logic clk, input logic [15:0] a, output logic [15:0] y);\n";
    for (let i = 0; i < n; i++) top += `  logic [15:0] y${i};\n  blk_${i} u${i} (.clk, .a(${i ? `y${i - 1}` : "a"}), .y(y${i}));\n`;
    files["rtl/soc_top.sv"] = `${top}  assign y = y${n - 1};\nendmodule\n`;
    files["tb/soc_tb.sv"] = "module soc_tb;\n  logic clk = 0; logic [15:0] a = 0, y;\n  soc_top dut (.clk, .a, .y);\n  always #5 clk = ~clk;\n  initial begin\n    repeat (20) @(posedge clk) a <= a + 1;\n    #1 if (a == 20) $display(\"PASS: 20 cycles\"); else $display(\"FAIL\");\n    $finish;\n  end\nendmodule\n";
    return files;
  };
  const size = (files) => `${Object.keys(files).length} files, ${Object.values(files).reduce((n, t) => n + t.length, 0).toLocaleString("en")} characters`;

  await run("project sizes: small (4 files), medium (20 files) and large (62 files); open, type, save, compile, simulate", async () => {
    const out = [];
    for (const [name, files] of [["small project", chain(2, 10)], ["medium project", chain(18, 100)], ["large project (typing)", chain(60, 280)]]) {
      const id = await createDesign(page, name);
      await seed(id, files, "tb/soc_tb.sv");
      const open = await timed(() => openDesign(page, id));
      note(name, "open in the editor", open.ms, "ms", size(files));
      await openFile(page, "rtl/blk_0.sv");
      const cls = await timed(() => compile(page));
      assert(cls.v === "success", cls.v);
      const s = await timed(() => tbRun(page, "tb/soc_tb.sv"));
      assert(s.v.verdict === "PASS", JSON.stringify(s.v));
      const c0 = await cpuMs(page);
      const t = await typing(page);
      const cpu = Math.round((await cpuMs(page)) - c0);
      const sv = await timed(() => save(page));
      note(name, "key to screen, median / 95% / worst", `${t.median} / ${t.p95} / ${t.worst}`, "ms", `40 keys; main thread busy ${cpu} ms in all, with the out-of-date check of the stored runs`);
      note(name, "save", sv.ms, "ms");
      note(name, "compile and elaborate, with recording", cls.ms, "ms");
      note(name, "compile, simulate and record", s.ms, "ms");
      note(name, "page memory (JS heap)", await heapMB(page), "MB");
      out.push(`${name}: open ${open.ms}, key ${t.median}, save ${sv.ms}, compile ${cls.ms}, run ${s.ms} ms`);
    }
    return out.join("; ");
  });

  await run("structure: 1,000 modules in 50 files, a chain 60 instances deep, and 10 nested include files", async () => {
    const files = {};
    for (let f = 0; f < 50; f++) files[`rtl/f${f}.v`] = Array.from({ length: 20 }, (_, m) => `module m_${f * 20 + m} (input a, output y);\n  assign y = ~a;\nendmodule\n`).join("");
    let top = "`include \"i0.vh\"\nmodule many_top (input a, output y);\n  wire [1000:0] w;\n  assign w[0] = a;\n";
    for (let i = 0; i < 1000; i++) top += `  m_${i} u${i} (.a(w[${i}]), .y(w[${i + 1}]));\n`;
    files["rtl/many_top.v"] = `${top}  assign y = w[1000] & \`DEPTH_OK;\nendmodule\n`;
    const id = await createDesign(page, "Many modules");
    // A project may have 64 files: the includes share the rest.
    for (let i = 0; i < 10; i++) files[`include/i${i}.vh`] = i < 9 ? `\`include "i${i + 1}.vh"\n` : "`define DEPTH_OK 1'b1\n";
    await sql("update public.chip_lab_designs set files = $2::jsonb where id = $1", [id, JSON.stringify({ ...files, "chiplab.project.json": JSON.stringify({ format: 1, top: "many_top", includeDirs: ["include"] }) })]);
    await openDesign(page, id);
    const c = await timed(() => compile(page));
    assert(c.v === "success", `${c.v}: ${(await page.innerText("[data-testid=ws-compile-output]")).slice(0, 300)}`);
    note("many modules", "compile and elaborate 1,001 modules, 10 include files deep", c.ms, "ms", size(files));
    const deep = {};
    for (let i = 0; i < 60; i++) deep[`rtl/d${i}.v`] = `module d${i} (input a, output y);\n  ${i < 59 ? `d${i + 1} u (.a(~a), .y(y));` : "assign y = a;"}\nendmodule\n`;
    const id2 = await createDesign(page, "Deep tree");
    await sql("update public.chip_lab_designs set files = $2::jsonb where id = $1", [id2, JSON.stringify({ ...deep, "chiplab.project.json": JSON.stringify({ format: 1 }) })]);
    await openDesign(page, id2);
    const d = await timed(() => compile(page));
    assert(d.v === "success", d.v);
    const chosen = (await sql("select r.config, r.summary from public.chip_lab_runs r where r.design_id = $1 order by r.created_at desc limit 1", [id2]))[0];
    assert(/"d0"/.test(JSON.stringify(chosen)), `top module: ${JSON.stringify(chosen).slice(0, 200)}`);
    note("deep dependency tree", "compile and elaborate a chain 60 instances deep, top found automatically", d.ms, "ms", size(deep));
    return `1,001 modules ${c.ms} ms, 60 deep ${d.ms} ms`;
  });

  await run("one large file (about 480,000 characters) and 40 open tabs", async () => {
    const files = chain(40, 20);
    files["rtl/huge.v"] = `module huge (input clk, output reg [15:0] q);\n  always @(posedge clk) begin\n    q <= 0;\n${Array.from({ length: 13000 }, (_, i) => `    if (q == 16'd${i}) q <= 16'd${i + 1};`).join("\n")}\n  end\nendmodule\n`;
    const id = await createDesign(page, "Large file");
    await seed(id, files);
    await openDesign(page, id);
    const o = await timed(() => openFile(page, "rtl/huge.v"));
    const t = await typing(page);
    note("one large file", "open the file", o.ms, "ms", `${files["rtl/huge.v"].length.toLocaleString("en")} characters`);
    note("one large file", "key to screen, median / 95% / worst", `${t.median} / ${t.p95} / ${t.worst}`, "ms");
    for (let i = 0; i < 39; i++) await openFile(page, `rtl/blk_${i}.sv`);
    const tabs = await page.locator("[data-testid=ws-tab]").count();
    assert(tabs >= 40, `${tabs} tabs`);
    const sw = [];
    for (let i = 0; i < 20; i++) sw.push((await timed(() => openFile(page, `rtl/blk_${(i * 7) % 39}.sv`))).ms);
    sw.sort((a, b) => a - b);
    const t2 = await typing(page);
    note("many tabs", "switch tab, median / slowest", `${sw[10]} / ${sw[19]}`, "ms", `${tabs} open`);
    note("many tabs", "key to screen, median / 95% / worst", `${t2.median} / ${t2.p95} / ${t2.worst}`, "ms");
    note("many tabs", "page memory (JS heap)", await heapMB(page), "MB");
    return `key ${t.median} ms in the large file, tab switch ${sw[10]} ms`;
  });

  await run("frequent autosave: 12 bursts of typing in a 20-file project, saved by itself after each", async () => {
    const id = await createDesign(page, "Autosave");
    await seed(id, chain(18, 100));
    await openDesign(page, id);
    await page.check("[data-testid=design-autosave]");
    await openFile(page, "rtl/blk_0.sv");
    const first = (await designRow(id)).revision;
    const waits = [];
    let worst = 0;
    for (let i = 0; i < 12; i++) {
      const before = (await designRow(id)).revision;
      worst = Math.max(worst, (await typing(page, 20)).worst);
      const t = Date.now();
      while ((await designRow(id)).revision === before) {
        assert(Date.now() - t < 15000, "autosave didn't happen");
        await page.waitForTimeout(25);
      }
      waits.push(Date.now() - t);
    }
    await page.waitForSelector("[data-testid=ws-save-status][data-kind=saved]", { timeout: 15000 });
    const row = await designRow(id);
    const versions = (await sql("select count(*)::int n from public.chip_lab_design_versions where design_id = $1", [id]))[0].n;
    assert(row.files["rtl/blk_0.sv"] === (await editorText(page)), "the last keys weren't saved");
    waits.sort((x, y) => x - y);
    note("frequent autosave", "last key to stored, median / slowest", `${waits[6]} / ${waits[11]}`, "ms", "includes the pause autosave waits for");
    note("frequent autosave", "saves for 12 bursts", row.revision - first, "", `${versions} entries in the version history; nothing lost`);
    note("frequent autosave", "slowest key to screen", worst, "ms");
    await page.uncheck("[data-testid=design-autosave]");
    return `${row.revision - first} saves, stored ${waits[6]} ms after the last key, slowest key ${worst} ms`;
  });

  await run("repeated compiles: 20 in a row, and the engine's first start", async () => {
    const c = await newContext({ storageState: await page.context().storageState() });
    const p = await c.newPage();
    p.setDefaultTimeout(30000);
    const id = await createDesign(p, "Repeat compiles");
    await seed(id, chain(18, 100));
    await openDesign(p, id);
    const first = await timed(() => compile(p));
    const times = [];
    let bad = 0;
    for (let i = 0; i < 20; i++) {
      const r = await timed(() => compile(p));
      if (r.v !== "success") bad++;
      times.push(r.ms);
    }
    await waitRuns(id, 21);
    const own = (await sql("select duration_ms from public.chip_lab_runs where design_id = $1 order by created_at", [id])).map((r) => r.duration_ms);
    times.sort((a, b) => a - b);
    note("repeated compiles", "first compile, engine downloaded and started", first.ms, "ms", `the engine's own share ${own[0]} ms; download from this machine`);
    note("repeated compiles", "press to stored result, median / slowest of 20", `${times[10]} / ${times[19]}`, "ms", `the engine's own share, median ${own.slice(1).sort((a, b) => a - b)[10]} ms`);
    note("repeated compiles", "failed or timed out", bad, "of 20");
    assert(!bad, `${bad} failed`);
    await c.close();
    return `first ${first.ms} ms, then ${times[10]} ms`;
  });

  await run("large logs: 2,000 compiler messages, and a testbench that prints 200,000 lines", async () => {
    const id = await createDesign(page, "Large logs");
    const bad = `module noisy;\n${Array.from({ length: 2000 }, (_, i) => `  wire w${i};\n  assign w${i} = missing_${i};`).join("\n")}\nendmodule\n`;
    await seed(id, { "rtl/noisy.v": bad });
    await openDesign(page, id);
    const g = await frameGap(page, async () => assert((await compile(page)) !== "success", "compiled"));
    const e = (await waitRuns(id, 1))[0];
    note("large compiler log", "compile and show", g.ms, "ms", `${e.errors} errors; stored log ${(e.log_bytes / 1024).toFixed(0)} KB; longest pause ${g.maxGap} ms`);
    const id2 = await createDesign(page, "Chatty testbench");
    await seed(id2, { "rtl/inv.v": "module inv(input a, output y);\n  assign y = ~a;\nendmodule\n", "tb/inv_tb.v": "module inv_tb;\n  reg a = 0; wire y; integer i;\n  inv d(.a(a), .y(y));\n  initial begin\n    for (i = 0; i < 200000; i = i + 1) begin a = ~a; #1 $display(\"line %0d a=%b y=%b\", i, a, y); end\n    $display(\"PASS\"); $finish;\n  end\nendmodule\n" }, "tb/inv_tb.v");
    await openDesign(page, id2);
    let out;
    const h = await frameGap(page, async () => { out = await tbRun(page, "tb/inv_tb.v"); });
    const r = (await waitRuns(id2, 1))[0];
    note("large simulation log", "simulate and show", h.ms, "ms", `ended as ${out.outcome}${r.summary?.limit ? ` (${r.summary.limit})` : ""}; stored log ${(r.log_bytes / 1024).toFixed(0)} KB; longest pause ${h.maxGap} ms`);
    assert(g.maxGap < 1500 && h.maxGap < 1500, `pauses ${g.maxGap}/${h.maxGap} ms`);
    return `compile ${g.ms} ms, simulate ${h.ms} ms`;
  });

  await run("long simulation: runs until its 15 s limit while the page is used, then Stop on a second one", async () => {
    const id = await createDesign(page, "Long simulation");
    // Real work every step, and no end.
    await seed(id, { "rtl/lfsr.v": "module lfsr(input clk, output reg [63:0] q);\n  initial q = 1;\n  always @(posedge clk) q <= {q[62:0], q[63] ^ q[62]};\nendmodule\n// ", "tb/lfsr_tb.v": "module lfsr_tb;\n  reg clk = 0; wire [63:0] q; reg [63:0] acc = 0; integer i;\n  lfsr d(.clk(clk), .q(q));\n  always #1 begin clk = ~clk; for (i = 0; i < 2000; i = i + 1) acc = acc + (q ^ i); end\nendmodule\n" }, "tb/lfsr_tb.v");
    await openDesign(page, id);
    await openFile(page, "rtl/lfsr.v");
    let keys;
    const t = await timed(async () => {
      await page.click('[data-testid=tb-row][data-path="tb/lfsr_tb.v"] [data-testid=tb-run]');
      await page.waitForSelector("[data-testid=ws-stop]");
      keys = await typing(page, 60);
      await idle(page, 90000);
    });
    const r = (await waitRuns(id, 1))[0];
    note("long simulation", "stopped by its limit after", t.ms, "ms", `${r.status}${r.summary?.limit ? `, ${r.summary.limit}` : ""}; the engine reports ${r.duration_ms} ms`);
    note("long simulation", "key to screen while it ran, median / worst", `${keys.median} / ${keys.worst}`, "ms");
    assert(["timeout", "limit"].includes(r.status), r.status);
    await page.click('[data-testid=tb-row][data-path="tb/lfsr_tb.v"] [data-testid=tb-run]');
    await page.waitForSelector("[data-testid=ws-stop]");
    await page.waitForTimeout(2000);
    const stop = await timed(async () => { await page.click("[data-testid=ws-stop]"); await idle(page); });
    assert((await waitRuns(id, 2))[1].status === "cancelled", "not cancelled");
    note("long simulation", "Stop to stopped", stop.ms, "ms");
    return `limit after ${t.ms} ms, stop in ${stop.ms} ms`;
  });

  await run("concurrent users: 8 students at once sign in, create a design, save and run a testbench", async () => {
    const N = 8;
    const t0 = Date.now();
    const per = await Promise.all(
      Array.from({ length: N }, async (_, i) => {
        const c = await newContext();
        const p = await c.newPage();
        const t = Date.now();
        await signIn(p, `crowd${i}@example.test`, `crowd_${i}`);
        const id = await createDesign(p, `Crowd ${i}`);
        await seed(id, { "rtl/inv.sv": "module inv (input logic a, output logic y);\n  assign y = ~a;\nendmodule\n", [`tb/inv_tb.sv`]: `module inv_tb;\n  logic a, y;\n  inv dut (.a, .y);\n  initial begin\n    a = 0; #1; if (y) $display("PASS: student ${i}"); else $display("FAIL");\n    $finish;\n  end\nendmodule\n` }, "tb/inv_tb.sv");
        await openDesign(p, id);
        await openFile(p, "rtl/inv.sv");
        await setText(p, `// student ${i}\nmodule inv (input logic a, output logic y);\n  assign y = ~a;\nendmodule\n`);
        await save(p);
        const s = await tbRun(p, "tb/inv_tb.sv");
        const ms = Date.now() - t;
        await c.close();
        return { id, ms, verdict: s.verdict };
      }),
    );
    const wall = Date.now() - t0;
    for (const r of per) assert(r.verdict === "PASS", JSON.stringify(r));
    const owners = await sql("select d.id, d.user_id = r.user_id same, d.files->>'rtl/inv.sv' f from public.chip_lab_designs d join public.chip_lab_runs r on r.design_id = d.id where d.id = any($1::uuid[])", [per.map((r) => r.id)]);
    assert(owners.length >= N && owners.every((o) => o.same), "a run went to the wrong owner");
    per.forEach((r, i) => assert(owners.find((o) => o.id === r.id).f.startsWith(`// student ${i}`), `student ${i}'s save mixed up`));
    const ms = per.map((r) => r.ms).sort((a, b) => a - b);
    note("concurrent users", "all 8 done (wall clock)", wall, "ms", `each: fastest ${ms[0]} ms, slowest ${ms[N - 1]} ms; all 8 browsers share this machine's CPU`);
    return `${wall} ms wall clock; every save and run went to its own student`;
  });

  await run("no page errors", async () => {
    assert(!errors.length, errors.slice(0, 5).join("\n"));
  });

  const version = browser.version();
  await browser.close();
  server.close();
  ghServer.close();
  await mock.stop();
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} scenarios completed`);
  if (process.env.PERF_JSON) fs.writeFileSync(process.env.PERF_JSON, JSON.stringify({ machine: { cpus: os2.cpus().length, model: os2.cpus()[0].model.trim(), ramGB: Math.round(os2.totalmem() / 2 ** 30), chromium: version, os: `${os2.type()} ${os2.release()}`, commit: require("node:child_process").execSync("git rev-parse --short HEAD", { cwd: __dirname }).toString().trim(), date: new Date().toISOString() }, metrics, results }, null, 2));
  process.exit(failed.length ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
