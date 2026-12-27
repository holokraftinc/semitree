/* eslint-disable */
/**
 * Browser branding check for Chip Lab: every page a learner can reach, in every state the tools leave it in, shows
 * Semitree names only (no third-party program names, no open-source wording). Text checked: page text (collapsed
 * panels included), titles, alt / title / aria-label / placeholder (scripts/e2e/branding-check.cjs).
 *
 *   npm run build:accounts-e2e && npm run e2e:chip-lab-branding       (ONLY=<regex>, SHOTS_DIR=<dir>)
 *
 * Runs the real compiler, simulator and synthesis engine in the browser, on all ten templates and on broken code
 * (errors and raw output are the most likely place for an engine to name itself). The licence pages are the only
 * allowlisted pages (banned-terms.cjs LEGAL_ALLOWLIST).
 */
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const { chromium, devices } = require("playwright");
const { answerLocation } = require("./answer-location.cjs");
const { startMockSupabase } = require("./mock-supabase.cjs");
const { assertBranded } = require("./branding-check.cjs");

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
  if (!fs.existsSync(path.join(OUT, "chip-lab/index.html"))) {
    console.error("out/chip-lab/ is missing: build with accounts and Chip Lab on first (npm run build:accounts-e2e).");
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
      p.on("worker", (w) => w.on("console", (m) => console.log(`    [worker ${m.type()}] ${m.text().slice(0, 300)}`)));
    }
    p.on("pageerror", (e) => errors.push(`${p.url()}: ${e.message}`));
    p.on("console", (m) => m.type() === "error" && !/Failed to load resource|status of 40[0-9]|net::ERR_FAILED/.test(m.text()) && errors.push(`${p.url()}: ${m.text()}`));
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
  const ONLY = process.env.ONLY ? new RegExp(process.env.ONLY) : null;
  const run = (name, fn) => (ONLY && !ONLY.test(name) ? Promise.resolve() : step(name, fn));
  const TEMPLATES = Object.fromEntries(
    fs.readdirSync(path.resolve(__dirname, "../../content/chip-lab/templates")).map((id) => {
      const dir = path.resolve(__dirname, "../../content/chip-lab/templates", id);
      const meta = JSON.parse(fs.readFileSync(path.join(dir, "template.json"), "utf8"));
      return [id, { ...meta, design: fs.readFileSync(path.join(dir, "design.v"), "utf8"), testbench: fs.readFileSync(path.join(dir, "testbench.v"), "utf8"), synthesis: JSON.parse(fs.readFileSync(path.join(dir, "synthesis.json"), "utf8")) }];
    }),
  );
  const IDS = Object.values(TEMPLATES).sort((a, b) => a.order - b.order).map((t) => t.id);

  async function signIn(page, email, username, tap = false) {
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
    await page.waitForSelector("[data-testid=template-browser]", { timeout: 20000 });
    // Autosave off, so the tests decide when the account copy changes.
    await page.evaluate(() => localStorage.setItem("semitree.chip-lab.autosave", "0"));
  }
  const tabText = (page, kind) =>
    page.evaluate(async (k) => {
      document.querySelector(`[data-testid=editor-tab-${k}]`).click();
      await new Promise((r) => setTimeout(r, 50));
      const el = document.querySelector("[data-testid=editor-host] .cm-content");
      // CodeMirror draws only the visible lines, so read its document (cmTile in @codemirror/view 6.4x, cmView before).
      const view = el.cmTile?.view ?? el.cmView?.view;
      if (!view) throw new Error("editor view not found");
      return view.state.doc.toString();
    }, kind);
  const same = (a, b) => a === b;
  const cards = (page) => page.locator("[data-testid=template-list] > li").evaluateAll((els) => els.map((e) => e.querySelector("button").dataset.testid.replace("template-card-", "")));
  const imageLoaded = (page, sel = "[data-testid=template-dialog] [data-testid=layout-image]") =>
    page.waitForFunction((s) => { const i = document.querySelector(s); return i && i.complete && i.naturalWidth > 0; }, sel, { timeout: 15000 });
  async function openCard(page, id, tap = false) {
    await (tap ? page.tap(`[data-testid=template-card-${id}]`) : page.click(`[data-testid=template-card-${id}]`));
    await page.waitForSelector(`[data-testid=template-detail-${id}]`);
  }
  async function openInEditor(page, id, tap = false) {
    await go(page, "/chip-lab/");
    await page.waitForSelector(`[data-testid=template-card-${id}]`, { timeout: 20000 });
    await openCard(page, id, tap);
    await (tap ? page.tap("[data-testid=template-open]") : page.click("[data-testid=template-open]"));
    await page.waitForURL(/\/chip-lab\/design\/\?id=/, { timeout: 15000 });
    await page.waitForSelector("[data-testid=verilog-editor][data-ready=true]", { timeout: 20000 });
    return new URL(page.url()).searchParams.get("id");
  }
  const simulate = async (page) => {
    await page.click("[data-testid=simulate-button]");
    await page.waitForSelector("[data-testid=simulate-status][data-phase=idle][data-outcome]:not([data-outcome=''])", { timeout: 90000 });
    return page.locator("[data-testid=test-result]").getAttribute("data-verdict");
  };
  const compile = async (page) => {
    await page.click("[data-testid=compile-button]");
    await page.waitForSelector("[data-testid=compile-status][data-phase=idle][data-outcome]:not([data-outcome=''])", { timeout: 60000 });
    return page.locator("[data-testid=compile-status]").getAttribute("data-outcome");
  };
  const synth = async (page) => {
    await page.click("[data-testid=synth-button]");
    await page.waitForSelector("[data-testid=synth-status][data-step=idle][data-outcome]:not([data-outcome=''])", { timeout: 150000 });
    return page.locator("[data-testid=synth-status]").getAttribute("data-outcome");
  };
  const num = async (page, id) => Number(await page.locator(`[data-testid=${id}]`).innerText());
  const shot = async (page, name, full = false) => {
    if (!SHOTS) return;
    fs.mkdirSync(SHOTS, { recursive: true });
    await page.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage: full });
  };

  console.log(`Chip Lab branding e2e against ${BASE}`);
  const ctx = await newContext();
  const page = await ctx.newPage();
  let checkedPages = 0;
  const check = async (p, label) => {
    await assertBranded(p, label);
    checkedPages++;
  };

  await run("public: introduction, sign-in, shared-link and licence pages", async () => {
    for (const p of ["/chip-lab/", "/chip-lab/sign-in/?next=%2Fchip-lab%2F", "/chip-lab/shared/#t=not-a-real-token"]) {
      await go(page, p);
      await page.waitForSelector("h1", { timeout: 20000 });
      await page.waitForTimeout(800);
      await check(page, p);
    }
    await go(page, "/chip-lab/licences/");
    await page.waitForSelector("[data-testid=chip-lab-licences]");
    const t = await page.textContent("[data-testid=chip-lab-licences]");
    assert(/Icarus Verilog/.test(t) && /Yosys/.test(t) && /CodeMirror/.test(t) && /elkjs/.test(t) && /Sky130/.test(t), "licence page lost an attribution");
    return "licence page keeps every attribution";
  });

  await run("the notices are reached from the privacy notice, and from no page of the product", async () => {
    for (const p of ["/", "/about/", "/chip-lab/", "/chip-lab/sign-in/?next=%2Fchip-lab%2F", "/account/sign-in/", "/account/sign-up/"]) {
      await go(page, p);
      await page.waitForSelector("h1", { timeout: 20000 });
      assert(!(await page.locator("a[href*='/chip-lab/licences']").count()), `${p} links to the notices`);
      await check(page, p);
    }
    await go(page, "/privacy/");
    await page.click("[data-testid=third-party-notices]");
    await page.waitForSelector("[data-testid=chip-lab-licences]");
    const links = await page.locator("[data-testid=chip-lab-licences] li a").evaluateAll((as) => as.map((a) => a.getAttribute("href")));
    for (const href of [...links, "/chip-lab/iverilog/s20260301-wasm1/COPYING.txt", "/chip-lab/iverilog/s20260301-wasm1/iverilog-s20260301-wasm1-source.tar.gz"]) {
      const r = await page.request.get(BASE + href);
      assert(r.ok(), `${href}: HTTP ${r.status()}`);
    }
    return `${links.length} notices open`;
  });

  await run("signed in: Chip Lab home with the template browser", async () => {
    await signIn(page, "brand.check@example.test", "brand_check");
    await check(page, "Chip Lab home");
  });

  await run("all ten templates: guide, code, synthesis and layout tabs", async () => {
    for (const id of IDS) {
      await go(page, "/chip-lab/");
      await page.waitForSelector(`[data-testid=template-card-${id}]`, { timeout: 20000 });
      await openCard(page, id);
      for (const tab of ["guide", "code", "synthesis", "layout"]) {
        await page.click(`[data-testid=template-dialog] [data-testid=template-tab-${tab}]`);
        await page.waitForTimeout(150);
        if (tab === "layout") {
          await imageLoaded(page);
          await page.click("[data-testid=template-dialog] [data-testid=layout-info] summary");
        }
        await check(page, `${id} ${tab}`);
      }
      await page.keyboard.press("Escape");
    }
    return `${IDS.length} templates × 4 tabs`;
  });

  await run("design page after compile, simulate, synthesize and the gate diagram (every template)", async () => {
    for (const id of IDS) {
      await openInEditor(page, id);
      await check(page, `${id} design page`);
      assert((await compile(page)) === "success", `${id}: compile`);
      if (await page.locator("[data-testid=compile-raw-toggle]").count()) await page.click("[data-testid=compile-raw-toggle]");
      await check(page, `${id} compiled`);
      assert(!(await page.locator("a[href*='/chip-lab/licences']").count()), "the editor links to the notices");
      const verdict = await simulate(page);
      assert(verdict === "PASS", `${id}: simulate ${verdict}`);
      if (await page.locator("[data-testid=simulate-output-toggle]").count()) await page.click("[data-testid=simulate-output-toggle]");
      await check(page, `${id} simulated`);
      assert((await synth(page)) === "success", `${id}: synthesis`);
      for (const v of ["synth-log-toggle", "synth-script-toggle", "synth-cells-toggle"]) {
        await page.click(`[data-testid=${v}]`);
        await check(page, `${id} synthesis ${v}`);
      }
      await page.click("[data-testid=gd-open]");
      await page.waitForSelector("[data-testid=gd-panel][data-ready=true]", { timeout: 60000 });
      await check(page, `${id} gate diagram`);
    }
    return `${IDS.length} designs`;
  });

  await run("errors: broken code in compile, simulate and synthesis", async () => {
    await openInEditor(page, "half-adder");
    await page.evaluate(() => {
      const el = document.querySelector("[data-testid=editor-host] .cm-content");
      const view = el.cmTile?.view ?? el.cmView?.view;
      view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: "module half_adder(input a, input b output sum, output carry)\n  assign sum = a ^ b\n  foo u1(.x(a));\nendmodule\n" } });
    });
    assert((await compile(page)) === "failed", "compile should fail");
    if (await page.locator("[data-testid=compile-raw-toggle]").count()) await page.click("[data-testid=compile-raw-toggle]");
    await check(page, "compile errors");
    await simulate(page);
    await check(page, "simulate with errors");
    assert((await synth(page)) === "failed", "synthesis should fail");
    if (await page.locator("[data-testid=synth-log-toggle]").count()) await page.click("[data-testid=synth-log-toggle]");
    await check(page, "synthesis errors");
    await shot(page, "branding-errors");
  });

  await run("phone (Pixel 7, emulated): home and a template's layout", async () => {
    const m = await newContext({ ...devices["Pixel 7"] });
    const p = await m.newPage();
    await signIn(p, "brand.phone@example.test", "brand_phone", true);
    await check(p, "phone home");
    await openCard(p, "full-adder", true);
    await p.tap("[data-testid=template-dialog] [data-testid=template-tab-layout]");
    await imageLoaded(p);
    await check(p, "phone layout");
    await m.close();
  });

  await run("no page errors", async () => {
    assert(!errors.length, errors.slice(0, 5).join("\n"));
    return `${checkedPages} page states checked`;
  });

  await browser.close();
  server.close();
  await mock.stop();
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  process.exit(failed.length ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
