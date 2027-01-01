/* eslint-disable */
/**
 * Browser acceptance test for Chip Lab testbench execution and verification (Phase 2).
 *
 *   npm run build:accounts-e2e && npm run e2e:chip-lab-verification      (ONLY=<regex>, SHOTS_DIR=<dir>)
 *
 * Same set-up as chip-lab-workspace.e2e.cjs: the static site plus mock-supabase.cjs (real migrations, RLS and
 * storage policies on a throwaway PostgreSQL) and the real WebAssembly engine in the page's Web Workers. Covers the
 * Phase 2 brief's tests: passing and failing testbenches, several cases, immediate assertions passing and failing,
 * concurrent assertions (refused, never passed), unsupported syntax, timeout, cancel, several testbenches per design,
 * history retrieval, comparison, rerun and the exported report.
 */
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const { chromium, devices } = require("playwright");
const { answerLocation } = require("./answer-location.cjs");
const { startMockSupabase } = require("./mock-supabase.cjs");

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
    await idle(page);
    await page.click("[data-testid=output-tab-simulation]");
    await page.waitForSelector("[data-testid=ws-sim-status]");
    return {
      outcome: await page.getAttribute("[data-testid=ws-sim-status]", "data-outcome"),
      verdict: (await page.locator("[data-testid=ws-sim-verdict]").count()) ? await page.getAttribute("[data-testid=ws-sim-verdict]", "data-verdict") : null,
    };
  };
  const assertionsUi = (page) =>
    page.$$eval("[data-testid=ws-sim-output] [data-testid=ws-assertion]", (els) => els.map((e) => ({ file: e.getAttribute("data-file"), line: Number(e.getAttribute("data-line")), status: e.getAttribute("data-status"), text: e.innerText })));
  const assertRows = (runId) => sql("select * from public.chip_lab_run_assertions where run_id = $1 order by file, line", [runId]);
  const lastRun = async (designId, n) => {
    const r = await waitRuns(designId, n);
    return r[r.length - 1];
  };

  console.log(`Chip Lab verification e2e against ${BASE}`);
  const email = "asha.verify@example.test";
  const ctx = await newContext();
  const page = await ctx.newPage();
  let id;
  let runCount = 0;
  const COUNTER =
    "module counter #(parameter int N = 4) (\n    input  logic clk, rst,\n    output logic [N-1:0] q\n);\n    always_ff @(posedge clk) begin\n        if (rst) q <= '0;\n        else q <= q + 1'b1;\n    end\nendmodule\n";
  const tb = (name, body) =>
    `\`timescale 1ns/1ps\nmodule ${name};\n    logic clk = 0, rst = 1;\n    logic [3:0] q;\n    counter dut (.clk, .rst, .q);\n    always #5 clk = ~clk;\n    initial begin\n        $dumpfile("wave.vcd"); $dumpvars(0, ${name});\n        @(negedge clk) rst = 0;\n${body}\n        $finish;\n    end\nendmodule\n`;

  await run("new testbench: + Testbench writes one for the design top, listed under Testbenches; with no checks it is INCOMPLETE, not PASS", async () => {
    await signIn(page, email, "asha_verify");
    id = await createDesign(page, "Verification project");
    for (const p of await page.$$eval("[data-testid=explorer-file]", (els) => els.map((e) => e.getAttribute("data-path")))) {
      await page.click(`[data-testid=explorer-file][data-path="${p}"]`);
      await page.click("[data-testid=explorer-delete]");
      await page.click("[data-testid=ws-delete-dialog-confirm]");
    }
    await newFile(page, "rtl/counter.sv", COUNTER);
    await page.click("[data-testid=tb-new]");
    await page.waitForSelector("[data-testid=ws-dialog-name]");
    const name = await page.inputValue("[data-testid=ws-dialog-name]");
    assert(name === "counter_tb.sv", `suggested ${name}`);
    await page.selectOption("[data-testid=ws-dialog-folder]", "");
    await page.fill("[data-testid=ws-dialog-name]", "tb/counter_tb.sv");
    await page.click("[data-testid=ws-dialog-ok]");
    await page.waitForSelector("[data-testid=ws-editor][data-path='tb/counter_tb.sv']");
    const text = await editorText(page);
    assert(/counter dut \(/.test(text) && text.includes(".clk(clk)") && text.includes("always #5 clk = ~clk;"), text.slice(0, 400));
    await page.waitForSelector("[data-testid=tb-row][data-path='tb/counter_tb.sv']");
    const s = await tbRun(page, "tb/counter_tb.sv");
    runCount++;
    assert(s.outcome === "completed" && s.verdict === "INCOMPLETE", JSON.stringify(s));
    await shot(page, "vf-01-new-testbench");
    return `${name}, ${s.verdict}`;
  });

  await run("passing testbench with several cases: PASS, each case listed, the report counts 3 self-checks passed", async () => {
    await openFile(page, "tb/counter_tb.sv");
    await setText(
      page,
      tb(
        "counter_tb",
        '        repeat (2) @(negedge clk);\n        if (q == 2) $display("PASS: two"); else $display("FAIL: two q=%0d", q);\n        repeat (3) @(negedge clk);\n        if (q == 5) $display("PASS: five"); else $display("FAIL: five q=%0d", q);\n        repeat (10) @(negedge clk);\n        if (q == 15) $display("PASS: fifteen"); else $display("FAIL: fifteen q=%0d", q);',
      ),
    );
    const s = await tbRun(page, "tb/counter_tb.sv");
    runCount++;
    assert(s.outcome === "completed" && s.verdict === "PASS", JSON.stringify(s));
    const checks = await page.innerText("[data-testid=ws-sim-checks]");
    assert(/two/.test(checks) && /five/.test(checks) && /fifteen/.test(checks), checks);
    await page.click("[data-testid=output-tab-report]");
    await page.waitForSelector("[data-testid=ws-report]");
    const totals = await page.innerText("[data-testid=ws-report-totals]");
    assert(totals.includes("3 passed, 0 failed"), totals);
    assert((await page.innerText("[data-testid=ws-report-testbench]")) === "tb/counter_tb.sv", "report testbench");
    const r = await lastRun(id, runCount);
    assert(r.testbench === "tb/counter_tb.sv" && r.verdict === "PASS" && r.summary.report.totals.selfCheck.passed === 3, JSON.stringify({ tb: r.testbench, v: r.verdict }));
    await shot(page, "vf-02-report-pass");
    return totals.split("\n")[0];
  });

  await run("failing testbench (a second testbench in the same design): FAIL, the failing case named, stored with its testbench", async () => {
    await newFile(page, "tb/wrap_tb.sv", tb("wrap_tb", '        repeat (16) @(negedge clk);\n        if (q == 0) $display("PASS: wraps to 0"); else $display("FAIL: wrap q=%0d", q);\n        if (q == 16) $display("PASS: reaches 16"); else $display("FAIL: reaches 16, q=%0d", q);'));
    await page.waitForSelector("[data-testid=tb-row][data-path='tb/wrap_tb.sv']");
    const s = await tbRun(page, "tb/wrap_tb.sv");
    runCount++;
    assert(s.outcome === "completed" && s.verdict === "FAIL", JSON.stringify(s));
    assert((await page.innerText("[data-testid=ws-sim-checks]")).includes("reaches 16"), "failing case not named");
    assert((await page.getAttribute("[data-testid=tb-row][data-path='tb/wrap_tb.sv']", "data-selected")) === "true", "running a testbench didn't select it");
    const r = await lastRun(id, runCount);
    assert(r.testbench === "tb/wrap_tb.sv" && r.verdict === "FAIL" && r.summary.report.totals.selfCheck.failed === 1, JSON.stringify({ tb: r.testbench, v: r.verdict }));
    return "FAIL: reaches 16";
  });

  await run("multiple testbenches: each keeps its own last result; the selected one is what Simulate runs", async () => {
    const dot = (p) => page.getAttribute(`[data-testid=tb-row][data-path="${p}"] [data-testid=tb-last]`, "data-verdict");
    assert((await dot("tb/counter_tb.sv")) === "PASS" && (await dot("tb/wrap_tb.sv")) === "FAIL", `${await dot("tb/counter_tb.sv")} ${await dot("tb/wrap_tb.sv")}`);
    await page.check("[data-testid=tb-row][data-path='tb/counter_tb.sv'] [data-testid=tb-select]");
    const s = await simulate(page);
    runCount++;
    assert(s.verdict === "PASS", JSON.stringify(s));
    const r = await lastRun(id, runCount);
    assert(r.testbench === "tb/counter_tb.sv", r.testbench);
    await save(page);
    const cfg = JSON.parse((await designRow(id)).files["chiplab.project.json"]);
    assert(cfg.testbench === "tb/counter_tb.sv", JSON.stringify(cfg.testbench));
    await shot(page, "vf-03-two-testbenches");
    return "PASS / FAIL kept apart";
  });

  await run("immediate assertions: passed, failed (a $error), and not executed are told apart and stored per assertion", async () => {
    await newFile(
      page,
      "tb/assert_tb.sv",
      tb("assert_tb", '        a_reset: assert (q == 0);\n        repeat (4) @(negedge clk);\n        if (q == 15) assert (q == 0);\n        a_five: assert (q == 5) else $error("q was %0d", q);'),
    );
    const s = await tbRun(page, "tb/assert_tb.sv");
    runCount++;
    assert(s.outcome === "completed" && s.verdict === "FAIL", JSON.stringify(s));
    const ui = await assertionsUi(page);
    const st = ui.map((a) => `${a.line}:${a.status}`).join(" ");
    assert(ui.length === 3 && ui[0].status === "passed" && ui[1].status === "not-executed" && ui[2].status === "failed", st);
    assert((await page.innerText("[data-testid=ws-sim-stdout]")).includes("q was 4"), "the $error message is missing");
    const r = await lastRun(id, runCount);
    const rows = await assertRows(r.id);
    assert(rows.length === 3, `${rows.length} rows`);
    assert(rows[0].label === "a_reset" && rows[0].status === "passed" && rows[0].pass_count === 1 && rows[0].fail_count === 0, JSON.stringify(rows[0]));
    assert(rows[1].status === "not-executed" && rows[1].pass_count === 0, JSON.stringify(rows[1]));
    assert(rows[2].label === "a_five" && rows[2].status === "failed" && rows[2].fail_count === 1, JSON.stringify(rows[2]));
    await page.click("[data-testid=output-tab-report]");
    const at = await page.innerText("[data-testid=ws-report-assert-totals]");
    assert(at.includes("3 found · 1 passed · 1 failed · 1 not executed · 0 not supported"), at);
    await shot(page, "vf-04-assertions");
    return st;
  });

  await run("immediate assertions only, all holding: PASS, because each one was seen to run", async () => {
    await openFile(page, "tb/assert_tb.sv");
    await setText(page, tb("assert_tb", '        repeat (4) @(negedge clk);\n        a_four: assert (q == 4) else $error("q was %0d", q);'));
    const s = await tbRun(page, "tb/assert_tb.sv");
    runCount++;
    assert(s.outcome === "completed" && s.verdict === "PASS", JSON.stringify(s));
    const ui = await assertionsUi(page);
    assert(ui.length === 1 && ui[0].status === "passed", JSON.stringify(ui));
    return "PASS from 1 assertion";
  });

  await run("concurrent assertion: refused before running, listed as not supported, never as passed; no verdict", async () => {
    await openFile(page, "tb/assert_tb.sv");
    await setText(page, tb("assert_tb", "        repeat (4) @(negedge clk);").replace("always #5 clk = ~clk;", "always #5 clk = ~clk;\n    a_rst: assert property (@(posedge clk) rst |-> q == 0);"));
    const s = await tbRun(page, "tb/assert_tb.sv");
    runCount++;
    assert(s.outcome === "unsupported" && s.verdict === null, JSON.stringify(s));
    const ui = await page.$$eval("[data-testid=ws-assertion]", (els) => els.map((e) => e.getAttribute("data-status")));
    assert(ui.includes("unsupported") && !ui.includes("passed"), ui.join());
    const r = await lastRun(id, runCount);
    assert(r.status === "unsupported" && r.verdict === null, r.status);
    const rows = await assertRows(r.id);
    assert(rows.length === 1 && rows[0].kind === "concurrent" && rows[0].status === "unsupported" && rows[0].pass_count === 0, JSON.stringify(rows));
    await shot(page, "vf-05-concurrent-unsupported");
    return "unsupported";
  });

  await run("unsupported syntax ($assertoff, a deferred assertion): refused and named, not run", async () => {
    await openFile(page, "tb/assert_tb.sv");
    await setText(page, tb("assert_tb", "        $assertoff;\n        repeat (4) @(negedge clk);\n        assert final (q == 4);"));
    const s = await tbRun(page, "tb/assert_tb.sv");
    runCount++;
    assert(s.outcome === "unsupported" && s.verdict === null, JSON.stringify(s));
    const out = await page.innerText("[data-testid=ws-sim-output]");
    assert(/\$assertoff/.test(out) && /deferred/i.test(out), out.slice(0, 500));
    const r = await lastRun(id, runCount);
    assert(r.status === "unsupported", r.status);
    return "refused";
  });

  await run("timeout: a testbench that never ends stops at the time limit and is stored as timed out", async () => {
    await openFile(page, "tb/assert_tb.sv");
    // A loop that never advances simulated time: only the real-time limit can end it.
    await setText(page, tb("assert_tb", "        while (1) spin = ~spin;").replace("logic [3:0] q;", "logic [3:0] q;\n    logic spin = 0;"));
    await page.fill("[data-testid=ws-timeout]", "5");
    await page.click("[data-testid=inspector-project]");
    const t = Date.now();
    const s = await tbRun(page, "tb/assert_tb.sv");
    runCount++;
    const r = await lastRun(id, runCount);
    assert(r.status === "timeout" && s.outcome === "timeout", `${r.status} (${JSON.stringify(s)})`);
    assert(s.verdict === null || s.verdict === "INCOMPLETE", JSON.stringify(s));
    await page.fill("[data-testid=ws-timeout]", "15");
    return `${r.status} after ${((Date.now() - t) / 1000).toFixed(1)} s`;
  });

  await run("cancelled: Stop ends a running testbench; stored as cancelled with its testbench", async () => {
    await page.fill("[data-testid=ws-timeout]", "60");
    await page.click("[data-testid=tb-row][data-path='tb/assert_tb.sv'] [data-testid=tb-run]");
    await page.waitForSelector("[data-testid=ws-stop]");
    await page.waitForFunction(() => /Running the simulation/.test(document.querySelector("[data-testid=ws-status]")?.textContent ?? ""), null, { timeout: 30000 });
    await page.click("[data-testid=ws-stop]");
    await idle(page, 10000);
    runCount++;
    const r = await lastRun(id, runCount);
    assert(r.status === "cancelled" && r.testbench === "tb/assert_tb.sv", JSON.stringify({ s: r.status, tb: r.testbench }));
    await page.fill("[data-testid=ws-timeout]", "15");
    await save(page);
    return "cancelled";
  });

  await run("history retrieval: after a reload, runs list with their testbench; a past run shows its report, assertions and log", async () => {
    await openDesign(page, id);
    await page.click("[data-testid=output-tab-history]");
    await page.waitForSelector("[data-testid=ws-history-row]");
    const n = await page.locator("[data-testid=ws-history-row]").count();
    assert(n === runCount, `${n} listed, ${runCount} run`);
    await page.click("[data-testid=ws-history-row][data-testbench='tb/assert_tb.sv'][data-verdict=FAIL] >> nth=0");
    await page.waitForSelector("[data-testid=ws-history] ~ div [data-testid=ws-report], [data-testid=ws-report]");
    await page.waitForFunction(() => document.querySelectorAll("[data-testid=ws-assertion]").length === 3, null, { timeout: 10000 });
    const st = await page.$$eval("[data-testid=ws-assertion]", (els) => els.map((e) => e.getAttribute("data-status")));
    assert(st.join() === "passed,not-executed,failed", st.join());
    await page.waitForFunction(() => /TEST RESULT: FAIL/.test(document.querySelector("[data-testid=ws-history-log]")?.textContent ?? ""), null, { timeout: 10000 });
    await shot(page, "vf-06-history-report");
    return `${n} runs`;
  });

  await run("history filter: only one testbench's runs, from the list or from the testbench's Runs button", async () => {
    await page.selectOption("[data-testid=ws-history-filter]", "tb/wrap_tb.sv");
    const tbs = await page.$$eval("[data-testid=ws-history-row]", (els) => els.map((e) => e.getAttribute("data-testbench")));
    assert(tbs.length === 1 && tbs[0] === "tb/wrap_tb.sv", tbs.join());
    await page.selectOption("[data-testid=ws-history-filter]", "");
    await page.click("[data-testid=tb-row][data-path='tb/counter_tb.sv'] [data-testid=tb-history]");
    await page.waitForFunction(() => document.querySelector("[data-testid=ws-history-filter]")?.value === "tb/counter_tb.sv");
    const tbs2 = await page.$$eval("[data-testid=ws-history-row]", (els) => els.map((e) => e.getAttribute("data-testbench")));
    assert(tbs2.length === 3 && tbs2.every((t) => t === "tb/counter_tb.sv"), tbs2.join());
    await page.selectOption("[data-testid=ws-history-filter]", "");
    return `${tbs2.length} runs of counter_tb`;
  });

  await run("compare two runs: a PASS and a FAIL side by side with their totals", async () => {
    const pass = page.locator("[data-testid=ws-history-row][data-testbench='tb/counter_tb.sv'][data-verdict=PASS]").first();
    const fail = page.locator("[data-testid=ws-history-row][data-testbench='tb/wrap_tb.sv'][data-verdict=FAIL]").first();
    await pass.locator("xpath=..").locator("[data-testid=ws-history-compare]").check();
    await fail.locator("xpath=..").locator("[data-testid=ws-history-compare]").check();
    await page.waitForSelector("[data-testid=ws-compare]");
    const t = await page.innerText("[data-testid=ws-compare]");
    assert(t.includes("tb/counter_tb.sv") && t.includes("tb/wrap_tb.sv") && t.includes("PASS") && t.includes("FAIL") && t.includes("3 / 0") && t.includes("1 / 1"), t);
    await shot(page, "vf-07-compare");
    return "compared";
  });

  await run("rerun: a past run runs again with its own testbench and settings and adds a new run", async () => {
    await page.click("[data-testid=ws-history-row][data-testbench='tb/wrap_tb.sv'] >> nth=0");
    await page.click("[data-testid=ws-history-rerun]");
    await page.waitForSelector("[data-testid=ws-stop]", { timeout: 5000 }).catch(() => {});
    await idle(page);
    runCount++;
    const r = await lastRun(id, runCount);
    assert(r.testbench === "tb/wrap_tb.sv" && r.verdict === "FAIL", JSON.stringify({ tb: r.testbench, v: r.verdict }));
    return "rerun stored";
  });

  await run("report export: Markdown and JSON downloads hold the same totals as the screen", async () => {
    await page.click("[data-testid=tb-row][data-path='tb/counter_tb.sv'] [data-testid=tb-run]");
    await page.waitForSelector("[data-testid=ws-stop]", { timeout: 5000 }).catch(() => {});
    await idle(page);
    runCount++;
    await page.click("[data-testid=output-tab-report]");
    const [md] = await Promise.all([page.waitForEvent("download"), page.click("[data-testid=ws-report-md]")]);
    const mdText = fs.readFileSync(await md.path(), "utf8");
    assert(/PASS/.test(mdText) && /tb\/counter_tb\.sv/.test(mdText) && /3 passed, 0 failed/.test(mdText), mdText.slice(0, 600));
    const [js] = await Promise.all([page.waitForEvent("download"), page.click("[data-testid=ws-report-json]")]);
    const j = JSON.parse(fs.readFileSync(await js.path(), "utf8"));
    assert(j.verdict === "PASS" && j.totals.selfCheck.passed === 3 && j.testbench === "tb/counter_tb.sv", JSON.stringify(j).slice(0, 300));
    return `${md.suggestedFilename()}, ${js.suggestedFilename()}`;
  });

  await run("another user can't see this user's assertion results (RLS); the owner can", async () => {
    const other = await newContext();
    const p2 = await other.newPage();
    await signIn(p2, "ravi.verify@example.test", "ravi_verify");
    await other.close();
    const seen = async (mail) => {
      const uid = (await sql("select id from auth.users where email = $1", [mail]))[0].id;
      const c = await mock.pool.connect();
      try {
        await c.query("begin");
        await c.query("set local role authenticated");
        await c.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: uid, role: "authenticated" })]);
        const n = (await c.query("select a.id from public.chip_lab_run_assertions a where a.design_id = $1", [id])).rows.length;
        let wrote = "refused";
        try {
          await c.query("savepoint s");
          await c.query("update public.chip_lab_run_assertions set status = 'passed' where design_id = $1", [id]);
          wrote = "allowed";
        } catch {
          await c.query("rollback to savepoint s");
        }
        await c.query("rollback");
        return { n, wrote };
      } finally {
        c.release();
      }
    };
    const own = await seen(email);
    const theirs = await seen("ravi.verify@example.test");
    assert(own.n > 0 && theirs.n === 0 && own.wrote === "refused" && theirs.wrote === "refused", JSON.stringify({ own, theirs }));
    return `owner sees ${own.n}, other sees ${theirs.n}; direct updates refused`;
  });

  await run("no page errors", async () => {
    assert(!errors.length, errors.slice(0, 5).join("\n"));
  });

  await browser.close();
  server.close();
  await mock.stop();
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  if (process.env.RESULTS_JSON) fs.writeFileSync(process.env.RESULTS_JSON, JSON.stringify(results, null, 2));
  process.exit(failed.length ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
