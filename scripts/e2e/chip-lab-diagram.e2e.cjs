/* eslint-disable */
/**
 * Browser acceptance test for Chip Lab Phase 6: the interactive gate diagram and source cross-probing.
 *
 *   npm ci && npm run build:accounts-e2e && npm run e2e:chip-lab-diagram
 *
 * Same set-up as chip-lab-synthesis.e2e.cjs (static site + mock-supabase.cjs with the real migrations and RLS).
 * Real Yosys and real ELK: every diagram is drawn from the netlist the browser just synthesized.
 * ONLY=<regex> runs matching steps; SHOTS_DIR=<dir> saves screenshots. iPhone and Pixel runs are Chromium
 * emulation (touch events included); real iPhone Safari and Android Chrome are manual checks
 * (docs/CHIP_LAB_DIAGRAM.md).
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
const ONLY = process.env.ONLY ? new RegExp(process.env.ONLY, "i") : null;
async function step(name, fn) {
  if (ONLY && !ONLY.test(name)) return;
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
// Lines: 6 always, 7 if (rst), 8 else count + 1, 9 end.
const COUNTER = (top) => `module ${top}(\n  input  wire       clk,\n  input  wire       rst,\n  output reg  [3:0] count\n);\n  always @(posedge clk) begin\n    if (rst) count <= 4'd0;\n    else     count <= count + 4'd1;\n  end\nendmodule\n`;
const MULT8 = (top) => `module ${top}(input wire [7:0] a, input wire [7:0] b, output wire [15:0] p);\n  assign p = a * b;\nendmodule\n`;
const MULT16 = (top) => `module ${top}(input wire [15:0] a, input wire [15:0] b, output wire [31:0] p);\n  assign p = a * b;\nendmodule\n`;

(async () => {
  if (!fs.existsSync(path.join(OUT, "chip-lab/design/index.html"))) {
    console.error("out/chip-lab/ is missing: build with accounts and Chip Lab on first (npm run build:accounts-e2e).");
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
    await page.click("[data-testid=editor-tab-design]");
    await page.click(".cm-content");
    await page.keyboard.press(`${mod}+a`);
    await page.keyboard.insertText(text);
  };
  const synth = async (page, tap = false, timeout = 120000) => {
    await (tap ? page.tap("[data-testid=synth-button]") : page.click("[data-testid=synth-button]"));
    await page.waitForSelector("[data-testid=synth-status][data-step=idle][data-outcome]:not([data-outcome=''])", { timeout });
    return page.locator("[data-testid=synth-status]").getAttribute("data-outcome");
  };
  /** Opens the diagram (if closed) and waits until it is drawn. */
  const openDiagram = async (page, tap = false, timeout = 60000) => {
    if (await page.locator("[data-testid=gd-open]").count()) await (tap ? page.tap("[data-testid=gd-open]") : page.click("[data-testid=gd-open]"));
    await page.waitForSelector("[data-testid=gd-panel][data-ready=true]", { timeout });
  };
  const waitReady = (page, timeout = 60000) => page.waitForSelector("[data-testid=gd-panel][data-ready=true]", { timeout });
  const nodes = (page, sel = "") => page.locator(`[data-testid=gd-content] [data-node]${sel}`);
  /** Clicks a diagram node (by CSS class) through the SVG, as a pointer would. */
  const clickNode = async (page, cls, nth = 0) => {
    const el = page.locator(`[data-testid=gd-content] .${cls}`).nth(nth);
    await el.scrollIntoViewIfNeeded().catch(() => {});
    const b = await el.boundingBox();
    if (!b) throw new Error(`no box for ${cls}`);
    await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
  };
  const clickLine = async (page, line) => {
    const l = page.locator(".cm-content .cm-line").nth(line - 1);
    const b = await l.boundingBox();
    await page.mouse.click(b.x + Math.min(b.width - 2, 40), b.y + b.height / 2);
  };
  const probeLines = (page) =>
    page.locator(".cm-content .cm-line").evaluateAll((els) => els.map((e, i) => [i + 1, e.getAttribute("data-probe")]).filter(([, p]) => p));
  const zoomOf = async (page) => Number(await page.locator("[data-testid=gd-svg]").getAttribute("data-zoom"));
  const transformOf = (page) => page.locator("[data-testid=gd-content]").getAttribute("transform");
  async function shotDiagram(page, name, full = false) {
    if (!SHOTS) return;
    await page.waitForTimeout(250);
    fs.mkdirSync(SHOTS, { recursive: true });
    if (full) return page.screenshot({ path: path.join(SHOTS, `${name}.png`) });
    await page.locator("[data-testid=gd-panel]").evaluate((el) => el.scrollIntoView({ block: "center" }));
    await page.waitForTimeout(150);
    await page.locator("[data-testid=gd-panel]").screenshot({ path: path.join(SHOTS, `${name}.png`) });
  }
  /** Editor and diagram together (desktop), to show cross-probing. */
  async function shotBoth(page, name) {
    if (!SHOTS) return;
    await page.waitForTimeout(250);
    fs.mkdirSync(SHOTS, { recursive: true });
    const ed = await page.locator("[data-testid=editor-host]").boundingBox();
    const gd = await page.locator("[data-testid=gd-panel]").boundingBox();
    const sy = await page.evaluate(() => window.scrollY);
    const top = ed.y + sy;
    const clip = { x: Math.min(ed.x, gd.x), y: top, width: Math.max(ed.width, gd.width), height: Math.min(gd.y + sy + gd.height - top, 4000) };
    await page.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage: true, clip });
  }
  const timings = {};

  const ctx = await newContext();
  const page = await ctx.newPage();
  const requests = [];
  page.on("request", (r) => requests.push(r.url()));
  await signInAndCreate(page, "meera.diagram@example.test", "meera_d", "Diagram design");
  const top = await topName(page);
  // Shrink the editor so editor + diagram fit one screenshot.
  await page.addStyleTag({ content: "[data-testid=editor-host]{height:16rem!important;min-height:0!important} header{position:static!important}" });

  await step("the diagram (and ELK) loads only when opened", async () => {
    await setText(page, AND(top));
    assert((await synth(page)) === "success", "synthesis failed");
    assert(await page.locator("[data-testid=gd-open]").isVisible(), "no Show gate diagram button");
    const before = requests.filter((u) => /diagram/i.test(u));
    assert(before.length === 0, `diagram code requested before opening: ${before.join(", ")}`);
    const t = Date.now();
    await openDiagram(page);
    timings.firstDiagramMs = Date.now() - t;
    const after = requests.filter((u) => /diagram/i.test(u));
    assert(after.length > 0, "no diagram worker request after opening");
    return `first diagram in ${timings.firstDiagramMs} ms; loaded ${after.map((u) => u.split("/").pop()).join(", ")}`;
  });

  await step("AND gate: the diagram is the netlist (2 inputs, 1 AND, 1 output, 3 wires)", async () => {
    assert((await nodes(page).count()) === 4, `nodes: ${await nodes(page).count()}`);
    assert((await nodes(page, ".gd-k-input").count()) === 2, "inputs");
    assert((await nodes(page, ".gd-k-and").count()) === 1, "AND");
    assert((await nodes(page, ".gd-k-output").count()) === 1, "output");
    assert((await page.locator("[data-testid=gd-content] .gd-wire").count()) === 3, "wires");
    assert((await page.locator("[data-testid=gd-count-gates]").innerText()) === "1", "gate count");
    await clickNode(page, "gd-k-and");
    await page.waitForSelector("[data-testid=gd-inspector][data-type='$_AND_']");
    const pins = await page.locator("[data-testid=gd-pin]").evaluateAll((els) => els.map((e) => [e.dataset.pin, e.innerText.replace(/\s+/g, " ")]));
    assert(pins.length === 3, "3 pins");
    assert(/From a/.test(pins[0][1]) && /From b/.test(pins[1][1]) && /To y/.test(pins[2][1]), JSON.stringify(pins));
    assert((await page.locator("[data-testid=gd-source]").getAttribute("data-confidence")) === "traced", "confidence");
    await page.waitForFunction(() => document.querySelector(".cm-content .cm-line:nth-child(2)")?.getAttribute("data-probe") === "approx");
    assert(await page.locator("[data-testid=gd-approx-note]").isVisible(), "approximate note");
    await shotBoth(page, "diagram-01-and-gate");
    return JSON.stringify(await probeLines(page));
  });

  await step("half adder: XOR drives sum, AND drives carry; source lines and gates cross-probe both ways", async () => {
    await setText(page, HALF(top));
    assert((await synth(page)) === "success", "synthesis failed");
    await waitReady(page);
    assert((await nodes(page, ".gd-k-xor").count()) === 1 && (await nodes(page, ".gd-k-and").count()) === 1, "XOR + AND");
    // Line 7 (assign sum) -> the XOR lights up, dashed (approximate), and the message says so.
    await clickLine(page, 7);
    await page.waitForSelector("[data-testid=gd-content] .gd-k-xor.gd-hl-approx");
    assert((await page.locator("[data-testid=gd-content] .gd-k-and.gd-hl-approx").count()) === 0, "AND must not light up for line 7");
    const msg = await page.locator("[data-testid=gd-message]").innerText();
    assert(/Line 7/.test(msg) && /approximate/.test(msg), msg);
    await shotBoth(page, "diagram-02-half-adder-line");
    // Gate -> line: tap the AND, line 8 (assign carry) is highlighted.
    await clickNode(page, "gd-k-and");
    await page.waitForFunction(() => document.querySelector(".cm-content .cm-line:nth-child(8)")?.getAttribute("data-probe") === "approx");
    const probed = await probeLines(page);
    assert(probed.length === 1 && probed[0][0] === 8, JSON.stringify(probed));
    await shotBoth(page, "diagram-03-half-adder-gate");
    return `line 7 -> XOR; AND -> line 8`;
  });

  await step("counter: 4 flip-flops on the clock with sync reset, exact source links", async () => {
    await setText(page, COUNTER(top));
    assert((await synth(page)) === "success", "synthesis failed");
    await waitReady(page);
    assert((await nodes(page, ".gd-k-ff").count()) === 4, `flip-flops: ${await nodes(page, ".gd-k-ff").count()}`);
    assert((await page.locator("[data-testid=gd-content] .gd-wire.gd-r-clock").count()) === 4, "clock wires");
    assert((await page.locator("[data-testid=gd-content] .gd-wire.gd-r-reset").count()) === 4, "reset wires");
    assert((await nodes(page, ".gd-sig-clock").count()) === 1, "clk port marked as clock");
    assert((await page.locator("[data-testid=gd-count-ffs]").innerText()) === "4", "ff count");
    await clickNode(page, "gd-k-ff");
    await page.waitForSelector("[data-testid=gd-inspector][data-type='$_SDFF_PP0_']");
    const c = await page.locator("[data-testid=gd-pin][data-pin=C]").innerText();
    const r = await page.locator("[data-testid=gd-pin][data-pin=R]").innerText();
    assert(/rising edge/.test(c) && /From clk/.test(c), c);
    assert(/synchronous reset/.test(r) && /From rst/.test(r), r);
    assert((await page.locator("[data-testid=gd-source]").getAttribute("data-confidence")) === "exact", "flip-flop link is exact");
    await page.waitForFunction(() => [6, 7, 8, 9].every((n) => document.querySelector(`.cm-content .cm-line:nth-child(${n})`)?.getAttribute("data-probe") === "exact"));
    await shotBoth(page, "diagram-04-counter-ff");
    // Line 8 (count + 1): flip-flops solid, the incrementer's gates dashed.
    await clickLine(page, 8);
    await page.waitForSelector("[data-testid=gd-content] .gd-hl-approx");
    const solid = await page.locator("[data-testid=gd-content] .gd-k-ff.gd-hl").count();
    const dashed = await page.locator("[data-testid=gd-content] .gd-hl-approx").count();
    assert(solid === 4 && dashed >= 4, `solid ${solid}, dashed ${dashed}`);
    await shotBoth(page, "diagram-05-counter-line");
    return `${solid} flip-flops exact, ${dashed} gates approximate for line 8`;
  });

  await step("pan, zoom and fit with a mouse (wheel, drag, buttons, keyboard)", async () => {
    await page.locator("[data-testid=gd-svg]").evaluate((el) => el.scrollIntoView({ block: "center" }));
    await page.click("[data-testid=gd-fit]");
    const z0 = await zoomOf(page);
    const box = await page.locator("[data-testid=gd-svg]").boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.wheel(0, -400);
    await page.waitForTimeout(100);
    const z1 = await zoomOf(page);
    assert(z1 > z0 * 1.3, `wheel zoom ${z0} -> ${z1}`);
    const t0 = await transformOf(page);
    await page.mouse.move(box.x + 40, box.y + box.height - 40);
    await page.mouse.down();
    await page.mouse.move(box.x + 140, box.y + box.height - 90, { steps: 5 });
    await page.mouse.up();
    const t1 = await transformOf(page);
    assert(t0 !== t1, "drag did not pan");
    // A drag is not a tap: the inspector must not change because of it.
    await page.click("[data-testid=gd-zoom-out]");
    assert((await zoomOf(page)) < z1, "zoom out button");
    await page.click("[data-testid=gd-zoom-in]");
    await page.locator("[data-testid=gd-svg]").focus();
    await page.keyboard.press("0");
    assert(Math.abs((await zoomOf(page)) - z0) < 0.01, "0 key fits");
    await page.keyboard.press("+");
    assert((await zoomOf(page)) > z0, "+ key zooms");
    await page.click("[data-testid=gd-fit]");
    return `fit ${z0.toFixed(2)}, wheel ${z1.toFixed(2)}`;
  });

  await step("the diagram isn't the only view: counts, cell table and JSON stay available", async () => {
    assert(await page.locator("[data-testid=synth-cell-table]").isVisible(), "cell table");
    assert(await page.locator("[data-testid=synth-netlist-download]").isVisible(), "netlist download");
    const types = await page.locator("[data-testid=gd-type]").count();
    assert(types >= 2, "gate type list");
    // Tapping a type in the count panel highlights those gates.
    await page.click("[data-testid=gd-inspector-close]").catch(() => {});
    await page.click("[data-testid=gd-type][data-type='$_SDFF_PP0_']");
    assert((await page.locator("[data-testid=gd-content] .gd-k-ff.gd-hl").count()) === 4, "type highlight");
    await page.click("[data-testid=gd-type][data-type='$_SDFF_PP0_']");
    return `${types} types listed`;
  });

  await step("download the diagram as SVG", async () => {
    const [dl] = await Promise.all([page.waitForEvent("download"), page.click("[data-testid=gd-download]")]);
    const p = await dl.path();
    const s = fs.readFileSync(p, "utf8");
    assert(s.startsWith("<?xml") && s.includes("<svg") && s.includes("gd-k-ff"), "svg content");
    return `${dl.suggestedFilename()} (${s.length} bytes)`;
  });

  await step("edited code since synthesis: cross-probing warns that line numbers are from the synthesized version", async () => {
    await page.click(".cm-content");
    await page.keyboard.press(`${mod}+Home`);
    await page.keyboard.insertText("// a comment added after synthesis\n");
    await clickNode(page, "gd-k-ff");
    await page.waitForSelector("[data-testid=gd-message][data-tone=warn]");
    const msg = await page.locator("[data-testid=gd-message]").innerText();
    assert(/changed since you synthesized/.test(msg), msg);
    await page.keyboard.press("Escape");
    return msg.slice(0, 80);
  });

  await step("large design: overview first, every gate on request, without freezing the editor", async () => {
    await setText(page, MULT8(top));
    assert((await synth(page)) === "success", "synthesis failed");
    await waitReady(page);
    assert((await page.locator("[data-testid=gd-panel]").getAttribute("data-mode")) === "overview", "overview first");
    assert(/overview is drawn first/.test(await page.locator("[data-testid=gd-reason]").innerText()), "reason");
    assert((await nodes(page, ".gd-k-group").count()) === 1, "one group (all from line 2)");
    await clickNode(page, "gd-k-group");
    await page.waitForSelector("[data-testid=gd-group-types]");
    await page.waitForFunction(() => document.querySelector(".cm-content .cm-line:nth-child(2)")?.getAttribute("data-probe") === "approx");
    await shotDiagram(page, "diagram-06-overview");
    // Watch the main thread while every gate is laid out (worker) and inserted (chunks).
    await page.evaluate(() => {
      window.__long = [];
      window.__obs = new PerformanceObserver((l) => l.getEntries().forEach((e) => window.__long.push(e.duration)));
      window.__obs.observe({ type: "longtask", buffered: false });
    });
    const t = Date.now();
    await page.click("[data-testid=gd-detailed]");
    await page.waitForSelector("[data-testid=gd-status][data-stage=layout]", { timeout: 20000 });
    // Type in the editor while the layout runs: the keystrokes must land at once.
    await page.click(".cm-content");
    await page.keyboard.press(`${mod}+End`);
    const typedAt = Date.now();
    await page.keyboard.type("// typing during layout");
    const typed = await page.locator(".cm-content").innerText();
    const typeMs = Date.now() - typedAt;
    assert(typed.includes("// typing during layout"), "typing during layout was lost");
    await waitReady(page, 120000);
    timings.mult8DetailMs = Date.now() - t;
    const longs = await page.evaluate(() => window.__long);
    const maxLong = Math.max(0, ...longs);
    const cells = await nodes(page, ".gd-node:not(.gd-k-input):not(.gd-k-output):not(.gd-k-constant)").count();
    assert(cells > 300, `cells drawn: ${cells}`);
    assert(maxLong < 400, `main thread blocked for ${Math.round(maxLong)} ms`);
    assert(typeMs < 3000, `typing took ${typeMs} ms`);
    // Zoomed out, labels are hidden (level of detail).
    await page.click("[data-testid=gd-fit]");
    assert((await page.locator("[data-testid=gd-svg]").getAttribute("class")).includes("gd-lod"), "labels hidden when zoomed out");
    await page.locator("[data-testid=gd-svg]").focus();
    await page.keyboard.press("Escape");
    await shotDiagram(page, "diagram-07-mult8-every-gate");
    timings.mult8LongestTaskMs = Math.round(maxLong);
    return `${cells} cells in ${timings.mult8DetailMs} ms; longest main-thread task ${Math.round(maxLong)} ms; typed 23 chars in ${typeMs} ms`;
  });

  await step("over the cap: a 16x16 multiplier is overview only, with the reason", async () => {
    await setText(page, MULT16(top));
    assert((await synth(page)) === "success", "synthesis failed");
    await waitReady(page);
    assert((await page.locator("[data-testid=gd-panel]").getAttribute("data-mode")) === "overview", "overview");
    assert((await page.locator("[data-testid=gd-detailed]").count()) === 0, "no Draw every gate over the cap");
    const reason = await page.locator("[data-testid=gd-reason]").innerText();
    assert(/1,5\d\d cells/.test(reason), reason);
    return reason.slice(0, 90);
  });

  await step("licence page for ELK is served", async () => {
    const res = await page.request.get(BASE + "/chip-lab/diagram/");
    const t = await res.text();
    assert(res.ok() && /Eclipse Public License/.test(t) && /elkjs/.test(t) && /0\.12\.2/.test(t), "licence page");
    return "EPL-2.0 notice and source links";
  });

  await step("dark theme renders the diagram with theme colours", async () => {
    const dctx = await newContext({ colorScheme: "dark" });
    const p = await dctx.newPage();
    await signInAndCreate(p, "kavya.dark@example.test", "kavya_d", "Dark counter");
    const t2 = await topName(p);
    await p.addStyleTag({ content: "[data-testid=editor-host]{height:16rem!important;min-height:0!important} header{position:static!important}" });
    await setText(p, COUNTER(t2));
    assert((await synth(p)) === "success", "synthesis failed");
    await openDiagram(p);
    const stroke = await p.locator("[data-testid=gd-content] .gd-k-and .gd-body, [data-testid=gd-content] .gd-k-xor .gd-body").first().evaluate((el) => getComputedStyle(el).stroke);
    assert(/rgb\(226, 232, 240\)/.test(stroke), `gate outline in dark theme: ${stroke}`);
    await clickNode(p, "gd-k-ff");
    await shotBoth(p, "diagram-08-counter-dark");
    await dctx.close();
    return stroke;
  });
  await ctx.close();

  /** Two-finger pinch through CDP touch events (Chromium turns them into pointer events, as a phone does). */
  async function pinch(p, cx, cy, from, to) {
    const cdp = await p.context().newCDPSession(p);
    const pts = (d) => [{ x: cx - d / 2, y: cy, id: 1 }, { x: cx + d / 2, y: cy, id: 2 }];
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: pts(from) });
    for (let i = 1; i <= 8; i++) await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: pts(from + ((to - from) * i) / 8) });
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await cdp.detach();
  }
  async function swipe(p, x, y, dx, dy) {
    const cdp = await p.context().newCDPSession(p);
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y, id: 1 }] });
    for (let i = 1; i <= 6; i++) await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: x + (dx * i) / 6, y: y + (dy * i) / 6, id: 1 }] });
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await cdp.detach();
  }

  for (const [label, dev, email, user] of [
    ["Pixel 7 (Android Chrome, emulated)", "Pixel 7", "arun.diagram@example.test", "arun_d"],
    ["iPhone 14 (emulated in Chromium)", "iPhone 14", "isha.diagram@example.test", "isha_d"],
  ]) {
    await step(`${label}: open by tapping, pinch-zoom, swipe-pan, tap a gate, full screen`, async () => {
      const { defaultBrowserType, ...descriptor } = devices[dev];
      const pctx = await newContext({ ...descriptor });
      const p = await pctx.newPage();
      await signInAndCreate(p, email, user, `${dev} counter`, true);
      const t2 = await topName(p);
      await p.tap("[data-testid=editor-tab-design]");
      await p.tap(".cm-content");
      await p.keyboard.press("Control+a");
      await p.keyboard.insertText(COUNTER(t2));
      await p.locator(".cm-content").evaluate((el) => el.blur());
      assert((await synth(p, true)) === "success", "synthesis failed");
      await p.locator("[data-testid=gd-open]").scrollIntoViewIfNeeded();
      await openDiagram(p, true);
      await p.tap("[data-testid=gd-fullscreen]");
      await p.waitForSelector("[data-testid=gd-panel][data-fullscreen=true]");
      await p.waitForTimeout(200);
      const box = await p.locator("[data-testid=gd-svg]").boundingBox();
      const cx = box.x + box.width / 2;
      const cy = box.y + box.height / 2;
      const z0 = await zoomOf(p);
      await pinch(p, cx, cy, 60, 200);
      const z1 = await zoomOf(p);
      assert(z1 > z0 * 1.8, `pinch zoom ${z0} -> ${z1}`);
      const t0 = await transformOf(p);
      await swipe(p, cx, cy, -80, -40);
      assert((await transformOf(p)) !== t0, "swipe did not pan");
      // Let the gesture finish (a tap straight after a swipe is taken as part of it by the touch emulation).
      await p.waitForTimeout(600);
      await p.tap("[data-testid=gd-fit]");
      const zf = await zoomOf(p);
      assert(zf < z1, `Fit after pinch: ${zf}`);
      const ff = await p.locator("[data-testid=gd-content] .gd-k-ff").first().boundingBox();
      await p.touchscreen.tap(ff.x + ff.width / 2, ff.y + ff.height / 2);
      await p.waitForSelector("[data-testid=gd-inspector][data-type='$_SDFF_PP0_']");
      await shotDiagram(p, `diagram-09-${dev.replace(/\s+/g, "").toLowerCase()}`, true);
      await p.tap("[data-testid=gd-fullscreen]");
      await p.waitForSelector("[data-testid=gd-panel][data-fullscreen=false]");
      await pctx.close();
      return `pinch ${z0.toFixed(2)} -> ${z1.toFixed(2)}`;
    });
  }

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
