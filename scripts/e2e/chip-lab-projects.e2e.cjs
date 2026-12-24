/* eslint-disable */
/**
 * Browser acceptance test for Chip Lab Phase 7: design storage and sharing.
 *
 *   npm run build:accounts-e2e && npm run e2e:chip-lab-projects      (ONLY=<regex>, SHOTS_DIR=<dir>)
 *
 * Same set-up as the other Chip Lab tests (static site + mock-supabase.cjs running the real migrations and RLS on
 * a throwaway PostgreSQL). Covers the brief's acceptance tests: save and reopen, autosave, duplicate and rename,
 * restore an earlier version, conflicts between two tabs, export, share a read-only link, open it logged out,
 * confirm the viewer can't edit the original (in the page and straight against the API), revoke it, another user
 * can't open the private design, and phone + laptop layouts. Uses the real simulator for the simulation summary.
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



/** Reads a ZIP made by Chip Lab (stored entries) into { name: text }. */
function readZip(buf) {
  const out = {};
  let p = 0;
  while (p + 30 <= buf.length && buf.readUInt32LE(p) === 0x04034b50) {
    const size = buf.readUInt32LE(p + 18);
    const n = buf.readUInt16LE(p + 26);
    const x = buf.readUInt16LE(p + 28);
    const name = buf.slice(p + 30, p + 30 + n).toString("utf8");
    const start = p + 30 + n + x;
    out[name] = buf.slice(start, start + size).toString("utf8");
    p = start + size;
  }
  return out;
}

