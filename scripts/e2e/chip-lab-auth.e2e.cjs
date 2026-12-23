/* eslint-disable */
/**
 * Browser acceptance test for Chip Lab Phase 1: authentication and access control.
 *
 *   npm run build:accounts-e2e && npm run e2e:chip-lab
 *
 * Runs the static site against mock-supabase.cjs: the real migrations on a throwaway PostgreSQL with Row Level
 * Security on every request, plus a small Auth API (email codes, fake Google consent, sessions that can be ended).
 *
 * Acceptance (from the brief):
 *  - a signed-out visitor can browse the public pages, but not /chip-lab or its protected APIs;
 *  - Google sign-in and email-code sign-in work, on a laptop and a phone viewport;
 *  - sign-in returns the user to the Chip Lab page they asked for;
 *  - work saved in the browser before sign-in is imported only after explicit confirmation, without
 *    overwriting newer account data;
 *  - one user's Chip Lab data can't be reached by another user;
 *  - session expiry, sign-out, data export, and phone sign-in staying off.
 */
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const { chromium, devices } = require("playwright");
const { startMockSupabase } = require("./mock-supabase.cjs");
const { assertBranded } = require("./branding-check.cjs");

const OUT = path.resolve(__dirname, "../../out");
const MOCK_PORT = 54398;
const ANON_KEY = "e2e-anon-key";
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

// /projects/, /labs/ and /lab/electronics/ were dropped from this list when the 3D Labs and Projects sections were
// removed (2026-12-15); they now return the 404 page.
// /quizzes/ was dropped on 2026-12-16: quizzes need an account now (scripts/e2e/quiz-tracking.e2e.cjs).
const PUBLIC_PAGES = ["/", "/semiconductors/learn/", "/semiconductors/learn/mosfet/", "/semiconductors/glossary/", "/opportunities/", "/about/"];

// A chip explorer view saved in the browser before sign-in. The explorer was removed with the 3D Labs (2026-12-15), so
// the save is written the way it used to be stored (localStorage "semitree.chip-explorer.saves"): views saved before
// the removal can still be imported into the account.
const CHIP_SAVE = {
  format: "semitree.chip-explorer",
  version: 1,
  journeyLevel: 2,
  architecture: "finfet",
  savedAt: "2026-12-10T09:00:00.000Z",
  engine: {
    format: "semitree.exploration",
    version: 2,
    engineVersion: "1.0.0",
    exportedAt: "2026-12-10T09:00:00.000Z",
    model: { id: "processor-package", version: 1, levelId: "package" },
    camera: { projection: "perspective", position: [4, 3, 5], target: [0, 0, 0], zoom: 1, fov: 45 },
    selection: { selectedId: null },
    layers: { byId: {}, isolatedLayerId: null, selectedLayerId: null },
    animation: { explosion: 0, explosionDuration: 600, layerExplosion: {}, electronFlow: false },
    visualization: { mode: "solid", cutaway: { enabled: false, axis: "x", offset: 0, flip: false, style: "cut", thickness: 0 }, labels: true, measurements: false, hiddenComponentIds: [], isolatedComponentId: null },
    lesson: { lessonId: null, step: null },
  },
};

// An edited half adder (moved one part), so it counts as work rather than the untouched preset.
const CIRCUIT = {
  parts: [
    { id: "a", kind: "input", x: 60, y: 80, label: "A", value: 0 },
    { id: "b", kind: "input", x: 60, y: 200, label: "B", value: 1 },
    { id: "x", kind: "XOR", x: 300, y: 100 },
    { id: "s", kind: "output", x: 520, y: 100, label: "S" },
  ],
  wires: [
    { id: "w1", from: "a", to: "x", port: 0 },
    { id: "w2", from: "b", to: "x", port: 1 },
    { id: "w3", from: "x", to: "s", port: 0 },
  ],
};
const COPY = { copyId: "half-adder", projectId: "half-adder", name: "My half adder", status: "in_progress", steps: [0, 1, 2], notes: "browser notes", answers: {}, startedAt: "2026-12-10T08:00:00.000Z", updatedAt: "2026-12-10T09:00:00.000Z" };
const COPY2 = { ...COPY, copyId: "transistor-switch", projectId: "transistor-switch", name: "Switch from the browser", updatedAt: "2026-12-10T09:30:00.000Z" };

