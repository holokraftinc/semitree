/* eslint-disable */
/**
 * Browser acceptance test for Phase 8 (personal chip library and notes).
 *
 *   npm run build:accounts-e2e && npm run e2e:library
 *
 * Same set-up as the accounts test: the site is built against
 * mock-supabase.cjs (the real migrations on a throwaway PostgreSQL, RLS on
 * every request, a fake Auth API).
 *
 * Acceptance: save a chip, close the browser, come back, restore the exact
 * state and carry on with notes.
 */
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const { chromium, devices } = require("playwright");
const { startMockSupabase } = require("./mock-supabase.cjs");

const OUT = path.resolve(__dirname, "../../out");
const MOCK_PORT = 54398;
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".glb": "model/gltf-binary", ".svg": "image/svg+xml", ".txt": "text/plain", ".png": "image/png", ".ico": "image/x-icon", ".woff2": "font/woff2", ".webp": "image/webp" };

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
const samePath = (a, b) => a.replace(/\/$/, "") === b.replace(/\/$/, "");
const close = (a, b, eps = 0.05) => Math.abs(a - b) <= eps;
const PASSWORD = "chips4ever";

(async () => {
  if (!fs.existsSync(path.join(OUT, "dashboard/library/index.html"))) {
    console.error("out/dashboard/library/ is missing: build with accounts on first (npm run build:accounts-e2e).");
    process.exit(2);
  }
  const mock = await startMockSupabase(MOCK_PORT);
  const server = await serve();
  const BASE = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch({ args: ["--use-gl=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
  const errors = [];
  const watch = (p) => {
    p.on("pageerror", (e) => errors.push(`${p.url()}: ${e.message}`));
    p.on("console", (m) => m.type() === "error" && !/Failed to load resource|status of 40[0-9]|ERR_INTERNET_DISCONNECTED|Failed to fetch/.test(m.text()) && errors.push(`${p.url()}: ${m.text()}`));
  };
  const newContext = async (opts = {}) => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 }, ...opts });
    await ctx.grantPermissions(["clipboard-read", "clipboard-write"], { origin: BASE });
    ctx.on("page", (p) => watch(p));
    return ctx;
  };
  const sql = async (q, v) => (await mock.pool.query(q, v)).rows;
  const lastEmail = (to, kind) => [...mock.emails].reverse().find((e) => e.to === to && e.kind === kind);
  const go = (page, p) => page.goto(BASE + p, { waitUntil: "domcontentloaded" });
  const loaded = (page) => page.waitForFunction(() => window.__semitreeEngine?.store.getState().model.status === "loaded" && !window.__semitreeEngine.runtime.getState().transitioning, null, { timeout: 60000 });
  const engineState = (page) =>
    page.evaluate(() => {
      const e = window.__semitreeEngine;
      const s = e.api.exportState();
      return { model: s.model.id, level: s.model.levelId, selected: s.selection.selectedId, explosion: s.animation.explosion, mode: s.visualization.mode, cutaway: s.visualization.cutaway, camera: s.camera.position, target: s.camera.target, layers: s.layers.byId };
    });
  const noteSaved = (page, scope = page) => scope.waitForSelector("[data-testid=note-status][data-status=saved]", { timeout: 15000 });
  const noHScroll = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);

  console.log(`Library and notes e2e against ${BASE} (mock Supabase ${mock.url})`);

  // ------------------------------------------------------------------ a learner signs up
  const email = "meera@example.test";
  let ctx = await newContext();
  let page = await ctx.newPage();
  await step("sign up and finish onboarding", async () => {
    await go(page, "/account/sign-up/");
    await page.fill("input[name=email]", email);
    await page.fill("input[name=new-password]", PASSWORD);
    await page.fill("input[name=confirm-password]", PASSWORD);
    await page.click("[data-testid=sign-up-agree]");
    await page.click("[data-testid=sign-up-submit]");
    await page.waitForSelector("[data-testid=check-email]");
    await page.goto(lastEmail(email, "confirm").link);
    await page.waitForURL(/\/account\/onboarding\//, { timeout: 20000 });
    await page.fill("[data-testid=username]", "meera_chips");
    await page.waitForSelector("text=Available.");
    for (let i = 0; i < 5; i++) await page.click("[data-testid=onboarding-next]");
    await page.waitForURL((u) => samePath(u.pathname, "/dashboard/"), { timeout: 20000 });
  });

  // ------------------------------------------------------------------ save a chip
  let saved;
  await step("explorer: Save asks for a title, a private description and a picture, then saves the full view", async () => {
    await go(page, "/lab/chip/?level=transistor&model=finfet");
    await loaded(page);
    await page.evaluate(() => {
      const e = window.__semitreeEngine;
      e.api.select("gate");
      const st = e.store.getState();
      st.setExplosion(0.6);
      st.setMode("xray");
      st.setCutaway({ enabled: true, axis: "x", offset: 0.35 });
      st.setLayerVisible(Object.keys(st.layers.byId)[0], false);
    });
    await page.waitForTimeout(1200);
    saved = await engineState(page);
    await page.click("[data-testid=save-button]");
    await page.waitForSelector("[data-testid=save-dialog]");
    assert((await page.inputValue("[data-testid=save-title]")).includes("Transistor architecture"), "no suggested title");
    await page.fill("[data-testid=save-title]", "My FinFET gate study");
    await page.fill("[data-testid=save-description]", "Private: exam revision on gate control");
    await shot(page, "01-save-dialog");
    await page.click("[data-testid=save-submit]");
    await page.waitForSelector("text=Saved to your account", { timeout: 20000 });
    const rows = await sql("select id, title, description, model_id, model_version, exploration_level, selected_component_id, thumbnail_url, revision, snapshot from public.saved_explorations");
    assert(rows.length === 1, `rows ${rows.length}`);
    const r = rows[0];
    assert(r.model_id === "finfet" && r.exploration_level === saved.level && r.selected_component_id === "gate", JSON.stringify(r).slice(0, 300));
    assert(r.description.startsWith("Private"), "description not saved");
    assert(r.thumbnail_url && /^[0-9a-f-]{36}\/.+\.(webp|png)$/.test(r.thumbnail_url), `thumbnail ${r.thumbnail_url}`);
    const obj = await sql("select count(*)::int as n from storage.objects where bucket_id = 'exploration-thumbnails' and name = $1", [r.thumbnail_url]);
    assert(obj[0].n === 1, "thumbnail file missing");
    assert(r.snapshot.format === "semitree.exploration" && r.snapshot.animation.explosion === 0.6 && r.snapshot.visualization.mode === "xray" && r.snapshot.visualization.cutaway.enabled, "snapshot incomplete");
    assert(r.snapshot.app.journeyLevel === 5 && r.snapshot.app.architecture === "finfet", "explorer context missing");
    return `${r.model_id} v${r.model_version}, ${r.thumbnail_url.split(".").pop()} thumbnail`;
  });

  // ------------------------------------------------------------------ notes in the explorer
  await step("notes panel: a Markdown note on the selected part saves itself", async () => {
    await page.click("[data-testid=notes-button]");
    await page.waitForSelector("[data-testid=notes-panel]");
    await page.waitForSelector("text=No notes here yet.");
    await page.selectOption("[data-testid=notes-attach]", "part");
    await page.click("[data-testid=notes-new]");
    await page.fill("[data-testid=note-title]", "Gate control");
    await page.fill("[data-testid=note-content]", "The **gate** wraps the fin on *three sides*.\n\n- better control\n- less leakage");
    await page.waitForSelector("[data-testid=note-status][data-status=pending], [data-testid=note-status][data-status=saving], [data-testid=note-status][data-status=saved]");
    await noteSaved(page);
    const rows = await sql("select model_id, level_id, component_id, exploration_id, title, content from public.exploration_notes");
    assert(rows.length === 1, `notes ${rows.length}`);
    assert(rows[0].model_id === "finfet" && rows[0].component_id === "gate" && rows[0].level_id === saved.level, JSON.stringify(rows[0]));
    await page.click("[data-testid=note-preview-toggle]");
    await page.waitForSelector("[data-testid=note-preview] strong >> text=gate");
    await shot(page, "02-notes-panel");
    await page.click("[data-testid=note-done]");
    await page.waitForSelector("[data-testid=note-card] >> text=Gate control");
    return "finfet / gate";
  });
  await step("notes panel: a whole-chip note, pinned, and search", async () => {
    await page.selectOption("[data-testid=notes-attach]", "chip");
    await page.click("[data-testid=notes-new]");
    await page.fill("[data-testid=note-content]", "Fins are tall and thin; check the cutaway.");
    await noteSaved(page);
    await page.click("[data-testid=note-pin]");
    await page.waitForFunction(() => document.querySelector("[data-testid=note-status]")?.getAttribute("data-status") === "saved" && document.querySelector("[data-testid=note-pin]")?.getAttribute("aria-pressed") === "true");
    await page.waitForTimeout(300);
    await noteSaved(page);
    await page.click("[data-testid=note-done]");
    const pinned = await sql("select is_pinned, component_id from public.exploration_notes where content like 'Fins are%'");
    assert(pinned[0]?.is_pinned === true && pinned[0].component_id === null, JSON.stringify(pinned));
    // Pinned notes come first.
    assert((await page.locator("[data-testid=note-card]").first().innerText()).includes("Fins are tall"), "pinned note not first");
    await page.fill("[data-testid=notes-search]", "leakage");
    await page.waitForFunction(() => document.querySelectorAll("[data-testid=note-card]").length === 1);
    await page.fill("[data-testid=notes-search]", "");
    return `${await page.locator("[data-testid=note-card]").count()} notes`;
  });

  // ------------------------------------------------------------------ the acceptance flow
  await step("close the browser, come back: the library shows the saved view with its picture", async () => {
    const state = await ctx.storageState();
    await ctx.close();
    ctx = await newContext({ storageState: state });
    page = await ctx.newPage();
    await go(page, "/dashboard/library/");
    await page.waitForSelector("[data-testid=library-card]", { timeout: 20000 });
    const text = await page.innerText("[data-testid=library-card]");
    assert(text.includes("My FinFET gate study") && text.includes("FinFET") && text.includes("Level 5") && text.includes("exam revision"), text);
    await page.waitForFunction(() => {
      const img = document.querySelector("[data-testid=card-thumbnail]");
      return img && img.complete && img.naturalWidth > 0;
    }, null, { timeout: 15000 });
    await shot(page, "03-library");
    return await page.evaluate(() => `thumbnail ${document.querySelector("[data-testid=card-thumbnail]").naturalWidth}px wide`);
  });
  await step("Open restores the exact state: level, part, camera, layers, exploded view, x-ray and cutaway", async () => {
    await page.click("[data-testid=card-open]");
    await page.waitForURL(/\/labs\/inside-a-chip\/\?saved=/);
    await loaded(page);
    await page.waitForTimeout(1500);
    const s = await engineState(page);
    assert(s.model === "finfet" && s.level === saved.level && s.selected === "gate", JSON.stringify(s).slice(0, 200));
    assert(close(s.explosion, 0.6) && s.mode === "xray" && s.cutaway.enabled && close(s.cutaway.offset, 0.35), `view ${JSON.stringify({ e: s.explosion, m: s.mode, c: s.cutaway })}`);
    for (let i = 0; i < 3; i++) assert(close(s.camera[i], saved.camera[i], 0.02 * Math.max(1, Math.abs(saved.camera[i]))), `camera ${s.camera} vs ${saved.camera}`);
    assert(JSON.stringify(s.layers) === JSON.stringify(saved.layers), "layers differ");
    await page.waitForSelector("[data-testid=toast] >> text=Opened \"My FinFET gate study\"");
    return `camera ${s.camera.map((v) => v.toFixed(3)).join(", ")}`;
  });
  await step("and carry on with notes: edit the part note, autosaved", async () => {
    await page.click("[data-testid=notes-button]");
    await page.waitForSelector("[data-testid=note-card] >> text=Gate control");
    await page.locator("[data-testid=note-card]", { hasText: "Gate control" }).locator("[data-testid=note-edit]").click();
    await page.fill("[data-testid=note-content]", "The **gate** wraps the fin on *three sides*.\n\n- better control\n- less leakage\n- revisit after the GAA level");
    await noteSaved(page);
    const r = await sql("select content, revision from public.exploration_notes where title = 'Gate control'");
    assert(r[0].content.includes("revisit after the GAA level") && r[0].revision >= 2, JSON.stringify(r));
    await page.click("[data-testid=note-done]");
    return `revision ${r[0].revision}`;
  });

  // ------------------------------------------------------------------ updates and conflicts
  await step("Save changes updates the open exploration; an older tab can't overwrite it", async () => {
    const other = await ctx.newPage();
    await go(other, page.url().replace(BASE, ""));
    await loaded(other);
    await page.evaluate(() => window.__semitreeEngine.store.getState().setExplosion(0.2));
    await page.click("[data-testid=save-button]");
    await page.waitForSelector("[data-testid=save-mode-update]:checked");
    await page.click("[data-testid=save-submit]");
    await page.waitForSelector("text=Saved changes to", { timeout: 15000 });
    let r = await sql("select revision, (snapshot->'animation'->>'explosion')::float as x from public.saved_explorations");
    assert(r.length === 1 && r[0].revision === 2 && close(r[0].x, 0.2), JSON.stringify(r));
    // The other tab opened revision 1: its Save changes is refused, nothing is overwritten.
    await other.evaluate(() => window.__semitreeEngine.store.getState().setExplosion(0.9));
    await other.click("[data-testid=save-button]");
    await other.click("[data-testid=save-submit]");
    await other.waitForSelector("[data-testid=save-dialog] >> text=changed in another tab", { timeout: 15000 });
    r = await sql("select revision, (snapshot->'animation'->>'explosion')::float as x from public.saved_explorations");
    assert(r[0].revision === 2 && close(r[0].x, 0.2), `overwritten: ${JSON.stringify(r)}`);
    // It can still keep its view as a new exploration.
    await other.click("[data-testid=save-mode-new]");
    await other.fill("[data-testid=save-title]", "Exploded FinFET");
    await other.click("[data-testid=save-submit]");
    await other.waitForSelector("text=Saved to your account", { timeout: 15000 });
    await other.close();
    return `${(await sql("select count(*)::int as n from public.saved_explorations"))[0].n} saved views`;
  });
  await step("notes: two tabs editing one note get a conflict choice, never a silent overwrite", async () => {
    const a = await ctx.newPage();
    const b = await ctx.newPage();
    for (const p of [a, b]) {
      await go(p, "/dashboard/notes/");
      await p.locator("[data-testid=notes-card]", { hasText: "Gate control" }).locator("[data-testid=notes-card-edit]").click();
      await p.waitForSelector("[data-testid=note-content]");
    }
    await a.fill("[data-testid=note-content]", "Edited in tab A");
    await noteSaved(a);
    await b.fill("[data-testid=note-content]", "Edited in tab B");
    await b.waitForSelector("[data-testid=note-conflict]", { timeout: 15000 });
    assert((await b.innerText("[data-testid=note-status]")).includes("changed in another tab"), "no conflict message");
    let r = await sql("select content from public.exploration_notes where title = 'Gate control'");
    assert(r[0].content === "Edited in tab A", `overwritten: ${r[0].content}`);
    await shot(b, "04-note-conflict");
    await b.click("[data-testid=note-keep-mine]");
    await noteSaved(b);
    r = await sql("select content from public.exploration_notes where title = 'Gate control'");
    assert(r[0].content === "Edited in tab B", r[0].content);
    // Tab A can take the other version.
    await a.fill("[data-testid=note-content]", "Edited in tab A again");
    await a.waitForSelector("[data-testid=note-conflict]", { timeout: 15000 });
    await a.click("[data-testid=note-keep-theirs]");
    assert((await a.inputValue("[data-testid=note-content]")) === "Edited in tab B", "didn't take the other version");
    await a.close();
    await b.close();
    return "kept B, then A took B's copy";
  });
  await step("notes: offline typing is kept and saved when the connection is back", async () => {
    const p = await ctx.newPage();
    await go(p, "/dashboard/notes/");
    await p.locator("[data-testid=notes-card]", { hasText: "Gate control" }).locator("[data-testid=notes-card-edit]").click();
    await ctx.setOffline(true);
    await p.fill("[data-testid=note-content]", "Written offline on the train");
    await p.waitForSelector("[data-testid=note-status][data-status=offline]", { timeout: 15000 });
    const kept = await p.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith("semitree:note-draft")).length);
    assert(kept === 1, `draft kept ${kept}`);
    await ctx.setOffline(false);
    await p.evaluate(() => window.dispatchEvent(new Event("online")));
    await noteSaved(p);
    const r = await sql("select content from public.exploration_notes where title = 'Gate control'");
    assert(r[0].content === "Written offline on the train", r[0].content);
    await p.close();
    return "saved after reconnecting";
  });

  // ------------------------------------------------------------------ library actions
  await step("library: duplicate, rename, search, filter, sort and delete", async () => {
    await go(page, "/dashboard/library/");
    await page.waitForFunction(() => document.querySelectorAll("[data-testid=library-card]").length === 2, null, { timeout: 15000 });
    const card = page.locator("[data-testid=library-card]", { hasText: "My FinFET gate study" });
    await card.locator("[data-testid=card-duplicate]").click();
    await page.waitForFunction(() => document.querySelectorAll("[data-testid=library-card]").length === 3);
    const copy = page.locator("[data-testid=library-card]", { hasText: "(copy)" });
    await copy.locator("[data-testid=card-edit]").click();
    await copy.locator("[data-testid=card-edit-title]").fill("Gate study, second look");
    await copy.locator("[data-testid=card-edit-description]").fill("Copy for the GAA comparison");
    await copy.locator("[data-testid=card-edit-save]").click();
    await page.waitForSelector("[data-testid=card-title] >> text=Gate study, second look");
    const thumbs = await sql("select thumbnail_url from public.saved_explorations where thumbnail_url is not null");
    assert(new Set(thumbs.map((t) => t.thumbnail_url)).size === thumbs.length, "the copy shares a thumbnail file");
    await page.fill("[data-testid=library-search] input, input#library-search", "second look");
    await page.waitForFunction(() => document.querySelectorAll("[data-testid=library-card]").length === 1);
    await page.fill("input#library-search", "");
    await page.selectOption("[data-testid=library-sort]", "title");
    const titles = await page.locator("[data-testid=card-title]").allInnerTexts();
    assert(JSON.stringify(titles) === JSON.stringify([...titles].sort((x, y) => x.localeCompare(y, "en", { sensitivity: "base" }))), `not sorted: ${titles}`);
    await page.selectOption("[data-testid=library-level]", "1");
    await page.waitForSelector("[data-testid=library-empty]");
    await page.selectOption("[data-testid=library-level]", "");
    await page.selectOption("[data-testid=library-chip]", "finfet");
    await page.waitForFunction(() => document.querySelectorAll("[data-testid=library-card]").length === 3);
    await shot(page, "05-library-actions");
    const gone = page.locator("[data-testid=library-card]", { hasText: "Gate study, second look" });
    const thumb = (await sql("select thumbnail_url from public.saved_explorations where title = 'Gate study, second look'"))[0].thumbnail_url;
    await gone.locator("[data-testid=card-delete]").click();
    await gone.locator("[data-testid=card-delete-confirm]").click();
    await page.waitForFunction(() => document.querySelectorAll("[data-testid=library-card]").length === 2);
    const left = await sql("select count(*)::int as n from storage.objects where name = $1", [thumb]);
    assert(left[0].n === 0, "thumbnail file left behind");
    return `${titles.length} sorted, copy deleted with its picture`;
  });

  let shareUrl;
  await step("share: a link with its own public description; notes and the private description stay private", async () => {
    const card = page.locator("[data-testid=library-card]", { hasText: "My FinFET gate study" });
    await card.locator("[data-testid=card-share]").click();
    await card.locator("[data-testid=card-share-description]").fill("How a FinFET gate grips the channel");
    await card.locator("[data-testid=card-share-create]").click();
    await card.locator("text=Link copied").waitFor();
    shareUrl = await page.evaluate(() => navigator.clipboard.readText());
    assert(/\/labs\/inside-a-chip\/\?share=[A-Za-z0-9_-]{16}$/.test(shareUrl), shareUrl);
    const g = await (await newContext()).newPage();
    await g.goto(shareUrl);
    await loaded(g);
    await g.waitForSelector("[data-testid=toast] >> text=Shared exploration");
    const s = await engineState(g);
    assert(s.selected === "gate" && s.mode === "xray", "shared view differs");
    const slug = new URL(shareUrl).searchParams.get("share");
    const shared = await sql("set local role anon; select description, snapshot::text as snap from public.get_shared_exploration($1)", [slug]).catch(async () => {
      const c = await mock.pool.connect();
      try {
        await c.query("begin; set local role anon");
        return (await c.query("select description, snapshot::text as snap from public.get_shared_exploration($1)", [slug])).rows;
      } finally {
        await c.query("rollback");
        c.release();
      }
    });
    assert(shared[0].description === "How a FinFET gate grips the channel", `description ${shared[0].description}`);
    assert(!shared[0].snap.includes("Private") && !shared[0].snap.includes("Gate control"), "private text in the share");
    assert(!(await g.innerText("body")).includes("exam revision"), "private description shown to a guest");
    await g.click("[data-testid=notes-button]");
    await g.waitForSelector("[data-testid=notes-sign-in]");
    await g.context().close();
    return "guest sees the view, not the notes";
  });

  // ------------------------------------------------------------------ notes page
  await step("notes page: all, by chip, by component, by lesson, pinned and recent", async () => {
    const uid = (await sql("select id from auth.users where email = $1", [email]))[0].id;
    await sql("insert into public.exploration_notes (user_id, learning_module_id, content) values ($1, 'learn:finfet', 'Lesson note: compare with planar')", [uid]);
    // An older note (the update trigger would reset updated_at, so it is inserted with its dates).
    await sql("insert into public.exploration_notes (user_id, model_id, level_id, component_id, content, created_at, updated_at) values ($1, 'processor-package', 'package', 'interposer', 'The interposer links the dies', now() - interval '30 days', now() - interval '30 days')", [uid]);
    await go(page, "/dashboard/notes/");
    await page.waitForSelector("[data-testid=notes-card]");
    const count = () => page.locator("[data-testid=notes-card]").count();
    const all = await count();
    assert(all === 4, `all ${all}`);
    await page.click("[data-testid=notes-view-pinned]");
    assert((await count()) === 1, "pinned");
    await page.click("[data-testid=notes-view-component]");
    const groups = (await page.locator("[data-testid=notes-group] h2").allTextContents()).map((g) => g.trim());
    assert(groups.length === 2 && groups.some((g) => g.includes("FinFET")) && groups.some((g) => g.includes("Silicon interposer") || g.includes("Interposer")), `component groups ${groups}`);
    await page.click("[data-testid=notes-view-chip]");
    assert((await page.locator("[data-testid=notes-group]").count()) === 2, "chip groups");
    await page.click("[data-testid=notes-view-module]");
    assert((await count()) === 1 && (await page.innerText("[data-testid=notes-group] h2")).toLowerCase().includes("finfet"), "lesson group");
    await page.click("[data-testid=notes-view-recent]");
    assert((await count()) === 3, `recent ${await count()}`);
    await page.click("[data-testid=notes-view-all]");
    await page.fill("input#notes-search", "planar");
    await page.waitForFunction(() => document.querySelectorAll("[data-testid=notes-card]").length === 1);
    await page.fill("input#notes-search", "");
    await shot(page, "06-notes-page");
    return groups.join(" | ");
  });
  await step("notes page: a part note opens the model focused on that part", async () => {
    await page.click("[data-testid=notes-view-component]");
    await page.locator("[data-testid=notes-card]", { hasText: "Written offline" }).locator("[data-testid=notes-card-open]").click();
    await page.waitForURL(/\/labs\/inside-a-chip\/\?level=transistor&model=finfet&component=gate/);
    await loaded(page);
    await page.waitForFunction(() => window.__semitreeEngine.store.getState().selection.selectedId === "gate", null, { timeout: 15000 });
    return "finfet, gate selected";
  });
  await step("restore: a view from a newer model version, with a part that no longer exists, opens with a clear warning", async () => {
    const uid = (await sql("select id from auth.users where email = $1", [email]))[0].id;
    const base = (await sql("select snapshot from public.saved_explorations where title = 'My FinFET gate study'"))[0].snapshot;
    const snap = { ...base, model: { ...base.model, version: 7 }, selection: { selectedId: "retired-part" } };
    const row = (await sql("insert into public.saved_explorations (user_id, title, model_id, model_version, snapshot) values ($1, 'From the future', 'finfet', 7, $2) returning id", [uid, snap]))[0];
    await go(page, `/lab/chip/?saved=${row.id}`);
    await loaded(page);
    const toast = await page.waitForSelector("[data-testid=toast]");
    const t = await toast.innerText();
    assert(/newer version/.test(t) && /One part in this view no longer exists/.test(t), t);
    return t.slice(0, 120);
  });

  // ------------------------------------------------------------------ phones
  await step("phone width: library, notes page and the explorer's notes panel fit", async () => {
    const state = await ctx.storageState();
    const phone = await (await newContext({ ...devices["Pixel 7"], storageState: state })).newPage();
    for (const p of ["/dashboard/library/", "/dashboard/notes/"]) {
      await go(phone, p);
      await phone.waitForSelector(p.includes("library") ? "[data-testid=library-card]" : "[data-testid=notes-card]");
      assert(await noHScroll(phone), `${p} scrolls sideways`);
    }
    await shot(phone, "07-phone-notes");
    await go(phone, "/lab/chip/?level=transistor&model=finfet");
    await loaded(phone);
    await phone.click("[data-testid=notes-button]");
    await phone.waitForSelector("[data-testid=note-card]");
    const box = await phone.locator("[data-testid=notes-panel]").boundingBox();
    const vw = phone.viewportSize().width;
    assert(box.x >= 0 && box.x + box.width <= vw + 1, `panel ${box.x}+${box.width} > ${vw}`);
    await shot(phone, "08-phone-explorer-notes");
    await phone.context().close();
    return `${vw}px`;
  });

  await step("no page errors", async () => {
    const real = errors.filter((e) => !/Minified React error #418|hydrat/i.test(e));
    assert(!real.length, real.slice(0, 5).join("\n"));
    return errors.length ? `${errors.length} hydration warnings ignored` : "none";
  });

  const passed = results.filter((r) => r.ok).length;
  console.log(`\n${passed}/${results.length} checks passed`);
  if (process.env.RESULTS_FILE) fs.writeFileSync(process.env.RESULTS_FILE, JSON.stringify(results, null, 2));
  await browser.close();
  server.close();
  await mock.stop();
  process.exit(passed === results.length ? 0 : 1);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