(async () => {
  if (!fs.existsSync(path.join(OUT, "chip-lab/shared/index.html"))) {
    console.error("out/chip-lab/shared/ is missing: build with accounts and Chip Lab on first (npm run build:accounts-e2e).");
    process.exit(2);
  }
  const mock = await startMockSupabase(MOCK_PORT);
  const server = await serve();
  const BASE = `http://127.0.0.1:${server.address().port}`;
  const REST = `http://127.0.0.1:${MOCK_PORT}/rest/v1`;
  const browser = await chromium.launch();
  const errors = [];
  const watch = (p) => {
    if (process.env.DEBUG_E2E) {
      p.on("console", (m) => console.log(`    [console ${m.type()}] ${m.text().slice(0, 300)}`));
      p.on("requestfailed", (r) => console.log(`    [failed] ${r.url()} ${r.failure()?.errorText}`));
      p.on("response", (r) => r.status() >= 400 && console.log(`    [${r.status()}] ${r.url()}`));
      p.on("worker", (w) => w.on("console", (m) => console.log(`    [worker ${m.type()}] ${m.text().slice(0, 300)}`)));
    }
    p.on("pageerror", (e) => errors.push(`${p.url()}: ${e.message}`));
    p.on("console", (m) => m.type() === "error" && !/Failed to load resource|status of 40[0-9]/.test(m.text()) && errors.push(`${p.url()}: ${m.text()}`));
  };
  const newContext = async (opts = {}) => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 }, acceptDownloads: true, ...opts });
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
    await page.waitForSelector("[data-testid=new-design-form]", { timeout: 20000 });
  }
  async function createFromForm(page, { name, template = "", description = "" }, tap = false) {
    await go(page, "/chip-lab/");
    await page.waitForSelector("[data-testid=new-design-form]", { timeout: 20000 });
    await page.fill("[data-testid=new-design-name]", name);
    if (template) await page.selectOption("[data-testid=new-design-template]", template);
    if (description) await page.fill("[data-testid=new-design-description]", description);
    await (tap ? page.tap("[data-testid=new-design-create]") : page.click("[data-testid=new-design-create]"));
    await page.waitForURL(/\/chip-lab\/design\/\?id=/, { timeout: 15000 });
    await page.waitForSelector("[data-testid=verilog-editor][data-ready=true]", { timeout: 20000 });
    return new URL(page.url()).searchParams.get("id");
  }
  const openDesign = async (page, id) => {
    await go(page, `/chip-lab/design/?id=${id}`);
    await page.waitForSelector("[data-testid=verilog-editor][data-ready=true]", { timeout: 20000 });
  };
  const docText = (page) => page.evaluate(() => document.querySelector("[data-testid=editor-host] .cm-content").cmView?.view?.state.doc.toString() ?? document.querySelector("[data-testid=editor-host] .cm-content").innerText);
  const appendLine = async (page, line) => {
    await page.click("[data-testid=editor-host] .cm-content");
    await page.keyboard.press(`${mod}+End`);
    await page.keyboard.type(`\n${line}`);
  };
  const waitStatus = (page, kind, timeout = 15000) => page.waitForSelector(`[data-testid=editor-status][data-status=${kind}]`, { timeout });
  const designRow = async (id) => (await sql("select * from public.chip_lab_designs where id = $1", [id]))[0];
  const versions = (id) => sql("select version_number, reason, label, files from public.chip_lab_design_versions where design_id = $1 order by version_number", [id]);
  const shot = async (page, name) => {
    if (!SHOTS) return;
    fs.mkdirSync(SHOTS, { recursive: true });
    await page.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage: false });
  };

  console.log(`Chip Lab projects + sharing e2e against ${BASE}`);
  const asha = "asha.projects@example.test";
  const ravi = "ravi.projects@example.test";
  const ctx = await newContext();
  const page = await ctx.newPage();
  let designId;
  let shareLink;

  // ------------------------------------------------------------------ save, reopen, history
  await run("create a design from a template, with a description", async () => {
    await signIn(page, asha, "asha_projects");
    designId = await createFromForm(page, { name: "AND gate lab", template: "and_gate", description: "Week 1 exercise" });
    const row = await designRow(designId);
    assert(row.template_id === "and_gate" && row.description === "Week 1 exercise" && row.version_number === 1, JSON.stringify({ t: row.template_id, d: row.description, v: row.version_number }));
    assert(Object.keys(row.files).sort().join() === "and_gate.v,and_gate_tb.v", Object.keys(row.files).join());
    assert((await versions(designId)).length === 1, "no version 1");
    assert((await docText(page)).includes("module and_gate"), "template not in the editor");
    await page.waitForSelector("[data-testid=design-meta] >> text=version 1");
    return "template and_gate, version 1";
  });

  await run("Chip Lab home: Saved designs is the first section, above the workspace and all 10 templates; a row opens its design", async () => {
    await go(page, "/chip-lab/");
    await page.waitForSelector("[data-testid=design-row]", { timeout: 20000 });
    // Document order of the section headings: Saved designs, then the workspace (tools), then the templates.
    const order = await page.evaluate(() => ["designs-title", "tools-title", "templates-title"].map((id) => {
      const el = document.getElementById(id);
      return el ? [...document.querySelectorAll("h1, h2")].indexOf(el) : -1;
    }));
    assert(order.every((i) => i >= 0) && order[0] < order[1] && order[1] < order[2], `heading order ${order}`);
    const box = await page.locator("#designs-title").boundingBox();
    const tools = await page.locator("#tools-title").boundingBox();
    assert(box && tools && box.y < tools.y, "Saved designs is not drawn above the workspace");
    assert((await page.locator("[data-testid=template-list] > li").count()) === 10, "not 10 templates");
    await shot(page, "home-01-saved-first");
    await page.click(`[data-testid=design-row][data-design-id="${designId}"] [data-testid=design-open]`);
    await page.waitForURL(new RegExp(`/chip-lab/design/\\?id=${designId}`), { timeout: 15000 });
    await page.waitForSelector("[data-testid=verilog-editor][data-ready=true]", { timeout: 20000 });
    assert((await docText(page)).includes("module and_gate"), "the wrong design opened");
    return `headings at ${order.join(", ")}`;
  });

  await run("save, then reopen: the code comes back and version 2 is in the history", async () => {
    await appendLine(page, "// saved by Save");
    await page.click("[data-testid=editor-save]");
    await page.waitForSelector("[data-testid=design-status] >> text=This is version 2");
    await waitStatus(page, "saved");
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForSelector("[data-testid=verilog-editor][data-ready=true]", { timeout: 20000 });
    assert((await docText(page)).includes("// saved by Save"), "not reopened");
    assert((await page.locator("[data-testid=editor-notice]").count()) === 0, "a stale draft was restored");
    const v = await versions(designId);
    assert(v.length === 2 && v[1].reason === "save", JSON.stringify(v.map((x) => x.reason)));
  });

  await run("autosave writes to the account a few seconds after typing stops (no extra version)", async () => {
    await appendLine(page, "// autosaved");
    await waitStatus(page, "saving", 10000).catch(() => {});
    await waitStatus(page, "saved", 15000);
    const row = await designRow(designId);
    assert(row.files["and_gate.v"].includes("// autosaved"), "not autosaved");
    assert(row.version_number === 2, `version ${row.version_number}`);
    const status = await page.locator("[data-testid=editor-status]").innerText();
    assert(/Autosaved/.test(status), status);
    return status;
  });

  await run("a simulation result is kept with the design when saved", async () => {
    await page.click("[data-testid=simulate-button]");
    await page.waitForSelector("[data-testid=simulate-status][data-phase=idle][data-outcome]:not([data-outcome=''])", { timeout: 90000 });
    const verdict = await page.locator("[data-testid=test-result]").getAttribute("data-verdict");
    if (verdict !== "PASS") throw new Error(`verdict ${verdict}: ${(await page.locator("[data-testid=simulate-panel]").innerText()).slice(0, 600)}`);
    await page.waitForSelector("[data-testid=design-sim-pending]");
    await page.click("[data-testid=editor-save]");
    await page.waitForSelector("[data-testid=design-status] >> text=This is version 3");
    const row = await designRow(designId);
    assert(row.simulation_summary && row.simulation_summary.verdict === "PASS" && row.simulation_summary.passed === 4, JSON.stringify(row.simulation_summary));
    assert(/^[0-9a-f]{64}$/.test(row.simulation_summary.files_sha256), "no fingerprint");
    assert(!JSON.stringify(row.simulation_summary).includes("module"), "summary holds source code");
    await page.waitForSelector("[data-testid=design-meta] >> text=last saved simulation: PASS");
    return `${row.simulation_summary.verdict}, ${row.simulation_summary.passed} checks, ${row.simulation_summary.sim_time}`;
  });

  await run("changing the code after a simulation clears the stale result on the next save", async () => {
    await appendLine(page, "// changed after simulating");
    await waitStatus(page, "saved", 15000);
    const row = await designRow(designId);
    assert(row.simulation_summary === null, "stale summary kept");
    // Simulate again so the share test has a result to include.
    await page.click("[data-testid=simulate-button]");
    await page.waitForSelector("[data-testid=simulate-status][data-phase=idle][data-outcome]:not([data-outcome=''])", { timeout: 90000 });
    await page.click("[data-testid=editor-save]");
    await page.waitForSelector("[data-testid=design-meta] >> text=last saved simulation: PASS");
  });

  await run("conflict: another tab saved first, autosave stops, Keep my version keeps both copies", async () => {
    const other = await ctx.newPage();
    await openDesign(other, designId);
    await appendLine(other, "// from the other tab");
    await other.click("[data-testid=editor-save]");
    await other.waitForSelector("[data-testid=design-status] >> text=Saved to your account.");
    await appendLine(page, "// from this tab");
    await page.waitForSelector("[data-testid=design-conflict]", { timeout: 15000 });
    await waitStatus(page, "conflict");
    let row = await designRow(designId);
    assert(row.files["and_gate.v"].includes("from the other tab") && !row.files["and_gate.v"].includes("from this tab"), "conflict overwrote the other tab");
    await shot(page, "projects-02-conflict");
    await page.click("[data-testid=conflict-keep-mine]");
    await page.waitForSelector("[data-testid=design-status] >> text=Kept your version");
    await waitStatus(page, "saved");
    row = await designRow(designId);
    assert(row.files["and_gate.v"].includes("from this tab") && !row.files["and_gate.v"].includes("from the other tab"), "mine not kept");
    const v = await versions(designId);
    const backup = v.find((x) => x.reason === "before-overwrite");
    assert(backup && backup.files["and_gate.v"].includes("from the other tab"), "other tab's copy not in history");
    await other.close();
    return `history: ${v.map((x) => `${x.version_number}:${x.reason}`).join(" ")}`;
  });

  await run("conflict: Load the other version replaces the editor (Undo brings mine back)", async () => {
    const other = await ctx.newPage();
    await openDesign(other, designId);
    await appendLine(other, "// newer elsewhere");
    await other.click("[data-testid=editor-save]");
    await other.waitForSelector("[data-testid=design-status] >> text=Saved to your account.");
    await other.close();
    await appendLine(page, "// my stale edit");
    await page.waitForSelector("[data-testid=design-conflict]", { timeout: 15000 });
    await page.click("[data-testid=conflict-load-theirs]");
    await waitStatus(page, "saved");
    const text = await docText(page);
    assert(text.includes("// newer elsewhere") && !text.includes("// my stale edit"), "other version not loaded");
    await page.click("[data-testid=editor-undo]");
    assert((await docText(page)).includes("// my stale edit"), "undo didn't bring my edit back");
    await page.click("[data-testid=editor-redo]");
    await waitStatus(page, "saved");
  });

  await run("old draft: reopened after another device saved, it is a conflict and can't replace the newer copy", async () => {
    const stored = async () => (await designRow(designId)).files["and_gate.v"];
    const reopen = async () => {
      await page.reload({ waitUntil: "domcontentloaded" });
      await page.waitForSelector("[data-testid=verilog-editor][data-ready=true]", { timeout: 20000 });
    };
    await page.uncheck("[data-testid=design-autosave]");
    await appendLine(page, "// old draft");
    await waitStatus(page, "draft");
    await sql(`update public.chip_lab_designs set files = jsonb_set(files, '{and_gate.v}', to_jsonb((files->>'and_gate.v') || E'\\n// newer, from another device\\n')), client_updated_at = now() where id = $1`, [designId]);
    assert((await stored()).includes("from another device"), "test set-up: the other device's save didn't land");
    await reopen();
    await page.waitForSelector("[data-testid=design-conflict]", { timeout: 10000 });
    await waitStatus(page, "conflict");
    assert((await docText(page)).includes("// old draft"), "draft lost");
    await page.check("[data-testid=design-autosave]");
    await appendLine(page, "// one more edit");
    await page.waitForTimeout(6000); // longer than the autosave delay
    assert((await stored()).includes("from another device") && !(await stored()).includes("// old draft"), "autosave replaced the newer copy");
    await reopen();
    await page.waitForSelector("[data-testid=design-conflict]", { timeout: 10000 });
    await page.click("[data-testid=editor-save]");
    await page.waitForTimeout(1500);
    assert(!(await stored()).includes("// old draft"), "Save replaced the newer copy without asking");
    await page.click("[data-testid=conflict-load-theirs]");
    await waitStatus(page, "saved");
    assert((await docText(page)).includes("from another device"), "newer copy not loaded");
    await page.click("[data-testid=editor-undo]");
    assert((await docText(page)).includes("// one more edit"), "undo didn't bring the draft back");
    await page.click("[data-testid=editor-redo]");
    await waitStatus(page, "saved");
  });

  await run("rename from the design page", async () => {
    await page.click("[data-testid=design-rename]");
    await page.fill("[data-testid=rename-name]", "Two-input AND");
    await page.fill("[data-testid=rename-description]", "Week 1: AND gate with a self-checking testbench");
    await page.click("[data-testid=rename-submit]");
    await page.waitForSelector("[data-testid=design-title] >> text=Two-input AND");
    const row = await designRow(designId);
    assert(row.name === "Two-input AND" && row.description.startsWith("Week 1: AND"), row.name);
    // The editor carries on without a false conflict.
    await appendLine(page, "// after rename");
    await waitStatus(page, "saved", 15000);
    assert((await page.locator("[data-testid=design-conflict]").count()) === 0, "rename caused a conflict");
  });

  await run("restore an earlier version from the history", async () => {
    await page.click("[data-testid=design-history]");
    await page.waitForSelector("[data-testid=history-item]");
    await page.click("[data-testid=history-item][data-version='2']");
    await page.waitForSelector("[data-testid=history-preview] [data-testid=readonly-code] >> text=saved by Save");
    await shot(page, "projects-03-history");
    const before = (await designRow(designId)).version_number;
    await page.click("[data-testid=history-restore]");
    await page.waitForSelector("[data-testid=design-status] >> text=Restored version 2");
    const text = await docText(page);
    assert(text.includes("// saved by Save") && !text.includes("// autosaved") && !text.includes("// after rename"), "editor not restored");
    const row = await designRow(designId);
    const v = await versions(designId);
    // The unsaved/autosaved copy is kept first ("before-restore"), then the restore is its own version.
    assert(row.version_number > before && row.version_number === v[v.length - 1].version_number, `version ${row.version_number} vs history ${v[v.length - 1].version_number}`);
    // (innerText of CodeMirror's lines doubles blank lines, so compare without blank lines.)
    const squash = (t) => t.replace(/\n+/g, "\n").trim();
    assert(squash(row.files["and_gate.v"]) === squash(text), `editor and account differ:\n${row.files["and_gate.v"]}\n---\n${text}`);
    assert(v[v.length - 1].reason === "restore", v[v.length - 1].reason);
    assert(v.some((x) => x.files["and_gate.v"]?.includes("// after rename")), "the copy before the restore was lost");
    // Version 2 had no simulation result: run one again so the share test can include it.
    await page.click("[data-testid=simulate-button]");
    await page.waitForSelector("[data-testid=simulate-status][data-phase=idle][data-outcome]:not([data-outcome=''])", { timeout: 90000 });
    await page.click("[data-testid=editor-save]");
    await page.waitForSelector("[data-testid=design-meta] >> text=last saved simulation: PASS");
    return `now version ${row.version_number}`;
  });

  await run("export the design and testbench as .v files and a ZIP", async () => {
    await page.click("[data-testid=design-export]");
    let [dl] = await Promise.all([page.waitForEvent("download"), page.click("[data-testid=export-design]")]);
    assert(dl.suggestedFilename() === "and_gate.v", dl.suggestedFilename());
    assert(fs.readFileSync(await dl.path(), "utf8").includes("module and_gate"), "design file");
    await page.click("[data-testid=design-export]");
    [dl] = await Promise.all([page.waitForEvent("download"), page.click("[data-testid=export-testbench]")]);
    assert(dl.suggestedFilename() === "and_gate_tb.v", dl.suggestedFilename());
    await page.click("[data-testid=design-export]");
    [dl] = await Promise.all([page.waitForEvent("download"), page.click("[data-testid=export-zip]")]);
    const zip = readZip(fs.readFileSync(await dl.path()));
    assert(Object.keys(zip).sort().join() === "README.txt,and_gate.v,and_gate_tb.v", Object.keys(zip).join());
    assert(zip["and_gate_tb.v"].includes("module"), "testbench in zip");
    return `${dl.suggestedFilename()}: ${Object.keys(zip).join(", ")}`;
  });

  await run("Save As makes a separate design with the editor's code; the original is unchanged", async () => {
    await appendLine(page, "// only in the save-as copy");
    await page.click("[data-testid=design-save-as]");
    await page.fill("[data-testid=save-as-name]", "AND gate (experiment)");
    await page.click("[data-testid=save-as-submit]");
    await page.waitForURL((u) => u.searchParams.get("id") && u.searchParams.get("id") !== designId, { timeout: 15000 });
    await page.waitForSelector("[data-testid=verilog-editor][data-ready=true]", { timeout: 20000 });
    const newId = new URL(page.url()).searchParams.get("id");
    const copy = await designRow(newId);
    assert(copy.name === "AND gate (experiment)" && copy.files["and_gate.v"].includes("only in the save-as copy"), "copy content");
    const orig = await designRow(designId);
    assert(!orig.files["and_gate.v"].includes("only in the save-as copy"), "original changed");
    await openDesign(page, designId);
    assert((await page.locator("[data-testid=editor-notice] >> text=Restored your unsaved draft").count()) === 0, "original reopened with the moved edits as a draft");
    return newId;
  });

  await run("duplicate and rename from the design list", async () => {
    await go(page, "/chip-lab/");
    await page.waitForSelector("[data-testid=designs-list]");
    const row = page.locator(`[data-testid=design-row][data-design-id="${designId}"]`);
    await row.locator("[data-testid=design-duplicate]").click();
    await page.waitForSelector("[data-testid=designs-message] >> text=Made \"Copy of Two-input AND\"");
    const [dup] = await sql("select id, version_number, files from public.chip_lab_designs where name = 'Copy of Two-input AND'");
    assert(dup && dup.version_number === 1, "duplicate missing");
    const dupRow = page.locator(`[data-testid=design-row][data-design-id="${dup.id}"]`);
    await dupRow.locator("[data-testid=design-rename]").click();
    await page.fill("[data-testid=rename-name]", "AND gate for Ravi");
    await page.click("[data-testid=rename-submit]");
    await page.waitForSelector("[data-testid=design-row-name] >> text=AND gate for Ravi");
    assert((await designRow(dup.id)).name === "AND gate for Ravi", "not renamed");
    // The duplicate is independent.
    await openDesign(page, dup.id);
    await appendLine(page, "// only in the duplicate");
    await page.click("[data-testid=editor-save]");
    await page.waitForSelector("[data-testid=design-status] >> text=Saved to your account.");
    assert(!(await designRow(designId)).files["and_gate.v"].includes("only in the duplicate"), "original changed");
    await go(page, "/chip-lab/");
    await page.waitForSelector("[data-testid=designs-list]");
    await shot(page, "projects-01-list");
  });

  await run("Open… lists the designs and opens another one", async () => {
    await openDesign(page, designId);
    await page.click("[data-testid=design-open-dialog]");
    await page.waitForSelector("[data-testid=open-dialog] [data-testid=design-row]");
    const n = await page.locator("[data-testid=open-dialog] [data-testid=design-row]").count();
    assert(n === 3, `${n} designs listed`);
    await page.locator("[data-testid=open-dialog] [data-testid=design-row]", { hasText: "AND gate for Ravi" }).locator("[data-testid=design-open]").click();
    await page.waitForSelector("[data-testid=design-title] >> text=AND gate for Ravi", { timeout: 20000 });
    await openDesign(page, designId);
  });

  // ------------------------------------------------------------------ sharing
  await run("make a share link: the dialog says anyone with the link can view it", async () => {
    await page.click("[data-testid=design-share]");
    await page.waitForSelector("[data-testid=share-visibility]");
    const warn = await page.locator("[data-testid=share-visibility]").innerText();
    assert(/Anyone who has this link can view/.test(warn) && /not private/.test(warn), warn);
    const dialogText = await page.locator("[data-testid=share-dialog]").innerText();
    assert(!/\bconfidential\b/i.test(dialogText) && !/\bprivate link\b/i.test(dialogText), "share dialog calls the link private");
    assert(await page.locator("[data-testid=share-create]").isDisabled(), "link can be made without acknowledging");
    await page.check("[data-testid=share-include-description]");
    await page.check("[data-testid=share-include-simulation]");
    await page.fill("[data-testid=share-author]", "Asha K.");
    await page.selectOption("[data-testid=share-expiry]", "7");
    await page.check("[data-testid=share-understood]");
    await shot(page, "projects-04-share-dialog");
    await page.click("[data-testid=share-create]");
    await page.waitForSelector("[data-testid=share-made]");
    shareLink = await page.inputValue("[data-testid=share-url]");
    const u = new URL(shareLink);
    assert(u.pathname === "/chip-lab/shared/" && u.search === "" && /^#t=[A-Za-z0-9_-]{43}$/.test(u.hash), shareLink);
    const [s] = await sql("select encode(token_hash, 'hex') h, expires_at, content::text c from public.chip_lab_shares where design_id = $1", [designId]);
    assert(!s.c.includes(u.hash.slice(3)), "token stored in plain text");
    assert(s.expires_at && new Date(s.expires_at) - Date.now() > 6.9 * 864e5, "expiry not set");
    await page.waitForSelector("[data-testid=share-row][data-state=live]");
    await shot(page, "projects-05-share-made");
    await page.keyboard.press("Escape");
    return `${u.pathname}#t=…${u.hash.slice(-4)} (token in the fragment, not the query string)`;
  });

  const loggedOut = await newContext();
  const visitor = await loggedOut.newPage();
  const rpcBodies = [];
  visitor.on("response", async (r) => {
    if (r.url().includes("/rest/v1/")) rpcBodies.push(await r.text().catch(() => ""));
  });

  await run("open the link in a logged-out browser: read-only, only the chosen parts", async () => {
    await visitor.goto(shareLink, { waitUntil: "domcontentloaded" });
    await visitor.waitForSelector("[data-testid=shared-design]", { timeout: 20000 });
    await visitor.waitForSelector("[data-testid=readonly-code] .cm-content");
    assert((await visitor.locator("[data-testid=shared-name]").innerText()) === "Two-input AND", "name");
    assert((await visitor.locator("[data-testid=shared-author]").innerText()) === "Asha K.", "author label");
    assert((await visitor.locator("[data-testid=shared-description]").innerText()).startsWith("Week 1: AND"), "description");
    assert((await visitor.locator("[data-testid=shared-simulation]").getAttribute("data-verdict")) === "PASS", "simulation");
    const tabs = await visitor.locator("[data-testid=shared-tab]").allInnerTexts();
    assert(tabs.length === 2, tabs.join("|"));
    const notice = await visitor.locator("[data-testid=shared-notice]").innerText();
    assert(/Anyone with this link can view/.test(notice) && /read-only/.test(notice), notice);
    const html = await visitor.content();
    assert(!html.includes(asha) && !html.includes("asha_projects"), "owner email or username on the page");
    const ownerId = (await sql("select id from auth.users where email = $1", [asha]))[0].id;
    assert(!rpcBodies.some((b) => b.includes(asha) || b.includes(ownerId)), "owner email or id in a response");
    assert(await visitor.locator("meta[name=robots][content*=noindex]").count(), "no noindex");
    assert(await visitor.locator("meta[name=referrer][content=no-referrer]").count(), "no referrer policy");
    await shot(visitor, "projects-06-shared-laptop");
  });

  await run("the shared viewer cannot edit: no typing, no save, and the database refuses visitors", async () => {
    const ce = await visitor.locator("[data-testid=readonly-code] .cm-content").getAttribute("contenteditable");
    assert(ce === "false", `contenteditable=${ce}`);
    const before = await visitor.locator("[data-testid=readonly-code] .cm-content").innerText();
    await visitor.click("[data-testid=readonly-code] .cm-content");
    await visitor.keyboard.type("HACKED");
    await visitor.keyboard.press("Delete");
    assert((await visitor.locator("[data-testid=readonly-code] .cm-content").innerText()) === before, "text changed");
    assert((await visitor.locator("[data-testid=editor-save], [data-testid=design-actions]").count()) === 0, "edit controls on the shared page");
    // Straight to the API as a visitor, with the token: every write is refused.
    const token = new URL(shareLink).hash.slice(3);
    const attempts = await visitor.evaluate(
      async ({ REST, designId, token }) => {
        const h = { apikey: "e2e-anon-key", "content-type": "application/json" };
        const call = async (method, url, body) => (await fetch(url, { method, headers: h, body: body ? JSON.stringify(body) : undefined })).status;
        return {
          patch: await call("PATCH", `${REST}/chip_lab_designs?id=eq.${designId}`, { name: "Hacked" }),
          save: await call("POST", `${REST}/rpc/chip_lab_save_design`, { p_design_id: designId, p_expected_revision: 1, p_mode: "overwrite", p_files: { "x.v": "hacked" } }),
          read: await call("GET", `${REST}/chip_lab_designs?id=eq.${designId}`),
          copy: await call("POST", `${REST}/rpc/chip_lab_copy_shared_design`, { p_token: token }),
          share: await call("POST", `${REST}/rpc/get_chip_lab_share`, { p_token: token }),
        };
      },
      { REST, designId, token },
    );
    assert(attempts.patch >= 400 && attempts.save >= 400 && attempts.read >= 400 && attempts.copy >= 400, JSON.stringify(attempts));
    assert(attempts.share === 200, "reading the share itself should work");
    const row = await designRow(designId);
    assert(row.name === "Two-input AND" && !JSON.stringify(row.files).includes("hacked"), "original changed");
    return JSON.stringify(attempts);
  });

  await run("the shared page offers downloads (.v and ZIP)", async () => {
    const [dl] = await Promise.all([visitor.waitForEvent("download"), visitor.click("[data-testid=shared-download-zip]")]);
    const zip = readZip(fs.readFileSync(await dl.path()));
    assert(zip["and_gate.v"] && zip["and_gate_tb.v"], Object.keys(zip).join());
    return Object.keys(zip).join(", ");
  });

  const rctx = await newContext();
  const rpage = await rctx.newPage();
  await run("another student cannot open the owner's private design", async () => {
    await signIn(rpage, ravi, "ravi_projects");
    await go(rpage, `/chip-lab/design/?id=${designId}`);
    await rpage.waitForSelector("[data-testid=design-not-found]", { timeout: 20000 });
    const n = await rpage.locator("[data-testid=design-row]").count();
    assert(n === 0, "owner's designs listed");
  });

  await run("a signed-in viewer can keep their own copy; the original is untouched", async () => {
    await rpage.goto(shareLink, { waitUntil: "domcontentloaded" });
    await rpage.waitForSelector("[data-testid=shared-keep-copy]", { timeout: 20000 });
    await rpage.click("[data-testid=shared-keep-copy]");
    await rpage.waitForURL(/\/chip-lab\/design\/\?id=/, { timeout: 15000 });
    await rpage.waitForSelector("[data-testid=verilog-editor][data-ready=true]", { timeout: 20000 });
    const copyId = new URL(rpage.url()).searchParams.get("id");
    const copy = await designRow(copyId);
    const raviId = (await sql("select id from auth.users where email = $1", [ravi]))[0].id;
    assert(copy.user_id === raviId && copy.origin === "shared-copy", "copy owner");
    await appendLine(rpage, "// Ravi's change");
    await rpage.click("[data-testid=editor-save]");
    await rpage.waitForSelector("[data-testid=design-status] >> text=Saved to your account.");
    const orig = await designRow(designId);
    assert(!JSON.stringify(orig.files).includes("Ravi's change") && orig.user_id !== raviId, "original changed");
  });

  await run("revoke the link: it stops working at once", async () => {
    await page.click("[data-testid=design-share]");
    await page.waitForSelector("[data-testid=share-row][data-state=live]");
    await page.click("[data-testid=share-revoke]");
    await page.waitForSelector("[data-testid=share-row][data-state=revoked]");
    await page.keyboard.press("Escape");
    await visitor.reload({ waitUntil: "domcontentloaded" });
    await visitor.waitForSelector("[data-testid=shared-not-found]", { timeout: 20000 });
    await shot(visitor, "projects-07-revoked");
    await rpage.goto(shareLink, { waitUntil: "domcontentloaded" });
    await rpage.waitForSelector("[data-testid=shared-not-found]", { timeout: 20000 });
  });

  await run("a mistyped or made-up link shows the same 'doesn't work' page", async () => {
    await visitor.goto(`${BASE}/chip-lab/shared/#t=${"A".repeat(43)}`, { waitUntil: "domcontentloaded" });
    await visitor.waitForSelector("[data-testid=shared-not-found]", { timeout: 20000 });
    await visitor.goto(`${BASE}/chip-lab/shared/`, { waitUntil: "domcontentloaded" });
    await visitor.waitForSelector("[data-testid=shared-not-found]", { timeout: 20000 });
  });

  await run("the shared page is not in the sitemap and robots meta is noindex", async () => {
    const sm = fs.readFileSync(path.join(OUT, "sitemap.xml"), "utf8");
    // The public overview is the only Chip Lab page search engines are sent to.
    const listed = [...sm.matchAll(/<loc>[^<]*(\/chip-lab[^<]*)<\/loc>/g)].map((m) => m[1]);
    assert(listed.join() === "/chip-lab/", `Chip Lab pages in the sitemap: ${listed}`);
    const html = fs.readFileSync(path.join(OUT, "chip-lab/shared/index.html"), "utf8");
    assert(/<meta name="robots" content="noindex/.test(html), "noindex missing in the static HTML");
  });

  // ------------------------------------------------------------------ delete
  // Since the project workspace (migration 22), deleting moves a design to the trash; it is gone from the list but its
  // history stays until "Delete forever" (tested in the project workspace e2e and db test 016).
  await run("delete a design from its page: it moves to the trash and leaves the list, history kept until delete forever", async () => {
    const [dup] = await sql("select id from public.chip_lab_designs where name = 'AND gate for Ravi'");
    const before = (await versions(dup.id)).length;
    await openDesign(page, dup.id);
    await page.click("[data-testid=design-delete]");
    await page.click("[data-testid=delete-dialog-confirm]");
    await page.waitForURL((u) => u.pathname === "/chip-lab/", { timeout: 15000 });
    const [row] = await sql("select deleted_at from public.chip_lab_designs where id = $1", [dup.id]);
    assert(row && row.deleted_at, "not in the trash");
    assert((await versions(dup.id)).length === before, "history changed");
    await page.waitForSelector("[data-testid=design-row]", { timeout: 15000 });
    assert(!(await page.locator(`[data-testid=design-row][data-design-id="${dup.id}"]`).count()), "still listed with the saved designs");
  });

  await ctx.close();
  await loggedOut.close();
  await rctx.close();

  // ------------------------------------------------------------------ phones
  const phones = [["Android (Pixel 7, emulated)", "Pixel 7"], ["iPhone 14 (Chromium emulation)", "iPhone 14"]];
  for (const [label, device] of phones) {
    await run(`${label}: create, save, history, share, and open the link logged out`, async () => {
      const slug = device.replace(/\s+/g, "").toLowerCase();
      const pctx = await newContext({ ...devices[device] });
      const p = await pctx.newPage();
      await signIn(p, `${slug}.projects@example.test`, `${slug}_projects`, true);
      const id = await createFromForm(p, { name: "Half adder", template: "half_adder" }, true);
      await p.tap("[data-testid=editor-host] .cm-content");
      await p.keyboard.press(`${mod}+End`);
      await p.keyboard.type("\n// phone edit");
      await p.evaluate(() => document.activeElement && document.activeElement.blur());
      await p.tap("[data-testid=editor-save]");
      await p.waitForSelector("[data-testid=design-status] >> text=This is version 2", { timeout: 15000 });
      // The action bar scrolls sideways instead of overflowing the page.
      const overflow = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      assert(overflow <= 1, `page overflows by ${overflow}px`);
      await shot(p, `projects-08-${slug}-design`);
      await p.locator("[data-testid=design-history]").scrollIntoViewIfNeeded();
      await p.tap("[data-testid=design-history]");
      await p.waitForSelector("[data-testid=history-item]");
      await p.tap("[data-testid=history-item][data-version='1']");
      await p.waitForSelector("[data-testid=history-preview] [data-testid=readonly-code]");
      await shot(p, `projects-09-${slug}-history`);
      await p.tap("[data-testid=history-dialog] button[aria-label=Close]");
      await p.locator("[data-testid=design-share]").scrollIntoViewIfNeeded();
      await p.tap("[data-testid=design-share]");
      await p.tap("[data-testid=share-understood]");
      await p.tap("[data-testid=share-create]");
      await p.waitForSelector("[data-testid=share-made]");
      const link = await p.inputValue("[data-testid=share-url]");
      await shot(p, `projects-10-${slug}-share`);
      const vctx = await newContext({ ...devices[device] });
      const v = await vctx.newPage();
      await v.goto(link, { waitUntil: "domcontentloaded" });
      await v.waitForSelector("[data-testid=readonly-code] .cm-content", { timeout: 20000 });
      assert((await v.locator("[data-testid=shared-name]").innerText()) === "Half adder", "name");
      const ce = await v.locator("[data-testid=readonly-code] .cm-content").getAttribute("contenteditable");
      assert(ce === "false", "editable on phone");
      const vOverflow = await v.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      assert(vOverflow <= 1, `shared page overflows by ${vOverflow}px`);
      await shot(v, `projects-11-${slug}-shared`);
      await vctx.close();
      await pctx.close();
      assert((await designRow(id)).version_number === 2, "phone save");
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
  if (process.env.RESULTS_JSON) fs.writeFileSync(process.env.RESULTS_JSON, JSON.stringify(results, null, 2));
  process.exit(failed.length ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
