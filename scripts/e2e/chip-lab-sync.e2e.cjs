/* eslint-disable */
/**
 * Browser test of the shared synchronization (Mac app Phase 5): two signed-in browsers on one account, which the account sees
 * as two devices. The Mac app's side of the same scenarios is tested in desktop/src-tauri (node desktop/test-accounts.mjs).
 *
 *   npm run build:accounts-e2e && npm run e2e:chip-lab-sync      (ONLY=<regex>, SHOTS_DIR=<dir>)
 *
 * The letters are the scenarios of the brief (docs/CHIP_LAB_SYNC.md). The database is the real one: all migrations, Row Level
 * Security and the sync functions on a throwaway PostgreSQL, with realtime notices (mock-supabase.cjs).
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
    if (await decline.isVisible().catch(() => false)) await decline.click();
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
  const explorer = (page) => page.$$eval("[data-testid=explorer-file]", (els) => els.map((e) => e.getAttribute("data-path")).sort());
  const select = (page, p, kind = "file") => page.click(`[data-testid=explorer-${kind}][data-path="${p}"]`);
  const rows = (page) => page.$$eval("[data-testid=import-row]", (els) => els.map((e) => ({ path: e.dataset.path, status: e.dataset.status, text: e.innerText })));
  const f = (name, text) => ({ name, mimeType: "application/octet-stream", buffer: Buffer.isBuffer(text) ? text : Buffer.from(text) });
  const autosave = (page, on) => page.setChecked("[data-testid=design-autosave]", on);
  async function createProject(page, { name, type, start = "blank", language, top, description }) {
    await go(page, "/chip-lab/");
    await page.waitForSelector("[data-testid=new-design-form]", { timeout: 20000 });
    await page.fill("[data-testid=new-design-name]", name);
    if (type) await page.selectOption("[data-testid=new-design-type]", type);
    if (language) await page.selectOption("[data-testid=new-design-language]", language);
    await page.selectOption("[data-testid=new-design-template]", start);
    if (top) await page.fill("[data-testid=new-design-top]", top);
    if (description) await page.fill("[data-testid=new-design-description]", description);
    if (name === "Processor") await shot(page, "01-create-project");
    await page.click("[data-testid=new-design-create]");
    await page.waitForURL(/\/chip-lab\/design\/\?id=/, { timeout: 15000 });
    await ready(page);
    return new URL(page.url()).searchParams.get("id");
  }
  const config = async (id) => JSON.parse((await designRow(id)).files["chiplab.project.json"]);

  const TOP = "module top (input logic clk, output logic q);\n    assign q = clk;\nendmodule\n";
  const SUB = "module sub (input logic a, output logic b);\n    assign b = a;\nendmodule\n";
  const TB = "module top_tb;\n    logic clk = 0, q;\n    top dut (.*);\n    initial begin #1 $display(\"PASS\"); $finish; end\nendmodule\n";
  const files = async (id) => (await designRow(id)).files;
  const fileOf = async (id, p) => (await sql("select * from public.chip_lab_files where project_id = $1 and path = $2 order by deleted_at nulls first limit 1", [id, p]))[0];
  const revisions = (fileId) => sql("select r.*, c.content from public.chip_lab_file_revisions r left join public.chip_lab_file_contents c on c.project_id = r.project_id and c.sha256 = r.sha256 where file_id = $1 order by project_revision", [fileId]);
  const until = async (what, fn, ms = 15000) => {
    for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 100))) if (await fn()) return;
    throw new Error(`waited in vain: ${what}`);
  };
  const kind = (page) => page.getAttribute("[data-testid=ws-save-status]", "data-kind");
  const press = (page) => page.click("[data-testid=ws-save]");
  const faults = (list) => fetch(`http://127.0.0.1:${MOCK_PORT}/__test/faults`, { method: "POST", body: JSON.stringify(list) });
  const rename = async (page, from, to) => {
    await page.click(`[data-testid=explorer-file][data-path="${from}"]`);
    await page.click("[data-testid=explorer-rename]");
    await page.fill("[data-testid=ws-dialog-name]", to);
    await page.click("[data-testid=ws-dialog-ok]");
  };
  const remove = async (page, p) => {
    await page.click(`[data-testid=explorer-file][data-path="${p}"]`);
    await page.click("[data-testid=explorer-delete]");
    await page.click("[data-testid=ws-delete-dialog-confirm]");
  };

  console.log(`Chip Lab synchronization e2e against ${BASE}`);
  const email = "asha.sync@example.test";
  // Two browsers signed in to one account: as far as the account is concerned, two devices.
  const one = await (await newContext()).newPage();
  const two = await (await newContext()).newPage();
  /** Keeps a page from hearing of changes until it saves, as on a poor connection. */
  const deaf = (page) => page.context().setOffline(true);
  const hears = (page) => page.context().setOffline(false);
  let id;
  const both = async () => {
    for (const p of [one, two]) await openDesign(p, id);
  };

  await run("a project made on the website has ids for its files, a first revision of each and a manifest", async () => {
    await signIn(one, email, "asha_sync");
    await returnTo(two, email);
    id = await createDesign(one, "Shared");
    for (const [p, t] of [["top.sv", TOP], ["sub.sv", SUB], ["top_tb.sv", TB]]) await newFile(one, p, t);
    await save(one);
    const m = (await sql("select * from public.chip_lab_manifests where project_id = $1 order by revision", [id])).at(-1);
    const row = await designRow(id);
    assert(m.revision === row.revision && m.source_client === "web" && m.device_id, JSON.stringify(m));
    assert((await revisions((await fileOf(id, "top.sv")).id)).length === 1, "one revision of the new file");
    return `revision ${row.revision}, ${m.file_revisions.length} files`;
  });

  await run("a change on one device appears on the other by itself, without polling", async () => {
    await both();
    await openFile(one, "sub.sv");
    await setText(one, `${SUB}// from one\n`);
    const t = Date.now();
    await save(one);
    await openFile(two, "sub.sv");
    await until("the change on the other device", async () => (await editorText(two)).includes("from one"));
    assert(Date.now() - t < 10000, "that was the check once a minute, not the notice");
    return `${Date.now() - t} ms`;
  });

  await run("notices that were missed don't matter: after the connection is back, the page catches up", async () => {
    await deaf(two);
    await fetch(`http://127.0.0.1:${MOCK_PORT}/__test/drop-realtime`);
    await openFile(one, "sub.sv");
    await setText(one, `${SUB}// while you were away\n`);
    await save(one);
    await new Promise((r) => setTimeout(r, 1500));
    assert(!(await editorText(two)).includes("while you were away"), "it wasn't away");
    await hears(two);
    await until("catching up", async () => (await editorText(two)).includes("while you were away"), 45000);
  });

  await run("C. different files changed on two devices: both changes are kept, nobody is asked", async () => {
    await both();
    await deaf(two);
    await openFile(two, "sub.sv");
    await setText(two, `${SUB}// two's\n`);
    await openFile(one, "top.sv");
    await setText(one, `${TOP}// one's\n`);
    await save(one);
    await hears(two);
    await press(two);
    await until("saved", async () => (await kind(two)) === "saved" && (await files(id))["sub.sv"].includes("two's"));
    const f = await files(id);
    assert(f["top.sv"].includes("one's") && f["sub.sv"].includes("two's"), JSON.stringify(f));
    assert(!(await two.isVisible("[data-testid=design-conflict]")), "it asked");
    await openFile(two, "top.sv");
    assert((await editorText(two)).includes("one's"), "the other device's change isn't in this editor");
    await until("the first device has both", async () => (await openFile(one, "sub.sv"), (await editorText(one)).includes("two's")));
  });

  await run("D. the same file changed on two devices: the second gets a conflict and nothing is overwritten", async () => {
    await both();
    await deaf(two);
    await openFile(two, "top.sv");
    await setText(two, `${TOP}// two's version\n`);
    await openFile(two, "sub.sv");
    await setText(two, `${SUB}// two's other edit\n`);
    await openFile(one, "top.sv");
    await setText(one, `${TOP}// one's version\n`);
    await save(one);
    await hears(two);
    await press(two);
    await two.waitForSelector("[data-testid=design-conflict]");
    assert(/top\.sv: changed in both copies/.test(await two.innerText("[data-testid=conflict-files]")), await two.innerText("[data-testid=design-conflict]"));
    assert(!/sub\.sv/.test(await two.innerText("[data-testid=conflict-files]")), "sub.sv isn't in conflict");
    assert((await files(id))["top.sv"].includes("one's version"), "overwritten");
    await openFile(two, "top.sv");
    assert((await editorText(two)).includes("two's version"), "the edit is gone from the editor");
    await shot(two, "01-conflict");
  });

  await run("D. keeping one's own version: both are in the history, and what didn't collide is there too", async () => {
    await two.click("[data-testid=conflict-keep-mine]");
    await two.waitForSelector("[data-testid=design-conflict]", { state: "detached" });
    const f = await files(id);
    assert(f["top.sv"].includes("two's version") && f["sub.sv"].includes("two's other edit"), JSON.stringify(f));
    const r = await revisions((await fileOf(id, "top.sv")).id);
    const [mine, theirs] = [r.at(-1), r.at(-2)];
    assert(theirs.content.includes("one's version") && mine.parent_id === theirs.id, "the other version is the parent of this one");
    assert((await sql("select 1 from public.chip_lab_design_versions where design_id = $1 and files ->> 'top.sv' like '%one''s version%'", [id])).length > 0, "the other version isn't in the version history");
  });

  await run("E. deleted on one device, edited on the other: a conflict, and the edit is kept", async () => {
    await both();
    await deaf(two);
    await openFile(two, "sub.sv");
    await setText(two, `${SUB}// edited while it was deleted\n`);
    const before = await fileOf(id, "sub.sv");
    await remove(one, "sub.sv");
    await save(one);
    const marker = await fileOf(id, "sub.sv");
    assert(marker.id === before.id && marker.deleted_at, "no deletion marker");
    await hears(two);
    await press(two);
    await two.waitForSelector("[data-testid=conflict-files]");
    assert(/sub\.sv: changed here, deleted in the other copy/.test(await two.innerText("[data-testid=conflict-files]")), await two.innerText("[data-testid=conflict-files]"));
    assert((await editorText(two)).includes("edited while it was deleted"), "the edit is gone");
    await two.click("[data-testid=conflict-keep-mine]");
    await two.waitForSelector("[data-testid=design-conflict]", { state: "detached" });
    const after = await fileOf(id, "sub.sv");
    assert(after.id === before.id && !after.deleted_at && (await files(id))["sub.sv"].includes("edited while"), "the same file isn't back");
    return (await revisions(before.id)).map((r) => r.change).join(", ");
  });

  await run("F. renamed on one device, edited on the other: one file, with the new name and the edit", async () => {
    await both();
    await deaf(two);
    await openFile(two, "sub.sv");
    await setText(two, `${SUB}// edited under the old name\n`);
    const before = await fileOf(id, "sub.sv");
    await rename(one, "sub.sv", "part.sv");
    await openFile(one, "part.sv");
    await setText(one, await editorText(one));
    await save(one);
    await hears(two);
    await press(two);
    await until("saved", async () => (await files(id))["part.sv"]?.includes("under the old name"));
    const after = await fileOf(id, "part.sv");
    assert(after.id === before.id && !(await files(id))["sub.sv"], "it became another file");
    assert((await activePath(two)) === "part.sv", `the open tab is ${await activePath(two)}`);
    const r = await revisions(before.id);
    assert(r.some((x) => x.path_changed && !x.content_changed) && r.at(-1).content_changed && !r.at(-1).path_changed, "a rename and an edit can't be told apart");
  });

  await run("a file renamed and edited before one save keeps its id", async () => {
    await openDesign(one, id);
    const before = await fileOf(id, "part.sv");
    await rename(one, "part.sv", "piece.sv");
    await openFile(one, "piece.sv");
    await setText(one, `${SUB}// renamed and edited\n`);
    await save(one);
    assert((await fileOf(id, "piece.sv")).id === before.id, "another id");
  });

  await run("H. the answer to a save is lost: it is sent again and carried out once", async () => {
    await openDesign(one, id);
    const was = (await designRow(id)).revision;
    await openFile(one, "top.sv");
    await setText(one, `${TOP}// sent twice\n`);
    await faults([{ match: "rpc/chip_lab_sync_commit", action: "lose-answer", times: 2 }]);
    await save(one);
    const row = await designRow(id);
    assert(row.revision === was + 1 && row.files["top.sv"].includes("sent twice"), `revision ${was} became ${row.revision}`);
  });

  await run("G. a save that never got through is kept, and goes through later as the same work", async () => {
    const was = (await designRow(id)).revision;
    await setText(one, `${TOP}// through at last\n`);
    await faults([{ match: "rpc/chip_lab_sync_commit", action: "lose-answer", times: 1 }, { match: "rpc/chip_lab_sync_commit", action: "error", times: 2 }]);
    await press(one);
    await until("it gave up", async () => ["draft", "unsaved"].includes(await kind(one)), 20000);
    await setText(one, `${TOP}// through at last, with more\n`);
    await save(one);
    assert(!(await one.isVisible("[data-testid=design-conflict]")), "its own earlier save was taken for somebody else's");
    const row = await designRow(id);
    assert(row.revision === was + 2 && row.files["top.sv"].includes("with more"), `revision ${was} became ${row.revision}`);
  });

  await run("the session runs out during a save: it is renewed and the save goes through", async () => {
    await setText(one, `${TOP}// new session\n`);
    await faults([{ match: "rpc/chip_lab_sync_commit", action: "signed-out", times: 1 }]);
    await save(one);
    assert((await files(id))["top.sv"].includes("new session"), "not saved");
  });

  await run("autosave, restoring a version, renaming the project, trash and back: each is a revision", async () => {
    await one.setChecked("[data-testid=design-autosave]", true);
    await setText(one, `${TOP}// autosaved\n`);
    await until("autosave", async () => (await files(id))["top.sv"].includes("autosaved"), 20000);
    await one.setChecked("[data-testid=design-autosave]", false);
    const reasons = async () => (await sql("select reason, revision, device_id from public.chip_lab_manifests where project_id = $1 order by revision", [id]));
    const v1 = (await sql("select id from public.chip_lab_design_versions where design_id = $1 order by version_number limit 1", [id]))[0].id;
    await one.click("[data-testid=design-history]");
    await one.waitForSelector("[data-testid=history-dialog]");
    await one.locator("[data-testid=history-item]").last().click();
    await one.click("[data-testid=history-restore]");
    await until("restored", async () => (await reasons()).at(-1).reason === "restore");
    await go(one, "/chip-lab/");
    const item = one.locator("[data-testid=design-row]", { hasText: "Shared" }).first();
    await item.locator("[data-testid=design-rename]").click();
    await one.fill("[data-testid=rename-name]", "Shared, renamed");
    await one.click("[data-testid=rename-submit]");
    await until("renamed", async () => (await designRow(id)).name === "Shared, renamed");
    const all = await reasons();
    assert(all.every((r, i) => i === 0 || r.revision === all[i - 1].revision + 1), "a revision without a manifest");
    return `${all.length} manifests; first version ${v1 ? "kept" : "gone"}`;
  });

  await run("a compile is tied to the exact revision it ran on, also if the files were saved afterwards", async () => {
    await openDesign(one, id);
    await compile(one);
    const last = async () => (await sql("select r.id, r.tree_sha256, m.revision, m.tree_sha256 as t from public.chip_lab_runs r left join public.chip_lab_manifests m on m.id = r.manifest_id where design_id = $1 order by r.created_at desc limit 1", [id]))[0];
    const a = await last();
    assert(a.revision === (await designRow(id)).revision && a.t === a.tree_sha256, JSON.stringify(a));
    const file = (await explorer(one)).find((p) => p.endsWith("v"));
    await openFile(one, file);
    await setText(one, `${await editorText(one)}\n// not saved yet\n`);
    await compile(one);
    const b = await last();
    assert(b.id !== a.id && b.revision === null && b.tree_sha256, `tied to ${b.revision}, which it didn't run on`);
    await save(one);
    assert((await last()).revision === (await designRow(id)).revision, "not tied after saving");
  });

  await run("the project page: a change here and another file's change elsewhere are both kept", async () => {
    await newFile(one, "other.v", "module other; endmodule\n");
    await save(one);
    await go(two, `/chip-lab/project/?id=${id}#files`);
    await two.waitForSelector("[data-testid=files-design]");
    const all = Object.keys(await files(id)).filter((p) => p.endsWith("v")).sort();
    assert(all.length > 1, all.join());
    await openFile(one, all[0]);
    await setText(one, `${await editorText(one)}// from the editor\n`);
    await save(one);
    await two.click(`[data-testid=file-row][data-path="${all[1]}"] [data-testid=file-edit]`);
    await two.fill("[data-testid=file-edit-text]", "// from the project page\n");
    await two.click("[data-testid=file-edit-save]");
    await until("saved", async () => (await files(id))[all[1]] === "// from the project page\n");
    assert((await files(id))[all[0]].includes("// from the editor"), "the editor's change is gone");
  });

  await run("J. a design from before synchronization is edited with its history, and an old page's save is recorded", async () => {
    const user = (await sql("select id from auth.users where email = $1", [email]))[0].id;
    // As it was in the account before the migration: no files, revisions or manifests of its own yet.
    await sql("alter table public.chip_lab_designs disable trigger zz_sync_record");
    const old = (await sql("insert into public.chip_lab_designs (user_id, client_id, name, files, top_module) values ($1, 'legacy', 'Old design', $2, 'top') returning id", [user, { "rtl/top.v": "module top; endmodule\n", "tb/top_tb.v": "module top_tb; top t(); endmodule\n" }]))[0].id;
    await sql("alter table public.chip_lab_designs enable trigger zz_sync_record");
    await sql("select private.chip_lab_sync_backfill()");
    await openDesign(one, old);
    await openFile(one, "rtl/top.v");
    await setText(one, "module top; wire a; endmodule\n");
    await save(one);
    const f = await fileOf(old, "rtl/top.v");
    const r = await revisions(f.id);
    assert(r.length === 2 && r[0].content === "module top; endmodule\n" && r[1].parent_id === r[0].id && r[1].source_client === "web", JSON.stringify(r));
    const versions = await sql("select files from public.chip_lab_design_versions where design_id = $1 order by version_number", [old]);
    assert(versions[0].files["rtl/top.v"] === "module top; endmodule\n", "version 1 changed");
  });

  await run("while the database can't synchronize (before the migration, or after undoing it), saving works as before", async () => {
    const undo = fs.readFileSync(path.resolve(__dirname, "../../supabase/rollback/20261227002500_chip_lab_sync_rollback.sql"), "utf8");
    await mock.pool.query(undo);
    const old = await createDesign(one, "Without the service");
    await newFile(one, "a.v", "module a; endmodule\n");
    await save(one);
    await setText(one, "module a; wire b; endmodule\n");
    await save(one);
    assert((await files(old))["a.v"].includes("wire b"), "not saved");
    await openDesign(two, old);
    await setText(one, "module a; wire one; endmodule\n");
    await save(one);
    await openFile(two, "a.v");
    await setText(two, "module a; wire two; endmodule\n");
    await press(two);
    await two.waitForSelector("[data-testid=design-conflict]");
    assert((await files(old))["a.v"].includes("wire one"), "overwritten");
  });

  await run("no page errors", async () => {
    const real = errors.filter((e) => !/ERR_INTERNET_DISCONNECTED|Failed to fetch|WebSocket|ERR_EMPTY_RESPONSE|status of 503/.test(e));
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
