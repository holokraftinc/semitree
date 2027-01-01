/* eslint-disable */
/**
 * Browser test for the compilation engine: every fixture project, the results and settings panels, history, Stop and
 * the analysis, on the real engines.
 *
 *   npm run build:accounts-e2e && npm run e2e:chip-lab-compilation      (ONLY=<regex>, SHOTS_DIR=<dir>)
 *
 * Same set-up as chip-lab-multi-file.e2e.cjs. The fixtures are the ones engine.test.ts uses.
 */
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const { chromium, devices } = require("playwright");
const { answerLocation } = require("./answer-location.cjs");
const { startMockSupabase } = require("./mock-supabase.cjs");
const { findBanned } = require("../chip-lab/banned-terms.cjs");
require("tsx/cjs");
const { FIXTURES } = require("../../src/features/chip-lab/engine/fixtures/projects.ts");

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
  // The studio's own full-window view, so the results are in the picture.
  const full = page.locator("[data-testid=studio-full]");
  const toggle = (await full.count()) && (page.viewportSize()?.width ?? 0) > 1000 && !/phone/.test(name);
  if (toggle) await full.click();
  await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage: false });
  if (toggle) await full.click();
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
  /** Puts a project's files in the account directly, as an import would, and opens it. */
  async function openProject(page, name, files, config = {}) {
    const id = await createDesign(page, name);
    const all = { ...files, "chiplab.project.json": JSON.stringify({ format: 1, ...config }) };
    await sql("update public.chip_lab_designs set files = $2, revision = revision + 1 where id = $1", [id, JSON.stringify(all)]);
    await openDesign(page, id);
    return id;
  }
  const tab = async (page, t) => {
    await page.click("[data-testid=output-tab-compile]");
    await page.click(`[data-testid=cr-tab-${t}]`);
  };
  const text = (page, id) => page.innerText(`[data-testid=${id}]`);
  /** Waits until the editor shows this file with the cursor on this line. */
  const atLine = (page, p, l) =>
    page.waitForFunction(
      ([p, l]) => {
        const h = document.querySelector("[data-testid=ws-editor]");
        const v = h.querySelector(".cm-content").cmTile.view;
        return h.dataset.path === p && v.state.doc.lineAt(v.state.selection.main.head).number === l;
      },
      [p, l],
      { timeout: 5000 },
    );
  /** The stored runs, once there are n: a run is stored a moment after its result is on the page. */
  const waitRuns = async (id, n) => {
    for (let i = 0; i < 100 && (await runsOf(id)).length < n; i++) await page.waitForTimeout(100);
    return runsOf(id);
  };
  const lastRun = async (id, n) => (await waitRuns(id, n)).at(-1);

  console.log(`Chip Lab compilation engine e2e against ${BASE}`);
  const email = "asha.compile@example.test";
  const ctx = await newContext();
  const page = await ctx.newPage();
  let id;
  await signIn(page, email, "asha_c");

  for (const f of FIXTURES)
    await run(`Test ${f.id}. ${f.title}: ${f.expect.outcome}`, async () => {
      const d = await openProject(page, `Fixture ${f.id}`, f.files, f.config);
      const cls = await compile(page);
      assert(cls === f.expect.outcome, `shown as ${cls}`);
      await tab(page, "summary");
      const [c, e, ready] = [await text(page, "cr-compilation"), await text(page, "cr-elaboration"), await page.getAttribute("[data-testid=cr-ready]", "data-ready")];
      const words = { succeeded: "Succeeded", failed: "Failed", unsupported: "Not supported", "not-run": "Not run" };
      assert(c === words[f.expect.compilation] && e === words[f.expect.elaboration], `compilation ${c}, elaboration ${e}`);
      assert(ready === String(f.expect.outcome === "success"), `ready ${ready}`);
      const row = await lastRun(d, 1);
      assert(row && row.status === f.expect.outcome && row.summary.compilation === f.expect.compilation && row.summary.elaboration === f.expect.elaboration, `history row: ${JSON.stringify(row)}`);
      if (f.expect.error) {
        await tab(page, "errors");
        const first = page.locator("[data-testid=cr-diagnostic]").first();
        assert((await first.getAttribute("data-path")) === (f.expect.error.path ?? "") && (await first.getAttribute("data-line")) === String(f.expect.error.line ?? ""), await first.innerText());
      }
      if (["C", "F", "J"].includes(f.id)) await shot(page, `fixture-${f.id}`);
      return `${c} / ${e}`;
    });

  const A = "module first(input wire a, output wire y);\n    assign y = a & missing_one;\n    assign y = other_missing;\nendmodule\n";
  const B = "module second(input wire a, output wire y);\n    wire w;\n    assign w = a;\n    assign y = w & nope;\nendmodule\n";
  await run("errors: grouped by file with the source line, filtered, and opened with a click or next and previous", async () => {
    id = await openProject(page, "Errors", { "rtl/first.v": `\`default_nettype none\n${A}`, "rtl/second.v": B, "rtl/top.v": "module top(input wire a, output wire y, z);\n    first f (a, y);\n    second s (a, z);\nendmodule\n" }, { top: "top" });
    await compile(page);
    await tab(page, "errors");
    const groups = await page.$$eval("[data-testid=cr-group]", (els) => els.map((e) => e.dataset.path));
    assert(groups.includes("rtl/first.v") && groups.includes("rtl/second.v"), groups.join());
    assert(/missing_one/.test(await page.locator("[data-testid=cr-context]").first().innerText()), "no source line");
    await shot(page, "02-errors");
    const total = await page.locator("[data-testid=cr-diagnostic]").count();
    const spot = await page.$$eval("[data-testid=cr-diagnostic]", (els) => els.map((e) => [e.dataset.path, Number(e.dataset.line)]).filter((x) => x[0] && x[1]));
    for (let i = 0; i < spot.length; i++) {
      await page.click("[data-testid=cr-next]");
      await atLine(page, ...spot[i]);
    }
    await page.click("[data-testid=cr-previous]");
    assert((await text(page, "cr-position")) === `${spot.length - 1} of ${spot.length}`, await text(page, "cr-position"));
    await page.selectOption("[data-testid=cr-filter-file]", "rtl/second.v");
    assert((await page.locator("[data-testid=cr-group]").count()) === 1, "file filter");
    await page.selectOption("[data-testid=cr-filter-file]", "");
    await page.fill("[data-testid=cr-filter-text]", "missing_one");
    const n = await page.locator("[data-testid=cr-diagnostic]").count();
    assert(n >= 1 && n < total, `text filter shows ${n} of ${total}`);
    await page.locator("[data-testid=cr-open]").first().click();
    await atLine(page, "rtl/first.v", 3);
    return `${total} errors in ${groups.length} files`;
  });

  await run("a result is never shown as if it were about newer code", async () => {
    id = await openProject(page, "Stale", FIXTURES.find((f) => f.id === "C").files, { top: "soc_top" });
    assert((await compile(page)) === "success", "compile");
    assert(!(await page.isVisible("[data-testid=cr-stale]")), "stale straight away");
    const before = await lastRun(id, 1);
    await openFile(page, "rtl/z_counter.v");
    await setText(page, `${await editorText(page)}\n// changed\n`);
    await page.waitForSelector("[data-testid=cr-stale]", { timeout: 5000 });
    await compile(page);
    assert(!(await page.isVisible("[data-testid=cr-stale]")), "still stale after compiling again");
    await setText(page, `${await editorText(page)}\n// again\n`);
    await page.waitForSelector("[data-testid=cr-stale]", { timeout: 5000 });
    assert(/older code/.test(await text(page, "ws-status")), "the status line still speaks as if it were current");
    await shot(page, "03-older-code");
    const rows = await waitRuns(id, 2);
    assert(rows.length === 2 && rows[0].files_sha256 === before.files_sha256 && rows[1].files_sha256 !== before.files_sha256, "hashes");
  });

  await run("history: the record is complete, survives a reload and doesn't change with the editor", async () => {
    const row = await lastRun(id, 2);
    const s = row.summary;
    for (const k of ["compilation", "elaboration", "language", "startedAt", "endedAt", "engineId"]) assert(s[k], `summary.${k} missing`);
    assert(/^[0-9a-f]{64}$/.test(row.files_sha256) && row.top_module === "soc_top" && row.duration_ms >= 0 && row.engine_version && row.config.warnings === "standard", JSON.stringify(row));
    await openDesign(page, id);
    await page.click("[data-testid=output-tab-history]");
    await page.locator("[data-testid=ws-history-row]").first().click();
    await page.waitForSelector("[data-testid=ws-history-compile]");
    const t = await text(page, "ws-history-compile");
    assert(/Succeeded/.test(t) && t.includes(row.files_sha256.slice(0, 12)) && /soc_top/.test(t), t);
    await page.waitForFunction(() => /COMPILE/.test(document.querySelector("[data-testid=ws-history-log]").innerText));
    await shot(page, "04-history");
  });

  await run("settings: files left out, compiler profile, invalid macro, and documents are never compiled", async () => {
    id = await openProject(page, "Settings", { "rtl/top.v": "module top(input a, output y);\n    assign y = a;\nendmodule\n", "rtl/broken.v": "module broken(\n", "docs/notes.md": "module x", "report.txt": "nonsense" });
    assert((await compile(page)) === "syntax-error", "broken.v wasn't compiled");
    await page.click("[data-testid=ws-sources] summary");
    assert((await page.locator("[data-testid=ws-source]").count()) === 2, "sources listed");
    await page.uncheck("[data-testid=ws-source][data-path='rtl/broken.v']");
    assert((await text(page, "ws-sources-count")) === "1 of 2", await text(page, "ws-sources-count"));
    await shot(page, "05-settings");
    assert((await compile(page)) === "success", "still compiled");
    await page.selectOption("[data-testid=ws-profile]", "detailed");
    assert((await compile(page)) === "success", "detailed");
    const row = await lastRun(id, 3);
    assert(row.config.warnings === "detailed" && row.config.exclude.join() === "rtl/broken.v" && row.summary.compiled.join() === "rtl/top.v", JSON.stringify(row.config));
    await tab(page, "configuration");
    assert(/detailed/.test(await text(page, "cr-configuration")), "configuration tab");
    await page.fill("[data-testid=ws-defines]", "2BAD=1");
    await page.locator("[data-testid=ws-defines]").blur();
    await page.click("[data-testid=ws-compile]");
    await page.waitForSelector("[data-testid=ws-compile-class][data-class=rejected]");
    await tab(page, "summary");
    assert(await page.isVisible("[data-testid=ws-config-invalid]"), "the settings panel doesn't say so");
    assert(/not a valid macro name/.test(await text(page, "cr-summary")), await text(page, "cr-summary"));
    assert((await runsOf(id)).length === 3, "a refused job was stored as a run");
  });

  await run("Stop ends a long compile, a second start is ignored, and the next compile works", async () => {
    const N = 20000;
    const slow = `module c(input a, output y);\n    assign y = ~a;\nendmodule\nmodule top(input [${N - 1}:0] a, output [${N - 1}:0] y);\n    genvar i;\n    generate for (i = 0; i < ${N}; i = i + 1) begin : g\n        c u (a[i], y[i]);\n    end endgenerate\nendmodule\n`;
    id = await openProject(page, "Slow", { "rtl/top.v": slow });
    await page.click("[data-testid=ws-compile]");
    await page.waitForFunction(() => /Elaborating/.test(document.querySelector("[data-testid=ws-status]").innerText), null, { timeout: 20000 });
    assert(await page.isDisabled("[data-testid=ws-compile]"), "Compile is still on");
    await page.keyboard.press("Control+b");
    await setText(page, "module top(input a, output y);\n    assign y = a;\nendmodule\n");
    assert(/assign y = a;/.test(await editorText(page)), "the editor is blocked");
    await shot(page, "06-elaborating");
    await page.click("[data-testid=ws-stop]");
    await page.waitForSelector("[data-testid=ws-compile-class][data-class=cancelled]", { timeout: 5000 });
    assert((await compile(page)) === "success", "compile after Stop");
    const rows = await waitRuns(id, 2);
    assert(rows.map((r) => r.status).join() === "cancelled,success", rows.map((r) => r.status).join());
    assert(rows[0].summary.compilation === "not-run", JSON.stringify(rows[0].summary));
  });

  await run("analysis: separate from compiling, opens the line, checks can be turned off and stay off", async () => {
    id = await openProject(page, "Analysis", { "rtl/top.sv": "module top(input logic en, d, input logic [7:0] w, output logic q, output logic [3:0] n);\n    always_comb begin\n        if (en) q = d;\n    end\n    assign n = w;\nendmodule\n" }, { top: "top" });
    assert((await compile(page)) === "success", "compile");
    await tab(page, "analysis");
    await page.click("[data-testid=cr-analyse]");
    await page.waitForSelector("[data-testid=cr-analysis][data-outcome=completed]", { timeout: 90000 });
    const found = await page.$$eval("[data-testid=cr-finding]", (els) => els.map((e) => `${e.dataset.rule}:${e.dataset.line}`));
    assert(found.some((x) => x.startsWith("incomplete-assignment")) && found.includes("width-mismatch:5"), found.join());
    assert((await page.getAttribute("[data-testid=ws-compile-class]", "data-class")) === "success", "the analysis changed the compile result");
    await page.locator("[data-testid=cr-finding][data-rule=width-mismatch] [data-testid=cr-open]").first().click();
    await atLine(page, "rtl/top.sv", 5);
    await shot(page, "07-analysis");
    await page.click("[data-testid=cr-rules]");
    await page.uncheck("[data-testid=cr-rule-width-mismatch]");
    assert((await page.locator("[data-testid=cr-finding][data-rule=width-mismatch]").count()) === 0, "still shown");
    await save(page);
    await openDesign(page, id);
    await tab(page, "analysis");
    await page.click("[data-testid=cr-rules]");
    assert(!(await page.isChecked("[data-testid=cr-rule-width-mismatch]")), "the choice wasn't kept");
    assert(!/formal(ly)? verified|proved/i.test(await text(page, "cr-analysis")), "claims a proof");
    return found.join(", ");
  });

  await run("the interface doesn't name the engines or talk about licences", async () => {
    await compile(page);
    let all = "";
    for (const t of ["summary", "errors", "warnings", "analysis", "files", "output", "configuration"]) {
      await tab(page, t);
      all += await text(page, "ws-compile-output");
    }
    await page.click("[data-testid=ws-language-support] summary");
    all += await page.innerText("[data-testid=workspace-inspector]");
    const bad = findBanned(all);
    assert(!bad.length, bad.join());
    assert(!(await page.locator("a[href*='/chip-lab/licences']").count()), "the workspace links to the notices");
  });

  await run("phone: compile, read the errors and open one, without sideways scrolling", async () => {
    const c = await newContext({ ...devices["Pixel 7"] });
    const p = await c.newPage();
    await returnTo(p, email);
    await openProject(p, "Phone", FIXTURES.find((f) => f.id === "F").files);
    await p.click("[data-testid=ws-compile-mobile]");
    await p.waitForFunction(() => /\d error/.test(document.querySelector("[data-testid=ws-status]").innerText), null, { timeout: 60000 });
    await p.click("[data-testid=output-tab-compile]");
    await p.waitForSelector("[data-testid=ws-compile-class]");
    await p.click("[data-testid=cr-tab-errors]");
    await p.locator("[data-testid=cr-diagnostic]").first().scrollIntoViewIfNeeded();
    const over = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    assert(over <= 1, `${over}px too wide`);
    await shot(p, "08-phone");
    await c.close();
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
