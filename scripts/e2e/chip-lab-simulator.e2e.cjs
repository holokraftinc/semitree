/* eslint-disable */
/**
 * Browser acceptance test for Chip Lab Phase 4: simulating Verilog with Icarus Verilog's vvp (WebAssembly, in a
 * worker), the PASS / FAIL / INCOMPLETE result, limits and Stop, and the waveform viewer (zoom, pan, pinch, cursor).
 *
 *   bash scripts/chip-lab/iverilog-wasm/build.sh      # once: builds ivlpp, ivl and vvp into public/
 *   npm run build:accounts-e2e && npm run e2e:chip-lab-simulator
 *
 * Same set-up as chip-lab-compiler.e2e.cjs (static site + mock-supabase.cjs with the real migrations and RLS).
 * Uses the real simulator: nothing here fakes a result. Real iPhone Safari and Android Chrome are manual checks
 * (docs/CHIP_LAB_SIMULATOR.md); the phone runs here are Chromium's device emulation with real touch events.
 */
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const { chromium, devices } = require("playwright");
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
  if (process.env.ONLY && !new RegExp(process.env.ONLY).test(name)) return;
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
  // Show the simulator result and waveform.
  await page.locator("[data-testid=simulate-panel]").evaluate((el) => el.scrollIntoView({ block: "start" })).catch(() => {});
  await page.waitForTimeout(300);
  fs.mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage: false });
}




