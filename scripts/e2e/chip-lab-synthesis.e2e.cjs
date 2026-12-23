/* eslint-disable */
/**
 * Browser acceptance test for Chip Lab Phase 5: synthesis with Yosys (YoWASP WebAssembly, in a worker).
 *
 *   npm ci && npm run build:accounts-e2e && npm run e2e:chip-lab-synthesis
 *
 * Same set-up as chip-lab-compiler.e2e.cjs (static site + mock-supabase.cjs with the real migrations and RLS).
 * Uses the real Yosys: nothing here fakes a synthesis result. Takes about 3 minutes (one step waits for the 60 s
 * time limit). Real Android Chrome is a manual check (docs/CHIP_LAB_SYNTHESIS.md); the Pixel 7 run is emulation.
 */
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const { chromium, devices } = require("playwright");
const crypto = require("node:crypto");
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
  // Show the editor and the compiler output together.
  await page.locator("[data-testid=verilog-editor]").evaluate((el) => el.scrollIntoView({ block: "start" })).catch(() => {});
  await page.waitForTimeout(300);
  fs.mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage: false });
}




const AND = (top) => `module ${top}(input wire a, input wire b, output wire y);\n  assign y = a & b;\nendmodule\n`;
const HALF = (top) => `module ${top}(\n  input  wire a,\n  input  wire b,\n  output wire sum,\n  output wire carry\n);\n  assign sum   = a ^ b;\n  assign carry = a & b;\nendmodule\n`;
const COUNTER = (top) => `module ${top}(\n  input  wire       clk,\n  input  wire       rst,\n  output reg  [3:0] count\n);\n  always @(posedge clk) begin\n    if (rst) count <= 4'd0;\n    else     count <= count + 4'd1;\n  end\nendmodule\n`;
const COUNTER_TB = (top) => `\`timescale 1ns/1ps\nmodule ${top}_tb;\n  reg clk = 0, rst = 1;\n  wire [3:0] count;\n  ${top} dut(.clk(clk), .rst(rst), .count(count));\n  always #5 clk = ~clk;\n  initial begin\n    #12 rst = 0;\n    #100 $display("%d", count);\n    $finish;\n  end\nendmodule\n`;
const MUL64 = (top) => `module ${top}(input wire [63:0] a, input wire [63:0] b, output wire [127:0] p);\n  assign p = a * b;\nendmodule\n`;