(async () => {
  if (!fs.existsSync(path.join(OUT, "chip-lab/index.html"))) {
    console.error("out/chip-lab/ is missing: build with accounts and Chip Lab on first (npm run build:accounts-e2e).");
    process.exit(2);
  }
  const mock = await startMockSupabase(MOCK_PORT);
  const server = await serve();
  const BASE = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch({ args: ["--use-gl=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
  const errors = [];
  const watch = (p) => {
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
    return ctx;
  };
  const sql = async (q, args) => (await mock.pool.query(q, args)).rows;
  const lastEmail = (to) => [...mock.emails].reverse().find((e) => e.to === to && e.kind === "otp");
  const go = (page, p) => page.goto(BASE + p, { waitUntil: "domcontentloaded" });
  const finishOnboarding = (email, username) =>
    sql("update public.profiles set username = $2, onboarding_completed = true where id = (select id from auth.users where email = $1)", [email, username]);
  const userId = async (email) => (await sql("select id from auth.users where email = $1", [email]))[0]?.id;

  /** Signs in with an email code from the Chip Lab sign-in page that the browser is on. */
  async function emailCodeSignIn(page, email, { wrongFirst = false } = {}) {
    await page.waitForSelector("[data-testid=email-code-form]");
    await page.fill("[data-testid=code-email]", email);
    await page.click("[data-testid=email-send-code]");
    await page.waitForSelector("[data-testid=email-verify-form]");
    const mail = lastEmail(email);
    assert(mail && /^\d{6}$/.test(mail.code), "no code email");
    if (wrongFirst) {
      await page.fill("[data-testid=code-input]", mail.code === "000000" ? "111111" : "000000");
      await page.click("[data-testid=email-verify]");
      await page.waitForSelector("text=That code is wrong or has expired");
    }
    await page.fill("[data-testid=code-input]", mail.code);
    await page.click("[data-testid=email-verify]");
    return mail;
  }

  /** The "coming to your desktop" notice: both platforms, both Coming Soon, nothing to click, no sideways scroll. */
  async function checkDesktopNotice(page, where) {
    const n = page.locator("[data-testid=desktop-apps-notice]");
    assert((await n.count()) === 1, `${where}: ${await n.count()} desktop notices`);
    const cards = (await n.locator("li").allInnerTexts()).map((t) => t.replace(/\s+/g, " ").trim());
    assert(cards.join("|") === "Windows Coming Soon|macOS Coming Soon", `${where}: cards are ${cards.join("|")}`);
    assert(!(await n.locator("a, button, [role=button], [tabindex]").count()), `${where}: something in the notice is clickable`);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert(overflow <= 0, `${where}: page scrolls sideways by ${overflow}px`);
    const [a, b] = [await n.locator("li").nth(0).boundingBox(), await n.locator("li").nth(1).boundingBox()];
    return { stacked: b.y >= a.y + a.height, bottom: Math.round(b.y + b.height) };
  }

  console.log(`Chip Lab auth e2e against ${BASE} (mock Supabase ${mock.url})`);

  // ------------------------------------------------------------------ signed out
  const guestCtx = await newContext();
  const guest = await guestCtx.newPage();
  await step("signed out: every public page opens without sign-in", async () => {
    for (const p of PUBLIC_PAGES) {
      const r = await go(guest, p);
      assert(r && r.status() === 200, `${p}: HTTP ${r && r.status()}`);
      await guest.waitForSelector("h1", { timeout: 20000 });
      await guest.waitForTimeout(300);
      assert(!/\/sign-in\//.test(guest.url()), `${p} sent the visitor to sign in`);
      assert(!(await guest.locator("[data-testid=login-dialog]").count()), `${p} opened a login dialog`);
    }
    return `${PUBLIC_PAGES.length} pages`;
  });
  await step("signed out: /chip-lab shows the public introduction and none of the workspace", async () => {
    const workspaceRequests = [];
    const onReq = (r) => /ChipLabWorkspace|ChipLabDesign|\/rest\/v1\/chip_lab/.test(r.url()) && workspaceRequests.push(r.url());
    guest.on("request", onReq);
    await go(guest, "/chip-lab/");
    await guest.waitForSelector("[data-testid=chip-lab-intro]", { timeout: 15000 });
    await guest.waitForTimeout(500);
    guest.off("request", onReq);
    assert(new URL(guest.url()).pathname === "/chip-lab/", `moved to ${guest.url()}`);
    assert(!(await guest.locator("[data-testid=new-design-form], [data-testid=tool-editor], [data-testid=template-browser]").count()), "workspace rendered");
    assert(!workspaceRequests.length, `workspace data requested: ${workspaceRequests[0]}`);
    await assertBranded(guest, "Chip Lab introduction");
    await shot(guest, "01-chip-lab-intro");
  });
  await step("signed out: Start Chip Lab goes to sign-in, keeping /chip-lab/ as the destination", async () => {
    await guest.click("[data-testid=chip-lab-start]");
    await guest.waitForURL(/\/chip-lab\/sign-in\/\?next=%2Fchip-lab%2F/, { timeout: 15000 });
    await guest.waitForSelector("[data-testid=chip-lab-login]");
    await assertBranded(guest, "Chip Lab sign-in");
  });
  await step("signed out: the desktop apps notice is on the introduction and the sign-in page, at every size", async () => {
    const out = [];
    for (const [name, width, height] of [["desktop", 1280, 860], ["tablet", 768, 1024], ["phone", 390, 844]]) {
      await guest.setViewportSize({ width, height });
      for (const [where, url] of [["intro", "/chip-lab/"], ["sign-in", "/chip-lab/sign-in/"]]) {
        await go(guest, url);
        await guest.waitForSelector("[data-testid=desktop-apps-notice]", { timeout: 15000 });
        const r = await checkDesktopNotice(guest, `${name} ${where}`);
        assert(r.stacked === (name === "phone"), `${name} ${where}: cards stacked = ${r.stacked}`);
        await shot(guest, `desktop-notice-${where}-${name}`);
        out.push(`${name} ${where} ends at ${r.bottom}/${height}px`);
      }
    }
    await guest.setViewportSize({ width: 1280, height: 860 });
    return out.join(", ");
  });
  await step("signed out: the licences page is open and the only Chip Lab page naming the third-party software", async () => {
    await go(guest, "/chip-lab/licences/");
    await guest.waitForSelector("[data-testid=chip-lab-licences]");
    const t = await guest.textContent("[data-testid=chip-lab-licences]");
    assert(/GNU General Public License/.test(t) && /Eclipse Public License/.test(t) && /MIT/.test(t) && /Apache License/.test(t), "licences missing");
    for (const href of ["/chip-lab/iverilog/", "/chip-lab/yosys/", "/chip-lab/diagram/", "/chip-lab/layouts/NOTICE.md"]) {
      const r = await guest.request.get(BASE + href);
      assert(r.status() === 200, `${href}: HTTP ${r.status()}`);
    }
  });
  await step("signed out: a deep link is kept for after sign-in", async () => {
    await go(guest, "/chip-lab/design/?id=abc");
    await guest.waitForURL(/\/chip-lab\/sign-in\/\?next=%2Fchip-lab%2Fdesign%2F%3Fid%3Dabc/, { timeout: 15000 });
  });
  await step("signed out: the database refuses every Chip Lab API", async () => {
    const out = await guest.evaluate(async ({ url, key }) => {
      const h = { apikey: key, Authorization: `Bearer ${key}`, "content-type": "application/json" };
      const r = [];
      r.push((await fetch(`${url}/rest/v1/chip_lab_designs?select=*`, { headers: h })).status);
      r.push((await fetch(`${url}/rest/v1/chip_lab_designs`, { method: "POST", headers: h, body: JSON.stringify({ client_id: "x", name: "x" }) })).status);
      r.push((await fetch(`${url}/rest/v1/rpc/ensure_chip_lab_profile`, { method: "POST", headers: h, body: "{}" })).status);
      r.push((await fetch(`${url}/rest/v1/rpc/chip_lab_request_job`, { method: "POST", headers: h, body: JSON.stringify({ p_design_id: "00000000-0000-4000-8000-000000000000", p_kind: "compile" }) })).status);
      r.push((await fetch(`${url}/rest/v1/rpc/export_my_data`, { method: "POST", headers: h, body: "{}" })).status);
      return r;
    }, { url: mock.url, key: ANON_KEY });
    assert(out.every((s) => s === 401 || s === 403), `statuses ${out}`);
    return out.join(", ");
  });
  await step("phone sign-in stays off until SMS is configured", async () => {
    await go(guest, "/chip-lab/sign-in/");
    await guest.waitForSelector("[data-testid=chip-lab-login]");
    assert(!(await guest.locator("[data-testid=phone-code-form]").count()), "phone form shown");
    assert(await guest.locator("[data-testid=google-sign-in]").count(), "no Google button");
  });

  // ------------------------------------------------------------------ email code, laptop, with browser work to import
  const asha = "asha.chiplab@example.test";
  const ctx = await newContext();
  const page = await ctx.newPage();
  await step("browser work saved before sign-in (circuit, chip view, projects, reading progress)", async () => {
    await go(page, "/");
    await page.evaluate(({ circuit, copies, chip }) => {
      localStorage.setItem("semitree.circuit-builder.v1", JSON.stringify(circuit));
      localStorage.setItem("semitree.projects", JSON.stringify({ version: 1, copies }));
      localStorage.setItem("semitree:learning-progress:v1", JSON.stringify({ "semi:mosfet": { progress: 70, completed: false, ts: Date.now() } }));
      localStorage.setItem("semitree.chip-explorer.saves", JSON.stringify([chip]));
    }, { circuit: CIRCUIT, copies: [COPY, COPY2], chip: CHIP_SAVE });
  });
  await step("email code sign-in: a wrong code is refused, the right one signs in", async () => {
    await go(page, "/chip-lab/");
    await page.click("[data-testid=chip-lab-start]");
    await page.waitForURL(/\/chip-lab\/sign-in\//);
    await emailCodeSignIn(page, asha, { wrongFirst: true });
    await page.waitForURL(/\/account\/onboarding\/\?next=%2Fchip-lab%2F/, { timeout: 20000 });
    return "new user → onboarding, carrying next=/chip-lab/";
  });
  await step("nothing was uploaded before confirming", async () => {
    const id = await userId(asha);
    const [r] = await sql(
      `select (select count(*) from public.chip_lab_designs where user_id = $1)::int d, (select count(*) from public.saved_explorations where user_id = $1)::int e,
              (select count(*) from public.project_progress where user_id = $1)::int p, (select count(*) from public.learning_progress where user_id = $1)::int l`,
      [id],
    );
    assert(r.d + r.e + r.p + r.l === 0, JSON.stringify(r));
  });
  await step("after onboarding: Chip Lab opens and creates the linked Chip Lab profile", async () => {
    await finishOnboarding(asha, "asha_chip");
    await go(page, "/chip-lab/");
    await page.waitForSelector("[data-testid=tool-editor]", { timeout: 20000 });
    assert(!(await page.locator("[data-testid=desktop-apps-notice]").count()), "the desktop apps notice shows in the workspace");
    const rows = await sql("select p.user_id from public.chip_lab_profiles p join auth.users u on u.id = p.user_id where u.email = $1", [asha]);
    assert(rows.length === 1, "no Chip Lab profile");
  });
  await step("the import prompt lists the browser work for review", async () => {
    await page.waitForSelector("[data-testid=import-prompt]", { timeout: 15000 });
    const groups = await page.locator("[data-testid^=import-group-]").evaluateAll((els) => els.map((e) => e.getAttribute("data-testid")));
    assert(["import-group-circuit-builder", "import-group-chip-explorer", "import-group-projects", "import-group-reading-progress"].every((g) => groups.includes(g)), `groups ${groups}`);
    await shot(page, "02-import-prompt");
    return groups.join(", ");
  });
  await step("import merges without overwriting newer account data, only what was ticked", async () => {
    // Meanwhile another device saved a newer copy of the transistor-switch project in the account.
    await sql(
      "insert into public.project_progress (user_id, copy_id, project_id, name, client_updated_at) values ((select id from auth.users where email = $1), 'transistor-switch', 'transistor-switch', 'Newer on another device', '2026-12-12T00:00:00Z')",
      [asha],
    );
    // Untick reading progress.
    for (const cb of await page.locator("[data-testid=import-group-reading-progress] [data-testid=import-item]").all()) await cb.uncheck();
    await page.click("[data-testid=import-confirm]");
    await page.waitForSelector("[data-testid=import-done]");
    const text = await page.textContent("[data-testid=import-done]");
    assert(/newer copy/.test(text), text);
    const id = await userId(asha);
    const [r] = await sql(
      `select (select count(*) from public.chip_lab_designs where user_id = $1 and kind = 'logic-circuit' and origin = 'browser-import')::int d,
              (select count(*) from public.saved_explorations where user_id = $1)::int e,
              (select name from public.project_progress where user_id = $1 and copy_id = 'transistor-switch') kept,
              (select name from public.project_progress where user_id = $1 and copy_id = 'half-adder') added,
              (select count(*) from public.learning_progress where user_id = $1)::int l,
              (select count(*) from public.anonymous_imports where user_id = $1)::int logged`,
      [id],
    );
    assert(r.d === 1 && r.e === 1 && r.added === "My half adder", JSON.stringify(r));
    assert(r.kept === "Newer on another device", `newer account copy was overwritten: ${r.kept}`);
    assert(r.l === 0, "unticked reading progress was uploaded");
    return text.trim();
  });
  await step("the prompt doesn't come back for work already handled", async () => {
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForSelector("[data-testid=tool-editor]", { timeout: 20000 });
    await page.waitForTimeout(2500);
    assert(!(await page.locator("[data-testid=import-prompt]").count()), "prompt shown again");
  });
  let designId;
  await step("saved designs: create, edit, save and reopen", async () => {
    await page.fill("[data-testid=new-design-name]", "Up counter");
    await page.click("[data-testid=new-design-create]");
    await page.waitForURL(/\/chip-lab\/design\/\?id=/, { timeout: 15000 });
    designId = new URL(page.url()).searchParams.get("id");
    // Phase 2: the source is edited in the Verilog editor (CodeMirror), saved from its toolbar.
    await page.waitForSelector("[data-testid=verilog-editor][data-ready=true]", { timeout: 20000 });
    const src = await page.locator(".cm-content").innerText();
    assert(src.includes("module up_counter"), src);
    await page.click(".cm-content");
    await page.keyboard.press("Control+a");
    await page.keyboard.insertText("module up_counter (input clk);\nendmodule\n");
    await page.click("[data-testid=editor-save]");
    await page.waitForSelector("text=Saved to your account.");
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForSelector("[data-testid=verilog-editor][data-ready=true]", { timeout: 20000 });
    assert((await page.locator(".cm-content").innerText()).includes("input clk"), "edit not saved");
    await shot(page, "03-design");
  });
  await step("data export downloads the account's data", async () => {
    await go(page, "/account/settings/#your-data");
    await page.waitForSelector("[data-testid=export-data]", { timeout: 20000 });
    const [dl] = await Promise.all([page.waitForEvent("download"), page.click("[data-testid=export-data]")]);
    const data = JSON.parse(fs.readFileSync(await dl.path(), "utf8"));
    assert(data.format === "semitree.account-export" && data.database.chip_lab_designs.length === 2, `designs ${data.database?.chip_lab_designs?.length}`);
    assert(data.identity.email === asha, "wrong identity");
    return dl.suggestedFilename();
  });
  await step("session ended elsewhere: Chip Lab notices and asks to sign in again, keeping the page", async () => {
    await go(page, `/chip-lab/design/?id=${designId}`);
    await page.waitForSelector("[data-testid=verilog-editor][data-ready=true]", { timeout: 20000 });
    await page.request.post(`${mock.url}/__test/expire-sessions`);
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForURL(/\/chip-lab\/sign-in\/\?next=.*reason=expired/, { timeout: 20000 });
    assert((await page.textContent("[data-testid=chip-lab-reason]")).includes("session has ended"), "no explanation");
    return decodeURIComponent(new URL(page.url()).searchParams.get("next"));
  });
  await step("signing in again returns to the same design", async () => {
    await emailCodeSignIn(page, asha);
    await page.waitForURL((u) => u.pathname === "/chip-lab/design/" && u.searchParams.get("id") === designId, { timeout: 20000 });
    await page.waitForSelector("[data-testid=verilog-editor][data-ready=true]", { timeout: 20000 });
  });
  await step("sign out from Chip Lab goes home; Chip Lab then needs sign-in again", async () => {
    await page.click("[data-testid=chip-lab-sign-out]");
    await page.waitForURL((u) => u.pathname === "/", { timeout: 15000 });
    await go(page, "/chip-lab/");
    await page.waitForSelector("[data-testid=chip-lab-intro]", { timeout: 15000 });
    assert(!(await page.locator("[data-testid=new-design-form]").count()), "workspace still shown after sign-out");
    await go(page, `/chip-lab/design/?id=${designId}`);
    await page.waitForURL(/\/chip-lab\/sign-in\//, { timeout: 15000 });
  });

  // ------------------------------------------------------------------ Google, laptop: another user
  const gctx = await newContext();
  const gpage = await gctx.newPage();
  await step("Google sign-in returns to the intended Chip Lab page", async () => {
    await go(gpage, "/chip-lab/");
    await gpage.click("[data-testid=chip-lab-start]");
    await gpage.waitForSelector("[data-testid=google-sign-in]");
    await gpage.click("[data-testid=google-sign-in]");
    await gpage.waitForURL(/\/account\/onboarding\/\?next=%2Fchip-lab%2F/, { timeout: 20000 });
    await finishOnboarding("google.learner@example.test", "gita_l");
    await go(gpage, "/chip-lab/");
    await gpage.waitForSelector("[data-testid=designs-empty]", { timeout: 20000 });
    assert(!(await gpage.locator("[data-testid=desktop-apps-notice]").count()), "the desktop apps notice shows after Google sign-in");
    return "new Google user → onboarding → Chip Lab";
  });
  await step("with no designs, the empty state is at the top and the workspace follows straight after", async () => {
    const y = async (sel) => (await gpage.locator(sel).boundingBox())?.y ?? NaN;
    const [empty, tools, templates] = [await y("[data-testid=designs-empty]"), await y("#tools-title"), await y("[data-testid=template-browser]")];
    assert(empty < tools && tools < templates, `empty ${empty}, workspace ${tools}, templates ${templates}`);
    // Nothing tall between the top of the page content and the Saved designs heading.
    const head = await y("#designs-title");
    const bar = await gpage.locator("[data-testid=chip-lab-user]").boundingBox();
    assert(head - (bar.y + bar.height) < 80, `gap above Saved designs ${Math.round(head - bar.y - bar.height)}px`);
    await shot(gpage, "home-00-empty-state");
    return `Saved designs heading ${Math.round(head)}px, workspace ${Math.round(tools)}px`;
  });
  await step("another user can't see or open Asha's designs", async () => {
    await go(gpage, `/chip-lab/design/?id=${designId}`);
    await gpage.waitForSelector("[data-testid=design-not-found]", { timeout: 20000 });
    const n = await sql("select count(*)::int n from public.chip_lab_designs where user_id = (select id from auth.users where email = 'google.learner@example.test')");
    assert(n[0].n === 0, "Gita has designs");
  });

  // ------------------------------------------------------------------ phone viewport
  const phone = await newContext({ ...devices["iPhone 13"] });
  const ppage = await phone.newPage();
  await step("phone: email code sign-in returns to the deep-linked design", async () => {
    await go(ppage, `/chip-lab/design/?id=${designId}`);
    await ppage.waitForURL(/\/chip-lab\/sign-in\//, { timeout: 15000 });
    await shot(ppage, "04-phone-sign-in");
    await emailCodeSignIn(ppage, asha);
    await ppage.waitForURL((u) => u.pathname === "/chip-lab/design/" && u.searchParams.get("id") === designId, { timeout: 20000 });
    await ppage.waitForSelector("[data-testid=verilog-editor][data-ready=true]", { timeout: 20000 });
    const fits = await ppage.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
    assert(fits, "page scrolls sideways on a phone");
  });
  const phone2 = await newContext({ ...devices["Pixel 7"] });
  const p2 = await phone2.newPage();
  await step("phone: Google sign-in lands in Chip Lab", async () => {
    await go(p2, "/chip-lab/");
    await p2.tap("[data-testid=chip-lab-start]");
    await p2.waitForSelector("[data-testid=google-sign-in]");
    await p2.click("[data-testid=google-sign-in]");
    await p2.waitForURL((u) => u.pathname === "/chip-lab/", { timeout: 20000 });
    await p2.waitForSelector("[data-testid=designs-empty]", { timeout: 20000 });
    await shot(p2, "05-phone-chip-lab");
  });

  // ------------------------------------------------------------------ existing sign-in still works
  await step("existing password sign-in page still works and keeps next", async () => {
    await go(guest, "/chip-lab/sign-in/?next=%2Fchip-lab%2F");
    await guest.click("[data-testid=chip-lab-password-link]");
    await guest.waitForURL(/\/account\/sign-in\/\?next=%2Fchip-lab%2F/);
    await guest.waitForSelector("[data-testid=sign-in-submit]");
  });
  await step("an unsafe next is ignored", async () => {
    const c = await newContext();
    const pg = await c.newPage();
    await go(pg, "/chip-lab/sign-in/?next=https%3A%2F%2Fevil.example%2F");
    await emailCodeSignIn(pg, asha);
    await pg.waitForURL((u) => u.origin === BASE && u.pathname === "/chip-lab/", { timeout: 20000 });
    await c.close();
  });

  await step("no page errors", async () => {
    const real = errors.filter((e) => !/WebGL|GPU|three|favicon/i.test(e));
    assert(!real.length, real.slice(0, 5).join("\n"));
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