(async () => {
  if (!fs.existsSync(path.join(OUT, "chip-lab/design/index.html"))) {
    console.error("out/chip-lab/ is missing: build with accounts and Chip Lab on first (npm run build:accounts-e2e).");
    process.exit(2);
  }
  const wasmDir = fs.readdirSync(path.join(OUT, "chip-lab/iverilog"), { withFileTypes: true }).find((d) => d.isDirectory());
  if (!wasmDir || !fs.existsSync(path.join(OUT, "chip-lab/iverilog", wasmDir.name, "vvp.wasm"))) {
    console.error("The simulator isn't built: run bash scripts/chip-lab/iverilog-wasm/build.sh, then rebuild the site.");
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
    // The location question (asked once after sign-up) covers part of the waveform on a laptop: answer it first.
    const decline = page.locator("[data-testid=location-decline]");
    await decline.waitFor({ timeout: 3000 }).catch(() => {});
    if (await decline.isVisible()) await decline.click();
    await page.fill("[data-testid=new-design-name]", designName);
    await click("[data-testid=new-design-create]");
    await page.waitForURL(/\/chip-lab\/design\/\?id=/, { timeout: 15000 });
    await page.waitForSelector("[data-testid=verilog-editor][data-ready=true]", { timeout: 20000 });
  }
  const setText = async (page, text) => {
    await page.click(".cm-content");
    await page.keyboard.press(`${mod}+a`);
    await page.keyboard.insertText(text);
  };
  const setTab = async (page, kind, text) => {
    await page.click(`[data-testid=editor-tab-${kind}]`);
    await setText(page, text);
  };
  const tabText = (page, kind) =>
    page.evaluate(async (k) => {
      document.querySelector(`[data-testid=editor-tab-${k}]`).click();
      await new Promise((r) => setTimeout(r, 50));
      return document.querySelector(".cm-content").cmView?.view?.state.doc.toString() ?? document.querySelector(".cm-content").innerText;
    }, kind);
  const loadExample = (page, id) => page.selectOption("[data-testid=simulate-example]", id);
  /** Presses Simulate and waits for the result; returns { outcome, verdict }. */
  const simulate = async (page, tap = false) => {
    await (tap ? page.tap("[data-testid=simulate-button]") : page.click("[data-testid=simulate-button]"));
    await page.waitForSelector("[data-testid=simulate-status][data-phase=idle][data-outcome]:not([data-outcome=''])", { timeout: 90000 });
    const outcome = await page.locator("[data-testid=simulate-status]").getAttribute("data-outcome");
    const verdict = (await page.locator("[data-testid=test-result]").count()) ? await page.locator("[data-testid=test-result]").getAttribute("data-verdict") : null;
    return { outcome, verdict };
  };
  const outputText = (page) => page.locator("[data-testid=simulate-output]").innerText();
  const view = async (page) => {
    const el = page.locator("[data-testid=wave-plot]");
    await el.scrollIntoViewIfNeeded();
    return { start: Number(await el.getAttribute("data-view-start")), end: Number(await el.getAttribute("data-view-end")) };
  };
  /** Client x of tick t on the plot. */
  const xOfTick = async (page, t) => {
    const box = await page.locator("[data-testid=wave-plot]").boundingBox();
    const v = await view(page);
    return box.x + ((t - v.start) / (v.end - v.start)) * box.width;
  };
  const rowValue = (page, p) => page.locator(`[data-testid=wave-row][data-path="${p}"] [data-testid=wave-value]`).innerText();
  /** Moves the cursor to tick t with a click (or tap). */
  const cursorAt = async (page, t, tap = false) => {
    await page.locator("[data-testid=wave-plot]").scrollIntoViewIfNeeded();
    const box = await page.locator("[data-testid=wave-plot]").boundingBox();
    const x = await xOfTick(page, t);
    if (tap) await page.touchscreen.tap(x, box.y + 12);
    else await page.mouse.click(x, box.y + 12);
  };
  /** Two-finger pinch on the plot through CDP touch events (real pointer events in the page). */
  /** `from` and `to` are finger distances as fractions of the plot width (both fingers stay on the plot). */
  const pinch = async (page, fromFrac, toFrac) => {
    await page.locator("[data-testid=wave-plot]").scrollIntoViewIfNeeded();
    const box = await page.locator("[data-testid=wave-plot]").boundingBox();
    const from = fromFrac * box.width;
    const to = toFrac * box.width;
    const cdp = await page.context().newCDPSession(page);
    const cx = box.x + box.width / 2;
    const cy = box.y + Math.min(40, box.height / 2);
    const pts = (d) => [ { x: cx - d / 2, y: cy, id: 1 }, { x: cx + d / 2, y: cy, id: 2 } ];
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: pts(from) });
    const steps = 8;
    for (let i = 1; i <= steps; i++) {
      await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: pts(from + ((to - from) * i) / steps) });
      await page.waitForTimeout(16);
    }
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await cdp.detach();
  };
  const swipe = async (page, dxFrac) => {
    await page.locator("[data-testid=wave-plot]").scrollIntoViewIfNeeded();
    const box = await page.locator("[data-testid=wave-plot]").boundingBox();
    const dx = dxFrac * box.width;
    const cdp = await page.context().newCDPSession(page);
    const x0 = box.x + box.width / 2;
    const y = box.y + 15;
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: x0, y, id: 1 }] });
    for (let i = 1; i <= 8; i++) {
      await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: x0 + (dx * i) / 8, y, id: 1 }] });
      await page.waitForTimeout(16);
    }
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await cdp.detach();
  };
  const timerLag = (page) => page.evaluate(() => new Promise((r) => { const t = performance.now(); setTimeout(() => r(performance.now() - t), 50); }));

  console.log(`Chip Lab simulator e2e against ${BASE}`);

  const ctx = await newContext();
  const page = await ctx.newPage();
  const simRequests = [];
  page.on("request", (r) => /\/chip-lab\/iverilog\//.test(r.url()) && simRequests.push(r.url()));
  const serverWrites = [];
  page.on("request", (r) => r.url().startsWith(mock.url) && r.method() !== "GET" && /simulat|job|vcd/i.test(r.url()) && serverWrites.push(r.url()));
  const scripts = [];
  page.on("request", (r) => r.resourceType() === "script" && scripts.push(r.url()));

  await step("the simulator and waveform viewer aren't downloaded on public pages or with the editor", async () => {
    await go(page, "/");
    await page.waitForLoadState("networkidle");
    await signInAndCreate(page, "sim.one@example.test", "sim_one", "Simulation lab");
    await page.waitForSelector("[data-testid=simulate-button]");
    await page.waitForLoadState("networkidle");
    assert(!simRequests.length, `toolchain fetched early: ${simRequests.join(", ")}`);
    return `0 toolchain requests before Simulate; ${scripts.length} scripts loaded`;
  });

  await step("AND gate: all four input combinations, PASS, output and waveform shown", async () => {
    const before = scripts.length;
    await loadExample(page, "and_gate");
    assert((await tabText(page, "design")).includes("assign y = a & b;"), "example not loaded into Design");
    const t = Date.now();
    const r = await simulate(page);
    assert(r.outcome === "completed" && r.verdict === "PASS", `${JSON.stringify(r)}: ${await outputText(page)}`);
    const out = await page.locator("[data-testid=simulate-stdout]").innerText();
    for (const line of ["a=0 b=0 y=0", "a=0 b=1 y=0", "a=1 b=0 y=0", "a=1 b=1 y=1"]) assert(out.includes(line), `missing ${line}`);
    assert((await page.locator("[data-testid=check][data-status=pass]").count()) === 4, "expected 4 passing checks");
    await page.waitForSelector("[data-testid=wave-canvas]");
    assert(simRequests.some((u) => u.endsWith("/vvp.wasm")), "vvp.wasm not fetched");
    assert(scripts.length > before, "no new chunks loaded for the simulator/viewer");
    // Cursor at 35 ns (a=1 b=1): y reads 1. Ticks are ps.
    await cursorAt(page, 35000);
    assert((await rowValue(page, "and_gate_tb.y")) === "1", `y at 35ns = ${await rowValue(page, "and_gate_tb.y")}`);
    await cursorAt(page, 25000);
    assert((await rowValue(page, "and_gate_tb.y")) === "0", "y at 25ns should be 0");
    await shot(page, "sim-01-and-gate-pass");
    return `first run incl. download ${Date.now() - t} ms`;
  });

  await step("the main thread stays responsive while simulating", async () => {
    const p = simulate(page);
    const lag = await timerLag(page);
    await p;
    assert(lag < 300, `timer lag ${lag} ms`);
    return `timer lag ${Math.round(lag)} ms`;
  });

  await step("half adder: PASS from @expect checks on the waveform", async () => {
    await loadExample(page, "half_adder");
    const r = await simulate(page);
    assert(r.verdict === "PASS", `${JSON.stringify(r)}: ${await outputText(page)}`);
    assert((await page.locator("[data-testid=check][data-source=expect][data-status=pass]").count()) === 5, "expected 5 @expect passes");
  });

  await step("4-bit counter: clock and count transitions; cursor, marker and Δt measure the clock period", async () => {
    await loadExample(page, "counter");
    const r = await simulate(page);
    assert(r.verdict === "PASS", `${JSON.stringify(r)}: ${await outputText(page)}`);
    // Zoom in so single cycles are wide, then check values a cycle apart.
    await page.click("[data-testid=wave-fit]");
    for (let i = 0; i < 3; i++) await page.click("[data-testid=wave-zoom-in]");
    await page.locator("[data-testid=wave-plot]").focus();
    await page.keyboard.press("Home");
    const v = await view(page);
    assert(v.end - v.start < 60000, `not zoomed: ${JSON.stringify(v)}`);
    // Reset released at 12 ns; rising edges at 15, 25, 35 ns: count 1, 2, 3 just after.
    await cursorAt(page, 16000);
    assert((await rowValue(page, "counter_tb.clk")) === "1", "clk at 16ns should be 1");
    const c1 = await rowValue(page, "counter_tb.count");
    await cursorAt(page, 21000);
    assert((await rowValue(page, "counter_tb.clk")) === "0", "clk at 21ns should be 0");
    await cursorAt(page, 26000);
    const c2 = await rowValue(page, "counter_tb.count");
    assert(c1.startsWith("1") && c2.startsWith("2"), `count ${c1} then ${c2}`);
    // Marker at 15 ns rising edge, cursor at 25 ns: Δt = 10 ns, 100 MHz.
    await cursorAt(page, 15000);
    await page.click("[data-testid=wave-set-marker]");
    await cursorAt(page, 25000);
    const delta = await page.locator("[data-testid=wave-delta]").innerText();
    assert(/10 ns/.test(delta) && /100 MHz/.test(delta), `delta ${delta}`);
    // Radix toggle on the bus value.
    await page.locator('[data-testid=wave-row][data-path="counter_tb.count"] [data-testid=wave-value]').click();
    await page.locator('[data-testid=wave-row][data-path="counter_tb.count"] [data-testid=wave-value]').click();
    const bin = await rowValue(page, "counter_tb.count");
    assert(/^[01]{4}b$/.test(bin), `binary value ${bin}`);
    await shot(page, "sim-02-counter-measure");
    return `count ${c1} → ${c2}; ${delta}`;
  });

  await step("zoom and pan with the mouse and keyboard", async () => {
    const v0 = await view(page);
    await page.locator("[data-testid=wave-plot]").scrollIntoViewIfNeeded();
    const box = await page.locator("[data-testid=wave-plot]").boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + 20);
    await page.keyboard.down("Control");
    await page.mouse.wheel(0, -300);
    await page.keyboard.up("Control");
    await page.waitForTimeout(100);
    const v1 = await view(page);
    assert(v1.end - v1.start < v0.end - v0.start, "Ctrl+wheel didn't zoom in");
    await page.mouse.move(box.x + box.width / 2, box.y + 20);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 - 200, box.y + 20, { steps: 5 });
    await page.mouse.up();
    const v2 = await view(page);
    assert(v2.start > v1.start, "drag didn't pan later in time");
    await page.locator("[data-testid=wave-plot]").focus();
    await page.keyboard.press("ArrowLeft");
    const v3 = await view(page);
    assert(v3.start < v2.start, "ArrowLeft didn't pan");
    await page.click("[data-testid=wave-fit]");
  });

  await step("signal search finds DUT signals and adds them", async () => {
    await page.click("[data-testid=wave-signals-toggle]");
    await page.fill("[data-testid=wave-search]", "dut.");
    const items = page.locator("[data-testid=wave-search-item]");
    assert((await items.count()) >= 3, `found ${await items.count()}`);
    await page.locator('[data-testid=wave-search-item][data-path="counter_tb.dut.count"]').check();
    assert(await page.locator('[data-testid=wave-row][data-path="counter_tb.dut.count"]').count(), "row not added");
    await page.fill("[data-testid=wave-search]", "nothing_like_this");
    assert((await page.locator("[data-testid=wave-search-results]").innerText()).includes("No signal matches"), "no empty message");
    await page.click("[data-testid=wave-signals-toggle]");
  });

  await step("detects a failed expected output (FAIL, though $finish was reached)", async () => {
    await loadExample(page, "and_gate");
    await page.click("[data-testid=editor-tab-design]");
    const design = await tabText(page, "design");
    await setTab(page, "design", design.replace("a & b", "a | b"));
    const r = await simulate(page);
    assert(r.outcome === "completed" && r.verdict === "FAIL", JSON.stringify(r));
    assert((await page.locator("[data-testid=simulate-stdout]").innerText()).includes("$finish called"), "$finish not reached?");
    assert((await page.locator("[data-testid=check][data-status=fail]").count()) === 2, "expected 2 failed checks (01, 10)");
    await shot(page, "sim-03-fail");
  });

  await step("$finish with no checks is INCOMPLETE, with a hint", async () => {
    await setTab(page, "testbench", "`timescale 1ns/1ps\nmodule plain_tb;\n  reg a = 0;\n  initial begin\n    $dumpfile(\"wave.vcd\");\n    $dumpvars(0, plain_tb);\n    #10 a = 1;\n    #10 $finish;\n  end\nendmodule\n");
    const r = await simulate(page);
    assert(r.outcome === "completed" && r.verdict === "INCOMPLETE", JSON.stringify(r));
    assert((await page.locator("[data-testid=runtime-note]", { hasText: "No checks" }).count()) === 1, "no hint");
  });

  await step("X and Z values are shown", async () => {
    await loadExample(page, "x_and_z");
    const r = await simulate(page);
    assert(r.verdict === "PASS", `${JSON.stringify(r)}: ${await outputText(page)}`);
    await cursorAt(page, 5000);
    assert((await rowValue(page, "tristate_tb.bus")).startsWith("z"), `bus at 5ns ${await rowValue(page, "tristate_tb.bus")}`);
    assert((await rowValue(page, "tristate_tb.unset")) === "x", "unset should be x");
    await cursorAt(page, 25000);
    const bus = await rowValue(page, "tristate_tb.bus");
    assert(bus.startsWith("X"), `bus at 25ns ${bus} (x01z → X in hex)`);
    await page.locator('[data-testid=wave-row][data-path="tristate_tb.bus"] [data-testid=wave-value]').click();
    await page.locator('[data-testid=wave-row][data-path="tristate_tb.bus"] [data-testid=wave-value]').click();
    assert((await rowValue(page, "tristate_tb.bus")).startsWith("x01z"), `binary ${await rowValue(page, "tristate_tb.bus")}`);
    await shot(page, "sim-04-x-z");
  });

  await step("a compile error is shown and nothing is simulated", async () => {
    await setTab(page, "design", "module tristate(input en, input [3:0] d, output [3:0] bus);\n  assign bus = en ? d : 4'bzzzz\nendmodule\n");
    const r = await simulate(page);
    assert(r.outcome === "compile-failed" && r.verdict === "INCOMPLETE", JSON.stringify(r));
    assert(await page.locator("[data-testid=simulate-compile-errors] li").count(), "no compile error listed");
  });

  await step("a free-running clock without $finish stops at the simulated-time limit (INCOMPLETE)", async () => {
    await setTab(page, "design", "module tick; endmodule\n");
    await setTab(page, "testbench", "`timescale 1ns/1ps\nmodule run_tb;\n  reg clk = 0;\n  always #5 clk = ~clk;\n  initial $display(\"PASS: started\");\nendmodule\n");
    const t = Date.now();
    const r = await simulate(page);
    assert(r.outcome === "limit" && r.verdict === "INCOMPLETE", JSON.stringify(r));
    assert((await page.locator("[data-testid=runtime-note]", { hasText: "simulated-time limit" }).count()) === 1, "no limit note");
    return `stopped by the watchdog in ${Date.now() - t} ms`;
  });

  await step("Stop a long-running (zero-delay loop) simulation, then run again", async () => {
    await setTab(page, "testbench", "module spin_tb;\n  reg y = 0;\n  initial while (1) y = ~y;   // no delay: simulated time never moves\nendmodule\n");
    await page.click("[data-testid=simulate-button]");
    await page.waitForSelector("[data-testid=simulate-status][data-phase=simulating]", { timeout: 30000 });
    await page.waitForTimeout(1000);
    const lag = await timerLag(page);
    const t = Date.now();
    await page.click("[data-testid=simulate-stop]");
    await page.waitForSelector("[data-testid=simulate-status][data-outcome=cancelled]", { timeout: 3000 });
    const ms = Date.now() - t;
    assert((await page.locator("[data-testid=test-result]").getAttribute("data-verdict")) === "INCOMPLETE", "cancelled run must be INCOMPLETE");
    await loadExample(page, "and_gate");
    const r = await simulate(page);
    assert(r.verdict === "PASS", `after stop: ${JSON.stringify(r)}`);
    return `stopped in ${ms} ms; timer lag during the loop ${Math.round(lag)} ms; next run PASS on a new worker`;
  });

  await step("the wall-clock limit stops a zero-delay loop by itself", async () => {
    await setTab(page, "design", "module tick; endmodule\n");
    await setTab(page, "testbench", "module spin_tb;\n  reg y = 0;\n  initial while (1) y = ~y;\nendmodule\n");
    const t = Date.now();
    const r = await simulate(page);
    assert(r.outcome === "timeout" && r.verdict === "INCOMPLETE", JSON.stringify(r));
    assert((await page.locator("[data-testid=runtime-note]", { hasText: "took too long" }).count()) === 1, "no timeout note");
    return `stopped after ${Math.round((Date.now() - t) / 1000)} s`;
  });

  await step("Download VCD gives the raw waveform file", async () => {
    await loadExample(page, "counter");
    await simulate(page);
    const [dl] = await Promise.all([page.waitForEvent("download"), page.click("[data-testid=simulate-download-vcd]")]);
    const file = await dl.path();
    const text = fs.readFileSync(file, "utf8");
    assert(dl.suggestedFilename() === "wave.vcd" && text.includes("$enddefinitions") && text.includes("$var reg 1"), `bad VCD ${dl.suggestedFilename()}`);
    return `${text.length} bytes`;
  });

  await step("simulations ran in the browser: no simulation requests to the server", async () => {
    assert(!serverWrites.length, serverWrites.join(", "));
  });

  if (SHOTS && !process.env.ONLY) {
    await page.emulateMedia({ colorScheme: "dark" });
    await page.evaluate(() => document.documentElement.classList.add("dark"));
    await page.waitForTimeout(300);
    await page.click("[data-testid=wave-fit]");
    await shot(page, "sim-05-counter-dark");
    await page.evaluate(() => document.documentElement.classList.remove("dark"));
  }
  await ctx.close();

  // ------------------------------------------------------------------ Phones (emulated, real touch events)
  const phones = [["Android (Pixel 7, emulated)", "Pixel 7"], ["iPhone 14 (Chromium emulation)", "iPhone 14"]];
  for (const [label, device] of process.env.PHONE_ONLY ? phones.slice(0, 1) : phones) {
    await step(`${label}: simulate, pinch zoom, swipe to pan, tap for the cursor`, async () => {
      const pctx = await newContext({ ...devices[device] });
      const p = await pctx.newPage();
      const slug = device.replace(/\s+/g, "").toLowerCase();
      await signInAndCreate(p, `${slug}.sim@example.test`, `${slug}_sim`, "Phone counter", true);
      await p.selectOption("[data-testid=simulate-example]", "counter");
      const r = await simulate(p, true);
      assert(r.verdict === "PASS", `phone run ${JSON.stringify(r)}`);
      await p.locator("[data-testid=wave-plot]").scrollIntoViewIfNeeded();
      const v0 = await view(p);
      await pinch(p, 0.2, 0.9);
      const v1 = await view(p);
      assert(v1.end - v1.start < (v0.end - v0.start) / 2, `pinch didn't zoom in: ${JSON.stringify(v0)} → ${JSON.stringify(v1)}`);
      await swipe(p, -0.4);
      const v2 = await view(p);
      assert(v2.start > v1.start, `swipe didn't pan: ${v1.start} → ${v2.start}`);
      await pinch(p, 0.9, 0.3);
      const v3 = await view(p);
      assert(v3.end - v3.start > v2.end - v2.start, "pinch out didn't zoom out");
      const vNow = await view(p);
      await cursorAt(p, Math.round((vNow.start + vNow.end) / 2), true);
      const cur = await p.locator("[data-testid=wave-cursor-time]").innerText();
      assert(/ns/.test(cur), `tap didn't set the cursor: ${cur}`);
      // The page itself didn't zoom.
      const scale = await p.evaluate(() => window.visualViewport?.scale ?? 1);
      assert(Math.abs(scale - 1) < 0.01, `page zoomed to ${scale}`);
      await shot(p, `sim-06-${slug}`);
      await pctx.close();
      return `span ${Math.round(v0.end - v0.start)} → ${Math.round(v1.end - v1.start)} ticks after pinch; cursor ${cur}`;
    });
  }

  await step("no page errors", async () => {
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