(async () => {
  if (!fs.existsSync(path.join(OUT, "chip-lab/design/index.html"))) {
    console.error("out/chip-lab/ is missing: build with accounts and Chip Lab on first (npm run build:accounts-e2e).");
    process.exit(2);
  }
  const manifest = JSON.parse(fs.readFileSync(path.resolve(__dirname, "../../src/features/chip-lab/synthesis/yosys-assets.json"), "utf8"));
  const YDIR = path.join(OUT, "chip-lab/yosys", manifest.version);
  if (!fs.existsSync(path.join(YDIR, "yosys.core.wasm"))) {
    console.error("Yosys isn't in out/: npm run build:accounts-e2e copies it from node_modules (npm ci first).");
    process.exit(2);
  }
  const mock = await startMockSupabase(MOCK_PORT);
  const server = await serve();
  const BASE = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch();
  const errors = [];
  const watch = (p) => {
    p.on("pageerror", (e) => errors.push(`${p.url()}: ${e.message}`));
    p.on("console", (m) => m.type() === "error" && !/Failed to load resource|status of 40[0-9]/.test(m.text()) && errors.push(`${p.url()}: ${m.text()}`));
  };
  const newContext = async (opts = {}) => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, ...opts });
    // These checks cover the simple two-tab editor; the HDL workspace has its own suite (chip-lab-workspace.e2e.cjs).
    await ctx.addInitScript(() => {
      try {
        if (!localStorage.getItem("semitree.chip-lab.view")) localStorage.setItem("semitree.chip-lab.view", "classic");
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

  async function signInAndCreate(page, email, username, designName, tap = false) {
    const click = (sel) => (tap ? page.tap(sel) : page.click(sel));
    await go(page, "/chip-lab/");
    // Visitors see the Chip Lab introduction; Start Chip Lab goes to sign-in and back.
    await page.waitForSelector("[data-testid=chip-lab-start]", { timeout: 20000 });
    await (tap ? page.tap("[data-testid=chip-lab-start]") : page.click("[data-testid=chip-lab-start]"));
    await page.waitForSelector("[data-testid=email-code-form]", { timeout: 20000 });
    await page.fill("[data-testid=code-email]", email);
    await click("[data-testid=email-send-code]");
    await page.waitForSelector("[data-testid=email-verify-form]");
    await page.fill("[data-testid=code-input]", lastEmail(email).code);
    await click("[data-testid=email-verify]");
    await page.waitForURL(/\/account\/onboarding\//, { timeout: 20000 });
    await sql("update public.profiles set username = $2, onboarding_completed = true where id = (select id from auth.users where email = $1)", [email, username]);
    await go(page, "/chip-lab/");
    await page.waitForSelector("[data-testid=new-design-form]", { timeout: 20000 });
    await page.fill("[data-testid=new-design-name]", designName);
    await click("[data-testid=new-design-create]");
    await page.waitForURL(/\/chip-lab\/design\/\?id=/, { timeout: 15000 });
    await page.waitForSelector("[data-testid=verilog-editor][data-ready=true]", { timeout: 20000 });
  }
  const topName = async (page) => (await page.locator("[data-testid=compile-target] option[value=design]").innerText()).match(/top: (\w+)/)[1];
  const setText = async (page, text) => {
    await page.click(".cm-content");
    await page.keyboard.press(`${mod}+a`);
    await page.keyboard.insertText(text);
  };
  const setTab = async (page, kind, text) => {
    await page.click(`[data-testid=editor-tab-${kind}]`);
    await setText(page, text);
  };
  /** Presses Synthesize and waits for the result; returns the outcome. */
  const synth = async (page, tap = false, timeout = 120000) => {
    await (tap ? page.tap("[data-testid=synth-button]") : page.click("[data-testid=synth-button]"));
    await page.waitForSelector("[data-testid=synth-status][data-step=idle][data-outcome]:not([data-outcome=''])", { timeout });
    return page.locator("[data-testid=synth-status]").getAttribute("data-outcome");
  };
  const output = (page) => page.locator("[data-testid=synth-output]").innerText();
  const num = async (page, id) => Number(await page.locator(`[data-testid=${id}]`).innerText());
  const cellTypes = (page) => page.locator("[data-testid=synth-cell-row]").evaluateAll((els) => Object.fromEntries(els.map((e) => [e.dataset.type, { n: Number(e.dataset.count), cls: e.dataset.class }])));
  const shotPanel = async (page, name) => {
    if (!SHOTS) return;
    fs.mkdirSync(SHOTS, { recursive: true });
    await page.locator("[data-testid=synth-panel]").evaluate((el) => { el.scrollIntoView({ block: "start" }); window.scrollBy(0, -90); });
    await page.waitForTimeout(200);
    await page.screenshot({ path: path.join(SHOTS, `${name}.png`) });
  };
  const footer = (page) => page.locator("[data-testid=synth-footer]");

  console.log(`Chip Lab synthesis e2e against ${BASE}`);
  const timings = {};

  const ctx = await newContext();
  const page = await ctx.newPage();
  const yosysRequests = [];
  page.on("request", (r) => /\/chip-lab\/yosys\//.test(r.url()) && yosysRequests.push(r.url()));
  const serverWrites = [];
  page.on("request", (r) => r.url().startsWith(mock.url) && r.method() !== "GET" && /synth|job|yosys/i.test(r.url()) && serverWrites.push(r.url()));

  let top;
  await step("Yosys isn't downloaded on public pages or with the editor", async () => {
    await go(page, "/");
    await page.waitForLoadState("networkidle");
    await signInAndCreate(page, "sana.synth@example.test", "sana_s", "Synth gates");
    await page.waitForSelector("[data-testid=synth-button]");
    await page.waitForLoadState("networkidle");
    assert(!yosysRequests.length, `Yosys fetched early: ${yosysRequests.join(", ")}`);
    top = await topName(page);
    return `top module ${top}; 0 Yosys requests before Synthesize`;
  });

  await step("synthesize an AND gate: one generic AND, no flip-flops", async () => {
    await setTab(page, "design", AND(top));
    const t = Date.now();
    const outcome = await synth(page);
    timings.firstSynthesisWithDownloadMs = Date.now() - t;
    assert(outcome === "success", `outcome ${outcome}: ${await output(page)}`);
    const types = await cellTypes(page);
    assert(JSON.stringify(types) === JSON.stringify({ $_AND_: { n: 1, cls: "combinational" } }), JSON.stringify(types));
    assert((await num(page, "synth-gates")) === 1 && (await num(page, "synth-ffs")) === 0, "counts");
    const ports = await page.locator("[data-testid=synth-port]").evaluateAll((els) => els.map((e) => `${e.dataset.direction} ${e.dataset.name} ${e.dataset.width}`));
    assert(ports.join(",") === "input a 1,input b 1,output y 1", ports.join(","));
    const disc = await page.locator("[data-testid=synth-disclaimer]").innerText();
    assert(/Technology-independent/.test(disc) && /not cells of a real foundry standard-cell library/.test(disc) && /not a count of cells on a fabricated chip/.test(disc), "disclaimer missing");
    assert(yosysRequests.some((u) => u.endsWith("/yosys.core.wasm")), "core wasm not fetched");
    assert((await footer(page).getAttribute("data-asset-source")) === "network", "first run not from network");
    timings.firstLoadMs = Number(await footer(page).getAttribute("data-load-ms"));
    timings.andSynthesisMs = Number(await footer(page).getAttribute("data-duration-ms"));
    await shotPanel(page, "synth-01-and-gate");
    return `first Synthesize incl. download + verify + compile: ${timings.firstSynthesisWithDownloadMs} ms (Yosys run ${timings.andSynthesisMs} ms)`;
  });

  await step("synthesize a half adder: XOR + AND", async () => {
    await setTab(page, "design", HALF(top));
    assert((await synth(page)) === "success", await output(page));
    const types = await cellTypes(page);
    assert(types.$_XOR_?.n === 1 && types.$_AND_?.n === 1 && Object.keys(types).length === 2, JSON.stringify(types));
    assert((await num(page, "synth-gates")) === 2, "gate count");
    assert((await page.locator("[data-testid=synth-portbits]").innerText()) === "2 / 2", "port bits");
    return "2 gates (1 XOR, 1 AND), 0 flip-flops";
  });

  await step("synthesize a 4-bit counter: 4 flip-flops; the testbench isn't synthesized", async () => {
    await setTab(page, "design", COUNTER(top));
    await setTab(page, "testbench", COUNTER_TB(top)); // has $finish and #delays: would fail if it were sent
    assert((await synth(page)) === "success", await output(page));
    const ffs = await num(page, "synth-ffs");
    const gates = await num(page, "synth-gates");
    assert(ffs === 4, `flip-flops ${ffs}`);
    assert(gates > 0, "no gates");
    const types = await cellTypes(page);
    const seq = Object.entries(types).filter(([, v]) => v.cls === "sequential");
    assert(seq.reduce((s, [, v]) => s + v.n, 0) === 4, JSON.stringify(types));
    const rowText = await page.locator("[data-testid=synth-cell-row][data-class=sequential]").first().innerText();
    assert(/flip-flop/.test(rowText) && /sync reset to 0/.test(rowText), rowText);
    const totals = await page.locator("[data-testid=synth-class-totals]").innerText();
    assert(!/the engine counted/.test(totals), `our count differs from Yosys's: ${totals}`);
    await page.click("[data-testid=synth-script-toggle]");
    const flow = await page.locator("[data-testid=synth-script]").innerText();
    assert(/hierarchy -check -top/.test(flow) && /abc -g/.test(flow) && !/_tb/.test(flow), "flow view wrong");
    await page.click("[data-testid=synth-log-toggle]");
    assert(/Executing gate-mapping pass/.test(await page.locator("[data-testid=synth-log]").innerText()), "log missing");
    const href = await page.locator("[data-testid=synth-netlist-download]").getAttribute("href");
    const netlist = await page.evaluate(async (u) => (await fetch(u)).text(), href);
    assert(JSON.parse(netlist).modules[top], "netlist JSON has no top module");
    await page.click("[data-testid=synth-log-toggle]");
    await shotPanel(page, "synth-02-counter");
    return `${ffs} flip-flops, ${gates} gates; netlist JSON downloadable`;
  });

  await step("reject a syntax error with Yosys's message; click it to go to the line", async () => {
    await setTab(page, "design", `module ${top}(input wire a, input wire b, output wire y)\n  assign y = a & b;\nendmodule\n`);
    assert((await synth(page)) === "failed", "not failed");
    const d = page.locator("[data-testid=synth-diagnostic][data-severity=error]").first();
    assert((await d.getAttribute("data-line")) === "2", `line ${await d.getAttribute("data-line")}`);
    assert(/:2: ERROR: syntax error/.test(await d.locator("[data-testid=synth-diagnostic-raw]").innerText()), "raw message");
    assert((await d.locator("[data-testid=synth-diagnostic-explanation]").getAttribute("data-kind")) === "syntax", "explanation");
    await page.click(".cm-content");
    await page.keyboard.press(`${mod}+End`);
    await d.locator("button").first().click();
    assert((await page.locator(".cm-line[data-focus-line=true]").innerText()).includes("assign y = a & b;"), "didn't jump");
    assert((await page.locator("[data-testid=synth-gates]").count()) === 0, "statistics shown for a failed run");
    await shotPanel(page, "synth-03-syntax-error");
    return "error on line 2, explained, click moved to it, no statistics";
  });

  await step("reject testbench code and conflicting drivers with useful diagnostics", async () => {
    await setTab(page, "design", `module ${top};\n  reg a;\n  initial begin\n    a = 0;\n    #5 a = 1;\n    $finish;\n  end\nendmodule\n`);
    assert((await synth(page)) === "failed", "testbench code not rejected");
    const k1 = await page.locator("[data-testid=synth-diagnostic-explanation]").evaluateAll((els) => els.map((e) => e.dataset.kind));
    assert(k1.includes("testbench-code"), `kinds ${k1}`);
    await setText(page, `module ${top}(input wire a, input wire b, output wire y);\n  assign y = a;\n  assign y = b;\nendmodule\n`);
    assert((await synth(page)) === "failed", "multiple drivers not rejected");
    const k2 = await page.locator("[data-testid=synth-diagnostic-explanation]").evaluateAll((els) => els.map((e) => e.dataset.kind));
    assert(k2.includes("multiple-drivers") && k2.includes("check"), `kinds ${k2}`);
    await setText(page, `module ${top}(input wire en, input wire d, output reg q);\n  always @* if (en) q = d;\nendmodule\n`);
    assert((await synth(page)) === "success", "latch design failed");
    assert((await num(page, "synth-latches")) === 1, "latch not counted");
    const k3 = await page.locator("[data-testid=synth-diagnostic-explanation]").evaluateAll((els) => els.map((e) => e.dataset.kind));
    assert(k3.includes("latch"), `kinds ${k3}`);
    return "$finish → testbench-code; two drivers → check failed; latch → warning + counted separately";
  });

  await step("source over the limit is refused before synthesis", async () => {
    await setText(page, AND(top) + "// " + "x".repeat(200_100) + "\n");
    assert((await synth(page)) === "rejected", "not rejected");
    assert(/too long/.test(await page.locator("[data-testid=synth-message]").innerText()), "no limit message");
    await setText(page, AND(top));
  });

  await step("synthesis ran in the browser: no synthesis requests to the server", async () => {
    assert(!serverWrites.length, serverWrites.join(", "));
  });

  await step("repeat synthesis on a fresh page uses the cached, verified Yosys files", async () => {
    const p = await ctx.newPage();
    const net = [];
    p.on("request", (r) => /\/chip-lab\/yosys\/.*\.(wasm|tar)$/.test(r.url()) && net.push(r.url()));
    await go(p, page.url().replace(BASE, ""));
    await p.waitForSelector("[data-testid=verilog-editor][data-ready=true]", { timeout: 20000 });
    await p.click("[data-testid=editor-tab-design]");
    await setText(p, AND(top));
    const t = Date.now();
    assert((await synth(p)) === "success", await output(p));
    const total = Date.now() - t;
    const src = await footer(p).getAttribute("data-asset-source");
    assert(src === "cache", `asset source ${src}`);
    assert(!net.length, `downloaded again: ${net.join(", ")}`);
    timings.cachedSynthesisMs = total;
    timings.cachedLoadMs = Number(await footer(p).getAttribute("data-load-ms"));
    assert(/from this browser's cache/.test(await footer(p).innerText()), "footer doesn't say cache");
    // The same page again: the worker keeps Yosys in memory.
    assert((await synth(p)) === "success", "second run");
    assert((await footer(p).getAttribute("data-asset-source")) === "memory", "not kept in memory");
    await p.close();
    return `0 Yosys downloads; ${total} ms incl. loading from cache (${timings.cachedLoadMs} ms)`;
  });

  await step("cancel while Yosys downloads, and cancel a long synthesis, without reloading", async () => {
    const p = await ctx.newPage();
    // Fresh context state for the cache isn't needed: slow the cache miss by clearing it first.
    await go(p, page.url().replace(BASE, ""));
    await p.waitForSelector("[data-testid=verilog-editor][data-ready=true]", { timeout: 20000 });
    await p.evaluate(async () => { for (const k of await caches.keys()) await caches.delete(k); });
    await p.route("**/chip-lab/yosys/**/yosys.core.wasm", async (route) => {
      await new Promise((r) => setTimeout(r, 5000));
      await route.continue().catch(() => {});
    });
    await p.click("[data-testid=editor-tab-design]");
    await setText(p, AND(top));
    await p.click("[data-testid=synth-button]");
    await p.waitForSelector("[data-testid=synth-cancel]");
    let t = Date.now();
    await p.click("[data-testid=synth-cancel]");
    await p.waitForSelector("[data-testid=synth-status][data-outcome=cancelled]", { timeout: 3000 });
    const ms1 = Date.now() - t;
    await p.unroute("**/chip-lab/yosys/**/yosys.core.wasm");
    // A 64×64-bit multiplier takes Yosys about two minutes: cancel it mid-synthesis.
    await setText(p, MUL64(top));
    await p.click("[data-testid=synth-button]");
    await p.waitForSelector("[data-testid=synth-status]:not([data-step=loading]):not([data-step=idle])", { timeout: 120000 });
    await p.waitForTimeout(1500);
    const stepAtCancel = await p.locator("[data-testid=synth-status]").getAttribute("data-step");
    t = Date.now();
    await p.click("[data-testid=synth-cancel]");
    await p.waitForSelector("[data-testid=synth-status][data-outcome=cancelled]", { timeout: 3000 });
    const ms2 = Date.now() - t;
    const lag = await p.evaluate(() => new Promise((r) => { const s = performance.now(); setTimeout(() => r(performance.now() - s), 50); }));
    assert(lag < 500, `main thread lag ${lag} ms`);
    await setText(p, HALF(top));
    assert((await synth(p)) === "success", "didn't recover after cancel");
    await p.close();
    return `cancelled download in ${ms1} ms, cancelled synthesis (at step "${stepAtCancel}") in ${ms2} ms; next run succeeded`;
  });

  await step("a long synthesis is stopped by the time limit", async () => {
    const p = await ctx.newPage();
    await go(p, page.url().replace(BASE, ""));
    await p.waitForSelector("[data-testid=verilog-editor][data-ready=true]", { timeout: 20000 });
    await p.click("[data-testid=editor-tab-design]");
    await setText(p, MUL64(top));
    const t = Date.now();
    const outcome = await synth(p, false, 150000);
    assert(outcome === "timeout", `outcome ${outcome}`);
    assert(/longer than 60 seconds/.test(await p.locator("[data-testid=synth-message]").innerText()), "no timeout message");
    await p.close();
    return `stopped after ${Math.round((Date.now() - t) / 1000)} s (limit 60 s after loading)`;
  });

  await step("a tampered Yosys file is refused (checksum), visibly, and the page keeps working", async () => {
    const c2 = await newContext();
    const p = await c2.newPage();
    await p.route("**/chip-lab/yosys/**/yosys.core4.wasm", (route) => route.fulfill({ status: 200, contentType: "application/wasm", body: Buffer.alloc(manifest.files["yosys.core4.wasm"].bytes, 1) }));
    await signInAndCreate(p, "tara.tamper@example.test", "tara_t", "Tamper test");
    const t2 = await topName(p);
    await p.click("[data-testid=editor-tab-design]");
    await setText(p, AND(t2));
    const outcome = await synth(p);
    assert(outcome === "crashed", `outcome ${outcome}`);
    assert(/pinned checksum/.test(await p.locator("[data-testid=synth-message]").innerText()), "no integrity message");
    const cached = await p.evaluate(async () => { const c = await caches.open((await caches.keys())[0] || "x"); return (await c.keys()).map((r) => r.url.split("/").pop()); });
    assert(!cached.includes("yosys.core4.wasm"), "tampered file was cached");
    await p.unroute("**/chip-lab/yosys/**/yosys.core4.wasm");
    assert((await synth(p)) === "success", "didn't recover");
    await c2.close();
    return "IntegrityError shown, bad file never cached, retry succeeded";
  });

  await step("licence page and checksums are served next to Yosys", async () => {
    const r = await fetch(`${BASE}/chip-lab/yosys/`);
    const html = await r.text();
    assert(r.ok && /ISC/.test(html) && /Regents of the University of California/.test(html) && /Michael Popoloski/.test(html), "licence page incomplete");
    const sums = await (await fetch(`${BASE}/chip-lab/yosys/${manifest.version}/SHA256SUMS.txt`)).text();
    for (const [name, f] of Object.entries(manifest.files)) {
      const hex = Buffer.from(f.sha256, "base64").toString("hex");
      assert(sums.includes(`${hex}  ${name}`), `${name} missing from SHA256SUMS`);
      const served = crypto.createHash("sha256").update(fs.readFileSync(path.join(YDIR, name))).digest("hex");
      assert(served === hex, `${name} served bytes differ`);
    }
  });

  await step("no service-role or private credentials in the browser bundle", async () => {
    const hits = [];
    const walk = (d) => {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        const p = path.join(d, e.name);
        if (e.isDirectory()) { if (!p.includes(`${path.sep}chip-lab${path.sep}yosys${path.sep}`) && !p.includes(`${path.sep}iverilog${path.sep}`)) walk(p); continue; }
        if (!/\.(js|html|json|txt)$/.test(e.name)) continue;
        const s = fs.readFileSync(p, "utf8");
        if (/sb_secret_[A-Za-z0-9_-]{10,}/.test(s) || /SUPABASE_SERVICE_ROLE_KEY|SERVICE_ROLE_KEY\s*[:=]/.test(s)) hits.push(p);
        for (const m of s.matchAll(/eyJ[A-Za-z0-9_-]{10,}\.(eyJ[A-Za-z0-9_-]{10,})\.[A-Za-z0-9_-]+/g)) {
          try { if (/service_role/.test(Buffer.from(m[1], "base64url").toString())) hits.push(`${p} (service_role JWT)`); } catch {}
        }
      }
    };
    walk(OUT);
    assert(!hits.length, hits.slice(0, 5).join("\n"));
    return "scanned every built .js/.html/.json/.txt file";
  });
  await ctx.close();

  await step("Android (Pixel 7, emulated): synthesize a counter by tapping", async () => {
    const pctx = await newContext({ ...devices["Pixel 7"] });
    const p = await pctx.newPage();
    await signInAndCreate(p, "arun.synth@example.test", "arun_s", "Phone counter", true);
    const t2 = await topName(p);
    await p.tap("[data-testid=editor-tab-design]");
    await p.tap(".cm-content");
    await p.keyboard.press("Control+a");
    await p.keyboard.insertText(COUNTER(t2));
    await p.locator(".cm-content").evaluate((el) => el.blur());
    assert((await synth(p, true)) === "success", "counter failed on phone");
    assert((await num(p, "synth-ffs")) === 4, "flip-flops");
    await shotPanel(p, "synth-04-android");
    await pctx.close();
  });

  await step("no page errors", async () => {
    assert(!errors.length, errors.slice(0, 5).join("\n"));
  });

  await browser.close();
  server.close();
  await mock.stop();
  const failed = results.filter((r) => !r.ok);
  console.log(`\nTimings (this machine, local server): ${JSON.stringify(timings)}`);
  console.log(`${results.length - failed.length}/${results.length} checks passed`);
  if (process.env.RESULTS_JSON) fs.writeFileSync(process.env.RESULTS_JSON, JSON.stringify({ results, timings }, null, 2));
  process.exit(failed.length ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
