/* eslint-disable */
/**
 * Browser test for multi-file projects in Chip Lab: the 18 scenarios of the project foundation brief, through the UI.
 *
 *   npm run build:accounts-e2e && npm run e2e:chip-lab-multi-file      (ONLY=<regex>, SHOTS_DIR=<dir>)
 *
 * Same set-up as chip-lab-workspace.e2e.cjs: the static site, the real migrations and RLS on a throwaway PostgreSQL,
 * and the real engine in the page's Web Workers. The project it builds is the brief's example tree.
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
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: SHOTS ? 2 : 1, acceptDownloads: true, ...opts });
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
  /** What a save sends. */
  const COMMIT = "**/rpc/chip_lab_sync_commit";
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
  /** Signs in a user who already has an account. */
  async function returnTo(page, email) {
    await go(page, "/chip-lab/");
    await page.waitForSelector("[data-testid=chip-lab-start]", { timeout: 20000 });
    await page.click("[data-testid=chip-lab-start]");
    await page.waitForSelector("[data-testid=email-code-form]", { timeout: 20000 });
    await page.fill("[data-testid=code-email]", email);
    await page.click("[data-testid=email-send-code]");
    await page.waitForSelector("[data-testid=email-verify-form]");
    await page.fill("[data-testid=code-input]", lastEmail(email).code);
    await page.click("[data-testid=email-verify]");
    await page.waitForSelector("[data-testid=new-design-form]", { timeout: 20000 });
  }
  async function compile(page) {
    await page.click("[data-testid=ws-compile]");
    await page.waitForSelector("[data-testid=ws-stop]", { timeout: 5000 }).catch(() => {});
    await page.waitForFunction(() => !document.querySelector("[data-testid=ws-stop]"), null, { timeout: 60000 });
    await page.click("[data-testid=output-tab-compile]");
    await page.waitForSelector("[data-testid=ws-compile-class]");
    return page.getAttribute("[data-testid=ws-compile-class]", "data-class");
  }
  const explorer = (page) => page.$$eval("[data-testid=explorer-file]", (els) => els.map((e) => e.getAttribute("data-path")).sort());
  const select = (page, p, kind = "file") => page.click(`[data-testid=explorer-${kind}][data-path="${p}"]`);
  const rows = (page) => page.$$eval("[data-testid=import-row]", (els) => els.map((e) => ({ path: e.dataset.path, status: e.dataset.status, text: e.innerText })));
  const f = (name, text) => ({ name, mimeType: "application/octet-stream", buffer: Buffer.isBuffer(text) ? text : Buffer.from(text) });
  const autosave = (page, on) => page.setChecked("[data-testid=design-autosave]", on);
  async function createProject(page, { name, type, start = "blank", language, top, description }) {
    await go(page, "/chip-lab/");
    await page.waitForSelector("[data-testid=new-design-form]", { timeout: 20000 });
    await page.fill("[data-testid=new-design-name]", name);
    if (type) await page.selectOption("[data-testid=new-design-type]", type);
    if (language) await page.selectOption("[data-testid=new-design-language]", language);
    await page.selectOption("[data-testid=new-design-template]", start);
    if (top) await page.fill("[data-testid=new-design-top]", top);
    if (description) await page.fill("[data-testid=new-design-description]", description);
    if (name === "Processor") await shot(page, "01-create-project");
    await page.click("[data-testid=new-design-create]");
    await page.waitForURL(/\/chip-lab\/design\/\?id=/, { timeout: 15000 });
    await ready(page);
    return new URL(page.url()).searchParams.get("id");
  }
  const config = async (id) => JSON.parse((await designRow(id)).files["chiplab.project.json"]);

  const ALU = '`include "cpu_defs.svh"\nmodule alu (input logic [`XLEN-1:0] a, b, input logic op, output logic [`XLEN-1:0] y);\n    always_comb y = op ? a - b : a + b;\nendmodule\n';
  const REGS = "module register_file (input logic clk, we, input logic [1:0] ra, wa, input logic [7:0] wd, output logic [7:0] rd);\n    logic [7:0] mem [4];\n    always_ff @(posedge clk) if (we) mem[wa] <= wd;\n    assign rd = mem[ra];\nendmodule\n\nmodule parity (input logic [7:0] d, output logic p);\n    assign p = ^d;\nendmodule\n";
  const CTRL = "module control_unit (input wire clk, input wire rst, output reg we);\n    always @(posedge clk) if (rst) we <= 1'b0; else we <= ~we;\nendmodule\n";
  const TOP = "module processor_top (input logic clk, rst, op, input logic [1:0] ra, wa, input logic [7:0] b, output logic [7:0] y, output logic p);\n    logic we;\n    logic [7:0] rd;\n    control_unit u_ctl (.clk, .rst, .we);\n    register_file u_rf (.clk, .we, .ra, .wa, .wd(y), .rd);\n    alu u_alu (.a(rd), .b, .op, .y);\n    parity u_p (.d(y), .p);\nendmodule\n";
  const TB = "`timescale 1ns/1ps\nmodule processor_tb;\n    logic clk = 0, rst = 1, op = 0, p;\n    logic [1:0] ra = 0, wa = 0;\n    logic [7:0] b = 1, y;\n    processor_top dut (.*);\n    always #5 clk = ~clk;\n    initial begin\n        #12 rst = 0;\n        #40 if (!$isunknown(p)) $display(\"PASS\"); else $display(\"PASS: unknown until written\");\n        $finish;\n    end\nendmodule\n";

  console.log(`Chip Lab multi-file projects e2e against ${BASE}`);
  const email = "asha.projects@example.test";
  const ctx = await newContext();
  const page = await ctx.newPage();
  let id;
  let exported;

  await run("1. create a blank Verilog project: folders, settings and no files", async () => {
    await signIn(page, email, "asha_p");
    const v = await createProject(page, { name: "Blank Verilog", type: "verilog" });
    assert((await explorer(page)).length === 0, "a blank project has files");
    const dirs = await page.$$eval("[data-testid=explorer-folder]", (els) => els.map((e) => e.getAttribute("data-path")));
    assert(dirs.join() === "config,docs,include,rtl,tb", dirs.join());
    const row = await designRow(v);
    assert(row.language === "verilog" && row.top_module === null && (await config(v)).projectType === "verilog", JSON.stringify(row));
    await page.click("[data-testid=explorer-new-file]");
    await page.fill("[data-testid=ws-dialog-name]", "counter");
    await page.click("[data-testid=ws-dialog-ok]");
    await page.waitForSelector("[data-testid=ws-editor][data-path='counter.v']");
    assert((await compile(page)) === "success", "a new file in a blank project doesn't compile");
    await save(page);
    return "5 folders, first .v file compiles";
  });

  await run("1b. validation: a missing name and a bad top module are refused with a reason", async () => {
    await go(page, "/chip-lab/");
    await page.waitForSelector("[data-testid=new-design-form]");
    await page.click("[data-testid=new-design-create]");
    await page.getByText("Give the design a name").waitFor();
    await page.fill("[data-testid=new-design-name]", "X");
    await page.fill("[data-testid=new-design-top]", "2 bad");
    await page.click("[data-testid=new-design-create]");
    await page.getByText("A module name has letters, digits").waitFor();
    await page.fill("[data-testid=new-design-top]", "nope");
    await page.selectOption("[data-testid=new-design-template]", "multiplexer");
    await page.click("[data-testid=new-design-create]");
    await page.getByText("has no module called nope").waitFor();
    assert(/\/chip-lab\/$/.test(page.url()), "it went on");
  });

  await run("2. create a SystemVerilog project, from a starter template", async () => {
    const s = await createProject(page, { name: "SV from template", type: "systemverilog", start: "multiplexer" });
    const row = await designRow(s);
    assert(row.language === "systemverilog" && row.template_id === "multiplexer", row.language);
    assert((await explorer(page)).every((p) => p.endsWith(".sv")), (await explorer(page)).join());
    assert((await page.inputValue("[data-testid=ws-project-type]")) === "systemverilog", "type");
    assert((await compile(page)) === "success", "template doesn't compile");
    return row.top_module;
  });

  await run("3. create a mixed project with a description and a top module that doesn't exist yet", async () => {
    id = await createProject(page, { name: "Processor", type: "mixed", language: "systemverilog", top: "processor_top", description: "A small processor in several files." });
    const row = await designRow(id);
    const cfg = await config(id);
    assert(cfg.projectType === "mixed" && cfg.top === "processor_top" && row.top_module === "processor_top" && row.description.startsWith("A small"), JSON.stringify(cfg));
    await page.waitForSelector("[data-testid=ws-project-check][data-check=top-missing]");
    assert(/asha_p/.test(await page.innerText("[data-testid=inspector-owner]")), "owner");
    assert(/20\d\d/.test(await page.innerText("[data-testid=inspector-created]")), "created date");
  });

  await run("4. add source files: a wrong top is an error from the compiler, never swapped for another module", async () => {
    await newFile(page, "control_unit.v", CTRL);
    const cls = await compile(page);
    assert(cls === "elaboration-error", `class ${cls}`);
    await page.click("[data-testid=output-tab-problems]");
    assert(/processor_top/.test(await page.innerText("[data-testid=ws-problem]")), "the message doesn't name the module");
    return cls;
  });

  await run("10. upload multiple files: previewed, sorted into folders, bad ones left out with the reason", async () => {
    await select(page, "control_unit.v");
    await page.click("[data-testid=explorer-root]");
    await page.click("[data-testid=explorer-upload]");
    await page.setInputFiles("[data-testid=import-input]", [
      f("alu.sv", ALU.replace(/\n/g, "\r\n")),
      f("register_file.sv", REGS),
      f("processor_top.sv", TOP),
      f("processor_tb.sv", TB),
      f("build.tcl", "exec rm -rf /\n"),
      f("notes.md", "# Processor\n"),
      f("fake.v", Buffer.from([0x4d, 0x5a, 0, 1, 2])),
      f("tool.exe", "MZ"),
    ]);
    await page.waitForSelector("[data-testid=import-preview]");
    const r = await rows(page);
    assert(r.filter((x) => x.status === "add").map((x) => x.path).join() === "rtl/alu.sv,rtl/register_file.sv,rtl/processor_top.sv,tb/processor_tb.sv,config/build.tcl,docs/notes.md", JSON.stringify(r));
    assert(r.filter((x) => x.status === "left-out").length === 2 && /aren't plain UTF-8 text/.test(r[6].text) && /\.exe files aren't/.test(r[7].text), JSON.stringify(r.slice(6)));
    await shot(page, "02-upload-preview");
    await page.click("[data-testid=import-ok]");
    await page.waitForSelector("[data-testid=explorer-file][data-path='rtl/alu.sv']");
    await openFile(page, "rtl/alu.sv");
    assert(!(await editorText(page)).includes("\r"), "line endings");
    await openFile(page, "config/build.tcl");
    assert((await page.innerText("[data-testid=ws-mode]")) === "Plain text", "tcl isn't plain text");
    return "6 added, 2 left out";
  });

  await run("5 + 6. add a header file in a folder, and set the include folder", async () => {
    await select(page, "include", "folder");
    await page.click("[data-testid=explorer-new-file]");
    assert((await page.inputValue("[data-testid=ws-dialog-folder]")) === "include", "not in the selected folder");
    await page.fill("[data-testid=ws-dialog-name]", "cpu_defs.svh");
    await page.click("[data-testid=ws-dialog-ok]");
    await page.waitForSelector("[data-testid=ws-editor][data-path='include/cpu_defs.svh']");
    await setText(page, "`ifndef CPU_DEFS\n`define CPU_DEFS\n`define XLEN 8\n`endif\n");
    await page.fill("[data-testid=ws-include-dirs]", "include");
    await page.click("[data-testid=inspector-project]");
    await page.click("[data-testid=explorer-new-folder]");
    await page.selectOption("[data-testid=ws-dialog-folder]", "rtl");
    await page.fill("[data-testid=ws-dialog-name]", "core");
    await page.click("[data-testid=ws-dialog-ok]");
    await page.waitForSelector("[data-testid=explorer-folder][data-path='rtl/core']");
  });

  await run("7. move files between folders: tabs, settings and includes follow", async () => {
    for (const [from, to] of [["control_unit.v", "rtl/core"], ["rtl/alu.sv", "rtl/core"], ["rtl/register_file.sv", "rtl/core"]]) {
      await select(page, from);
      await page.click("[data-testid=explorer-move]");
      await page.selectOption("[data-testid=ws-dialog-folder]", to);
      await page.click("[data-testid=ws-dialog-ok]");
      await page.waitForSelector(`[data-testid=explorer-file][data-path="${to}/${from.split("/").pop()}"]`);
    }
    // Moving the header out of the include folder: the new folder joins the include folders.
    await select(page, "include/cpu_defs.svh");
    await page.click("[data-testid=explorer-move]");
    await page.selectOption("[data-testid=ws-dialog-folder]", "docs");
    await page.click("[data-testid=ws-dialog-ok]");
    await page.waitForSelector("[data-testid=ws-notice]");
    assert((await page.inputValue("[data-testid=ws-include-dirs]")).split("\n").includes("docs"), "include folders");
    assert((await compile(page)) === "success", await page.innerText("[data-testid=ws-compile-stderr]"));
    await select(page, "docs/cpu_defs.svh");
    await page.click("[data-testid=explorer-move]");
    await page.selectOption("[data-testid=ws-dialog-folder]", "include");
    await page.click("[data-testid=ws-dialog-ok]");
    await page.waitForSelector("[data-testid=explorer-file][data-path='include/cpu_defs.svh']");
    assert((await activePath(page)) === "include/cpu_defs.svh", "the open tab didn't follow");
  });

  await run("8. rename files and folders; duplicate; search; download", async () => {
    await select(page, "rtl/core/alu.sv");
    await page.click("[data-testid=explorer-rename]");
    await page.fill("[data-testid=ws-dialog-name]", "rtl/core/alu_unit.sv");
    await page.click("[data-testid=ws-dialog-ok]");
    await page.waitForSelector("[data-testid=ws-editor][data-path='rtl/core/alu_unit.sv']");
    await select(page, "rtl/core", "folder");
    await page.click("[data-testid=explorer-rename]");
    await page.fill("[data-testid=ws-dialog-name]", "rtl/cpu");
    await page.click("[data-testid=ws-dialog-ok]");
    await page.waitForSelector("[data-testid=ws-editor][data-path='rtl/cpu/alu_unit.sv']");
    await page.waitForSelector("[data-testid=explorer-file][data-path='rtl/cpu/alu_unit.sv']");
    // The module is still called alu: file names and module names are separate.
    assert((await compile(page)) === "success", "doesn't compile after renames");
    await select(page, "rtl/cpu/alu_unit.sv");
    await page.click("[data-testid=explorer-duplicate]");
    await page.waitForSelector("[data-testid=ws-editor][data-path='rtl/cpu/alu_unit_copy.sv']");
    await page.waitForSelector("[data-testid=ws-project-check][data-check=duplicate-module]");
    assert((await compile(page)) !== "success", "two alu modules compiled");
    await shot(page, "03-duplicate-module");
    await select(page, "rtl/cpu/alu_unit_copy.sv");
    await page.click("[data-testid=explorer-exclude]");
    assert((await compile(page)) === "success", "leaving the copy out didn't help");
    await page.fill("[data-testid=explorer-search]", "ALU");
    assert((await explorer(page)).join() === "rtl/cpu/alu_unit.sv,rtl/cpu/alu_unit_copy.sv", (await explorer(page)).join());
    await page.fill("[data-testid=explorer-search]", "");
    await select(page, "rtl/cpu/alu_unit.sv");
    const [d] = await Promise.all([page.waitForEvent("download"), page.click("[data-testid=explorer-download]")]);
    assert(d.suggestedFilename() === "alu_unit.sv" && fs.readFileSync(await d.path(), "utf8") === ALU, "download");
  });

  await run("9. delete a file: warned about what uses it, nothing else is deleted", async () => {
    await select(page, "rtl/cpu/alu_unit.sv");
    await page.click("[data-testid=explorer-exclude]");
    await select(page, "include/cpu_defs.svh");
    await page.click("[data-testid=explorer-delete]");
    const w = await page.innerText("[data-testid=ws-delete-warnings]");
    assert(/rtl\/cpu\/alu_unit\.sv includes include\/cpu_defs\.svh/.test(w), w);
    await shot(page, "04-delete-warning");
    await page.keyboard.press("Escape");
    await select(page, "rtl/cpu/alu_unit.sv");
    await page.click("[data-testid=explorer-exclude]");
    const before = await explorer(page);
    await select(page, "rtl/cpu/alu_unit_copy.sv");
    await page.click("[data-testid=explorer-delete]");
    await page.click("[data-testid=ws-delete-dialog-confirm]");
    await page.waitForSelector("[data-testid=explorer-file][data-path='rtl/cpu/alu_unit_copy.sv']", { state: "detached" });
    assert((await explorer(page)).length === before.length - 1, "more than one file went");
    await save(page);
    assert((await config(id)).exclude.length === 0, "the deleted file is still in the settings");
  });

  await run("13. select the top module: from the list, typed, and automatic (the module nothing instantiates)", async () => {
    await page.selectOption("[data-testid=ws-top]", "register_file");
    assert((await compile(page)) === "success", "a lower module as top");
    assert(/register_file compiled as the top/.test(await page.innerText("[data-testid=ws-top-elaborated]")), "elaborated top");
    await page.fill("[data-testid=ws-top-name]", "ghost");
    await page.press("[data-testid=ws-top-name]", "Enter");
    await page.waitForSelector("[data-testid=ws-project-check][data-check=top-missing]");
    assert((await compile(page)) === "elaboration-error", "a missing top compiled");
    assert(!(await page.locator("[data-testid=ws-top-elaborated]").count()), "still called compiled");
    await page.selectOption("[data-testid=ws-top]", "");
    assert(/Automatic \(processor_top\)/.test(await page.innerText("[data-testid=ws-top]")), await page.innerText("[data-testid=ws-top]"));
    await page.selectOption("[data-testid=ws-top]", "processor_top");
    assert((await compile(page)) === "success", await page.innerText("[data-testid=ws-compile-stderr]"));
    await page.click("[data-testid=explorer-root]");
    await openFile(page, "rtl/processor_top.sv");
    // Back to the settings it was saved with, so there is nothing to save.
    await page.waitForSelector("[data-testid=ws-save-status][data-kind=saved]");
    await shot(page, "05-workspace");
  });

  await run("12. export the project as a ZIP with its folders", async () => {
    await page.click("[data-testid=design-export]");
    const [d] = await Promise.all([page.waitForEvent("download"), page.click("[data-testid=export-zip]")]);
    exported = fs.readFileSync(await d.path());
    const list = require("node:child_process").execFileSync("python3", ["-I", "-c", "import sys,zipfile;z=zipfile.ZipFile(sys.argv[1]);assert z.testzip() is None;print('\\n'.join(sorted(z.namelist())))", await d.path()]).toString().trim().split("\n");
    for (const p of [...Object.keys((await designRow(id)).files), "README.txt"]) assert(list.includes(p), `${p} missing from ${list}`);
    return `${list.length} entries`;
  });

  await run("11. import a ZIP as a new project: preview first, then the same files, folders and settings", async () => {
    await go(page, "/chip-lab/");
    await page.waitForSelector("[data-testid=new-design-form]");
    const n = (await sql("select count(*)::int n from public.chip_lab_designs"))[0].n;
    await page.click("[data-testid=new-design-import]");
    await page.setInputFiles("[data-testid=import-input]", f("not.zip", "hello"));
    await page.waitForSelector("[data-testid=import-error]");
    await page.setInputFiles("[data-testid=import-input]", f("Processor_v2.zip", exported));
    await page.waitForSelector("[data-testid=import-preview]");
    assert((await sql("select count(*)::int n from public.chip_lab_designs"))[0].n === n, "created before the preview was accepted");
    assert((await page.inputValue("[data-testid=import-name]")) === "Processor v2", "name");
    await shot(page, "06-import-preview");
    await page.click("[data-testid=import-ok]");
    await page.waitForURL(/\/chip-lab\/design\/\?id=/, { timeout: 15000 });
    await ready(page);
    const copy = new URL(page.url()).searchParams.get("id");
    const [a, b] = [await designRow(id), await designRow(copy)];
    const sorted = (o) => JSON.stringify(Object.entries(o).sort());
    assert(sorted(a.files) === sorted(b.files), "files differ after a round trip");
    assert((await compile(page)) === "success", "the import doesn't compile");
    return `${Object.keys(b.files).length} files identical`;
  });

  await run("11b. a ZIP into an existing project: unsafe and duplicate paths left out, clashes keep both by default", async () => {
    const zipPy = "import sys,zipfile,io\nb=io.BytesIO();z=zipfile.ZipFile(b,'w',zipfile.ZIP_DEFLATED)\nfor n,t in [('../../evil.v','module evil; endmodule'),('/abs.v','module abs; endmodule'),('rtl/processor_top.sv','module other; endmodule'),('rtl/extra.v','module extra; endmodule'),('rtl/EXTRA.v','module extra2; endmodule'),('run.sh','rm -rf /')]:\n  z.writestr(n,t)\nz.close();sys.stdout.buffer.write(b.getvalue())";
    const evil = require("node:child_process").execFileSync("python3", ["-I", "-c", zipPy]);
    await page.click("[data-testid=explorer-upload]");
    await page.setInputFiles("[data-testid=import-input]", f("mix.zip", evil));
    await page.waitForSelector("[data-testid=import-preview]");
    const r = await rows(page);
    assert(r.map((x) => x.status).join() === "left-out,left-out,clash,add,left-out,left-out", JSON.stringify(r));
    await page.click("[data-testid=import-ok]");
    await page.waitForSelector("[data-testid=explorer-file][data-path='rtl/processor_top_new.sv']");
    const list = await explorer(page);
    assert(list.includes("rtl/processor_top.sv") && list.includes("rtl/extra.v") && !list.some((p) => /evil|abs|run\.sh/.test(p)), list.join());
    await save(page);
  });

  await run("14. sign out, sign in again and reopen: everything is there", async () => {
    await page.click("[data-testid=chip-lab-sign-out]");
    await page.waitForURL((u) => u.pathname === "/", { timeout: 15000 });
    await go(page, `/chip-lab/design/?id=${id}`);
    await page.waitForTimeout(1500);
    assert(!(await page.locator("[data-testid=hdl-workspace]").count()), "the project opened while signed out");
    await returnTo(page, email);
    await openDesign(page, id);
    const saved = Object.keys((await designRow(id)).files).filter((p) => p !== "chiplab.project.json").sort();
    assert((await explorer(page)).join() === saved.join(), "files differ");
    assert((await page.inputValue("[data-testid=ws-top]")) === "processor_top", "top module");
    return `${saved.length} files`;
  });

  const ctx2 = await newContext();
  const other = await ctx2.newPage();
  await run("15. the same user in another session: opens it, and Refresh brings over newer saves", async () => {
    await returnTo(other, email);
    await openDesign(other, id);
    assert((await explorer(other)).includes("rtl/processor_top.sv"), "not there");
    await openFile(other, "docs/notes.md");
    await setText(other, "# Processor\n\nEdited in the second session.\n");
    await save(other);
    await openFile(page, "docs/notes.md");
    await page.click("[data-testid=explorer-refresh]");
    await page.waitForFunction(() => /second session/.test(document.querySelector("[data-testid=ws-editor] .cm-content").cmTile.view.state.doc.toString()), null, { timeout: 10000 }).catch(async (e) => {
      throw new Error(`${e.message}: ${await page.innerText("[data-testid=ws-save-status]")} / ${await page.locator("[data-testid=ws-notice], [data-testid=design-conflict]").allInnerTexts()}`);
    });
    await page.click("[data-testid=explorer-refresh]");
    await page.getByText("This is the latest copy in your account.").waitFor();
  });

  await run("16. another user gets nothing: not the page, not through the API, not with a forged owner id", async () => {
    const ctx3 = await newContext();
    const mal = await ctx3.newPage();
    let auth;
    mal.on("request", (r) => {
      const h = r.headers();
      if (h.authorization && h.authorization.split(".").length === 3) auth = h.authorization;
    });
    await signIn(mal, "ravi.other@example.test", "ravi_o");
    await go(mal, `/chip-lab/design/?id=${id}`);
    await mal.waitForSelector("[data-testid=design-not-found]", { timeout: 15000 });
    assert(auth, "no session token seen");
    const before = await designRow(id);
    const api = `http://127.0.0.1:${MOCK_PORT}/rest/v1`;
    const h = { apikey: ANON_KEY, authorization: auth, "content-type": "application/json", prefer: "return=representation" };
    const read = await fetch(`${api}/chip_lab_designs?id=eq.${id}&select=*`, { headers: h }).then((r) => r.json());
    assert(Array.isArray(read) && read.length === 0, `read ${JSON.stringify(read).slice(0, 100)}`);
    await fetch(`${api}/chip_lab_designs?id=eq.${id}`, { method: "PATCH", headers: h, body: JSON.stringify({ name: "stolen" }) });
    const rpc = await fetch(`${api}/rpc/chip_lab_save_design`, { method: "POST", headers: h, body: JSON.stringify({ p_design_id: id, p_expected_revision: before.revision, p_mode: "save", p_files: { "a.v": "x" } }) }).then((r) => r.json());
    assert(rpc.status === "not_found", JSON.stringify(rpc));
    const forged = await fetch(`${api}/chip_lab_designs`, { method: "POST", headers: h, body: JSON.stringify({ user_id: before.user_id, client_id: "forged-1", name: "forged", kind: "hdl", language: "verilog", files: { "a.v": "module a; endmodule" }, client_updated_at: new Date().toISOString() }) });
    const owned = await sql("select user_id from public.chip_lab_designs where client_id = 'forged-1'");
    assert(owned.every((o) => o.user_id !== before.user_id), "a row was made in another user's name");
    const after = await designRow(id);
    assert(after.name === before.name && after.revision === before.revision, "changed");
    await ctx3.close();
    return `read [], save not_found, forged insert ${forged.status}`;
  });

  await run("17. a design saved before multi-file projects opens, saves and keeps its owner and content", async () => {
    const uid = (await designRow(id)).user_id;
    const oldFiles = { "adder.v": "module adder (input a, b, output s);\n  assign s = a ^ b;\nendmodule\n", "adder_tb.v": "module adder_tb;\n  reg a = 0, b = 1; wire s;\n  adder dut (a, b, s);\n  initial begin #1 if (s) $display(\"PASS\"); $finish; end\nendmodule\n" };
    const [{ id: old }] = await sql("insert into public.chip_lab_designs (user_id, client_id, name, kind, language, files, top_module, client_updated_at) values ($1, 'legacy-1', 'Old adder', 'hdl', 'verilog', $2, 'adder', now()) returning id", [uid, oldFiles]);
    await openDesign(page, old);
    assert(!(await page.locator("[data-testid=ws-project-check]").count()), "an old design shows problems");
    assert((await page.getAttribute("[data-testid=ws-save-status]", "data-kind")) === "saved", "opening changed it");
    assert(JSON.stringify(Object.entries((await designRow(old)).files).sort()) === JSON.stringify(Object.entries(oldFiles)), "opening rewrote it");
    assert((await compile(page)) === "success", "compile");
    await openFile(page, "adder.v");
    await setText(page, oldFiles["adder.v"].replace("a ^ b", "b ^ a"));
    await save(page);
    const row = await designRow(old);
    assert(row.user_id === uid && row.files["adder.v"].includes("b ^ a") && row.files["adder_tb.v"] === oldFiles["adder_tb.v"] && Object.keys(row.files).length === 2, JSON.stringify(row.files));
    const listed = await sql("select count(*)::int n from public.chip_lab_designs where user_id = $1 and deleted_at is null", [uid]);
    return `${listed[0].n} designs kept`;
  });

  await run("18a. connection lost during a save, answer never arrives: retried, no false conflict, nothing lost", async () => {
    await openDesign(page, id);
    await autosave(page, true);
    await openFile(page, "docs/notes.md");
    let cut = 0;
    await page.route(COMMIT, async (r) => {
      if (cut++ >= 3) return r.fallback(); // The page repeats a request by itself twice before it says anything.
      await r.fetch(); // The save lands in the account ...
      await r.abort("internetdisconnected"); // ... but the page never hears about it.
    });
    await setText(page, "# Processor\n\nFirst edit.\n");
    await page.click("[data-testid=ws-save]");
    await page.waitForSelector("[data-testid=ws-save-status][data-failed=true]", { timeout: 10000 });
    assert(/First edit/.test((await designRow(id)).files["docs/notes.md"]), "test set-up: the save didn't land");
    await setText(page, "# Processor\n\nFirst edit. Second edit.\n");
    await page.waitForSelector("[data-testid=ws-save-status][data-kind=saved]", { timeout: 20000 });
    assert(!(await page.locator("[data-testid=design-conflict]").count()), "its own save was called a conflict");
    assert(/Second edit/.test((await designRow(id)).files["docs/notes.md"]), "second edit not saved");
    await page.unroute(COMMIT);
  });

  await run("18b. offline: edits stay in a browser draft, survive a reload, and are saved when the connection returns", async () => {
    await page.route(COMMIT, (r) => r.abort("internetdisconnected"));
    const before = await designRow(id);
    await setText(page, "# Processor\n\nWritten while offline.\n");
    await page.click("[data-testid=ws-save]");
    await page.waitForSelector("[data-testid=ws-save-status][data-failed=true]", { timeout: 10000 });
    await shot(page, "07-save-failed");
    assert((await designRow(id)).revision === before.revision, "the saved version changed");
    let asked = null;
    page.once("dialog", (d) => ((asked = d.type()), d.accept()));
    await page.waitForTimeout(1200);
    await page.reload({ waitUntil: "domcontentloaded" });
    await ready(page);
    assert(asked === "beforeunload", `the browser didn't ask before leaving (${asked})`);
    await openFile(page, "docs/notes.md");
    assert(/while offline/.test(await editorText(page)), "the draft was lost");
    await page.unroute(COMMIT);
    await page.evaluate(() => window.dispatchEvent(new Event("online")));
    await page.waitForSelector("[data-testid=ws-save-status][data-kind=saved]", { timeout: 15000 });
    assert(/while offline/.test((await designRow(id)).files["docs/notes.md"]), "not saved after reconnecting");
  });

  await run("18c. an old draft reopened after another device saved: a conflict, never an overwrite, however often it is reloaded", async () => {
    const leave = (d) => d.accept();
    page.on("dialog", leave);
    const reopen = async () => {
      await page.reload({ waitUntil: "domcontentloaded" });
      await ready(page);
      await openFile(page, "docs/notes.md");
    };
    const stored = async () => (await designRow(id)).files["docs/notes.md"];
    await autosave(page, false);
    await setText(page, "# Processor\n\nOld draft from this device.\n");
    await page.waitForSelector("[data-testid=ws-save-status][data-kind=draft]", { timeout: 10000 });
    // The other device's autosave: a new revision, and no entry in the version history.
    await sql(`update public.chip_lab_designs set files = jsonb_set(files, '{docs/notes.md}', to_jsonb('Newer work from another device.'::text)), client_updated_at = now() where id = $1`, [id]);
    assert(/Newer work/.test(await stored()), "test set-up: the other device's save didn't land");
    await reopen();
    await page.waitForSelector("[data-testid=design-conflict]", { timeout: 10000 });
    assert(/Old draft/.test(await editorText(page)), "the draft was lost");
    await shot(page, "07-old-draft-conflict");
    await autosave(page, true);
    await setText(page, "# Processor\n\nOld draft from this device, one more edit.\n");
    await page.waitForTimeout(6000); // longer than the autosave delay
    assert(/Newer work/.test(await stored()), "autosave replaced the newer copy");
    // The draft keeps its own base: a second reload must not make it look up to date.
    await reopen();
    await page.waitForSelector("[data-testid=design-conflict]", { timeout: 10000 });
    assert(/one more edit/.test(await editorText(page)), "the later edit was lost");
    await page.click("[data-testid=ws-save]");
    await page.waitForSelector("[data-testid=ws-save-status][data-kind=conflict]", { timeout: 10000 });
    await page.waitForTimeout(1500);
    assert(/Newer work/.test(await stored()), "Save replaced the newer copy without asking");
    // On a slow connection too, the question stays until the answer is saved.
    const slow = (route) => new Promise((r) => setTimeout(r, 1000)).then(() => route.continue());
    await page.route("**/rpc/chip_lab_sync_commit*", slow);
    await page.click("[data-testid=conflict-keep-mine]");
    await page.waitForSelector("[data-testid=design-conflict]", { state: "detached", timeout: 10000 });
    assert(/one more edit/.test(await stored()), "my version wasn't kept");
    await page.unroute("**/rpc/chip_lab_sync_commit*", slow);
    const kept = await sql("select files from public.chip_lab_design_versions where design_id = $1 and reason = 'before-overwrite'", [id]);
    assert(kept.some((v) => /Newer work/.test(v.files["docs/notes.md"])), "the other device's copy isn't in the history");
    await reopen();
    assert(!(await page.locator("[data-testid=design-conflict], [data-testid=ws-notice]").count()), "still a conflict after choosing");
    page.off("dialog", leave);
  });

  await run("18d. renaming with unsaved edits, then reloading: the draft comes back without a false conflict", async () => {
    const leave = (d) => d.accept();
    page.on("dialog", leave);
    await autosave(page, false);
    await setText(page, "# Processor\n\nTyped before a rename.\n");
    await page.waitForSelector("[data-testid=ws-save-status][data-kind=draft]", { timeout: 10000 });
    await page.click("[data-testid=design-rename]");
    await page.fill("[data-testid=rename-description]", "Renamed with unsaved edits");
    await page.locator("[data-testid=rename-description]").locator("xpath=ancestor::form").locator("button[type=submit]").click();
    await page.waitForSelector("[data-testid=design-status] >> text=Renamed to");
    await page.waitForTimeout(1200); // the browser draft
    await page.reload({ waitUntil: "domcontentloaded" });
    await ready(page);
    await page.waitForSelector("[data-testid=ws-notice] >> text=Restored your unsaved draft");
    assert(!(await page.locator("[data-testid=design-conflict]").count()), "the page's own rename was called a conflict");
    await autosave(page, true);
    await page.waitForSelector("[data-testid=ws-save-status][data-kind=saved]", { timeout: 15000 });
    assert(/before a rename/.test((await designRow(id)).files["docs/notes.md"]), "not saved");
    page.off("dialog", leave);
  });

  await run("leaving by a link: saved first; if it can't be saved, asked, with nothing lost", async () => {
    await setText(page, "# Processor\n\nSaved on the way out.\n");
    await page.click("[data-testid=design-project-page]");
    await page.waitForURL(/\/chip-lab\/project\//, { timeout: 15000 });
    assert(/on the way out/.test((await designRow(id)).files["docs/notes.md"]), "not saved before leaving");
    await openDesign(page, id);
    await autosave(page, false);
    await openFile(page, "docs/notes.md");
    await setText(page, "# Processor\n\nAutosave off.\n");
    await page.click("[data-testid=design-project-page]");
    await page.waitForSelector("[data-testid=ws-leave-dialog]");
    await page.click("[data-testid=ws-leave-stay]");
    assert(/\/chip-lab\/design\//.test(page.url()), "it left");
    await page.click("[data-testid=design-project-page]");
    await page.click("[data-testid=ws-leave-save]");
    await page.waitForURL(/\/chip-lab\/project\//, { timeout: 15000 });
    assert(/Autosave off/.test((await designRow(id)).files["docs/notes.md"]), "Save and leave didn't save");
  });

  await run("Save as with unsaved edits: the copy gets them, the original doesn't, and the browser doesn't ask", async () => {
    await openDesign(page, id);
    await openFile(page, "docs/notes.md");
    await setText(page, "# Processor\n\nOnly in the copy.\n");
    let asked = false;
    const onDialog = (d) => ((asked = true), d.accept());
    page.on("dialog", onDialog);
    await page.click("[data-testid=design-save-as]");
    await page.fill("[data-testid=save-as-dialog] input", "Processor copy");
    await page.click("[data-testid=save-as-dialog] button[type=submit]");
    await page.waitForURL((u) => u.pathname.includes("/design/") && u.searchParams.get("id") !== id, { timeout: 15000 });
    await ready(page);
    page.off("dialog", onDialog);
    const copy = await designRow(new URL(page.url()).searchParams.get("id"));
    assert(!asked, "the browser asked about unsaved changes");
    assert(/Only in the copy/.test(copy.files["docs/notes.md"]) && !/Only in the copy/.test((await designRow(id)).files["docs/notes.md"]), "wrong contents");
  });

  await run("renaming or moving a file or folder keeps what was just typed in the open file", async () => {
    await openDesign(page, id);
    await openFile(page, "docs/notes.md");
    const typeAtEnd = async (text) => {
      await page.click("[data-testid=ws-editor] .cm-content");
      await page.keyboard.press(`${mod}+End`);
      await page.keyboard.type(text);
    };
    await typeAtEnd("typed before a folder rename");
    await select(page, "docs", "folder");
    await page.click("[data-testid=explorer-rename]");
    await page.fill("[data-testid=ws-dialog-name]", "notes");
    await page.click("[data-testid=ws-dialog-ok]");
    await page.waitForSelector('[data-testid=ws-editor][data-path="notes/notes.md"]');
    assert(/before a folder rename/.test(await editorText(page)), "the open file went back to its old text");
    await typeAtEnd(" and before another folder's rename");
    await page.click("[data-testid=explorer-new-folder]");
    await page.fill("[data-testid=ws-dialog-name]", "spare");
    await page.click("[data-testid=ws-dialog-ok]");
    await page.waitForSelector('[data-testid=explorer-folder][data-path="spare"]');
    await select(page, "spare", "folder");
    await page.click("[data-testid=explorer-rename]");
    await page.fill("[data-testid=ws-dialog-name]", "extra");
    await page.click("[data-testid=ws-dialog-ok]");
    await page.waitForSelector('[data-testid=explorer-folder][data-path="extra"]');
    assert(/another folder's rename/.test(await editorText(page)), "renaming something else reverted the open file");
    await save(page);
    assert(/another folder's rename/.test((await designRow(id)).files["notes/notes.md"]), "saved without it");
  });

  await run("project page: uploading a name that is in use asks before replacing", async () => {
    await page.goto(`${BASE}/chip-lab/project/?id=${id}`, { waitUntil: "domcontentloaded" });
    await page.waitForSelector("[data-testid=project-workspace]", { timeout: 20000 });
    const tab = page.locator("[data-testid=project-tab-files]");
    if (await tab.count()) await tab.click();
    const was = (await designRow(id)).files["rtl/processor_top.sv"];
    await page.setInputFiles("[data-testid=files-upload-hdl]", [f("processor_top.sv", "module processor_top; endmodule\n")]);
    await page.waitForSelector("[data-testid=file-clash-dialog]");
    assert((await designRow(id)).files["rtl/processor_top.sv"] === was, "replaced without asking");
    await page.click("[data-testid=file-clash-keep]");
    await page.waitForSelector("[data-testid=file-row][data-path='rtl/processor_top_new.sv']", { timeout: 15000 });
    assert((await designRow(id)).files["rtl/processor_top.sv"] === was, "the old file changed");
  });

  await run("phone and tablet: the explorer, upload and settings are reachable, and the page doesn't scroll sideways", async () => {
    for (const [name, opts] of [["phone", devices["Pixel 7"]], ["tablet", devices["iPad (gen 7)"]]]) {
      const c = await newContext({ ...opts });
      const p = await c.newPage();
      await returnTo(p, email);
      await openDesign(p, id);
      await p.click("[data-testid=ws-toggle-files]");
      await p.waitForSelector("[data-testid=explorer-upload]");
      const over = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      assert(over <= 1, `${name}: ${over}px too wide`);
      await shot(p, `08-${name}`);
      await c.close();
    }
  });

  await run("no page errors", async () => {
    const real = errors.filter((e) => !/ERR_INTERNET_DISCONNECTED|Failed to fetch/.test(e));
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
