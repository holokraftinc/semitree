/* eslint-disable */
/**
 * Browser acceptance test for Chip Lab Phase 8: the ten starter templates.
 *
 *   npm run build:accounts-e2e && npm run e2e:chip-lab-templates      (ONLY=<regex>, SHOTS_DIR=<dir>)
 *
 * Same set-up as the other Chip Lab tests (static site + mock-supabase.cjs running the real migrations and RLS on
 * a throwaway PostgreSQL). Covers the brief's acceptance tests: all ten templates load into editable tabs, compile,
 * simulate to PASS and synthesize in the browser with the real tools; search and difficulty filters; Reset to
 * template restores both tabs; every template shows its layout picture on laptop and phone; and a template still
 * works when its picture fails to load.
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

  console.log(`Chip Lab templates e2e against ${BASE}`);
  const ctx = await newContext();
  const page = await ctx.newPage();

  await run("the template browser lists all ten templates, in order, with difficulty", async () => {
    await signIn(page, "meera.templates@example.test", "meera_t");
    const ids = await cards(page);
    assert(JSON.stringify(ids) === JSON.stringify(IDS), ids.join());
    const labels = await page.locator("[data-testid=template-list] .rounded-full").allInnerTexts();
    assert(labels.length === 10 && labels.every((l) => /Beginner|Intermediate|Advanced/.test(l)), labels.join());
    await shot(page, "templates-01-browser");
    return ids.length + " templates";
  });

  await run("search and difficulty filters", async () => {
    await page.fill("[data-testid=template-search]", "adder");
    assert(JSON.stringify(await cards(page)) === JSON.stringify(["half-adder", "full-adder"]), (await cards(page)).join());
    await page.click("[data-testid=template-filter-advanced]");
    await page.waitForSelector("[data-testid=template-none]");
    await page.fill("[data-testid=template-search]", "");
    assert(JSON.stringify(await cards(page)) === JSON.stringify(["sequence-detector-fsm", "register-bank"]), (await cards(page)).join());
    await page.click("[data-testid=template-filter-beginner]");
    const beginner = await cards(page);
    await page.click("[data-testid=template-filter-intermediate]");
    const intermediate = await cards(page);
    assert(beginner.length + intermediate.length + 2 === 10, `${beginner.length} + ${intermediate.length} + 2`);
    await page.fill("[data-testid=template-search]", "CLOCK");
    const clock = await cards(page);
    assert(clock.includes("four-bit-counter"), clock.join());
    await page.click("[data-testid=template-filter-all]");
    await page.fill("[data-testid=template-search]", "");
    assert((await cards(page)).length === 10, "reset");
    return `beginner ${beginner.length}, intermediate ${intermediate.length}, advanced 2; "CLOCK" -> ${clock.join(", ")}`;
  });

  await run("a template's detail shows objective, expected result, code, recorded statistics and its layout", async () => {
    await openCard(page, "four-bit-counter");
    const guide = await page.locator("[data-testid=template-guide]").innerText();
    assert(guide.includes(TEMPLATES["four-bit-counter"].objective) && guide.includes("Expected result"), guide.slice(0, 200));
    await shot(page, "templates-02-detail-guide");
    await page.click("[data-testid=template-tab-code]");
    await page.waitForSelector("[data-testid=template-code] .cm-content");
    assert((await page.locator("[data-testid=template-code] .cm-content").innerText()).includes("module counter4"), "design code");
    await page.click("[data-testid=template-file-testbench]");
    await page.waitForFunction(() => document.querySelector("[data-testid=template-code] .cm-content")?.innerText.includes("module counter4_tb"));
    await page.click("[data-testid=template-tab-synthesis]");
    const syn = await page.locator("[data-testid=template-synthesis]").innerText();
    assert(/Flip-flops\s*4/.test(syn), syn.slice(0, 200));
    await shot(page, "templates-03-detail-synthesis");
    await page.click("[data-testid=template-tab-layout]");
    await imageLoaded(page);
    const label = await page.locator("[data-testid=template-dialog] [data-testid=layout-label]").innerText();
    assert(/Precomputed educational example/.test(label) && /not a live layout/.test(label), label);
    await page.click("[data-testid=template-dialog] [data-testid=layout-info] summary");
    assert((await page.locator("[data-testid=template-dialog] [data-testid=layout-info]").innerText()).includes("Floorplan"), "info panel");
    await shot(page, "templates-04-detail-layout");
    await page.click("[data-testid=template-dialog] [data-testid=layout-view-detail]");
    await imageLoaded(page);
    await page.keyboard.press("Escape");
  });

  await run("every template's layout picture loads (simplified and all-layers views)", async () => {
    const sizes = [];
    for (const id of IDS) {
      await openCard(page, id);
      await page.click("[data-testid=template-tab-layout]");
      await imageLoaded(page);
      const w = await page.locator("[data-testid=template-dialog] [data-testid=layout-image]").evaluate((i) => i.naturalWidth);
      await page.click("[data-testid=template-dialog] [data-testid=layout-view-detail]");
      await imageLoaded(page);
      sizes.push(`${id}:${w}`);
      await page.keyboard.press("Escape");
    }
    return sizes.length + " templates";
  });

  const tested = [];
  for (const id of IDS) {
    await run(`${id}: opens into editable tabs, compiles, simulates to PASS and synthesizes in the browser`, async () => {
      const t = TEMPLATES[id];
      const designId = await openInEditor(page, id);
      const row = (await sql("select template_id, files, top_module from public.chip_lab_designs where id = $1", [designId]))[0];
      assert(row.template_id === id && row.top_module === t.top, JSON.stringify({ t: row.template_id, top: row.top_module }));
      assert(same(await tabText(page, "design"), t.design), "design tab differs");
      assert(row.files[`${t.top}.v`] === t.design && row.files[`${t.top}_tb.v`] === t.testbench, "saved files differ from the template");
      assert(same(await tabText(page, "testbench"), t.testbench), "testbench tab differs");
      await page.click("[data-testid=editor-tab-design]");
      const c = await compile(page);
      assert(c === "success", `compile ${c}: ${(await page.locator("[data-testid=compile-panel]").innerText()).slice(0, 400)}`);
      const v = await simulate(page);
      if (v !== "PASS") throw new Error(`verdict ${v}: ${(await page.locator("[data-testid=simulate-panel]").innerText()).slice(0, 600)}`);
      const s = await synth(page);
      assert(s === "success", `synthesis ${s}`);
      const gates = await num(page, "synth-gates");
      const ffs = await num(page, "synth-ffs");
      assert(gates === t.synthesis.gates && ffs === t.synthesis.flipFlops, `gates ${gates}/${t.synthesis.gates}, flip-flops ${ffs}/${t.synthesis.flipFlops}`);
      if (id === "register-bank") await shot(page, "templates-05-register-bank-synth");
      tested.push(id);
      return `PASS · ${gates} gates · ${ffs} flip-flops`;
    });
  }

  await run("Reset to template restores the original source and testbench (and Undo brings the edits back)", async () => {
    await openInEditor(page, "half-adder");
    const t = TEMPLATES["half-adder"];
    await page.click("[data-testid=editor-tab-design]");
    await page.click("[data-testid=editor-host] .cm-content");
    await page.keyboard.press(`${mod}+a`);
    await page.keyboard.insertText("module half_adder(input a, input b, output sum, output carry);\nendmodule\n// my edit\n");
    await page.click("[data-testid=editor-tab-testbench]");
    await page.click("[data-testid=editor-host] .cm-content");
    await page.keyboard.press(`${mod}+End`);
    await page.keyboard.type("\n// my testbench edit");
    await page.click("[data-testid=editor-save]");
    await page.waitForSelector("[data-testid=design-status] >> text=This is version 2");
    assert((await tabText(page, "design")).includes("// my edit"), "edit not there");
    await page.click("[data-testid=design-reset-template]");
    await page.waitForSelector("[data-testid=reset-template-dialog]");
    await shot(page, "templates-06-reset-confirm");
    await page.click("[data-testid=reset-template-dialog] button:has-text('Reset both tabs')");
    await page.waitForSelector("[data-testid=editor-notice] >> text=back to the");
    assert(same(await tabText(page, "design"), t.design), "design not reset");
    assert(same(await tabText(page, "testbench"), t.testbench), "testbench not reset");
    const status = await page.locator("[data-testid=editor-status]").getAttribute("data-status");
    assert(["unsaved", "draft"].includes(status), `status ${status}`);
    // Undo in the testbench tab brings the edit back.
    await page.click("[data-testid=editor-tab-testbench]");
    await page.click("[data-testid=editor-undo]");
    assert((await tabText(page, "testbench")).includes("// my testbench edit"), "undo didn't restore");
    await page.click("[data-testid=editor-redo]");
    assert(same(await tabText(page, "testbench"), t.testbench), "redo");
    assert((await simulate(page)) === "PASS", "reset template doesn't pass");
    await page.click("[data-testid=editor-save]");
    await page.waitForSelector("[data-testid=design-status] >> text=This is version 3");
    const files = (await sql("select files from public.chip_lab_designs where template_id = 'half-adder' order by created_at desc limit 1"))[0].files;
    assert(files["half_adder.v"] === t.design && files["half_adder_tb.v"] === t.testbench, "saved reset copy differs");
  });

  await run("the Template guide on a design shows the guide and the layout", async () => {
    await page.click("[data-testid=design-template-guide]");
    await page.waitForSelector("[data-testid=template-guide-dialog] [data-testid=template-guide]");
    await page.click("[data-testid=template-guide-dialog] [data-testid=template-tab-layout]");
    await imageLoaded(page, "[data-testid=template-guide-dialog] [data-testid=layout-image]");
    await shot(page, "templates-07-design-guide-layout");
    await page.keyboard.press("Escape");
  });

  await run("designs not made from a template have no Reset to template", async () => {
    await go(page, "/chip-lab/");
    await page.waitForSelector("[data-testid=new-design-form]");
    await page.fill("[data-testid=new-design-name]", "Blank one");
    await page.click("[data-testid=new-design-create]");
    await page.waitForSelector("[data-testid=verilog-editor][data-ready=true]", { timeout: 20000 });
    assert((await page.locator("[data-testid=design-reset-template]").count()) === 0, "reset shown on a blank design");
  });

  await run("the New design form can also start from a template", async () => {
    await go(page, "/chip-lab/");
    await page.waitForSelector("[data-testid=new-design-form]");
    await page.fill("[data-testid=new-design-name]", "Mux from the form");
    await page.selectOption("[data-testid=new-design-template]", "multiplexer");
    await page.click("[data-testid=new-design-create]");
    await page.waitForSelector("[data-testid=verilog-editor][data-ready=true]", { timeout: 20000 });
    assert(same(await tabText(page, "design"), TEMPLATES.multiplexer.design), "design");
    assert((await page.locator("[data-testid=design-reset-template]").count()) === 1, "no reset");
  });

  await run("a template still works when its layout picture fails to load", async () => {
    const p2 = await ctx.newPage();
    await p2.route(/\/chip-lab\/layouts\//, (r) => r.abort());
    await go(p2, "/chip-lab/");
    await p2.waitForSelector("[data-testid=template-card-comparator]", { timeout: 20000 });
    await openCard(p2, "comparator");
    await p2.click("[data-testid=template-tab-layout]");
    await p2.waitForSelector("[data-testid=template-dialog] [data-testid=layout-image-error]", { timeout: 10000 });
    assert((await p2.locator("[data-testid=template-dialog] [data-testid=layout-numbers]").count()) === 1, "numbers gone");
    await shot(p2, "templates-08-image-failed");
    await p2.click("[data-testid=template-tab-guide]");
    await p2.click("[data-testid=template-open]");
    await p2.waitForSelector("[data-testid=verilog-editor][data-ready=true]", { timeout: 20000 });
    assert((await simulate(p2)) === "PASS", "simulate without layout");
    await p2.close();
  });

  for (const [label, device] of [["iphone14", devices["iPhone 14"]], ["pixel7", devices["Pixel 7"]]]) {
    await run(`phone (${label}): browse, filter, open a template's layout and open it in the editor`, async () => {
      const m = await newContext({ ...device });
      const p = await m.newPage();
      await signIn(p, `phone.${label}@example.test`, `phone_${label}`, true);
      const overflow = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      assert(overflow <= 1, `page scrolls sideways by ${overflow}px`);
      await p.locator("[data-testid=template-browser]").scrollIntoViewIfNeeded();
      await shot(p, `templates-09-${label}-browser`);
      await p.tap("[data-testid=template-filter-advanced]");
      assert((await cards(p)).length === 2, "filter");
      await p.tap("[data-testid=template-filter-all]");
      await openCard(p, "register-bank", true);
      await p.tap("[data-testid=template-tab-layout]");
      await imageLoaded(p);
      const fit = await p.locator("[data-testid=template-dialog] [data-testid=layout-image]").evaluate((i) => {
        const r = i.getBoundingClientRect();
        return { w: Math.round(r.width), vw: window.innerWidth, left: Math.round(r.left) };
      });
      assert(fit.w > 200 && fit.left >= 0 && fit.left + fit.w <= fit.vw + 1, JSON.stringify(fit));
      await p.locator("[data-testid=template-dialog] [data-testid=layout-image]").scrollIntoViewIfNeeded();
      await shot(p, `templates-10-${label}-layout`);
      await p.tap("[data-testid=template-tab-guide]");
      await p.tap("[data-testid=template-open]");
      await p.waitForURL(/\/chip-lab\/design\/\?id=/, { timeout: 15000 });
      await p.waitForSelector("[data-testid=verilog-editor][data-ready=true]", { timeout: 20000 });
      assert(same(await tabText(p, "design"), TEMPLATES["register-bank"].design), "design");
      await p.locator("[data-testid=design-reset-template]").scrollIntoViewIfNeeded();
      await shot(p, `templates-11-${label}-design`);
      await m.close();
      return `image ${fit.w}px wide on a ${fit.vw}px screen`;
    });
  }

  await run("no page errors", async () => {
    assert(!errors.length, errors.slice(0, 5).join("\n"));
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
