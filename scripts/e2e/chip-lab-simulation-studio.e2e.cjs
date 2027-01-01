/* eslint-disable */
/**
 * Browser test for Simulation Studio: the brief's fixtures A to L run in the real page, with the real engine in its
 * workers and the real migrations and RLS on a throwaway PostgreSQL. Also testbench files, named configurations,
 * cancelling, the time limit, the history after reopening, exact repeats, downloads and a second user.
 *
 *   npm run build:accounts-e2e && npm run e2e:chip-lab-simulation-studio      (ONLY=<regex>, SHOTS_DIR=<dir>)
 */
require("tsx/cjs"); // the fixtures are shared with the unit tests, which are TypeScript
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const { chromium } = require("playwright");
const { answerLocation } = require("./answer-location.cjs");
const { startMockSupabase } = require("./mock-supabase.cjs");
const { SIM_FIXTURES, NO_CHECKS_TB } = require("../../src/features/chip-lab/sim-studio/fixtures/projects.ts");
const { DEFAULT_CONFIG, PROJECT_FILE, serializeConfig } = require("../../src/features/chip-lab/workspace/project-files.ts");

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
  // Simulation Studio just under the site's header.
  await page.evaluate(() => {
    const t = document.querySelector("[data-testid=sim-studio]");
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
  const newContext = async (opts = {}) => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: SHOTS ? 2 : 1, acceptDownloads: true, ...opts });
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
  const T = (id) => `[data-testid=${id}]`;
  const email = "ravi.sim@example.test";
  const ctx = await newContext();
  const page = await ctx.newPage();
  page.setDefaultTimeout(15000);
  console.log(`Chip Lab Simulation Studio e2e against ${BASE}`);
  const text = (sel) => page.textContent(sel);
  const attr = (sel, a) => page.getAttribute(sel, a);
  const fx = (id) => SIM_FIXTURES.find((f) => f.id === id);
  const openStudio = async () => {
    await page.click(T("studio-switch-sim"));
    await page.waitForSelector(T("sim-studio"));
  };
  /** A project with exactly these files, opened in Simulation Studio. */
  async function project(name, files, config) {
    const id = await createDesign(page, name);
    await go(page, "/chip-lab/");
    await page.waitForSelector(T("new-design-form"), { timeout: 20000 });
    await sql("update public.chip_lab_designs set files = $2::jsonb, top_module = null where id = $1", [id, JSON.stringify(files)]);
    await openDesign(page, id);
    await openStudio();
    if (config) await configure(config);
    return id;
  }
  const field = async (id, value) => {
    await page.fill(T(id), value);
    await page.locator(T(id)).blur();
  };
  async function configure(c) {
    if (c.designTop) await page.selectOption(T("sim-design-top"), c.designTop);
    if (c.simTop) await page.selectOption(T("sim-top"), c.simTop);
    if (c.simTimeLimit) {
      await field("sim-time-limit", String(c.simTimeLimit.value));
      await page.selectOption(T("sim-time-unit"), c.simTimeLimit.unit);
    }
    if (c.runTimeoutSec) await page.selectOption(T("sim-timeout"), String(c.runTimeoutSec));
  }
  /** Runs and waits for the finished, saved result. */
  async function simulate(timeout = 60000) {
    const before = await page.locator(T("sim-saved")).count().then((n) => (n ? page.getAttribute(T("sim-finished"), "data-run") : null));
    await page.click(T("sim-run-button"));
    return finished(timeout, before);
  }
  async function finished(timeout = 60000, before = null) {
    await page.waitForFunction(
      (b) => {
        const f = document.querySelector("[data-testid=sim-finished]");
        const s = document.querySelector("[data-testid=sim-saved]");
        return f && f.dataset.run !== b && s && s.dataset.saved !== "saving" && !document.querySelector("[data-testid=sim-live]");
      },
      before,
      { timeout },
    );
    assert((await attr(T("sim-saved"), "data-saved")) === "true", `not saved: ${await text(T("sim-saved"))}`);
    return {
      run: await attr(T("sim-finished"), "data-run"),
      state: await attr(T("sim-result"), "data-state"),
      functional: await attr(T("sim-result"), "data-functional"),
      headline: (await text(T("sim-headline"))).trim(),
      reason: (await page.locator(T("sim-reason")).count()) ? (await text(T("sim-reason"))).trim() : "",
      stages: Object.fromEntries(await page.$$eval(`${T("sim-finished")} ${T("sim-stage")}, ${T("sim-stage")}`, (els) => els.map((e) => [e.dataset.stage, e.dataset.status]))),
      raw: await (async () => {
        await page.click(T("sim-tab-raw"));
        const t = await text(T("sim-raw"));
        await page.click(T("sim-tab-output"));
        return t;
      })(),
    };
  }
  const history = async () => {
    if ((await attr(T("sim-main"), "data-view")) !== "history") await page.click(T("sim-previous"));
    await page.waitForSelector(`${T("sim-history")}, ${T("sim-run")}, ${T("sim-history-empty")}`);
  };
  const openRun = async (run) => {
    if (await page.isVisible(T("sim-run-back"))) await page.click(T("sim-run-back"));
    await page.click(`${T("sim-history-row")}[data-run="${run}"] ${T("sim-history-open")}`);
    await page.waitForSelector(`${T("sim-run")}[data-run="${run}"]`);
  };
  const console_ = async () => {
    if ((await attr(T("sim-main"), "data-view")) === "history") await page.click(T("sim-previous"));
  };
  const download = async (id) => {
    const [d] = await Promise.all([page.waitForEvent("download", { timeout: 15000 }), page.click(T(`sim-download-${id}`))]);
    return { name: d.suggestedFilename(), data: fs.readFileSync(await d.path()) };
  };

  await signIn(page, email, "ravi_sim");

  // ---- The brief's fixtures ----
  for (const f of SIM_FIXTURES.filter((x) => x.id !== "K")) {
    await run(`fixture ${f.id}: ${f.title}`, async () => {
      // The screen offers only testbench modules as simulation top, so fixture L's wrong one comes with the project's file.
      const wrong = f.id === "L" && { [PROJECT_FILE]: serializeConfig({ ...DEFAULT_CONFIG, testbenchTop: f.config.simTop }) };
      const id = await project(`Fixture ${f.id}`, { ...f.files, ...wrong }, wrong ? null : f.config);
      if (wrong) assert(await page.isVisible(T("sim-blocked")), "the problem isn't shown before the run");
      const r = await simulate();
      assert(r.state === f.expect.state && r.functional === f.expect.functional, `${r.state}/${r.functional}: ${r.headline} ${r.reason}`);
      if (f.expect.reason) assert(f.expect.reason.test(r.reason), r.reason);
      if (f.expect.output) assert(f.expect.output.test(r.raw), r.raw.slice(0, 400));
      const [row] = (await runsOf(id)).slice(-1);
      assert(row.id === r.run && row.sim_state === f.expect.state && row.functional_status === f.expect.functional, `row: ${row.sim_state}/${row.functional_status}`);
      if (f.id === "I" || f.id === "L") assert(r.stages.compilation === "not-run" && row.exit_code === null, "an invalid setup went to the engine");
      if (f.expect.state === "completed") assert(row.inputs_path && row.design_sha256 && row.testbench_sha256 && row.exit_code === 0, "the inputs weren't stored");
      await page.evaluate(() => document.querySelector("[data-testid=sim-main]").scrollIntoView());
      await shot(page, `fixture-${f.id}`);
      if (f.broken) {
        await save(page);
        // The same testbench must catch a wrong design: the check is real.
        await sql("update public.chip_lab_designs set files = files || $2::jsonb where id = $1", [id, JSON.stringify(f.broken.files)]);
        await openDesign(page, id);
        await openStudio();
        const b = await simulate();
        assert(b.functional === "failed", `the broken design gave ${b.state}/${b.functional}`);
        return `${r.headline} | with a broken design: ${b.headline}`;
      }
      return `${r.headline}${r.reason ? ` ${r.reason}` : ""}`;
    });
  }

  await run("fixture K: a run that hangs is cancelled, and the page stays usable meanwhile", async () => {
    const f = fx("K");
    const id = await project("Fixture K", f.files, f.config);
    await page.click(T("sim-run-button"));
    await page.waitForSelector(`${T("sim-live")}[data-phase=executing]`, { timeout: 40000 });
    assert(await page.isDisabled(T("sim-run-button")), "a second run could be started");
    // The page's own thread must stay free while the engine loops.
    const gap = await page.evaluate(async () => {
      let worst = 0;
      let last = performance.now();
      const end = last + 1500;
      while (performance.now() < end) {
        await new Promise((r) => setTimeout(r, 10));
        worst = Math.max(worst, performance.now() - last);
        last = performance.now();
      }
      return Math.round(worst);
    });
    assert(gap < 500, `the page froze for ${gap} ms`);
    await shot(page, "running");
    const t = Date.now();
    await page.click(T("sim-cancel"));
    const r = await finished();
    assert(r.state === "cancelled" && r.functional === "inconclusive" && r.headline.startsWith("Simulation cancelled"), JSON.stringify(r));
    const [row] = await runsOf(id);
    assert(row.sim_state === "cancelled" && row.exit_code === null, `row ${row.sim_state} exit ${row.exit_code}`);
    await shot(page, "fixture-K");
    return `stopped and saved in ${Date.now() - t} ms, longest pause of the page ${gap} ms`;
  });

  await run("the real-time limit stops the same hanging run by itself", async () => {
    await console_();
    await page.selectOption(T("sim-timeout"), "5");
    const r = await simulate();
    assert(r.state === "timed-out" && r.functional === "inconclusive", JSON.stringify(r));
    await shot(page, "timed-out");
    return r.reason;
  });

  // ---- One project, worked on ----
  let main;
  const E = fx("E");
  await run("the design top and the simulation top are chosen separately, and the choice is shown before the run", async () => {
    main = await project("Counter project", E.files);
    assert((await text(T("sim-project"))).trim() === "Counter project", "project name");
    assert((await text(T("sim-summary-design-top"))).trim() === "counter" && (await text(T("sim-summary-sim-top"))).trim() === "counter_tb", "automatic tops");
    await page.selectOption(T("sim-design-top"), "counter");
    await page.selectOption(T("sim-top"), "counter_tb");
    assert(!(await page.$$eval(`${T("sim-top")} option`, (o) => o.map((x) => x.value))).includes("counter"), "the design module is offered as a simulation top");
    assert(/rtl\/counter\.v/.test(await text(T("sim-summary-files"))) && /tb\/counter_tb\.v/.test(await text(T("sim-summary-files"))), "files");
    assert((await text(T("sim-job-status"))).trim() === "Ready", await text(T("sim-job-status")));
    await shot(page, "before-run");
    const r = await simulate();
    assert(r.state === "completed" && r.functional === "passed", r.headline);
    await shot(page, "passed");
    return r.headline;
  });

  await run("a testbench is uploaded, a clash replaces nothing, and a run without checks is never a pass", async () => {
    await page.setInputFiles(T("sim-tb-file"), [
      { name: "quiet.v", mimeType: "text/plain", buffer: Buffer.from(NO_CHECKS_TB.replaceAll("counter_tb", "quiet_tb")) },
      { name: "counter_tb.v", mimeType: "text/plain", buffer: Buffer.from("module other_tb; endmodule\n") },
      { name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("no") },
      { name: "prog_tb.v", mimeType: "text/plain", buffer: Buffer.from([0x7f, 0x45, 0x4c, 0x46, 1, 2, 0, 0]) },
    ]);
    await page.waitForSelector(`${T("sim-tb")}[data-path="tb/quiet_tb.v"]`);
    const list = await page.$$eval(T("sim-tb"), (e) => e.map((x) => x.dataset.path));
    assert(list.length === 3 && list.includes("tb/counter_tb.v"), list.join(", "));
    const said = await page.evaluate(() => document.body.innerText);
    assert(/notes\.txt wasn't added/.test(said) && /prog_tb\.v wasn't added/.test(said), "refused files aren't named");
    await shot(page, "upload");
    await page.click(`${T("sim-tb")}[data-path="tb/quiet_tb.v"] ${T("sim-tb-select")}`);
    const r = await simulate();
    assert(r.headline === "Simulation completed – no automated functional pass/fail checks detected.", r.headline);
    assert(r.functional === "no-checks", r.functional);
    await shot(page, "no-checks");
    return `${list.join(", ")}; ${r.headline}`;
  });

  await run("a testbench is created, edited, renamed and deleted", async () => {
    await page.click(T("sim-tb-new"));
    await page.waitForSelector(T("ws-dialog-name"));
    await page.fill(T("ws-dialog-name"), "extra_tb.v");
    await page.click(T("ws-dialog-ok"));
    const made = page.locator(`${T("sim-tb")}[data-selected=true]`);
    await made.waitFor();
    const p = await made.getAttribute("data-path");
    assert(/extra_tb\.v$/.test(p), p);
    await made.locator(T("sim-tb-edit")).click();
    await page.waitForSelector(`${T("ws-editor")}[data-path="${p}"]`);
    assert(await page.isVisible(T("ws-editor")), "the editor isn't shown");
    await setText(page, "module extra_tb; initial begin $display(\"PASS: typed in the editor\"); $finish; end endmodule\n");
    await openStudio();
    const r = await simulate();
    assert(/typed in the editor/.test(r.raw) && r.functional === "passed", r.headline);
    await page.click(`${T("sim-tb")}[data-path="${p}"] ${T("sim-tb-rename")}`);
    const q = p.replace("extra_tb", "renamed_tb");
    await page.fill(T("ws-dialog-name"), q);
    await page.click(T("ws-dialog-ok"));
    await page.waitForSelector(`${T("sim-tb")}[data-path="${q}"][data-selected=true]`);
    await page.click(`${T("sim-tb")}[data-path="${q}"] ${T("sim-tb-delete")}`);
    await page.waitForSelector("dialog[open]");
    await page.locator("dialog[open] button", { hasText: /^Delete/ }).click();
    await page.waitForSelector(`${T("sim-tb")}[data-path="${q}"]`, { state: "detached" });
    return `${p} -> ${q} -> deleted`;
  });

  await run("named configurations: new, parameter override, duplicate, rename, delete, kept with the project", async () => {
    const make = async (name) => {
      await page.fill(T("sim-name-input"), name);
      await page.click(T("sim-name-ok"));
      await page.waitForSelector(`${T("sim-config-item")}[data-name="${name}"][data-selected=true]`);
    };
    await page.click(T("sim-config-new"));
    await page.fill(T("sim-name-input"), "default simulation");
    await page.click(T("sim-name-ok"));
    await page.waitForSelector(T("sim-name-error"));
    await make("Counter Reset Test");
    await page.click(`${T("sim-tb")}[data-path="tb/counter_tb.v"] ${T("sim-tb-select")}`).catch(() => {});
    const r1 = await simulate();
    assert(r1.functional === "passed", r1.headline);
    await page.click(`${T("sim-config-item")}[data-name="Counter Reset Test"] ${T("sim-config-copy")}`);
    await make("Counter Wide Test");
    await field("sim-parameters", "dut.WIDTH=3");
    const r2 = await simulate();
    // A 3-bit counter can't reach the 15 this testbench expects: the override reached the design.
    assert(r2.functional === "failed" || r2.state !== "completed", `WIDTH=3 changed nothing: ${r2.headline}`);
    await field("sim-parameters", "dut.NOPE=3");
    const r3 = await simulate();
    assert(r3.state !== "completed", `an override of a parameter that doesn't exist: ${r3.headline}`);
    await field("sim-parameters", "");
    await page.click(`${T("sim-config-item")}[data-name="Counter Wide Test"] ${T("sim-config-rename")}`);
    await make("Counter Rollover Test");
    await save(page);
    await openDesign(page, main);
    await openStudio();
    const names = await page.$$eval(T("sim-config-item"), (e) => e.map((x) => x.dataset.name));
    assert(names.join("|") === "Default Simulation|Counter Reset Test|Counter Rollover Test", names.join("|"));
    await shot(page, "configurations");
    await page.click(`${T("sim-config-item")}[data-name="Counter Rollover Test"] ${T("sim-config-delete")}`);
    await page.locator("dialog[open] button", { hasText: "Delete configuration" }).click();
    await page.waitForSelector(`${T("sim-config-item")}[data-name="Counter Rollover Test"]`, { state: "detached" });
    await page.click(`${T("sim-config-item")}[data-name="Counter Reset Test"] ${T("sim-config-pick")}`);
    return `${names.join(", ")}; WIDTH=3: ${r2.headline}; unknown parameter: ${r3.headline}`;
  });

  let good;
  await run("a changed design never carries an earlier result as its own", async () => {
    good = await simulate();
    assert(good.functional === "passed" && !(await page.isVisible(T("sim-stale"))), "fresh result marked as old");
    await page.click(T("studio-switch-rtl"));
    await openFile(page, "rtl/counter.v");
    await setText(page, E.broken.files["rtl/counter.v"]);
    await openStudio();
    await page.waitForSelector(T("sim-stale"));
    assert(/before your latest changes/.test(await text(T("sim-job-status"))), await text(T("sim-job-status")));
    await shot(page, "older-result");
    const r = await simulate();
    assert(r.functional === "failed" && !(await page.isVisible(T("sim-stale"))), r.headline);
    return r.headline;
  });

  await run("history after closing and reopening the project: result, stages, settings, log and files", async () => {
    await save(page);
    await go(page, "/chip-lab/");
    await openDesign(page, main);
    await openStudio();
    await history();
    const rows = await page.$$eval(T("sim-history-row"), (e) => e.map((x) => ({ id: x.dataset.run, state: x.dataset.state, f: x.dataset.functional })));
    const db = await runsOf(main);
    assert(rows.length === db.length && rows.length >= 8, `${rows.length} shown, ${db.length} stored`);
    await shot(page, "history");
    await openRun(good.run);
    await page.waitForFunction(() => /PASS/.test(document.querySelector("[data-testid=sim-run-log]")?.textContent ?? ""), null, { timeout: 15000 });
    assert((await attr(T("sim-result"), "data-functional")) === "passed", "the old result changed");
    assert(await page.isVisible(T("sim-run-older")), "not marked as made from older files");
    assert(/counter_tb/.test(await text(T("sim-run-config"))), "settings");
    await shot(page, "history-run");
    const log = await download("log");
    const zip = await download("inputs");
    const report = await download("report");
    assert(/PASS/.test(log.data.toString()), "log");
    assert(zip.data.includes(Buffer.from("rtl/counter.v")) && zip.data.includes(Buffer.from("simulation-settings.json")), "zip");
    const j = JSON.parse(report.data.toString());
    assert(j.run.id === good.run && j.simulation.state === "completed" && j.simulation.functional === "passed" && j.simulation.designSha256 && j.run.engine_version, "report");
    return `${rows.length} runs; ${log.name}, ${zip.name}, ${report.name}`;
  });

  await run("a repeat uses the run's own files, makes a new run and leaves the old one and the project alone", async () => {
    const before = JSON.stringify((await runsOf(main)).find((r) => r.id === good.run));
    await page.click(T("sim-run-repeat"));
    const r = await finished();
    assert(r.state === "completed" && r.functional === "passed", `the repeat gave ${r.headline}`);
    assert(await page.isVisible(T("sim-stale")), "the repeat isn't told apart from the current code");
    const rows = await runsOf(main);
    const row = rows.find((x) => x.id === r.run);
    const orig = rows.find((x) => x.id === good.run);
    assert(row.rerun_of === good.run && row.design_sha256 === orig.design_sha256 && row.testbench_sha256 === orig.testbench_sha256, "fingerprints differ");
    assert(JSON.stringify(orig) === before, "the original run changed");
    await page.click(T("studio-switch-rtl"));
    await openFile(page, "rtl/counter.v");
    assert((await editorText(page)) === E.broken.files["rtl/counter.v"], "the repeat changed the project's files");
    await openStudio();
    await shot(page, "repeat");
    await history();
    await openRun(good.run);
    await page.click(T("sim-run-settings-now"));
    const now = await finished(60000, r.run);
    assert(now.functional === "failed", `the same settings on the current files gave ${now.headline}`);
    return "same fingerprints, new run; the same settings on the current files fail";
  });

  await run("a run can't be changed, and its files can't be read, by another user", async () => {
    const c2 = await newContext();
    const p2 = await c2.newPage();
    let token = null;
    p2.on("request", (q) => {
      const t = /^Bearer (.+)$/.exec(q.headers().authorization ?? "")?.[1];
      if (t && t !== ANON_KEY) token = t;
    });
    await signIn(p2, "mira.sim@example.test", "mira_sim");
    assert(token, "no session of the second user");
    const own = (await runsOf(main)).find((r) => r.id === good.run);
    const rest = (p, o = {}) => fetch(`http://127.0.0.1:${MOCK_PORT}${p}`, { ...o, headers: { apikey: ANON_KEY, authorization: `Bearer ${token}`, "content-type": "application/json", prefer: "return=representation" } });
    const rows = await (await rest(`/rest/v1/chip_lab_runs?design_id=eq.${main}&select=*`)).json();
    assert(Array.isArray(rows) && rows.length === 0, "sees another user's runs");
    const file = await rest(`/storage/v1/object/chip-lab-sim-inputs/${own.inputs_path}`);
    assert(file.status >= 400, `read another user's sources: ${file.status}`);
    const ins = await rest("/rest/v1/chip_lab_runs", { method: "POST", body: JSON.stringify({ design_id: main, kind: "simulate" }) });
    assert(ins.status >= 400, `wrote a run directly: ${ins.status}`);
    await c2.close();
    return `0 rows, sources ${file.status}, direct write ${ins.status}`;
  });

  await run("deleting a run removes its stored files", async () => {
    await history();
    if (await page.isVisible(T("sim-run-back"))) await page.click(T("sim-run-back"));
    const own = (await runsOf(main)).find((r) => r.id === good.run);
    await openRun(good.run);
    await page.click(T("sim-run-delete"));
    await page.locator("dialog[open] button", { hasText: "Delete run" }).click();
    await page.waitForSelector(`${T("sim-history-row")}[data-run="${good.run}"]`, { state: "detached" });
    await page.waitForSelector(T("sim-history"));
    const left = await sql("select name from storage.objects where name = any($1)", [[own.inputs_path, own.log_path, own.wave_path].filter(Boolean)]);
    assert(left.length === 0 && !(await runsOf(main)).some((r) => r.id === good.run), `left: ${left.map((x) => x.name)}`);
  });

  await run("keyboard: Ctrl+Enter runs the setting that is still being typed", async () => {
    await console_();
    await page.fill(T("sim-plusargs"), "+FROM_KEYS");
    const before = await page.getAttribute(T("sim-finished"), "data-run").catch(() => null);
    await page.keyboard.press(`${mod}+Enter`);
    await finished(60000, before);
    const row = (await runsOf(main)).pop();
    assert(JSON.stringify(row.config).includes("+FROM_KEYS"), JSON.stringify(row.config).slice(0, 300));
  });

  await run("narrow screens don't scroll sideways", async () => {
    for (const width of [390, 768, 1100]) {
      await page.setViewportSize({ width, height: 900 });
      await page.waitForTimeout(200);
      const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      assert(over <= 1, `${width}: ${over}px too wide`);
      await shot(page, `width-${width}`);
    }
    await page.setViewportSize({ width: 1440, height: 1000 });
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
