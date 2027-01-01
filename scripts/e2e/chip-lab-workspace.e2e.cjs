/* eslint-disable */
/**
 * Browser acceptance test for the Chip Lab HDL workspace (Phase 1 of the design and verification environment).
 *
 *   npm run build:accounts-e2e && npm run e2e:chip-lab-workspace      (ONLY=<regex>, SHOTS_DIR=<dir>)
 *
 * Same set-up as the other Chip Lab tests: the static site plus mock-supabase.cjs, which runs the real migrations,
 * RLS and storage policies on a throwaway PostgreSQL. Compiling and simulating use the real WebAssembly engine in
 * the page's Web Workers (nothing is mocked). Covers the Phase 1 brief's tests 1-14 through the UI, plus file and
 * folder management, settings, run history and the phone layout.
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

  console.log(`Chip Lab HDL workspace e2e against ${BASE}`);
  const email = "meera.workspace@example.test";
  const ctx = await newContext();
  const page = await ctx.newPage();
  let id;
  let multiId;

  await run("1. basic Verilog module: a template opens in the workspace with its files, roles and Verilog-2005 mode", async () => {
    await signIn(page, email, "meera_ws");
    id = await createDesign(page, "AND gate project", "and_gate");
    const files = await page.$$eval("[data-testid=explorer-file]", (els) => els.map((e) => e.getAttribute("data-path")));
    assert([...files].sort().join() === "and_gate.v,and_gate_tb.v", files.join());
    const tabs = await page.$$eval("[data-testid=ws-tab]", (els) => els.map((e) => e.getAttribute("data-path")));
    assert(tabs.includes("and_gate.v") && tabs.includes("and_gate_tb.v"), `tabs ${tabs}`);
    assert((await page.getAttribute("[data-testid=ws-editor]", "data-mode")) === "verilog-2005", "not the Verilog-2005 mode");
    assert((await page.innerText("[data-testid=ws-mode]")) === "Verilog-2005", "status bar mode");
    assert((await page.innerText("[data-testid=inspector-file-role]")).length > 0, "no role shown");
    await shot(page, "ws-01-template");
    return "2 files, 2 tabs, Verilog-2005";
  });

  await run("7. successful compile: classified as compiled, recorded with its log; never shown as a simulation pass", async () => {
    const cls = await compile(page);
    assert(cls === "success", `class ${cls}`);
    assert(!(await page.locator("[data-testid=ws-sim-verdict]").count()), "a verdict was shown after only compiling");
    const runs = await waitRuns(id, 1);
    const r = runs[runs.length - 1];
    assert(r.kind === "compile" && r.status === "success" && r.verdict === null && r.log_path, JSON.stringify(r));
    const obj = await sql("select name from storage.objects where bucket_id = 'chip-lab-logs' and name = $1", [r.log_path]);
    assert(obj.length === 1, "log not in storage");
    await shot(page, "ws-02-compiled");
    return `run ${r.id.slice(0, 8)}, log stored`;
  });

  await run("9. successful simulation: testbench runs, PASS from its own checks, exit code, stdout, waveform", async () => {
    const s = await simulate(page);
    assert(s.outcome === "completed" && s.verdict === "PASS", JSON.stringify(s));
    assert((await page.innerText("[data-testid=ws-sim-stdout]")).includes("PASS: a=1 b=1"), "stdout");
    assert((await page.innerText("[data-testid=ws-sim-exit]")) === "0", "exit code");
    await page.click("[data-testid=output-tab-waveform]");
    await page.waitForSelector("[data-testid=output-tab-waveform][aria-selected=true]");
    assert(!(await page.locator("[data-testid=ws-no-wave]").count()), "no waveform");
    const runs = await waitRuns(id, 2);
    const r = runs[runs.length - 1];
    assert(r.kind === "simulate" && r.status === "completed" && r.verdict === "PASS" && r.exit_code === 0, JSON.stringify(r));
    await shot(page, "ws-03-simulated");
    return "PASS, exit 0";
  });

  await run("10. failed simulation: a wrong design is FAIL, not a pass, and the run is stored as FAIL", async () => {
    await openFile(page, "and_gate.v");
    await setText(page, (await editorText(page)).replace("assign y = a & b;", "assign y = a | b;"));
    const s = await simulate(page);
    assert(s.outcome === "completed" && s.verdict === "FAIL", JSON.stringify(s));
    const runs = await waitRuns(id, 3);
    assert(runs[runs.length - 1].verdict === "FAIL", "stored verdict");
    await setText(page, (await editorText(page)).replace("assign y = a | b;", "assign y = a & b;"));
    return "FAIL";
  });

  await run("3. SystemVerilog module in a .sv file: own mode, SV standard picked, compiles and simulates", async () => {
    multiId = await createDesign(page, "Counter project");
    for (const p of await page.$$eval("[data-testid=explorer-file]", (els) => els.map((e) => e.getAttribute("data-path")))) {
      await page.click(`[data-testid=explorer-file][data-path="${p}"]`);
      await page.click("[data-testid=explorer-delete]");
      await page.click("[data-testid=ws-delete-dialog-confirm]");
    }
    await newFile(page, "rtl/counter.sv", "module counter #(parameter int N = 4) (\n    input  logic clk, rst,\n    output logic [N-1:0] q\n);\n    always_ff @(posedge clk) begin\n        if (rst) q <= '0;\n        else q <= q + 1'b1;\n    end\nendmodule\n");
    assert((await page.getAttribute("[data-testid=ws-editor]", "data-mode")) === "systemverilog", "not the SV mode");
    assert((await page.innerText("[data-testid=inspector-file-language]")) === "SystemVerilog", "language label");
    await newFile(
      page,
      "tb/counter_tb.sv",
      "`timescale 1ns/1ps\nmodule counter_tb;\n    logic clk = 0, rst = 1;\n    logic [3:0] q;\n    counter dut (.clk, .rst, .q);\n    always #5 clk = ~clk;\n    initial begin\n        $dumpfile(\"wave.vcd\"); $dumpvars(0, counter_tb);\n        @(negedge clk) rst = 0;\n        repeat (5) @(negedge clk);\n        assert (q == 5) else $error(\"q was %0d\", q);\n        if (q == 5) $display(\"PASS: q=%0d\", q);\n        $finish;\n    end\nendmodule\n",
    );
    const cls = await compile(page);
    assert(cls === "success", `compile ${cls}`);
    const s = await simulate(page);
    assert(s.outcome === "completed" && s.verdict === "PASS", JSON.stringify(s));
    const runs = await runsOf(multiId);
    assert(runs[runs.length - 1].config.generation === "2012", "the run doesn't say which standard it used");
    await save(page);
    const row = await designRow(multiId);
    assert(Object.keys(row.files).sort().join() === "rtl/counter.sv,tb/counter_tb.sv", Object.keys(row.files).join());
    await shot(page, "ws-04-systemverilog");
    return "SV compiled + PASS, deletions saved";
  });

  await run("2. multiple dependent files: a header with `include, a package and a second module, with macros and a parameter", async () => {
    await newFile(page, "include/widths.svh", "`ifndef WIDTHS_SVH\n`define WIDTHS_SVH\n`define W 4\n`endif\n");
    await newFile(page, "rtl/pkg.sv", "package calc_pkg;\n    function automatic int twice(int x); return 2 * x; endfunction\nendpackage\n");
    await newFile(page, "rtl/doubler.sv", "`include \"widths.svh\"\nmodule doubler import calc_pkg::*; (input logic [`W-1:0] a, output logic [`W:0] y);\n    assign y = twice(a);\nendmodule\n");
    await page.fill("[data-testid=ws-include-dirs]", "include");
    await page.selectOption("[data-testid=ws-top]", "counter");
    await page.fill("[data-testid=ws-parameters]", "N=8");
    await page.fill("[data-testid=ws-sim-parameters]", "dut.N=8");
    await page.fill("[data-testid=ws-plusargs]", "+GREETING=hi");
    await page.click("[data-testid=inspector-project]");
    await openFile(page, "tb/counter_tb.sv");
    await setText(
      page,
      "`timescale 1ns/1ps\nmodule counter_tb;\n    logic clk = 0, rst = 1;\n    logic [7:0] q;\n    logic [4:0] y;\n    string g;\n    counter dut (.clk, .rst, .q);\n    doubler dd (.a(4'd6), .y);\n    always #5 clk = ~clk;\n    initial begin\n        if ($value$plusargs(\"GREETING=%s\", g)) $display(\"greeting %s\", g);\n        @(negedge clk) rst = 0;\n        repeat (5) @(negedge clk);\n        #1;\n        if (y == 12) $display(\"PASS: doubler\"); else $display(\"FAIL: y=%0d\", y);\n        $finish;\n    end\nendmodule\n",
    );
    const cls = await compile(page);
    assert(cls === "success", `compile ${cls}: ${await page.innerText("[data-testid=ws-compile-stderr]")}`);
    const s = await simulate(page);
    assert(s.verdict === "PASS", JSON.stringify(s));
    assert((await page.innerText("[data-testid=ws-sim-stdout]")).includes("greeting hi"), "plusarg not passed");
    await save(page);
    const row = await designRow(multiId);
    const cfg = JSON.parse(row.files["chiplab.project.json"]);
    assert(cfg.includeDirs[0] === "include" && cfg.parameters.N === "8" && cfg.simParameters["dut.N"] === "8" && cfg.top === "counter" && cfg.plusargs[0] === "+GREETING=hi", JSON.stringify(cfg));
    return `${Object.keys(row.files).length} files, settings saved`;
  });

  await run("4. missing module: elaboration error, linked to the file and line", async () => {
    await openFile(page, "rtl/counter.sv");
    await setText(page, (await editorText(page)).replace("endmodule", "    adder_missing u0 (.a(q));\nendmodule"));
    const cls = await compile(page);
    assert(cls === "elaboration-error", `class ${cls}`);
    await page.click("[data-testid=output-tab-problems]");
    const probs = await page.$$eval("[data-testid=ws-problem]", (els) => els.map((e) => `${e.getAttribute("data-severity")} ${e.getAttribute("data-path")}:${e.getAttribute("data-line")} ${e.innerText}`));
    assert(probs.some((p) => p.includes("rtl/counter.sv:9")), probs.join("\n"));
    await setText(page, (await editorText(page)).replace("    adder_missing u0 (.a(q));\n", ""));
    return probs[0].slice(0, 90);
  });

  await run("5. syntax error: classified as a syntax error; clicking it and F8 move the editor to the line", async () => {
    await openFile(page, "rtl/counter.sv");
    await setText(page, (await editorText(page)).replace("else q <= q + 1'b1;", "else q <= q + ;"));
    const cls = await compile(page);
    assert(cls === "syntax-error", `class ${cls}`);
    await page.click("[data-testid=output-tab-problems]");
    await openFile(page, "rtl/pkg.sv");
    await page.click("[data-testid=ws-problem][data-path='rtl/counter.sv'] button");
    await page.waitForSelector("[data-testid=ws-editor][data-path='rtl/counter.sv']");
    await page.waitForSelector("[data-testid=ws-editor] [data-focus-line=true]");
    const line = await page.evaluate(() => {
      const v = document.querySelector("[data-testid=ws-editor] .cm-content").cmTile.view;
      return v.state.doc.lineAt(v.state.selection.main.head).number;
    });
    assert(line === 7, `cursor on line ${line}`);
    assert((await page.locator("[data-testid=ws-editor] [data-diagnostic=error]").count()) >= 1, "no error mark");
    await openFile(page, "rtl/pkg.sv");
    await page.keyboard.press("F8");
    await page.waitForSelector("[data-testid=ws-editor][data-path='rtl/counter.sv']");
    assert(await page.locator("[data-testid=explorer-file][data-path='rtl/counter.sv'] [aria-label='has errors']").count(), "no error dot in the explorer");
    await setText(page, (await editorText(page)).replace("else q <= q + ;", "else q <= q + 1'b1;"));
    await shot(page, "ws-05-syntax-error");
    return `line ${line}`;
  });

  await run("6. missing include: preprocessor error pointing at the `include line", async () => {
    await openFile(page, "rtl/doubler.sv");
    await setText(page, (await editorText(page)).replace('`include "widths.svh"', '`include "nope.svh"\n`include "widths.svh"'));
    const cls = await compile(page);
    assert(cls === "preprocess-error", `class ${cls}`);
    await page.click("[data-testid=output-tab-problems]");
    const p = await page.$$eval("[data-testid=ws-problem]", (els) => els.map((e) => `${e.getAttribute("data-path")}:${e.getAttribute("data-line")}`));
    assert(p.includes("rtl/doubler.sv:1"), p.join());
    await setText(page, (await editorText(page)).replace('`include "nope.svh"\n', ""));
    return p[0];
  });

  await run("8. failed compile is recorded and a simulation of broken code says it didn't compile (not a fail of the test)", async () => {
    await openFile(page, "rtl/counter.sv");
    await setText(page, (await editorText(page)).replace("endmodule", "endmodul"));
    const s = await simulate(page);
    assert(s.outcome === "compile-failed" && s.verdict === null, JSON.stringify(s));
    const runs = await runsOf(multiId);
    const r = runs[runs.length - 1];
    assert(r.status === "compile-failed" && r.errors > 0, JSON.stringify({ s: r.status, e: r.errors }));
    await setText(page, (await editorText(page)).replace("endmodul\n", "endmodule\n"));
    return `${r.errors} error(s)`;
  });

  await run("unsupported SystemVerilog is refused honestly: a concurrent assertion is not run and not passed", async () => {
    await openFile(page, "tb/counter_tb.sv");
    const before = await editorText(page);
    await setText(page, before.replace("always #5 clk = ~clk;", "always #5 clk = ~clk;\n    a_rst: assert property (@(posedge clk) rst |-> q == 0);"));
    const s = await simulate(page);
    assert(s.outcome === "unsupported" && s.verdict === null, JSON.stringify(s));
    const runs = await runsOf(multiId);
    assert(runs[runs.length - 1].status === "unsupported", runs[runs.length - 1].status);
    await setText(page, before);
    return "not run";
  });

  await run("11. cancelled simulation: Stop ends a run that never finishes; stored as cancelled", async () => {
    await openFile(page, "tb/counter_tb.sv");
    const before = await editorText(page);
    await setText(page, before.replace("$finish;", "forever #1 g = g;"));
    await page.fill("[data-testid=ws-timeout]", "60");
    await page.click("[data-testid=ws-simulate]");
    await page.waitForSelector("[data-testid=ws-stop]");
    await page.waitForFunction(() => /Running the simulation/.test(document.querySelector("[data-testid=ws-status]")?.textContent ?? ""), null, { timeout: 30000 });
    // The page still responds while the simulator runs in its worker.
    await page.click("[data-testid=output-tab-history]");
    await page.click("[data-testid=ws-stop]");
    await idle(page, 10000);
    await page.click("[data-testid=output-tab-simulation]");
    assert((await page.getAttribute("[data-testid=ws-sim-status]", "data-outcome")) === "cancelled", "not cancelled");
    const runs = await runsOf(multiId);
    assert(runs[runs.length - 1].status === "cancelled", runs[runs.length - 1].status);
    await setText(page, before);
    return "cancelled";
  });

  await run("12. large source file (~300,000 characters) opens, compiles and saves", async () => {
    let body = "module big_rom (input logic [15:0] addr, output logic [31:0] data);\n    always_comb begin\n        case (addr)\n";
    let i = 0;
    while (body.length < 300000) body += `            16'd${i}: data = 32'h${((i * 2654435761) >>> 0).toString(16).padStart(8, "0")};\n`, i++;
    body += "            default: data = '0;\n        endcase\n    end\nendmodule\n";
    await newFile(page, "rtl/big_rom.sv", body);
    const cls = await compile(page);
    assert(cls === "success", `class ${cls}`);
    await save(page);
    const row = await designRow(multiId);
    assert(row.files["rtl/big_rom.sv"].length === body.length, "saved length");
    return `${body.length.toLocaleString()} chars, ${i} lines`;
  });

  await run("files and folders: new folder, rename a file, delete a file; tabs and unsaved markers follow", async () => {
    await page.click("[data-testid=explorer-new-folder]");
    await page.selectOption("[data-testid=ws-dialog-folder]", "");
    await page.fill("[data-testid=ws-dialog-name]", "docs");
    await page.click("[data-testid=ws-dialog-ok]");
    await page.waitForSelector("[data-testid=explorer-folder][data-path=docs]");
    await newFile(page, "docs/spec.md");
    assert((await page.innerText("[data-testid=inspector-file-role]")) === "Specification", "md role");
    await page.click("[data-testid=explorer-file][data-path='rtl/big_rom.sv']");
    await page.click("[data-testid=explorer-rename]");
    await page.fill("[data-testid=ws-dialog-name]", "rtl/rom.sv");
    await page.click("[data-testid=ws-dialog-ok]");
    await page.waitForSelector("[data-testid=explorer-file][data-path='rtl/rom.sv']");
    assert(await page.locator("[data-testid=ws-tab][data-path='rtl/rom.sv']").count(), "tab not renamed");
    assert(await page.locator("[data-testid=ws-tab][data-path='rtl/rom.sv'] [data-testid=ws-tab-dirty]").count(), "renamed file not marked unsaved");
    await page.click("[data-testid=explorer-file][data-path='rtl/rom.sv']");
    await page.click("[data-testid=explorer-delete]");
    await page.click("[data-testid=ws-delete-dialog-confirm]");
    await page.waitForSelector("[data-testid=explorer-file][data-path='rtl/rom.sv']", { state: "detached" });
    await save(page);
    const row = await designRow(multiId);
    assert(!("rtl/rom.sv" in row.files) && !("rtl/big_rom.sv" in row.files) && "docs/spec.md" in row.files, Object.keys(row.files).join());
    assert(JSON.parse(row.files["chiplab.project.json"]).folders.includes("docs"), "folder not kept");
    return Object.keys(row.files).sort().join(", ");
  });

  await run("13. autosave: with autosave on, an edit reaches the account without pressing Save", async () => {
    await page.check("[data-testid=design-autosave]");
    await openFile(page, "docs/spec.md");
    await setText(page, "# Counter\n\nCounts clock edges.\n");
    await page.waitForSelector("[data-testid=ws-save-status][data-kind=saved]", { timeout: 20000 });
    const row = await designRow(multiId);
    assert(row.files["docs/spec.md"].includes("Counts clock edges"), "not autosaved");
    await page.uncheck("[data-testid=design-autosave]");
    return `version ${row.version_number}`;
  });

  await run("browser draft: unsaved edits survive a reload and can be discarded", async () => {
    await openFile(page, "docs/spec.md");
    await setText(page, "# Counter\n\nDraft only.\n");
    await page.waitForSelector("[data-testid=ws-save-status][data-kind=draft]", { timeout: 10000 });
    await openDesign(page, multiId);
    await page.waitForSelector("[data-testid=ws-notice] >> text=Restored your unsaved draft");
    await openFile(page, "docs/spec.md");
    assert((await editorText(page)).includes("Draft only."), "draft not restored");
    await page.click("[data-testid=ws-discard-draft]");
    await openFile(page, "docs/spec.md");
    assert((await editorText(page)).includes("Counts clock edges"), "discard didn't restore the saved copy");
    return "restored, then discarded";
  });

  await run("14. reopen a saved project: files, folders, settings and run history come back; a stored log opens", async () => {
    await openDesign(page, multiId);
    const files = await page.$$eval("[data-testid=explorer-file]", (els) => els.map((e) => e.getAttribute("data-path")));
    assert(files.includes("include/widths.svh") && files.includes("docs/spec.md") && !files.includes("chiplab.project.json"), files.join());
    assert((await page.inputValue("[data-testid=ws-parameters]")) === "N=8", "parameters not restored");
    await page.click("[data-testid=output-tab-history]");
    await page.waitForSelector("[data-testid=ws-history-row]");
    const n = await page.locator("[data-testid=ws-history-row]").count();
    assert(n >= 8, `only ${n} runs listed`);
    // The latest completed simulation (the list is newest first): the doubler run, which passed.
    await page.click("[data-testid=ws-history-row][data-kind=simulate][data-status=completed] >> nth=0");
    await page.waitForFunction(() => /SIMULATION LOG|simulation log/i.test(document.querySelector("[data-testid=ws-history-log]")?.textContent ?? ""), null, { timeout: 10000 });
    const log = await page.innerText("[data-testid=ws-history-log]");
    assert(log.includes("TEST RESULT: PASS") && log.includes("[stdout]"), log.slice(0, 300));
    await shot(page, "ws-06-history");
    return `${n} runs`;
  });

  await run("another user can't see this user's runs or logs (RLS)", async () => {
    const other = await newContext();
    const p2 = await other.newPage();
    await signIn(p2, "kiran.workspace@example.test", "kiran_ws");
    const uid = (await sql("select id from auth.users where email = $1", ["kiran.workspace@example.test"]))[0].id;
    const c = await mock.pool.connect();
    let seen;
    try {
      await c.query("begin");
      await c.query("set local role authenticated");
      await c.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: uid, role: "authenticated" })]);
      const runs = (await c.query("select id from public.chip_lab_runs where design_id = $1", [multiId])).rows.length;
      const logs = (await c.query("select name from storage.objects where bucket_id = 'chip-lab-logs'")).rows.length;
      seen = { runs, logs };
      await c.query("rollback");
    } finally {
      c.release();
    }
    await other.close();
    const own = (await runsOf(multiId)).length;
    assert(own > 0 && seen.runs === 0 && seen.logs === 0, JSON.stringify({ own, ...seen }));
    return `owner has ${own} runs; the other user sees ${seen.runs} runs and ${seen.logs} logs`;
  });

  await run("simple view keeps working and the choice is remembered; back to the workspace", async () => {
    await openDesign(page, id);
    await page.click("[data-testid=design-view-toggle]");
    await page.waitForSelector("[data-testid=verilog-editor][data-ready=true]", { timeout: 20000 });
    await page.reload();
    await page.waitForSelector("[data-testid=verilog-editor][data-ready=true]", { timeout: 20000 });
    await page.click("[data-testid=design-view-toggle]");
    await ready(page);
    return "toggled both ways";
  });

  await run("phone layout: no sideways scroll; Files and Settings open as panels; Compile works", async () => {
    const pctx = await newContext({ ...devices["Pixel 7"] });
    const p = await pctx.newPage();
    await p.goto(`${BASE}/chip-lab/`);
    // Reuse the session: copy the auth token from the desktop context.
    const state = await ctx.storageState();
    await pctx.close();
    const pctx2 = await browser.newContext({ ...devices["Pixel 7"], storageState: state });
    await pctx2.addInitScript(() => {
      try {
        localStorage.setItem("semitree.chip-lab.autosave", "off");
      } catch {}
    });
    pctx2.on("page", watch);
    const m = await pctx2.newPage();
    await m.goto(`${BASE}/chip-lab/design/?id=${multiId}`, { waitUntil: "domcontentloaded" });
    await m.waitForSelector("[data-testid=hdl-workspace][data-ready=true]", { timeout: 30000 });
    const overflow = await m.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    assert(overflow <= 1, `overflows by ${overflow}px`);
    assert(!(await m.isVisible("[data-testid=project-explorer]")), "explorer visible before opening");
    await m.tap("[data-testid=ws-toggle-files]");
    assert(await m.isVisible("[data-testid=project-explorer]"), "explorer didn't open");
    await shot(m, "ws-07-phone-files");
    await m.tap("[data-testid=ws-compile-mobile]");
    await m.waitForSelector("[data-testid=ws-status] >> text=Compiled successfully", { timeout: 60000 });
    await shot(m, "ws-08-phone-compiled");
    await pctx2.close();
    return "ok";
  });

  await run("laptop screenshot of the four panels", async () => {
    await openDesign(page, multiId);
    await openFile(page, "tb/counter_tb.sv");
    await simulate(page);
    await page.locator("[data-testid=design-title]").scrollIntoViewIfNeeded();
    await page.evaluate(() => window.scrollTo(0, document.querySelector("[data-testid=design-title]").getBoundingClientRect().top + window.scrollY - 80));
    await shot(page, "ws-09-four-panels");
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
