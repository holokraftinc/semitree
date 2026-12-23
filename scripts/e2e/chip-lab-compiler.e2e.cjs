/* eslint-disable */
/**
 * Browser acceptance test for Chip Lab Phase 3: compiling Verilog with Icarus Verilog (WebAssembly, in a worker).
 *
 *   bash scripts/chip-lab/iverilog-wasm/build.sh      # once: builds the compiler into public/
 *   npm run build:accounts-e2e && npm run e2e:chip-lab-compiler
 *
 * Same set-up as chip-lab-editor.e2e.cjs (static site + mock-supabase.cjs with the real migrations and RLS).
 * Uses the real compiler: nothing here fakes a compile result. Real Android Chrome is a manual check
 * (docs/CHIP_LAB_COMPILER.md); the Pixel 7 run here is Chromium's device emulation.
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
  // Show the editor and the compiler output together.
  await page.locator("[data-testid=verilog-editor]").evaluate((el) => el.scrollIntoView({ block: "start" })).catch(() => {});
  await page.waitForTimeout(300);
  fs.mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage: false });
}



const AND = (top) => `module ${top}(input wire a, input wire b, output wire y);\n  assign y = a & b;\nendmodule\n`;
const HALF = (top) => `module ${top}(\n  input  wire a,\n  input  wire b,\n  output wire sum,\n  output wire carry\n);\n  assign sum   = a ^ b;\n  assign carry = a & b;\nendmodule\n`;
const HALF_TB = (top) => `\`timescale 1ns/1ps\nmodule ${top}_tb;\n  reg a, b;\n  wire s, c;\n  ${top} dut(.a(a), .b(b), .sum(s), .carry(c));\n  initial begin\n    a = 0; b = 0; #1;\n    $display("%b %b", s, c);\n    $finish;\n  end\nendmodule\n`;

(async () => {
  if (!fs.existsSync(path.join(OUT, "chip-lab/design/index.html"))) {
    console.error("out/chip-lab/ is missing: build with accounts and Chip Lab on first (npm run build:accounts-e2e).");
    process.exit(2);
  }
  const wasmDir = fs.readdirSync(path.join(OUT, "chip-lab/iverilog"), { withFileTypes: true }).find((d) => d.isDirectory());
  if (!wasmDir || !fs.existsSync(path.join(OUT, "chip-lab/iverilog", wasmDir.name, "ivl.wasm"))) {
    console.error("The compiler isn't built: run bash scripts/chip-lab/iverilog-wasm/build.sh, then rebuild the site.");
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
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 }, ...opts });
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
  /** Replaces the active tab's text (one undoable edit, like a paste). */
  const setText = async (page, text) => {
    await page.click(".cm-content");
    await page.keyboard.press(`${mod}+a`);
    await page.keyboard.insertText(text);
  };
  const setTab = async (page, kind, text) => {
    await page.click(`[data-testid=editor-tab-${kind}]`);
    await setText(page, text);
  };
  /** Presses Compile and waits for the result; returns the outcome. */
  const compile = async (page, target = "design", tap = false) => {
    await page.selectOption("[data-testid=compile-target]", target);
    await (tap ? page.tap("[data-testid=compile-button]") : page.click("[data-testid=compile-button]"));
    await page.waitForSelector("[data-testid=compile-status][data-phase=idle][data-outcome]:not([data-outcome=''])", { timeout: 90000 });
    return page.locator("[data-testid=compile-status]").getAttribute("data-outcome");
  };
  const clearOutput = async (page) => {
    if (await page.locator("[data-testid=compile-clear]").count()) await page.click("[data-testid=compile-clear]");
  };
  const cursorLine = (page) => page.evaluate(() => {
    const view = document.querySelector(".cm-content").cmView?.view;
    if (view) return view.state.doc.lineAt(view.state.selection.main.head).number;
    // Fallback: the highlighted (jumped-to) line's number from the gutter position.
    return null;
  });
  const focusedLineText = (page) => page.locator(".cm-line[data-focus-line=true]").innerText();

  console.log(`Chip Lab compiler e2e against ${BASE}`);

  const ctx = await newContext();
  const page = await ctx.newPage();
  const compilerRequests = [];
  page.on("request", (r) => /\/chip-lab\/iverilog\//.test(r.url()) && compilerRequests.push(r.url()));
  const serverWrites = [];
  page.on("request", (r) => r.url().startsWith(mock.url) && r.method() !== "GET" && /compile|job/i.test(r.url()) && serverWrites.push(r.url()));

  let top;
  await step("the compiler isn't downloaded on public pages or with the editor", async () => {
    await go(page, "/");
    await page.waitForLoadState("networkidle");
    await signInAndCreate(page, "cora.compiler@example.test", "cora_c", "Logic gates");
    await page.waitForSelector("[data-testid=compile-button]");
    await page.waitForLoadState("networkidle");
    assert(!compilerRequests.length, `compiler fetched early: ${compilerRequests.join(", ")}`);
    top = await topName(page);
    return `top module ${top}; 0 compiler requests before Compile`;
  });

  await step("compile a working AND gate", async () => {
    await setTab(page, "design", AND(top));
    const t = Date.now();
    const outcome = await compile(page);
    assert(outcome === "success", `outcome ${outcome}: ${await page.locator("[data-testid=compile-output]").innerText()}`);
    assert((await page.locator("[data-testid=compile-status]").innerText()).includes("Compiled successfully"), "no success text");
    assert(compilerRequests.some((u) => u.endsWith("/ivl.wasm")), "ivl.wasm not fetched");
    await shot(page, "compile-01-and-gate");
    return `first compile incl. download ${Date.now() - t} ms`;
  });

  await step("compile a half adder with its testbench", async () => {
    await setTab(page, "design", HALF(top));
    await setTab(page, "testbench", HALF_TB(top));
    const outcome = await compile(page, "testbench");
    assert(outcome === "success", `outcome ${outcome}: ${await page.locator("[data-testid=compile-output]").innerText()}`);
    return "design + testbench, top " + top + "_tb";
  });

  await step("detect a missing semicolon; click the error to go to its exact line", async () => {
    await setTab(page, "design", `module ${top}(input wire a, input wire b, output wire y);\n  wire t\n  assign y = a & b;\nendmodule\n`);
    await clearOutput(page);
    const outcome = await compile(page);
    assert(outcome === "failed", `outcome ${outcome}`);
    const first = page.locator("[data-testid=diagnostic][data-severity=error]").first();
    assert((await first.getAttribute("data-line")) === "3", `line ${await first.getAttribute("data-line")}`);
    const raw = await first.locator("[data-testid=diagnostic-raw]").innerText();
    assert(/\.v:3: syntax error/.test(raw), `raw message not shown: ${raw}`);
    assert((await first.locator("[data-testid=diagnostic-explanation]").getAttribute("data-kind")) === "missing-semicolon", "no semicolon explanation");
    assert(await page.locator(".cm-line[data-diagnostic=error]").count(), "error line not marked in the editor");
    // Move the cursor away, then click the error.
    await page.click(".cm-content");
    await page.keyboard.press(`${mod}+Home`);
    await first.locator("[data-testid=diagnostic-jump]").click();
    assert((await focusedLineText(page)).includes("assign y = a & b;"), `highlighted: ${await focusedLineText(page)}`);
    const line = await cursorLine(page);
    assert(line === null || line === 3, `cursor on line ${line}`);
    await first.locator("[data-testid=diagnostic-likely-line]").click();
    assert((await focusedLineText(page)).includes("wire t"), "Go to line 2 didn't move");
    await shot(page, "compile-02-missing-semicolon");
    if (SHOTS) await page.locator("[data-testid=compile-panel]").screenshot({ path: path.join(SHOTS, "compile-02b-output-panel.png") });
    return "error on line 3, cursor and highlight moved there; hint jumps to line 2";
  });

  await step("detect an undeclared variable", async () => {
    await setText(page, `module ${top}(input wire a, input wire b, output wire y);\n  assign y = a & c;\nendmodule\n`);
    const outcome = await compile(page);
    assert(outcome === "failed", `outcome ${outcome}`);
    const d = page.locator("[data-testid=diagnostic]", { hasText: "Unable to bind" }).first();
    assert((await d.getAttribute("data-line")) === "2", "wrong line");
    assert((await d.locator("[data-testid=diagnostic-explanation]").getAttribute("data-kind")) === "undeclared-signal", "no explanation");
    assert((await d.innerText()).includes('"c" is not declared'), "explanation doesn't name c");
  });

  await step("detect a missing endmodule", async () => {
    await setText(page, `module ${top}(input wire a, input wire b, output wire y);\n  assign y = a & b;\n`);
    const outcome = await compile(page);
    assert(outcome === "failed", `outcome ${outcome}`);
    const kinds = await page.locator("[data-testid=diagnostic-explanation]").evaluateAll((els) => els.map((e) => e.dataset.kind));
    assert(kinds.includes("missing-endmodule"), `kinds ${kinds}`);
    await page.click("[data-testid=compile-raw-toggle]");
    assert((await page.locator("[data-testid=compile-raw]").innerText()).includes("syntax error"), "full output hidden");
  });

  await step("an error in the testbench opens the Testbench tab at that line", async () => {
    await setTab(page, "design", HALF(top));
    await setTab(page, "testbench", HALF_TB(top).replace(".carry(c)", ".cary(c)"));
    await page.click("[data-testid=editor-tab-design]");
    const outcome = await compile(page, "testbench");
    assert(outcome === "failed", `outcome ${outcome}`);
    const d = page.locator("[data-testid=diagnostic]", { hasText: "not a port" }).first();
    assert((await d.getAttribute("data-line")) === "5", `line ${await d.getAttribute("data-line")}`);
    await d.locator("[data-testid=diagnostic-jump]").click();
    assert(await page.locator("[data-testid=editor-tab-testbench][aria-selected=true]").count(), "tab not switched");
    assert((await focusedLineText(page)).includes(".cary(c)"), "wrong line highlighted");
  });

  await step("compiles ran in the browser: no compile requests to the server", async () => {
    assert(!serverWrites.length, serverWrites.join(", "));
  });

  // Cancel and crash use fresh pages so the worker has to download the compiler again (slowed down on purpose).
  await step("cancel a running compile, then compile again", async () => {
    const p = await ctx.newPage();
    await p.route("**/chip-lab/iverilog/**/ivl.wasm", async (route) => {
      await new Promise((r) => setTimeout(r, 4000));
      await route.continue().catch(() => {});
    });
    await go(p, page.url().replace(BASE, ""));
    await p.waitForSelector("[data-testid=verilog-editor][data-ready=true]", { timeout: 20000 });
    await p.click("[data-testid=editor-tab-design]");
    await setText(p, AND(top));
    await p.selectOption("[data-testid=compile-target]", "design");
    await p.click("[data-testid=compile-button]");
    await p.waitForSelector("[data-testid=compile-cancel]");
    const t = Date.now();
    await p.click("[data-testid=compile-cancel]");
    await p.waitForSelector("[data-testid=compile-status][data-outcome=cancelled]", { timeout: 3000 });
    const ms = Date.now() - t;
    await p.unroute("**/chip-lab/iverilog/**/ivl.wasm");
    const outcome = await compile(p);
    assert(outcome === "success", `after cancel: ${outcome}`);
    await p.close();
    return `cancelled in ${ms} ms; next compile succeeded on a new worker`;
  });

  await step("a broken compiler download fails visibly and doesn't freeze the page", async () => {
    const p = await ctx.newPage();
    await p.route("**/chip-lab/iverilog/**/ivl.wasm", (route) => route.fulfill({ status: 200, contentType: "application/wasm", body: Buffer.from("not wasm at all") }));
    await go(p, page.url().replace(BASE, ""));
    await p.waitForSelector("[data-testid=verilog-editor][data-ready=true]", { timeout: 20000 });
    await p.click("[data-testid=editor-tab-design]");
    await setText(p, AND(top));
    const outcome = await compile(p);
    assert(outcome === "crashed", `outcome ${outcome}`);
    assert(!(await p.locator("[data-testid=compile-status]").innerText()).includes("success"), "claimed success");
    // The page still responds: typing works and a timer fires on time.
    await p.click(".cm-content");
    await p.keyboard.type("// still responsive");
    const lag = await p.evaluate(() => new Promise((r) => { const t = performance.now(); setTimeout(() => r(performance.now() - t), 50); }));
    assert(lag < 500, `main thread lag ${lag} ms`);
    await p.unroute("**/chip-lab/iverilog/**/ivl.wasm");
    await setText(p, AND(top));
    assert((await compile(p)) === "success", "didn't recover");
    await p.close();
    return `crash reported, page responsive (timer lag ${Math.round(lag)} ms), recovered on retry`;
  });

  await step("source over the limit is refused before compiling", async () => {
    await setTab(page, "design", AND(top) + "// " + "x".repeat(500_100) + "\n");
    const outcome = await compile(page);
    assert(outcome === "rejected", `outcome ${outcome}`);
    assert((await page.locator("[data-testid=compile-message]").innerText()).includes("too long"), "no limit message");
    await setText(page, AND(top));
  });

  await step("licence and source are served next to the compiler", async () => {
    const r = await fetch(`${BASE}/chip-lab/iverilog/`);
    const html = await r.text();
    assert(r.ok && html.includes("GNU General Public License"), "licence page missing");
    for (const href of [...html.matchAll(/href="(s[^"]+)"/g)].map((m) => m[1])) {
      const f = await fetch(`${BASE}/chip-lab/iverilog/${href}`, { method: "HEAD" });
      assert(f.ok, `${href} → ${f.status}`);
    }
  });
  await ctx.close();

  // ------------------------------------------------------------------ Android (emulated)
  await step("Android (Pixel 7, emulated): compile and tap an error", async () => {
    const pctx = await newContext({ ...devices["Pixel 7"] });
    const p = await pctx.newPage();
    await signInAndCreate(p, "andi.compiler@example.test", "andi_c", "Phone gates", true);
    const t2 = await topName(p);
    await p.tap("[data-testid=editor-tab-design]");
    await p.tap(".cm-content");
    await p.keyboard.press("Control+a");
    await p.keyboard.insertText(AND(t2));
    await p.locator(".cm-content").evaluate((el) => el.blur());
    assert((await compile(p, "design", true)) === "success", "AND gate failed on phone");
    await p.tap(".cm-content");
    await p.keyboard.press("Control+a");
    await p.keyboard.insertText(`module ${t2}(input wire a, output wire y);\n  assign y = a\nendmodule\n`);
    await p.locator(".cm-content").evaluate((el) => el.blur());
    assert((await compile(p, "design", true)) === "failed", "error not reported on phone");
    await p.locator("[data-testid=diagnostic][data-severity=error] [data-testid=diagnostic-jump]").first().tap();
    assert((await p.locator(".cm-line[data-focus-line=true]").count()) === 1, "no highlighted line on phone");
    await shot(p, "compile-03-android");
    await pctx.close();
  });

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
