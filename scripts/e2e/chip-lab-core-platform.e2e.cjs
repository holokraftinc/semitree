/* eslint-disable */
/**
 * Browser test for the Core Engineering Platform as a whole (Phase 5): the brief's 19-step workflow in one go, from Google
 * sign-in to reopening stored results after signing out, with the real page, the real engines in their workers and the real
 * migrations and RLS on a throwaway PostgreSQL. Then what can go wrong around it: results that are out of date and why,
 * missing modules, time limits and cancelling, a session that ends, a connection that drops, an engine that can't be
 * loaded, another client of the same account writing directly, and a second student.
 *
 *   npm run build:accounts-e2e && npm run e2e:chip-lab-core-platform      (ONLY=<regex>, SHOTS_DIR=<dir>)
 */
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const { chromium } = require("playwright");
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
  // The studio just under the site's header.
  await page.evaluate(() => {
    const t = document.querySelector("[data-testid=sim-studio]") ?? document.querySelector("[data-testid=latest-results]");
    if (t) window.scrollTo({ top: t.getBoundingClientRect().top + window.scrollY - 76, behavior: "instant" });
  });
  await page.waitForTimeout(250); // for the scrolled page to be drawn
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
  /** The signed-in user's token in each browser, to ask the database directly as another client would. */
  const tokens = new Map();
  const newContext = async (opts = {}) => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: SHOTS ? 2 : 1, acceptDownloads: true, ...opts });
    await ctx.addInitScript(() => {
      try {
        if (!localStorage.getItem("semitree.chip-lab.autosave")) localStorage.setItem("semitree.chip-lab.autosave", "off");
      } catch {}
    });
    ctx.on("page", watch);
    ctx.on("page", answerLocation);
    ctx.on("request", (r) => {
      const t = /^Bearer (.+)$/.exec(r.headers().authorization ?? "")?.[1];
      if (t && t !== ANON_KEY && r.url().includes("/rest/v1/")) tokens.set(ctx, t);
    });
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
    if (!(await page.isVisible("[data-testid=project-explorer]"))) await page.click("[data-testid=studio-left-files]");
    await page.click(`[data-testid=explorer-file][data-path="${p}"]`);
    await page.waitForSelector(`[data-testid=ws-editor][data-path="${p}"]`);
  };
  const save = async (page) => {
    // Save is off when there is nothing to save, but also while autosave is busy with an older copy: wait that out first.
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 50))));
    await page.waitForSelector("[data-testid=ws-save-status]:not([data-kind=saving])", { timeout: 15000 });
    if (await page.isDisabled("[data-testid=ws-save]")) return;
    await page.click("[data-testid=ws-save]");
    await page.waitForSelector("[data-testid=ws-save-status][data-kind=saved]", { timeout: 15000 });
  };
  const T = (id) => `[data-testid=${id}]`;
  /** Continue with Google, as the identity provider answers for this account. */
  async function googleSignIn(page) {
    await page.waitForSelector(T("google-sign-in"), { timeout: 20000 });
    await page.click(T("google-sign-in"));
  }

  const text = async (page, id) => (await page.textContent(T(id))).trim();
  async function newFile(page, folder, name, content) {
    await page.click(T("explorer-new-file"));
    await page.waitForSelector(`${T("ws-file-dialog")} ${T("ws-dialog-name")}`);
    await page.selectOption(T("ws-dialog-folder"), folder);
    await page.fill(T("ws-dialog-name"), name);
    await page.click(T("ws-dialog-ok"));
    await page.waitForSelector(`[data-testid=ws-editor][data-path="${folder ? `${folder}/` : ""}${name}"]`);
    await setText(page, content);
  }
  async function newFolder(page, name) {
    await page.click(T("explorer-new-folder"));
    await page.selectOption(T("ws-dialog-folder"), "");
    await page.fill(T("ws-dialog-name"), name);
    await page.click(T("ws-dialog-ok"));
    await page.waitForSelector(`[data-testid=explorer-folder][data-path="${name}"]`);
  }
  const field = async (page, id, value) => {
    await page.fill(T(id), value);
    await page.locator(T(id)).blur();
  };
  const studio = async (page, which) => {
    await page.click(T(`studio-switch-${which}`));
    await page.waitForSelector(which === "sim" ? T("sim-studio") : T("ws-compile"));
  };
  /** Compiles and waits until the run is stored and shown as the last compilation. */
  async function compile(page) {
    const before = await page.getAttribute(T("latest-compile"), "data-run").catch(() => null);
    await page.click(T("ws-compile"));
    await page.waitForFunction((b) => { const r = document.querySelector("[data-testid=latest-compile]")?.dataset.run; return r && r !== b && !document.querySelector("[data-testid=ws-stop]"); }, before, { timeout: 60000 });
    await page.click(T("output-tab-compile"));
    return page.getAttribute(T("ws-compile-class"), "data-class");
  }
  /** Runs the selected configuration in Simulation Studio and waits for the stored result. */
  async function simulate(page, act = () => {}) {
    const before = await page.getAttribute(T("latest-simulation"), "data-run").catch(() => null);
    await page.click(T("sim-run-button"));
    await act();
    await page.waitForFunction((b) => { const r = document.querySelector("[data-testid=latest-simulation]")?.dataset.run; return r && r !== b && document.querySelector("[data-testid=sim-saved]")?.dataset.saved === "true"; }, before, { timeout: 90000 });
    return { run: await page.getAttribute(T("latest-simulation"), "data-run"), state: await page.getAttribute(T("sim-result"), "data-state"), functional: await page.getAttribute(T("sim-result"), "data-functional"), headline: await text(page, "sim-headline") };
  }
  /** Waits until the last result is said to be in this state, and returns what is said. */
  async function latest(page, which, state) {
    await page.waitForSelector(`${T(`latest-${which}`)}[data-state=${state}]`, { timeout: 15000 }).catch(async () => { throw new Error(`expected ${state}: ${await text(page, `latest-${which}`)}`); });
    return text(page, `latest-${which}`);
  }
  const says = (t, ...parts) => parts.forEach((p) => assert(t.includes(p), `"${p}" isn't in: ${t}`));
  const kept = (page) => page.evaluate(() => document.querySelector("[data-testid=ws-save-status]").dataset.kind);

  const DEFS = "`ifndef DEFS_VH\n`define DEFS_VH\n`define STEP 8'd1\n`endif\n";
  const ADDER = "module adder #(parameter W = 8) (input [W-1:0] a, input [W-1:0] b, output [W-1:0] y);\n  assign y = a + b;\nendmodule\n";
  const REG = "module register #(parameter int W = 8) (input logic clk, input logic rst, input logic [W-1:0] d, output logic [W-1:0] q);\n  always_ff @(posedge clk) begin\n    if (rst) q <= '0;\n    else q <= d;\n  end\nendmodule\n";
  const TOP = "`include \"defs.vh\"\nmodule top (input clk, input rst, output [7:0] count);\n  wire [7:0] next;\n`ifdef DOUBLE\n  adder #(.W(8)) u_add (.a(count), .b(`STEP + `STEP), .y(next));\n`else\n  adder #(.W(8)) u_add (.a(count), .b(`STEP), .y(next));\n`endif\n  register #(.W(8)) u_reg (.clk(clk), .rst(rst), .d(next), .q(count));\nendmodule\n";
  const TB = "`timescale 1ns/1ps\nmodule top_tb;\n  reg clk = 0, rst = 1;\n  wire [7:0] count;\n  top dut (.clk(clk), .rst(rst), .count(count));\n  always #5 clk = ~clk;\n  initial begin\n    $dumpfile(\"wave.vcd\");\n    $dumpvars(0, top_tb);\n    #12 rst = 0;\n    repeat (10) @(posedge clk);\n    #1;\n    if (count == 8'd10) $display(\"PASS: count reached %0d\", count);\n    else $display(\"FAIL: count is %0d, expected 10\", count);\n    $finish;\n  end\nendmodule\n";

  console.log(`Core Engineering Platform e2e against ${BASE}`);
  const ctx = await newContext();
  const page = await ctx.newPage();
  page.setDefaultTimeout(15000);
  let id = "";
  let pass = null;

  // ------------------------------------------------------------------------------------ the 19-step workflow
  await run("1-2. sign in with Google and open Chip Lab", async () => {
    await go(page, "/chip-lab/");
    await page.waitForSelector(T("chip-lab-start"), { timeout: 20000 });
    await page.click(T("chip-lab-start"));
    await googleSignIn(page);
    await page.waitForURL(/\/account\/onboarding\//, { timeout: 20000 });
    await sql("update public.profiles set username = 'asha', onboarding_completed = true");
    await go(page, "/chip-lab/");
    await page.waitForSelector(T("new-design-form"), { timeout: 20000 });
    const decline = page.locator(T("location-decline"));
    if (await decline.isVisible().catch(() => false)) await decline.click();
    const tools = await page.$$eval("[data-testid^=tool-] h3", (e) => e.map((x) => x.textContent));
    for (const t of ["RTL Studio", "Project files", "Compilation results", "Simulation Studio", "Simulation history"]) assert(tools.includes(t), `${t} isn't on the home page: ${tools}`);
    const body = await page.innerText("main, body");
    assert(!/Verification Studio|Debug Studio|Engineering Services/.test(body), "a studio that doesn't exist is offered");
    return tools.join(", ");
  });
  await run("3-5. create a project, folders, and Verilog and SystemVerilog files in them", async () => {
    await page.fill(T("new-design-name"), "Counter platform");
    await page.selectOption(T("new-design-type"), "mixed");
    await page.selectOption(T("new-design-template"), "blank");
    await page.click(T("new-design-create"));
    await page.waitForURL(/\/chip-lab\/design\/\?id=/, { timeout: 15000 });
    await ready(page);
    id = new URL(page.url()).searchParams.get("id");
    for (const f of ["include", "rtl", "tb"]) if (!(await page.locator(`[data-testid=explorer-folder][data-path="${f}"]`).count())) await newFolder(page, f);
    await newFile(page, "include", "defs.vh", DEFS);
    await newFile(page, "rtl", "adder.v", ADDER);
    await newFile(page, "rtl", "register.sv", REG);
    await newFile(page, "rtl", "top.v", TOP);
    await newFile(page, "tb", "top_tb.v", TB);
  });
  await run("6-7. set the include directory, a define and the design top", async () => {
    await page.selectOption(T("ws-top"), "top");
    await page.click(T("inspector-compile")).catch(() => {});
    await field(page, "ws-include-dirs", "include");
    await field(page, "ws-defines", "RELEASE=1");
  });
  await run("8-10. write and edit in RTL Studio, and save to the account", async () => {
    await openFile(page, "rtl/top.v");
    await setText(page, `// Counts up by one step a clock.\n${TOP}`);
    await save(page);
    const row = await designRow(id);
    assert(Object.keys(row.files).filter((f) => f !== "chiplab.project.json").length >= 5 && row.files["rtl/top.v"].startsWith("// Counts up"), Object.keys(row.files).join());
    assert(/not compiled yet/.test(await text(page, "latest-compile")) && /not simulated yet/.test(await text(page, "latest-simulation")), "a result is claimed before anything ran");
    await shot(page, "rtl-studio");
  });
  await run("11-14. choose the testbench and simulation top, configure, compile and elaborate", async () => {
    assert((await compile(page)) === "success", await page.innerText(T("ws-compile-output")));
    says(await latest(page, "compile", "current"), "for the current files and settings");
    await shot(page, "compile-current");
    await studio(page, "sim");
    if ((await page.getAttribute('[data-testid=sim-tb][data-path="tb/top_tb.v"]', "data-selected")) !== "true") await page.click('[data-testid=sim-tb][data-path="tb/top_tb.v"] [data-testid=sim-tb-select]');
    await page.selectOption(T("sim-top"), "top_tb");
    await field(page, "sim-seed", "7");
  });
  await run("15-16. execute it, with real output and a waveform", async () => {
    pass = await simulate(page);
    assert(pass.state === "completed" && pass.functional === "passed", pass.headline);
    await page.click(T("sim-tab-output"));
    says(await page.innerText(T("sim-finished")), "PASS: count reached 10");
    says(await latest(page, "simulation", "current"), "checks passed", "for the current files and settings");
    await save(page);
    says(await latest(page, "simulation", "current"), "checks passed");
    await shot(page, "simulation-current");
    const row = (await runsOf(id)).pop();
    assert(row.id === pass.run && row.wave_path && row.log_path && row.inputs_path, JSON.stringify(row).slice(0, 200));
  });
  await run("17. open a previous run", async () => {
    await page.click(T("sim-previous"));
    await page.click(`[data-run="${pass.run}"] ${T("sim-history-open")}`);
    await page.waitForFunction(() => /PASS: count reached 10/.test(document.querySelector("[data-testid=sim-run-log]")?.textContent ?? ""));
    assert(!(await page.isVisible(T("sim-run-older"))), "a current run is called old");
  });
  await run("18-19. sign out and in again: the project and its results are there, and still current", async () => {
    await page.click(T("chip-lab-sign-out"));
    await page.waitForURL((u) => u.pathname === "/", { timeout: 15000 });
    await go(page, `/chip-lab/design/?id=${id}&studio=sim`);
    await page.waitForURL(/\/chip-lab\/sign-in\//, { timeout: 15000 });
    await googleSignIn(page);
    await page.waitForURL((u) => u.pathname === "/chip-lab/design/" && u.searchParams.get("studio") === "sim", { timeout: 20000 });
    await page.waitForSelector(T("sim-studio"), { timeout: 30000 });
    says(await latest(page, "compile", "current"), "Compiled");
    says(await latest(page, "simulation", "current"), "checks passed");
    await page.click(T("latest-simulation-open"));
    await page.waitForSelector(T("sim-studio"));
    await go(page, "/chip-lab/");
    await page.waitForSelector(`[data-testid=design-row][data-design-id="${id}"]`, { timeout: 20000 });
    await page.click(T("tool-simulator-open"));
    await page.waitForSelector(T("sim-studio"), { timeout: 30000 });
    await shot(page, "reopened");
  });

  // ------------------------------------------------------------------------------------ results that are out of date
  const edit = async (p, t) => {
    await openFile(page, p);
    await setText(page, t);
  };
  await run("an edited source: both results say so, on the page and in the history", async () => {
    await studio(page, "rtl");
    await edit("rtl/adder.v", ADDER.replace("a + b", "a + b + 0"));
    says(await latest(page, "compile", "older"), "Source changed since last compilation.");
    says(await latest(page, "simulation", "older"), "Source changed since last simulation.");
    await page.click(T("output-tab-history"));
    assert((await page.locator(T("ws-history-older")).count()) === 2, "the run history doesn't mark them");
    await shot(page, "source-changed");
  });
  await run("saved: they belong to an older revision", async () => {
    await save(page);
    says(await latest(page, "compile", "older"), "Source changed since last compilation.", "Previous result belongs to an older revision");
  });
  await run("undone: they are current again", async () => {
    await edit("rtl/adder.v", ADDER);
    await latest(page, "compile", "current");
    await latest(page, "simulation", "current");
    await save(page);
  });
  await run("an edited testbench", async () => {
    await edit("tb/top_tb.v", TB.replace("repeat (10)", "repeat (9)").replaceAll("10", "9"));
    const t = await latest(page, "simulation", "older");
    says(t, "Testbench changed since last simulation.");
    assert(!t.includes("Source changed"), t);
    await edit("tb/top_tb.v", TB);
    await latest(page, "simulation", "current");
  });
  await run("an edited include file", async () => {
    await edit("include/defs.vh", DEFS.replace("8'd1", "8'd2"));
    says(await latest(page, "compile", "older"), "Source changed since last compilation.");
    await edit("include/defs.vh", DEFS);
    await latest(page, "compile", "current");
  });
  await run("changed defines, include directories and top module, each by name", async () => {
    await field(page, "ws-defines", "RELEASE=2");
    says(await latest(page, "compile", "older"), "Configuration changed since last run: defines.");
    await shot(page, "configuration-changed");
    await field(page, "ws-defines", "RELEASE=1");
    await latest(page, "compile", "current");
    await field(page, "ws-include-dirs", "include\nrtl");
    says(await latest(page, "compile", "older"), "Configuration changed since last run: include directories.");
    await field(page, "ws-include-dirs", "include");
    await page.selectOption(T("ws-top"), "adder");
    says(await latest(page, "compile", "older"), "Configuration changed since last run: top module.");
    await page.selectOption(T("ws-top"), "top");
    await latest(page, "compile", "current");
  });
  await run("a changed simulation setting, and the project page says the same", async () => {
    await studio(page, "sim");
    await field(page, "sim-seed", "8");
    says(await latest(page, "simulation", "older"), "Configuration changed since last run: seed.");
    assert(await page.isVisible(T("latest-compile")), "no last compilation in Simulation Studio");
    await save(page);
    await go(page, `/chip-lab/project/?id=${id}`);
    await page.waitForSelector(T("overview-sim-older"));
    says(await text(page, "overview-sim-older"), "Configuration changed since last run: seed.");
    assert(!(await page.isVisible(T("overview-compile-older"))), "the compilation is still current");
    await shot(page, "project-page");
    await page.click(T("project-tab-results"));
    await page.waitForSelector(`[data-testid=result-row][data-run-id="${pass.run}"] ${T("result-older")}`);
    await page.click(T("project-open-simulation"));
    await page.waitForSelector(T("sim-studio"), { timeout: 30000 });
    await field(page, "sim-seed", "7");
    await latest(page, "simulation", "current");
    await save(page);
  });

  // ------------------------------------------------------------------------------------ diagnostics
  await run("a missing module is found at elaboration, and its error opens the line", async () => {
    await studio(page, "rtl");
    await edit("rtl/top.v", TOP.replaceAll("adder #(.W(8)) u_add", "adderx #(.W(8)) u_add"));
    const cls = await compile(page);
    assert(cls === "elaboration-error", cls);
    await page.click(T("output-tab-problems"));
    says(await page.innerText(T("ws-problems")), "adderx");
    await openFile(page, "rtl/adder.v");
    await page.click(`${T("ws-problem")}[data-severity=error][data-path="rtl/top.v"] button`);
    await page.waitForSelector('[data-testid=ws-editor][data-path="rtl/top.v"]');
    says(await latest(page, "compile", "current"), "for the current files and settings");
    await shot(page, "missing-module");
    await edit("rtl/top.v", `// Counts up by one step a clock.\n${TOP}`);
    assert((await compile(page)) === "success", "didn't compile again");
    await save(page);
  });
  await run("a define changes what is built, and a wrong result is a failed check, not a failed job", async () => {
    await studio(page, "sim");
    await field(page, "sim-defines", "RELEASE=1\nDOUBLE");
    const r = await simulate(page);
    assert(r.state === "completed" && r.functional === "failed", r.headline);
    says(await page.innerText(T("sim-finished")), "count is 20, expected 10");
    await field(page, "sim-defines", "RELEASE=1");
  });
  await run("a simulation that never ends is stopped by its time limit, and another by Cancel", async () => {
    await studio(page, "rtl");
    const endless = TB.replace("repeat (10) @(posedge clk);", "forever @(posedge clk);");
    await edit("tb/top_tb.v", endless);
    await studio(page, "sim");
    await page.selectOption(T("sim-timeout"), (await page.$$eval(`${T("sim-timeout")} option`, (o) => o.map((x) => x.value)))[0]);
    const slow = await simulate(page);
    assert(slow.state === "timed-out" && slow.functional !== "passed", slow.headline);
    const stopped = await simulate(page, async () => {
      await page.waitForSelector(`${T("sim-live")}`);
      await page.waitForFunction(() => /execut|running/i.test(document.querySelector("[data-testid=sim-job-status]").textContent), null, { timeout: 20000 });
      await page.click(T("sim-cancel"));
    });
    assert(stopped.state === "cancelled", stopped.headline);
    await studio(page, "rtl");
    await edit("tb/top_tb.v", TB);
    await studio(page, "sim");
    const again = await simulate(page);
    assert(again.functional === "passed", `the engine doesn't work after a cancel: ${again.headline}`);
    await save(page);
    return `${slow.headline}; ${stopped.headline}`;
  });
  await run("an administrator can look into the failed jobs, without the code", async () => {
    const jobs = await sql("select * from private.chip_lab_failed_jobs(1, 10)");
    assert(jobs.length === 1 && ["timeout", "limit"].includes(jobs[0].status) && jobs[0].project_id === id, JSON.stringify(jobs));
    const job = (await sql("select private.chip_lab_job($1) as j", [jobs[0].run_id]))[0].j;
    assert(!/module|posedge|Counter platform/.test(JSON.stringify(job)), JSON.stringify(job));
    const h = await sql("select * from private.chip_lab_health(1)");
    return h.map((x) => `${x.kind}: ${x.jobs} jobs, ${x.timeouts} timed out, average ${x.average_ms} ms`).join("; ");
  });

  // ------------------------------------------------------------------------------------ other sessions and other clients
  await run("another tab saves: other files are put together, and the same file is a conflict where neither copy is overwritten", async () => {
    const other = await ctx.newPage();
    other.setDefaultTimeout(15000);
    await openDesign(other, id);
    await openFile(other, "rtl/adder.v");
    await setText(other, `// from the other tab\n${ADDER}`);
    await save(other);
    await studio(page, "rtl");
    await edit("rtl/register.sv", `// from this tab\n${REG}`);
    await save(page);
    const both = (await designRow(id)).files;
    assert(both["rtl/adder.v"].startsWith("// from the other tab") && both["rtl/register.sv"].startsWith("// from this tab"), "one of the two changes is gone");
    // Now the same file in both.
    await studio(page, "rtl");
    await edit("rtl/adder.v", `// from this tab too\n${ADDER}`);
    await setText(other, `// from the other tab, again\n${ADDER}`);
    await save(other);
    await page.click(T("ws-save"));
    await page.waitForSelector(T("design-conflict"));
    assert((await designRow(id)).files["rtl/adder.v"].startsWith("// from the other tab, again"), "the other tab's copy was overwritten");
    await page.click(T("conflict-keep-mine"));
    await page.waitForSelector(T("design-conflict"), { state: "detached" });
    const v = await sql("select files from public.chip_lab_design_versions where design_id = $1", [id]);
    assert(v.some((x) => x.files["rtl/adder.v"].startsWith("// from the other tab, again")), "the other copy isn't in the history");
    await other.close();
  });
  await run("a client that writes to the table directly (as an older app may): nothing is lost, and the website notices", async () => {
    const before = await designRow(id);
    const token = tokens.get(ctx);
    assert(token, "no session found in the page");
    const files = { ...before.files, "rtl/adder.v": `// from another app\n${ADDER}` };
    const res = await page.request.patch(`${mock.url}/rest/v1/chip_lab_designs?id=eq.${id}`, { headers: { apikey: ANON_KEY, authorization: `Bearer ${token}`, "content-type": "application/json", prefer: "return=representation" }, data: { files } });
    assert(res.ok(), `${res.status()} ${await res.text()}`);
    const after = await designRow(id);
    assert(after.revision === before.revision + 1 && after.files["rtl/adder.v"].startsWith("// from another app"), "the write didn't arrive");
    const v = await sql("select reason, files from public.chip_lab_design_versions where design_id = $1", [id]);
    assert(v.some((x) => JSON.stringify(x.files) === JSON.stringify(before.files) || x.files["rtl/register.sv"] === before.files["rtl/register.sv"]), "the replaced copy isn't in the history");
    // The page is told, and looks by itself. (Refresh would do the same.)
    await page.waitForFunction(() => /newer copy/.test(document.querySelector("[data-testid=ws-notice]")?.textContent ?? ""));
    await openFile(page, "rtl/adder.v");
    assert((await editorText(page)).startsWith("// from another app"), "the newer copy isn't shown");
    says(await latest(page, "simulation", "older"), "Source changed since last simulation.");
  });
  await run("work done in another tab shows up by itself within a minute", async () => {
    await page.clock.install();
    await page.reload({ waitUntil: "domcontentloaded" });
    await ready(page);
    await sql("update public.chip_lab_designs set files = jsonb_set(files, '{rtl/adder.v}', to_jsonb($2::text)) where id = $1", [id, `// saved elsewhere\n${ADDER}`]);
    await page.clock.runFor(61_000);
    await page.waitForFunction(() => /newer copy/.test(document.querySelector("[data-testid=ws-notice]")?.textContent ?? ""), null, { timeout: 15000 });
  });

  // ------------------------------------------------------------------------------------ things that go wrong
  const page2 = await ctx.newPage(); // without the stopped clock
  page2.setDefaultTimeout(15000);
  await run("the connection drops: the edit is kept in the browser, a run still works, and the save goes through later", async () => {
    await openDesign(page2, id);
    assert((await compile(page2)) === "success", "warm-up");
    await openFile(page2, "rtl/register.sv");
    await ctx.setOffline(true);
    await setText(page2, `// written offline\n${REG}`);
    await page2.click(T("ws-save"));
    await page2.waitForSelector(`${T("ws-save-status")}[data-failed=true]`, { timeout: 40000 });
    says(await text(page2, "ws-save-status"), "draft kept in this browser");
    await page2.click(T("ws-compile"));
    await page2.waitForSelector(`${T("ws-output-notice")}`, { timeout: 40000 });
    says(await text(page2, "ws-output-notice"), "couldn't be added to the run history");
    assert((await page2.getAttribute(T("ws-compile-class"), "data-class")) === "success", "no result offline");
    await ctx.setOffline(false);
    await save(page2);
    assert((await designRow(id)).files["rtl/register.sv"].startsWith("// written offline"), "not saved after reconnecting");
  });
  await run("the engine can't be loaded: the page says what to do and keeps working", async () => {
    const c = await newContext({ storageState: await ctx.storageState() });
    const p = await c.newPage();
    p.setDefaultTimeout(15000);
    await c.route(/\.wasm|iverilog|compiler.*worker/i, (r) => r.abort());
    await openDesign(p, id);
    await p.click(T("ws-compile"));
    await p.waitForSelector(T("ws-compile-class"), { timeout: 60000 });
    const cls = await p.getAttribute(T("ws-compile-class"), "data-class");
    const said = await p.innerText(T("ws-compile-output"));
    assert(cls !== "success" && /couldn.t|connection|load/i.test(said), `${cls}: ${said.slice(0, 300)}`);
    await shot(p, "engine-unavailable");
    await c.close();
    return said.split("\n").find((l) => /couldn.t|connection|load/i.test(l));
  });
  await run("the session ends with unsaved work: sign in again and the work is still there", async () => {
    await openFile(page2, "rtl/register.sv");
    await setText(page2, `// not saved yet\n${REG}`);
    await page2.waitForTimeout(1500); // the browser draft
    await page.close();
    await page2.request.post(`${mock.url}/__test/expire-sessions`);
    await page2.evaluate(() => (window.onbeforeunload = null));
    page2.on("dialog", (d) => d.accept());
    await page2.reload({ waitUntil: "domcontentloaded" });
    await page2.waitForURL(/\/chip-lab\/sign-in\/\?next=.*reason=expired/, { timeout: 20000 });
    assert(!(await page2.locator(T("hdl-workspace")).count()), "the project is still shown");
    await googleSignIn(page2);
    await page2.waitForURL((u) => u.pathname === "/chip-lab/design/", { timeout: 20000 });
    await ready(page2);
    await openFile(page2, "rtl/register.sv");
    assert((await editorText(page2)).startsWith("// not saved yet"), "the unsaved work is gone");
    await save(page2);
  });

  // ------------------------------------------------------------------------------------ a second student
  await run("a second student sees none of it: not the project, its page, its runs or its files", async () => {
    const c = await newContext();
    const p = await c.newPage();
    p.setDefaultTimeout(15000);
    await signIn(p, "ravi.core@example.test", "ravi");
    assert(await p.isVisible(T("designs-empty")), "sees designs");
    await go(p, `/chip-lab/design/?id=${id}`);
    await p.waitForSelector(T("design-not-found"), { timeout: 20000 });
    await go(p, `/chip-lab/project/?id=${id}`);
    await p.waitForSelector(T("project-missing"), { timeout: 20000 });
    const token = tokens.get(c);
    const h = { apikey: ANON_KEY, authorization: `Bearer ${token}`, "content-type": "application/json", prefer: "return=representation" };
    for (const t of ["chip_lab_designs", "chip_lab_design_versions", "chip_lab_runs", "chip_lab_run_assertions"]) {
      const r = await p.request.get(`${mock.url}/rest/v1/${t}?select=*`, { headers: h });
      assert(r.ok() && (await r.json()).length === 0, `${t}: ${r.status()}`);
    }
    const w = await p.request.patch(`${mock.url}/rest/v1/chip_lab_designs?id=eq.${id}`, { headers: h, data: { name: "taken" } });
    assert((await designRow(id)).name === "Counter platform", `renamed by another student (${w.status()})`);
    const run = (await runsOf(id)).find((r) => r.wave_path);
    for (const [b, f] of [["chip-lab-logs", run.log_path], ["chip-lab-waves", run.wave_path], ["chip-lab-sim-inputs", run.inputs_path]]) {
      const r = await p.request.get(`${mock.url}/storage/v1/object/${b}/${f}`, { headers: h });
      assert(!r.ok(), `downloaded another student's ${b}`);
      const a = await p.request.get(`${mock.url}/storage/v1/object/${b}/${f}`);
      assert(!a.ok(), `downloaded ${b} without signing in`);
    }
    const rec = await p.request.post(`${mock.url}/rest/v1/rpc/chip_lab_record_run`, { headers: h, data: { p_design_id: id, p_run: { kind: "compile", engine: "x", engine_version: "1", status: "success", duration_ms: 1 } } });
    assert(!rec.ok(), "recorded a run on another student's project");
    await c.close();
  });
  await run("public pages work without an account, and Chip Lab asks to sign in", async () => {
    const c = await newContext();
    const p = await c.newPage();
    for (const u of ["/", "/learn/", "/quizzes/", "/about/", "/chip-lab/", "/chip-lab/licences/"]) {
      const r = await go(p, u);
      if (r.status() === 404 && /licences|about/.test(u)) continue;
      assert(r.status() === 200, `${u}: ${r.status()}`);
      await p.waitForSelector("h1", { state: "attached" }).catch(() => assert(false, `${u} has no heading`));
    }
    await go(p, `/chip-lab/design/?id=${id}`);
    await p.waitForURL(/\/chip-lab\/sign-in\//, { timeout: 15000 });
    await c.close();
  });
  await run("no page errors", async () => {
    const real = errors.filter((e) => !/ERR_INTERNET_DISCONNECTED|ERR_FAILED|Failed to fetch|NetworkError|Loading chunk/.test(e));
    assert(real.length === 0, real.slice(0, 5).join("\n"));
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
