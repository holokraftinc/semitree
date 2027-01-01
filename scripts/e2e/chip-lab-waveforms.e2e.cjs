/* eslint-disable */
/**
 * Browser acceptance test for the Chip Lab Waveforms and Coverage tabs (Phase 3).
 *
 *   npm run build:accounts-e2e && npm run e2e:chip-lab-waveforms      (ONLY=<regex>, SHOTS_DIR=<dir>)
 *
 * Same set-up as the other workspace tests: the static site plus mock-supabase.cjs (real migrations, RLS and storage
 * policies on a throwaway PostgreSQL) and the real WebAssembly engine in Web Workers. Every waveform comes from a real
 * simulation (no generated data); coverage numbers are checked against what the design must produce.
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
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true, ...opts });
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
  async function compile(page) {
    await page.click("[data-testid=ws-compile]");
    await page.waitForSelector("[data-testid=ws-stop]", { timeout: 5000 }).catch(() => {});
    await idle(page);
    await page.click("[data-testid=output-tab-compile]");
    await page.waitForSelector("[data-testid=ws-compile-class]");
    return page.getAttribute("[data-testid=ws-compile-class]", "data-class");
  }
  async function simulate(page) {
    await page.click("[data-testid=ws-simulate]");
    await page.waitForSelector("[data-testid=ws-stop]", { timeout: 5000 }).catch(() => {});
    await idle(page);
    await page.click("[data-testid=output-tab-simulation]");
    await page.waitForSelector("[data-testid=ws-sim-status]");
    return {
      outcome: await page.getAttribute("[data-testid=ws-sim-status]", "data-outcome"),
      verdict: (await page.locator("[data-testid=ws-sim-verdict]").count()) ? await page.getAttribute("[data-testid=ws-sim-verdict]", "data-verdict") : null,
    };
  }
  const waitRuns = async (id, n) => {
    for (let i = 0; i < 50; i++) {
      const r = await runsOf(id);
      if (r.length >= n) return r;
      await new Promise((res) => setTimeout(res, 200));
    }
    throw new Error(`expected ${n} runs`);
  };

  const tbRun = async (page, p) => {
    await page.click(`[data-testid=tb-row][data-path="${p}"] [data-testid=tb-run]`);
    await page.waitForSelector("[data-testid=ws-stop]", { timeout: 5000 }).catch(() => {});
    await idle(page, 90000);
    await page.click("[data-testid=output-tab-simulation]");
    await page.waitForSelector("[data-testid=ws-sim-status]");
    return {
      outcome: await page.getAttribute("[data-testid=ws-sim-status]", "data-outcome"),
      verdict: (await page.locator("[data-testid=ws-sim-verdict]").count()) ? await page.getAttribute("[data-testid=ws-sim-verdict]", "data-verdict") : null,
    };
  };
  const lastRun = async (designId, n) => {
    const r = await waitRuns(designId, n);
    return r[r.length - 1];
  };
  const openWaves = async (page) => {
    await page.click("[data-testid=output-tab-waveform]");
    await page.waitForSelector("[data-testid=wx-root]", { timeout: 30000 });
  };
  const viewOf = async (page) => ({
    start: Number(await page.getAttribute("[data-testid=wx-plot]", "data-view-start")),
    end: Number(await page.getAttribute("[data-testid=wx-plot]", "data-view-end")),
  });
  const plotClick = async (page, frac, opts = {}) => {
    await page.locator("[data-testid=wx-plot]").scrollIntoViewIfNeeded();
    const box = await page.locator("[data-testid=wx-plot]").boundingBox();
    if (opts.shift) await page.keyboard.down("Shift");
    await page.mouse.click(box.x + box.width * frac, box.y + 10);
    if (opts.shift) await page.keyboard.up("Shift");
  };

  console.log(`Chip Lab waveforms and coverage e2e against ${BASE}`);
  const email = "nisha.waves@example.test";
  const ctx = await newContext();
  const page = await ctx.newPage();
  let id;
  let runCount = 0;
  const COUNTER =
    "module counter (\n    input  logic clk, rst,\n    output logic [3:0] q\n);\n    always_ff @(posedge clk) begin\n        if (rst) q <= '0;\n        else q <= q + 1'b1;\n    end\nendmodule\n";
  const tb = (name, cycles, extra = "") =>
    `\`timescale 1ns/1ps\nmodule ${name};\n    logic clk = 0, rst = 1;\n    logic [3:0] q;\n    counter dut (.clk, .rst, .q);\n    always #5 clk = ~clk;\n    initial begin\n        $dumpfile("wave.vcd"); $dumpvars(0, ${name});\n        @(negedge clk) rst = 0;\n        repeat (${cycles}) @(negedge clk);\n${extra}        if (q == ${cycles % 16}) $display("PASS: count"); else $display("FAIL: count q=%0d", q);\n        $finish;\n    end\nendmodule\n`;

  await run("VCD from a run opens in the Waveforms tab, with the hierarchy and the testbench's signals; the file is stored privately", async () => {
    await signIn(page, email, "nisha_waves");
    id = await createDesign(page, "Waveform project");
    for (const p of await page.$$eval("[data-testid=explorer-file]", (els) => els.map((e) => e.getAttribute("data-path")))) {
      await page.click(`[data-testid=explorer-file][data-path="${p}"]`);
      await page.click("[data-testid=explorer-delete]");
      await page.click("[data-testid=ws-delete-dialog-confirm]");
    }
    await newFile(page, "rtl/counter.sv", COUNTER);
    await newFile(page, "tb/short_tb.sv", tb("short_tb", 5, '        assert (q == 5) else $error("q=%0d", q);\n        if (q == 12) assert (q == 12);\n'));
    const s = await tbRun(page, "tb/short_tb.sv");
    runCount++;
    assert(s.outcome === "completed" && s.verdict === "PASS", JSON.stringify(s));
    await openWaves(page);
    const nSig = Number(await page.getAttribute("[data-testid=wx-root]", "data-signals"));
    const rows = await page.$$eval("[data-testid=wx-row]", (els) => els.map((e) => e.getAttribute("data-path")));
    assert(rows.includes("short_tb.clk") && rows.includes("short_tb.q") && !rows.some((r) => r.includes(".dut.")), rows.join());
    const scopes = await page.$$eval("[data-testid=wx-tree-node][data-kind=scope]", (els) => els.map((e) => e.getAttribute("data-path")));
    assert(scopes.includes("short_tb"), scopes.join());
    const r = await lastRun(id, runCount);
    assert(r.wave_path && r.wave_path.endsWith(".vcd.gz") && r.wave_bytes > 0, JSON.stringify({ p: r.wave_path, b: r.wave_bytes }));
    const obj = await sql("select 1 from storage.objects where bucket_id = 'chip-lab-waves' and name = $1", [r.wave_path]);
    assert(obj.length === 1, "waveform not in storage");
    await shot(page, "wf-01-waveforms");
    return `${nSig} signals, ${rows.length} shown, stored ${r.wave_bytes} B VCD`;
  });

  await run("hierarchy and search: expand the design's scope, add a signal, search by words, show all matches", async () => {
    await page.click("[data-testid=wx-tree-node][data-kind=scope][data-path='short_tb.dut'] button >> nth=0");
    await page.waitForSelector("[data-testid=wx-tree-node][data-kind=signal][data-path='short_tb.dut.q']");
    await page.click("[data-testid=wx-tree-node][data-kind=signal][data-path='short_tb.dut.q']");
    await page.waitForSelector("[data-testid=wx-row][data-path='short_tb.dut.q']");
    await page.fill("[data-testid=wx-search]", "dut clk");
    const count = await page.innerText("[data-testid=wx-search-count]");
    assert(/^1 match/.test(count), count);
    await page.click("[data-testid=wx-add-matches]");
    await page.waitForSelector("[data-testid=wx-row][data-path='short_tb.dut.clk']");
    await page.fill("[data-testid=wx-search]", "");
    return count;
  });

  await run("cursor, marker and measurement: values at the cursor, Δt and frequency between cursor and marker", async () => {
    await plotClick(page, 0.3);
    const t = Number(await page.getAttribute("[data-testid=wx-cursor]", "data-t"));
    assert(t > 0, `cursor ${t}`);
    const val = await page.innerText("[data-testid=wx-row][data-path='short_tb.q'] [data-testid=wx-value]");
    assert(/^[0-9a-f]/i.test(val), `value ${val}`);
    await plotClick(page, 0.6, { shift: true });
    const m = Number(await page.getAttribute("[data-testid=wx-marker]", "data-t"));
    assert(m > t, `marker ${m}`);
    const d = await page.innerText("[data-testid=wx-delta]");
    assert(/Δt/.test(d) && /Hz/.test(d), d);
    await page.click("[data-testid=wx-zoom-markers]");
    const v = await viewOf(page);
    assert(Math.abs(v.start - t) <= 1 && Math.abs(v.end - m) <= 1, JSON.stringify({ v, t, m }));
    return d;
  });

  await run("zoom, scroll and range: buttons and keys change the view; a typed range shows exactly that window", async () => {
    await page.click("[data-testid=wx-fit]");
    const full = await viewOf(page);
    await page.click("[data-testid=wx-zoom-in]");
    const zin = await viewOf(page);
    assert(zin.end - zin.start < full.end - full.start, "zoom in didn't narrow");
    await page.click("[data-testid=wx-pan-right]");
    const panned = await viewOf(page);
    assert(panned.start > zin.start, "scroll right didn't move");
    await page.focus("[data-testid=wx-plot]");
    await page.keyboard.press("0");
    assert((await viewOf(page)).end - (await viewOf(page)).start === full.end - full.start, "0 didn't fit");
    await page.fill("[data-testid=wx-range-from]", "20ns");
    await page.fill("[data-testid=wx-range-to]", "60ns");
    await page.click("[data-testid=wx-range-apply]");
    const rv = await viewOf(page);
    assert(rv.start === 20000 && rv.end === 60000, JSON.stringify(rv));
    await page.fill("[data-testid=wx-range-to]", "10ns");
    await page.click("[data-testid=wx-range-apply]");
    await page.waitForSelector("[data-testid=wx-range-error]");
    await page.click("[data-testid=wx-fit]");
    await shot(page, "wf-02-range");
    return `fit ${full.end} ticks; range 20-60 ns`;
  });

  await run("transitions: next/previous change of the selected signal moves the cursor to real value changes; changes in view counted", async () => {
    await page.click("[data-testid=wx-row][data-path='short_tb.q'] [data-testid=wx-row-name]");
    await page.waitForSelector("[data-testid=wx-edges]");
    const n = Number(await page.getAttribute("[data-testid=wx-edges]", "data-count"));
    // q starts unknown, becomes 0 at the first clock edge (reset), then counts 1..5: 6 changes after its first value.
    assert(n === 6, `changes ${n}`);
    await page.fill("[data-testid=wx-range-from]", "0ns");
    await page.fill("[data-testid=wx-range-to]", "1ns");
    await page.click("[data-testid=wx-fit]");
    await page.locator("[data-testid=wx-marker] button").click().catch(() => {});
    // From the start: the first change of q after time 0, then the next one 10 ns later.
    await plotClick(page, 0.0);
    const times = [];
    for (let i = 0; i < 3; i++) {
      await page.click("[data-testid=wx-next-edge]");
      times.push(Number(await page.getAttribute("[data-testid=wx-cursor]", "data-t")));
    }
    assert(times[1] - times[0] === 10000 && times[2] - times[1] === 10000, times.join());
    await page.click("[data-testid=wx-prev-edge]");
    assert(Number(await page.getAttribute("[data-testid=wx-cursor]", "data-t")) === times[1], "previous didn't go back");
    return `q changes at ${times.map((t) => t / 1000).join(", ")} ns`;
  });

  await run("grouping: select rows, group them by name, collapse, expand and ungroup", async () => {
    await page.click("[data-testid=wx-row][data-path='short_tb.clk'] [data-testid=wx-row-name]");
    await page.click("[data-testid=wx-row][data-path='short_tb.rst'] [data-testid=wx-row-name]", { modifiers: [mod] });
    await page.fill("[data-testid=wx-group-name]", "Clock and reset");
    await page.click("[data-testid=wx-group-make]");
    await page.waitForSelector("[data-testid=wx-group][data-name='Clock and reset']");
    await page.click("[data-testid=wx-group-toggle]");
    await page.waitForSelector("[data-testid=wx-row][data-path='short_tb.clk']", { state: "detached" });
    await page.click("[data-testid=wx-group-toggle]");
    await page.waitForSelector("[data-testid=wx-row][data-path='short_tb.clk']");
    await shot(page, "wf-03-group");
    await page.click("[data-testid=wx-ungroup]");
    await page.waitForSelector("[data-testid=wx-group]", { state: "detached" });
    return "grouped, collapsed, ungrouped";
  });

  await run("coverage: toggle (code) and assertion coverage shown apart with their items; functional coverage says it isn't available; no combined number", async () => {
    await page.click("[data-testid=output-tab-coverage]");
    await page.waitForSelector("[data-testid=cov-root]");
    const code = page.locator("[data-testid=cov-category][data-category=code]");
    assert((await code.getAttribute("data-measured")) === "true", "code coverage not measured");
    const tg = page.locator("[data-testid=cov-metric][data-metric=toggle]");
    const cov = Number(await tg.getAttribute("data-covered"));
    const tot = Number(await tg.getAttribute("data-total"));
    assert(tot > 0 && cov < tot, `${cov}/${tot}`);
    assert((await page.getAttribute("[data-testid=cov-category][data-category=functional]", "data-measured")) === "false", "functional shown as measured");
    assert(/Not available/.test(await page.innerText("[data-testid=cov-category][data-category=functional]")), "functional text");
    const am = page.locator("[data-testid=cov-metric][data-metric=assertion]");
    assert((await am.getAttribute("data-covered")) === "1" && (await am.getAttribute("data-total")) === "2", `${await am.getAttribute("data-covered")}/${await am.getAttribute("data-total")}`);
    const q = page.locator("[data-testid=cov-toggle-item][data-path='short_tb.q']");
    assert((await q.getAttribute("data-toggled")) === "2" && (await q.getAttribute("data-width")) === "4", "q toggle item");
    const text = await page.innerText("[data-testid=cov-root]");
    assert(!/overall|total coverage/i.test(text), "a combined number is shown");
    const un = await page.$$eval("[data-testid=cov-unavailable-item]", (els) => els.map((e) => e.getAttribute("data-metric")));
    assert(["line", "branch", "expression", "fsm", "covergroup"].every((m) => un.includes(m)), un.join());
    const rows = await sql("select metric, category, covered, total from public.chip_lab_run_coverage where design_id = $1 order by metric", [id]);
    assert(rows.length === 2 && rows[0].metric === "assertion" && rows[1].metric === "toggle" && rows[1].covered === cov && rows[1].total === tot, JSON.stringify(rows));
    await shot(page, "wf-04-coverage");
    return `toggle ${cov}/${tot}, assertions 1/2`;
  });

  await run("coverage export: CSV and JSON hold the same numbers, category on every line", async () => {
    const [csv] = await Promise.all([page.waitForEvent("download"), page.click("[data-testid=cov-export-csv]")]);
    const c = fs.readFileSync(await csv.path(), "utf8");
    assert(c.startsWith("category,metric,item,covered,total,detail") && /\ncode,toggle,short_tb\.q,2,4,/.test(c) && /\nassertion,assertion,/.test(c), c.slice(0, 400));
    const [js] = await Promise.all([page.waitForEvent("download"), page.click("[data-testid=cov-export-json]")]);
    const j = JSON.parse(fs.readFileSync(await js.path(), "utf8"));
    assert(j.results.length === 2 && j.results.every((r) => ["code", "assertion"].includes(r.category)), JSON.stringify(j).slice(0, 300));
    return `${csv.suggestedFilename()}, ${js.suggestedFilename()}`;
  });

  await run("second testbench: coverage history lists both runs, and comparing shows the change metric by metric", async () => {
    await newFile(page, "tb/long_tb.sv", tb("long_tb", 17));
    const s = await tbRun(page, "tb/long_tb.sv");
    runCount++;
    assert(s.verdict === "PASS", JSON.stringify(s));
    await page.click("[data-testid=output-tab-coverage]");
    await page.waitForSelector("[data-testid=cov-history-row] >> nth=1");
    const rows = await page.locator("[data-testid=cov-history-row]").count();
    assert(rows === 2, `${rows} history rows`);
    const first = (await waitRuns(id, 1))[0];
    await page.selectOption("[data-testid=cov-compare]", first.id);
    await page.waitForSelector("[data-testid=cov-diff-row][data-metric=toggle]");
    const delta = await page.innerText("[data-testid=cov-diff-row][data-metric=toggle] [data-testid=cov-diff-delta]");
    assert(/^\+/.test(delta), delta);
    // The new run has no assertions: assertion coverage is "not measured", not 0%.
    assert(/not measured/.test(await page.innerText("[data-testid=cov-diff-row][data-metric=assertion]")), "assertion row");
    await shot(page, "wf-05-coverage-compare");
    return `${delta}`;
  });

  await run("previous waveforms: the picker and Run history reopen an older run's stored waveform", async () => {
    await openWaves(page);
    const now = await page.$$eval("[data-testid=wx-row]", (els) => els.map((e) => e.getAttribute("data-path")));
    assert(now.some((p) => p.startsWith("long_tb.")), now.join());
    const opts = await page.$$eval("[data-testid=ws-wave-pick] option", (els) => els.map((e) => e.value));
    assert(opts.length === 2, opts.join());
    const first = (await waitRuns(id, 1))[0];
    await page.selectOption("[data-testid=ws-wave-pick]", `run:${first.id}`);
    await page.waitForFunction(() => Array.from(document.querySelectorAll("[data-testid=wx-row]")).some((e) => e.getAttribute("data-path").startsWith("short_tb.")), null, { timeout: 20000 });
    // And from Run history after a reload (nothing kept in the page).
    await save(page);
    await openDesign(page, id);
    await page.click("[data-testid=output-tab-history]");
    await page.click("[data-testid=ws-history-row][data-testbench='tb/long_tb.sv'] >> nth=0");
    await page.click("[data-testid=ws-history-wave]");
    await page.waitForFunction(() => Array.from(document.querySelectorAll("[data-testid=wx-row]")).some((e) => e.getAttribute("data-path").startsWith("long_tb.")), null, { timeout: 20000 });
    return `${opts.length} stored waveforms`;
  });

  await run("large waveform: 400 signals and ~400k changes open without freezing; only drawn rows are loaded, lists are virtualized", async () => {
    await newFile(
      page,
      "tb/big_tb.sv",
      "`timescale 1ns/1ps\nmodule big_tb;\n    logic clk = 0;\n    always #1 clk = ~clk;\n    genvar i;\n    for (i = 0; i < 400; i++) begin : g\n        logic [7:0] r = 0;\n        always @(posedge clk) r <= r + 8'(i + 1);\n    end\n    initial begin\n        $dumpfile(\"wave.vcd\"); $dumpvars(0, big_tb);\n        repeat (1000) @(posedge clk);\n        $display(\"PASS: ran\");\n        $finish;\n    end\nendmodule\n",
    );
    await page.fill("[data-testid=ws-timeout]", "60");
    const s = await tbRun(page, "tb/big_tb.sv");
    runCount++;
    assert(s.outcome === "completed", JSON.stringify(s));
    await openWaves(page);
    // The page keeps answering while the waveform is open: time a burst of animation frames.
    const frameMs = await page.evaluate(
      () =>
        new Promise((res) => {
          const t0 = performance.now();
          let n = 0;
          const tick = () => (++n === 30 ? res((performance.now() - t0) / 30) : requestAnimationFrame(tick));
          requestAnimationFrame(tick);
        }),
    );
    const nSig = Number(await page.getAttribute("[data-testid=wx-root]", "data-signals"));
    await page.click("[data-testid=wx-tree-node][data-kind=scope][data-path='big_tb'] button >> nth=0").catch(() => {});
    await page.click("[data-testid=wx-tree-node][data-kind=scope][data-path='big_tb'] [data-testid=wx-add-scope]");
    await page.waitForFunction(() => Number(document.querySelector("[data-testid=wx-shown-count]")?.textContent?.split(" ")[0]) > 300);
    const domRows = await page.locator("[data-testid=wx-row]").count();
    const loaded = Number(await page.getAttribute("[data-testid=wx-root]", "data-loaded"));
    const treeDom = await page.locator("[data-testid=wx-tree-node]").count();
    assert(nSig >= 401 && domRows < 40 && treeDom < 60, JSON.stringify({ nSig, domRows, treeDom }));
    // Scroll the rows: later rows get drawn and loaded on demand.
    await page.locator("[data-testid=wx-rows-scroll]").evaluate((el) => (el.scrollTop = el.scrollHeight));
    // The shown list stops at 512 rows (each generate block also lists its genvar): its last rows get drawn.
    await page.waitForFunction(() => Array.from(document.querySelectorAll("[data-testid=wx-row]")).some((e) => /g\[25[0-9]\]/.test(e.getAttribute("data-path"))), null, { timeout: 10000 });
    assert(/512 of 512 rows shown \(full\)/.test(await page.innerText("[data-testid=wx-shown-count]")), await page.innerText("[data-testid=wx-shown-count]"));
    await page.waitForFunction(() => !/loading/.test(document.querySelector("[data-testid=wx-value]")?.textContent ?? ""), null, { timeout: 10000 }).catch(() => {});
    assert(frameMs < 100, `frames took ${frameMs.toFixed(0)} ms`);
    await page.fill("[data-testid=ws-timeout]", "15");
    await shot(page, "wf-06-large");
    const r = await lastRun(id, runCount);
    return `${nSig} signals, ${r.wave_bytes.toLocaleString()} B VCD, ${loaded} tracks in the page at first, ${domRows} row elements, ${frameMs.toFixed(1)} ms/frame`;
  });

  await run("a run stopped by Stop has no waveform and no toggle coverage, and says so (nothing made up)", async () => {
    await openFile(page, "tb/long_tb.sv").catch(async (e) => {
      await page.screenshot({ path: "/tmp/wf-stop-fail.png" });
      throw new Error(`${e.message.split("\n")[0]} | files: ${(await page.$$eval("[data-testid=explorer-file]", (els) => els.map((x) => x.getAttribute("data-path")))).join(",")}`);
    });
    const before = await editorText(page);
    await setText(page, before.replace("$finish;", "forever @(negedge clk);"));
    await page.fill("[data-testid=ws-timeout]", "60");
    await page.click("[data-testid=tb-row][data-path='tb/long_tb.sv'] [data-testid=tb-run]");
    await page.waitForFunction(() => /Running the simulation/.test(document.querySelector("[data-testid=ws-status]")?.textContent ?? ""), null, { timeout: 30000 });
    await page.click("[data-testid=ws-stop]");
    await idle(page, 10000);
    runCount++;
    await openWaves(page).catch(() => {});
    await page.waitForSelector("[data-testid=ws-no-wave]");
    await page.click("[data-testid=output-tab-coverage]");
    await page.waitForSelector("[data-testid=cov-note]");
    assert((await page.getAttribute("[data-testid=cov-category][data-category=code]", "data-measured")) === "false", "toggle coverage shown for a stopped run");
    const r = await lastRun(id, runCount);
    assert(r.status === "cancelled" && !r.wave_path, JSON.stringify({ s: r.status, w: r.wave_path }));
    const rows = await sql("select count(*)::int n from public.chip_lab_run_coverage where run_id = $1", [r.id]);
    assert(rows[0].n === 0, "coverage stored for a stopped run");
    await setText(page, before);
    await page.fill("[data-testid=ws-timeout]", "15");
    return "no waveform, no coverage";
  });

  await run("another user can't see this user's waveforms or coverage (RLS)", async () => {
    const other = await newContext();
    const p2 = await other.newPage();
    await signIn(p2, "omar.waves@example.test", "omar_waves");
    await other.close();
    const uid = (await sql("select id from auth.users where email = $1", ["omar.waves@example.test"]))[0].id;
    const c = await mock.pool.connect();
    let seen;
    try {
      await c.query("begin");
      await c.query("set local role authenticated");
      await c.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: uid, role: "authenticated" })]);
      seen = {
        coverage: (await c.query("select 1 from public.chip_lab_run_coverage where design_id = $1", [id])).rows.length,
        waves: (await c.query("select 1 from storage.objects where bucket_id = 'chip-lab-waves'")).rows.length,
      };
      await c.query("rollback");
    } finally {
      c.release();
    }
    const own = (await sql("select count(*)::int n from storage.objects where bucket_id = 'chip-lab-waves'"))[0].n;
    assert(own >= 3 && seen.coverage === 0 && seen.waves === 0, JSON.stringify({ own, ...seen }));
    return `owner has ${own} waveforms; the other user sees ${seen.waves} and ${seen.coverage} coverage rows`;
  });

  await run("no page errors", async () => {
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
