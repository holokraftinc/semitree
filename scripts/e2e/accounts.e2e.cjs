/* eslint-disable */
/**
 * Browser acceptance test for Phase 7 (accounts and onboarding).
 *
 *   npm run build:accounts-e2e && npm run e2e:accounts
 *
 * The site is built against a local stand-in for Supabase (mock-supabase.cjs):
 * the real migrations on a throwaway PostgreSQL, with RLS enforced on every
 * request, and a small Auth API with fake email and a fake Google consent.
 *
 * Acceptance: Google and email sign-in work, users complete onboarding and
 * reach their dashboard, and guest learning keeps working. (The 3D chip
 * explorer and the Projects workspace were removed on 2026-12-15; their
 * steps were replaced by checks that the workspace no longer offers them and
 * that work saved there earlier is kept.)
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


/** A small valid PNG (a colour gradient), made here so the test needs no image files. */
function makePng(w = 64, h = 48) {
  const zlib = require("node:zlib");
  const table = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (b) => {
    let x = 0xffffffff;
    for (const v of b) x = table[(x ^ v) & 0xff] ^ (x >>> 8);
    return (x ^ 0xffffffff) >>> 0;
  };
  const chunk = (t, d) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(d.length);
    const td = Buffer.concat([Buffer.from(t), d]);
    const c = Buffer.alloc(4);
    c.writeUInt32BE(crc(td));
    return Buffer.concat([len, td, c]);
  };
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const o = y * (w * 3 + 1) + 1 + x * 3;
      raw[o] = 20 + x * 3;
      raw[o + 1] = 120;
      raw[o + 2] = 200 - y * 2;
    }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

const LESSON = "/semiconductors/learn/mosfet/";
// Client-side navigation may drop the trailing slash; the static host adds it back on reload.
const samePath = (a, b) => a.replace(/\/$/, "") === b.replace(/\/$/, "");
const PASSWORD = "chips4ever";

(async () => {
  if (!fs.existsSync(path.join(OUT, "account/index.html"))) {
    console.error("out/account/ is missing: build with accounts on first (npm run build:accounts-e2e).");
    process.exit(2);
  }
  const mock = await startMockSupabase(MOCK_PORT);
  const server = await serve();
  const BASE = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch({ args: ["--use-gl=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
  const errors = [];
  const newContext = async (opts = {}) => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 }, ...opts });
    await ctx.grantPermissions(["clipboard-read", "clipboard-write"], { origin: BASE });
    ctx.on("page", (p) => watch(p));
    return ctx;
  };
  const watch = (p) => {
    if (process.env.DEBUG_REST) p.on("response", async (r) => r.url().includes("/rest/v1/") && r.status() >= 400 && console.log(`    REST ${r.status()} ${r.request().method()} ${r.url().split("/rest/v1/")[1]} ${(await r.text().catch(() => "")).slice(0, 200)}`));
    p.on("pageerror", (e) => errors.push(`${p.url()}: ${e.message}`));
    p.on("console", (m) => m.type() === "error" && !/Failed to load resource|status of 40[0-9]/.test(m.text()) && errors.push(`${p.url()}: ${m.text()}`));
  };
  const sql = async (q) => (await mock.pool.query(q)).rows;
  const lastEmail = (to, kind) => [...mock.emails].reverse().find((e) => e.to === to && e.kind === kind);
  const go = (page, p) => page.goto(BASE + p, { waitUntil: "domcontentloaded" });
  const signedIn = (page) => page.waitForSelector("[data-testid=user-menu]", { timeout: 20000 });
  const noHScroll = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);

  console.log(`Accounts e2e against ${BASE} (mock Supabase ${mock.url})`);
  const guestCtx = await newContext();
  const guest = await guestCtx.newPage();

  // ------------------------------------------------------------------ guests
  await step("guest: home page works and shows Sign in", async () => {
    await go(guest, "/");
    await guest.waitForSelector("[data-testid=header-sign-in]");
    assert(await guest.locator("h1").count(), "no heading");
  });
  await step("guest: learning content and glossary work without login; quizzes ask to sign in (2026-12-16)", async () => {
    await go(guest, LESSON);
    await guest.waitForSelector("h1");
    await guest.waitForSelector("[data-testid=bookmark-lesson]");
    await go(guest, "/semiconductors/glossary/");
    await guest.waitForSelector("h1");
    await go(guest, "/semiconductors/learn/quiz/");
    await guest.waitForURL(/\/account\/sign-in\/\?next=/, { timeout: 15000 });
    return "lesson, glossary; quiz index → sign-in";
  });
  await step("guest: the removed 3D Labs, Projects and their workspace pages are 404", async () => {
    for (const p of ["/lab/chip/", "/labs/inside-a-chip/", "/projects/build/half-adder/", "/dashboard/projects/", "/dashboard/explorations/", "/dashboard/library/"]) {
      const r = await guest.goto(BASE + p);
      assert(r.status() === 404, `${p}: ${r.status()}`);
    }
  });
  await step("guest: account pages send you to sign in, and back afterwards", async () => {
    await go(guest, "/account/settings/");
    await guest.waitForURL(/\/account\/sign-in\/\?next=%2Faccount%2Fsettings%2F/, { timeout: 15000 });
  });

  // ------------------------------------------------------------------ email sign-up from a protected action
  const email = "asha@example.test";
  const ctx = await newContext();
  const page = await ctx.newPage();
  await step("protected action opens the sign-in dialog", async () => {
    await go(page, LESSON);
    await page.click("[data-testid=bookmark-lesson]");
    await page.waitForSelector("[data-testid=login-dialog]");
    await shot(page, "01-login-dialog");
    assert((await page.textContent("[data-testid=login-dialog]")).includes("bookmark"), "dialog doesn't say why");
  });
  await step("email sign-up asks to confirm the email", async () => {
    await page.click("[data-testid=login-dialog] >> text=Create an account");
    await page.waitForURL(/\/account\/sign-up\/\?next=/);
    await page.fill("input[name=email]", email);
    await page.fill("input[name=new-password]", "short");
    await page.fill("input[name=confirm-password]", "short");
    await page.click("[data-testid=sign-up-agree]");
    await page.click("[data-testid=sign-up-submit]");
    await page.waitForSelector("text=At least 8 characters");
    await page.fill("input[name=new-password]", PASSWORD);
    await page.fill("input[name=confirm-password]", PASSWORD);
    await page.click("[data-testid=sign-up-submit]");
    await page.waitForSelector("[data-testid=check-email]");
    await shot(page, "02-check-email");
    assert(lastEmail(email, "confirm"), "no confirmation email");
  });
  await step("unconfirmed email can't sign in yet", async () => {
    const p2 = await ctx.newPage();
    await go(p2, "/account/sign-in/");
    await p2.fill("input[name=email]", email);
    await p2.fill("input[name=password]", PASSWORD);
    await p2.click("[data-testid=sign-in-submit]");
    await p2.waitForSelector("text=Please confirm your email first");
    await p2.close();
  });
  await step("confirmation link signs in (PKCE) and opens onboarding", async () => {
    const link = lastEmail(email, "confirm").link;
    assert(link.startsWith(`${BASE}/account/callback/`), `link goes to ${link}`);
    await page.goto(link);
    await page.waitForURL(/\/account\/onboarding\//, { timeout: 20000 });
    await page.waitForSelector("[data-testid=onboarding-basic]");
    return new URL(page.url()).searchParams.get("next");
  });
  await step("onboarding: basic info, category, interests, goals, level, privacy", async () => {
    await page.fill("[data-testid=first-name]", "Asha");
    await page.fill("[data-testid=last-name]", "Rao");
    await page.fill("[data-testid=username]", "asha_rao");
    await page.waitForSelector("text=Available.");
    await page.setInputFiles("[data-testid=avatar-input]", { name: "me.png", mimeType: "image/png", buffer: makePng() });
    await page.waitForSelector("[data-testid=avatar-remove]", { timeout: 15000 }).catch(async (e) => {
      throw new Error(`avatar upload: ${(await page.locator("[role=alert]").allTextContents()).join(" ") || e.message}`);
    });
    await shot(page, "03-onboarding-basic");
    await page.click("[data-testid=onboarding-next]");
    await page.waitForSelector("[data-testid=onboarding-category]");
    await page.click("[data-testid=user-type-college]");
    await page.fill("[data-testid=field-institution]", "IIT Example");
    await page.fill("[data-testid=field-course]", "B.Tech");
    await page.fill("[data-testid=field-branch]", "Electronics and Communication");
    await page.fill("[data-testid=field-current_year]", "3");
    await page.fill("[data-testid=field-field_of_study]", "Electronics");
    await page.fill("[data-testid=field-graduation_year]", "1800");
    await page.click("[data-testid=onboarding-next]");
    await page.waitForSelector("text=A year between 1950 and 2100.");
    await page.fill("[data-testid=field-graduation_year]", "2027");
    await shot(page, "04-onboarding-category");
    await page.click("[data-testid=onboarding-next]");
    await page.waitForSelector("[data-testid=onboarding-interests]");
    await page.click("[data-testid=interest-transistors]");
    await page.click("[data-testid=interest-manufacturing]");
    await page.click("[data-testid=goal-semiconductor-basics]");
    await shot(page, "05-onboarding-interests");
    await page.click("[data-testid=onboarding-next]");
    await page.click("[data-testid=level-intermediate]");
    await page.click("[data-testid=onboarding-next]");
    await page.waitForSelector("[data-testid=onboarding-privacy]");
    await page.click("[data-testid=visibility-public]");
    await page.click("[data-testid=show_institution]");
    await shot(page, "06-onboarding-privacy");
    await page.click("[data-testid=onboarding-next]");
  });
  await step("after onboarding: back on the lesson, and the bookmark was made", async () => {
    await page.waitForURL((u) => samePath(u.pathname, LESSON), { timeout: 20000 }).catch(async (e) => {
      throw new Error(`still at ${page.url()}: ${(await page.locator("main [role=alert], main [role=status]").allTextContents()).join(" | ")} :: ${(await page.locator("main").innerText()).slice(0, 300)}`);
    });
    await page.waitForSelector("[data-testid=bookmark-lesson][aria-pressed=true]", { timeout: 15000 });
    const rows = await sql(`select b.resource_id from public.bookmarks b join auth.users u on u.id = b.user_id where u.email = '${email}'`);
    assert(rows.length === 1 && rows[0].resource_id === "semi:mosfet", JSON.stringify(rows));
    const [p] = await sql(`select username, user_type, education_stage, branch, current_year, institution, course, graduation_year, areas_of_interest, learning_goals, experience_level, profile_visibility, show_institution, onboarding_completed, avatar_url from public.profiles p join auth.users u on u.id = p.id where u.email = '${email}'`);
    assert(p.onboarding_completed && p.username === "asha_rao" && p.user_type === "student" && p.education_stage === "college" && p.branch === "Electronics and Communication" && p.current_year === 3 && p.graduation_year === 2027 && p.show_institution && p.avatar_url?.includes("/avatars/"), JSON.stringify(p));
    return `profile saved: ${p.user_type}, ${p.experience_level}, ${p.areas_of_interest.join("+")}`;
  });
  await step("notes on a lesson are saved and private", async () => {
    await page.fill("[data-testid=note-input]", "Gate voltage controls the channel.");
    await page.click("[data-testid=note-save]");
    await page.waitForSelector("[data-testid=note-list] >> text=Gate voltage controls the channel.");
  });
  await step("progress syncs to the account", async () => {
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await page.waitForTimeout(1500);
    const rows = await sql(`select lesson_id, completion_percentage from public.learning_progress`);
    assert(rows.some((r) => r.lesson_id === "mosfet" && r.completion_percentage > 0), JSON.stringify(rows));
    return rows.map((r) => `${r.lesson_id} ${r.completion_percentage}%`).join(", ");
  });
  const quiz = JSON.parse(fs.readFileSync(path.resolve(__dirname, "../../src/content/learn/quizzes/supply-chain-sample.json"), "utf8"));
  // Since 2026-12-16 quizzes need an account and the database grades them (scripts/e2e/quiz-tracking.e2e.cjs covers
  // that in depth). Answers can be changed until the quiz is submitted, so there is no per-question Check button.
  async function playQuiz(p) {
    await go(p, `/quizzes/${quiz.id}/`);
    await p.waitForSelector("[data-testid=quiz-begin]:not([disabled])", { timeout: 20000 });
    await p.click("[data-testid=quiz-begin]");
    for (const [i, q] of quiz.questions.entries()) {
      const card = p.locator(`[data-testid=question-${q.id}]`);
      await card.waitFor();
      if (q.kind === "mcq") await card.locator("[data-testid=option]").nth(q.answer).click();
      else if (q.kind === "true-false") await card.locator("[data-testid=option]").nth(q.answer ? 0 : 1).click();
      else if (q.kind === "order") {
        for (let target = 0; target < q.items.length; target++) {
          const cur = (await card.locator("[data-testid=order-item]").allTextContents()).map((x) => x.replace(/^\d+\.\s*/, "").replace(/↑↓$/, "").trim());
          let at = cur.findIndex((x) => x.startsWith(q.items[target]));
          while (at > target) {
            await card.locator("[data-testid=order-item]").nth(at).locator("[data-testid=move-up]").click();
            at--;
          }
        }
        if (await card.locator("[data-testid=order-keep]").count()) await card.locator("[data-testid=order-keep]").click();
      }
      await p.click(i < quiz.questions.length - 1 ? "[data-testid=quiz-next]" : "[data-testid=quiz-submit]");
    }
    await p.waitForSelector("[data-testid=quiz-result]", { timeout: 20000 });
  }
  await step("a quiz result is saved for a signed-in user", async () => {
    await playQuiz(page);
    await page.waitForSelector("[data-testid=save-note] >> text=Saved to your account");
    const rows = await sql("select quiz_id, score, status from public.quiz_attempts");
    assert(rows.length === 1 && rows[0].quiz_id === quiz.id && rows[0].status === "completed", JSON.stringify(rows));
    return `score ${rows[0].score} of ${quiz.questions.length}`;
  });
  await step("dashboard lists bookmarks, notes and progress, and no 3D explorations or projects", async () => {
    await go(page, "/dashboard/");
    await page.waitForSelector("[data-testid=dashboard]");
    await page.waitForSelector("[data-testid=dash-bookmarks] >> text=MOSFET");
    await page.waitForSelector("[data-testid=dash-notes] >> text=Gate voltage");
    await page.waitForSelector("[data-testid=dash-progress] a");
    // Recommendations follow the interests chosen in onboarding (transistors, manufacturing).
    await page.waitForSelector("[data-testid=dash-recommendations] [data-testid=recommendation]");
    const recs = await page.locator("[data-testid=dash-recommendations]").innerText();
    assert(/Because you chose/.test(recs), `recommendations: ${recs.slice(0, 200)}`);
    for (const gone of ["dash-explorations", "dash-projects", "dash-projects-done"]) assert((await page.locator(`[data-testid=${gone}]`).count()) === 0, `${gone} still shown`);
    const hrefs = await page.locator("main a").evaluateAll((as) => as.map((a) => new URL(a.href).pathname));
    assert(!hrefs.some((h) => /^\/(lab|labs|projects)\/|^\/dashboard\/(projects|explorations|library)\//.test(h)), hrefs.join(","));
    await shot(page, "07-dashboard");
  });
  await step("workspace: project work and 3D explorations saved before the removal stay in the account", async () => {
    const [u] = await sql("select id from auth.users where email = 'asha@example.test'");
    await sql(`insert into public.project_progress (user_id, copy_id, project_id, name, status, steps_done, notes, answers, client_updated_at) values ('${u.id}', 'half-adder', 'half-adder', 'My half adder', 'in_progress', '{0}', '', '{}', now())`);
    await sql(`insert into public.bookmarks (user_id, resource_type, resource_id) values ('${u.id}', 'lab', '/labs/cpu/'), ('${u.id}', 'project', 'half-adder'), ('${u.id}', 'model_component', 'finfet:fins')`);
    await go(page, "/dashboard/");
    await page.waitForSelector("[data-testid=dashboard]");
    const left = await sql("select count(*)::int as n from public.project_progress");
    assert(left[0].n === 1, "project work was changed");
    return "project_progress and old bookmarks kept";
  });
  await step("workspace: bookmarks for a quiz and an industry page; old lab, project and part bookmarks listed without links and removable", async () => {
    for (const [path, id] of [[`/quizzes/${quiz.id}/`, "quiz"], ["/supply-chain/", "industry_resource"]]) {
      await go(page, path);
      await signedIn(page);
      await page.click(`[data-testid=bookmark-${id}]:not([disabled])`);
      await page.waitForSelector(`[data-testid=bookmark-${id}][aria-pressed=true]`, { timeout: 10000 }).catch(async (e) => {
        throw new Error(`${path}: ${(await page.locator("[role=status], [role=alert]").allTextContents()).join(" | ") || e.message}`);
      });
    }
    await go(page, "/dashboard/bookmarks/");
    await page.waitForSelector("[data-testid=bookmark-row]");
    const types = (await sql("select resource_type::text as t from public.bookmarks order by 1")).map((r) => r.t);
    for (const t of ["industry_resource", "lab", "lesson", "project", "quiz"]) assert(types.includes(t), `${t} missing in ${types}`);
    await page.click("[data-testid=bookmark-filter-lab]");
    assert((await page.locator("[data-testid=bookmark-row]").count()) === 1, "filter by kind");
    await page.click("[data-testid=bookmark-filter-all]");
    // Bookmarks of removed pages keep a readable title and link nowhere.
    const hrefs = await page.locator("[data-testid=bookmark-list] a").evaluateAll((as) => as.map((a) => new URL(a.href).pathname));
    assert(!hrefs.some((h) => /^\/(lab|labs|projects)\//.test(h)), hrefs.join(","));
    assert((await page.locator("[data-testid=bookmark-row]").filter({ hasText: "Half adder" }).count()) === 1, "old project bookmark not listed");
    await page.locator("[data-testid=bookmark-row]").filter({ hasText: "Cpu" }).getByRole("button", { name: /Remove/ }).click();
    await page.waitForFunction(() => ![...document.querySelectorAll("[data-testid=bookmark-row]")].some((r) => r.textContent.includes("Cpu")));
  });
  await step("workspace: a note about a lesson can be created and searched; no project targets are offered", async () => {
    await go(page, "/dashboard/notes/");
    await page.click("[data-testid=note-new]");
    assert((await page.locator("[data-testid=note-new-target] optgroup[label=Projects]").count()) === 0, "projects still offered");
    const opts = await page.locator("[data-testid=note-new-target] option").allTextContents();
    await page.selectOption("[data-testid=note-new-target]", { label: opts.find((o) => /Boolean|Logic|Combinational/i.test(o)) ?? opts[1] });
    await page.fill("textarea", "Carry is the AND of the inputs.");
    let rows = [];
    for (let i = 0; i < 30 && !rows.length; i++) {
      await page.waitForTimeout(500);
      rows = await sql("select learning_module_id, is_pinned from public.exploration_notes where content like 'Carry%'");
    }
    assert(rows.length === 1 && /^(semi|learn):/.test(rows[0].learning_module_id), JSON.stringify(rows));
    await go(page, "/dashboard/notes/");
    await page.fill("[data-testid=notes-page-search]", "carry");
    await page.waitForSelector("[data-testid=notes-card] >> text=Carry is the AND");
    await page.fill("[data-testid=notes-page-search]", "zzzzzz");
    await page.waitForSelector("text=No notes match your search.");
  });
  await step("workspace: quiz history, topics and revision, learning paths and the overview", async () => {
    await go(page, "/dashboard/quizzes/");
    await page.waitForSelector("[data-testid=quiz-history] li");
    assert(Number(await page.textContent("[data-testid=quiz-stat-attempts]")) === 1, "one attempt listed");
    await page.waitForSelector("[data-testid=quiz-topic]");
    await go(page, "/dashboard/learning/");
    await page.waitForSelector("[data-testid=path-row]");
    await page.waitForSelector("[data-testid=learning-recommended] [data-testid=recommendation]");
    await page.waitForSelector("[data-testid=learning-current]");
    assert(/lessons completed/.test(await page.textContent("[data-testid=learning-page]")), "progress summary");
    await go(page, "/dashboard/");
    await page.waitForSelector("[data-testid=dash-quizzes]");
    await page.waitForSelector("[data-testid=activity-item]");
    // Overview, My notes, My quizzes, My learning, Bookmarks (My projects and 3D explorations were removed).
    assert((await page.locator("[data-testid=workspace-nav] a").count()) === 5, "workspace tabs");
    await shot(page, "07b-workspace");
  });
  await step("public profile shows only what the owner chose (never the email)", async () => {
    await go(guest, "/profile/?u=asha_rao");
    await guest.waitForSelector("[data-testid=public-profile]");
    const t = await guest.textContent("[data-testid=public-profile]");
    assert(t.includes("Asha Rao") && t.includes("IIT Example") && !t.includes(email) && !t.includes("B.Tech") && !t.includes("2027"), t);
    await shot(guest, "08-public-profile");
  });
  await step("settings: edit profile, make it private", async () => {
    await go(page, "/account/settings/");
    await page.waitForSelector("[data-testid=settings-form]");
    await page.fill("[data-testid=first-name]", "Asha K");
    await page.click("[data-testid=visibility-private]");
    await page.click("[data-testid=settings-save]");
    await page.waitForSelector("text=Your profile is saved.");
    await go(guest, "/profile/?u=asha_rao");
    await guest.waitForSelector("[data-testid=profile-missing]");
    await shot(page, "09-settings");
  });
  await step("settings: change password", async () => {
    await page.fill("#password input[name=new-password]", "newchips5");
    await page.fill("#password input[name=confirm-password]", "newchips5");
    await page.click("#password [data-testid=new-password-submit]");
    await page.waitForSelector("text=Your password is saved.");
  });
  await step("session persists across reloads and tabs", async () => {
    await page.reload();
    await signedIn(page);
    const p2 = await ctx.newPage();
    await go(p2, "/");
    await signedIn(p2);
    await p2.close();
  });
  await step("sign out, then sign in with the new password (an unsafe next is ignored)", async () => {
    await page.click("[data-testid=user-menu]");
    await page.click("[data-testid=menu-sign-out]");
    await page.waitForSelector("[data-testid=header-sign-in]");
    await go(page, "/account/sign-in/?next=https://evil.test/");
    await page.fill("input[name=email]", email);
    await page.fill("input[name=password]", PASSWORD);
    await page.click("[data-testid=sign-in-submit]");
    await page.waitForSelector("text=don't match");
    await page.fill("input[name=password]", "newchips5");
    await page.click("[data-testid=sign-in-submit]");
    await page.waitForURL((u) => samePath(u.pathname, "/dashboard/"), { timeout: 15000 });
  });
  await step("password recovery by email link", async () => {
    await page.click("[data-testid=user-menu]");
    await page.click("[data-testid=menu-sign-out]");
    await page.waitForSelector("[data-testid=header-sign-in]");
    await go(page, "/account/forgot-password/");
    await page.fill("input[name=email]", email);
    await page.click("[data-testid=forgot-submit]");
    await page.waitForSelector("text=we sent it a link");
    await page.goto(lastEmail(email, "recovery").link);
    await page.waitForURL(/\/account\/reset-password\//, { timeout: 15000 });
    await page.fill("input[name=new-password]", "reset6chips");
    await page.fill("input[name=confirm-password]", "reset6chips");
    await page.click("[data-testid=new-password-submit]");
    await page.waitForURL((u) => samePath(u.pathname, "/dashboard/"), { timeout: 15000 });
    await page.click("[data-testid=user-menu]");
    await page.click("[data-testid=menu-sign-out]");
    await go(page, "/account/sign-in/");
    await page.fill("input[name=email]", email);
    await page.fill("input[name=password]", "reset6chips");
    await page.click("[data-testid=sign-in-submit]");
    await page.waitForURL((u) => samePath(u.pathname, "/dashboard/"), { timeout: 15000 });
  });
  await step("a reused or foreign link shows a clear error", async () => {
    const p2 = await (await newContext()).newPage();
    await p2.goto(lastEmail(email, "recovery").link);
    await p2.waitForSelector("[data-testid=callback-error]", { timeout: 15000 });
    await go(p2, "/account/callback/?error=access_denied&error_description=User%20cancelled");
    await p2.waitForSelector("text=Sign-in was cancelled.");
    await p2.context().close();
  });

  // ------------------------------------------------------------------ Google
  const gctx = await newContext();
  const g = await gctx.newPage();
  await step("Google: a protected bookmark opens the dialog, Google signs in, onboarding, then the bookmark is made", async () => {
    await go(g, LESSON);
    await g.click("[data-testid=bookmark-lesson]");
    await g.waitForSelector("[data-testid=login-dialog]");
    await g.click("[data-testid=google-sign-in]");
    await g.waitForURL(/\/account\/onboarding\//, { timeout: 20000 });
    assert((await g.inputValue("[data-testid=first-name]")) === "Gita", "Google name not used");
    assert((await g.inputValue("[data-testid=username]")) === "gita_learner", `suggested ${await g.inputValue("[data-testid=username]")}`);
    for (let i = 0; i < 5; i++) await g.click("[data-testid=onboarding-next]");
    await g.waitForURL((u) => samePath(u.pathname, LESSON), { timeout: 20000 });
    let rows = [];
    for (let i = 0; i < 30 && !(rows[0] && rows[0].n === 1); i++) {
      await g.waitForTimeout(500);
      rows = await sql("select count(*)::int as n from public.bookmarks b join auth.users u on u.id = b.user_id where u.email = 'google.learner@example.test'");
    }
    assert(rows[0].n === 1, JSON.stringify(rows));
  });
  await step("Google: signing in again keeps the same account", async () => {
    await g.click("[data-testid=user-menu]");
    await g.click("[data-testid=menu-sign-out]");
    await go(g, "/account/sign-in/");
    await g.click("[data-testid=google-sign-in]");
    await g.waitForURL((u) => samePath(u.pathname, "/dashboard/"), { timeout: 20000 });
    const n = await sql("select count(*)::int as n from auth.users where email = 'google.learner@example.test'");
    assert(n[0].n === 1, "a second account was created");
  });
  await step("Google user can set a password", async () => {
    await go(g, "/account/settings/");
    await g.waitForSelector("text=Set a password");
  });

  // ------------------------------------------------------------------ RLS from the browser
  await step("a signed-in user cannot read or change another user's rows", async () => {
    // The session cookie written by @supabase/ssr ("base64-" + JSON, possibly split into .0, .1 … chunks).
    const cookies = (await gctx.cookies()).filter((c) => /^sb-.*-auth-token(\.\d+)?$/.test(c.name)).sort((a, b) => a.name.localeCompare(b.name, "en", { numeric: true }));
    const raw = decodeURIComponent(cookies.map((c) => c.value).join(""));
    const token = JSON.parse(raw.startsWith("base64-") ? Buffer.from(raw.slice(7), "base64").toString() : raw).access_token;
    const h = { apikey: "e2e-anon-key", authorization: `Bearer ${token}`, "content-type": "application/json", prefer: "return=representation" };
    const notes = await fetch(`${mock.url}/rest/v1/exploration_notes?select=*`, { headers: h }).then((x) => x.json());
    const profiles = await fetch(`${mock.url}/rest/v1/profiles?select=username`, { headers: h }).then((x) => x.json());
    const spoof = await fetch(`${mock.url}/rest/v1/bookmarks`, { method: "POST", headers: h, body: JSON.stringify({ user_id: "00000000-0000-4000-8000-000000000000", resource_type: "lesson", resource_id: "semi:x" }) });
    const anon = await fetch(`${mock.url}/rest/v1/profiles?select=username`, { headers: { apikey: "e2e-anon-key" } });
    const r = { notes: notes.length, profiles: profiles.map((p) => p.username), spoof: spoof.status, anon: anon.status };
    assert(r.notes === 0 && r.profiles.length === 1 && r.profiles[0] === "gita_learner" && r.spoof >= 400 && r.anon >= 400, JSON.stringify(r));
    return `other users' notes 0, profiles visible: own only, spoofed user_id ${r.spoof}, visitor ${r.anon}`;
  });

  // Was: "a visitor can ask to save a quiz result and it is saved after signing in". Since 2026-12-16 a visitor can't
  // take a quiz at all: they sign in first and come back to the quiz.
  await step("a signed-out visitor opening a quiz signs in and comes back to it, and the result is saved", async () => {
    await g.click("[data-testid=user-menu]");
    await g.click("[data-testid=menu-sign-out]");
    await g.waitForSelector("[data-testid=header-sign-in]");
    await go(g, `/quizzes/${quiz.id}/`);
    await g.waitForURL(/\/account\/sign-in\/\?next=/, { timeout: 15000 });
    await g.click("[data-testid=google-sign-in]");
    await g.waitForURL((u) => u.pathname === `/quizzes/${quiz.id}/`, { timeout: 30000 });
    await playQuiz(g);
    const rows = await sql("select count(*)::int as n from public.quiz_attempts a join auth.users u on u.id = a.user_id where u.email = 'google.learner@example.test' and a.status = 'completed'");
    assert(rows[0].n === 1, JSON.stringify(rows));
  });

  // ------------------------------------------------------------------ deletion
  await step("account deletion removes the user and all their data", async () => {
    const before = (await ctx.cookies()).map((c) => c.name).join(",");
    await go(page, "/account/settings/");
    await page.waitForSelector("[data-testid=delete-confirm]").catch(async (e) => {
      throw new Error(`not signed in at deletion; cookies before: ${before}; after: ${(await ctx.cookies()).map((c) => c.name).join(",")}; sessions ${mock.debug()}`);
    });
    await page.fill("[data-testid=delete-confirm]", "asha_rao");
    await page.click("[data-testid=delete-account]");
    await page.waitForURL((u) => u.pathname === "/", { timeout: 20000 });
    await page.waitForSelector("[data-testid=header-sign-in]");
    const left = await sql("select (select count(*) from auth.users where email = 'asha@example.test')::int as users, (select count(*) from public.bookmarks)::int as b, (select count(*) from public.exploration_notes)::int as n, (select count(*) from storage.objects where bucket_id = 'avatars')::int as avatars, (select count(*) from public.project_progress)::int as p");
    assert(left[0].users === 0 && left[0].b === 1 && left[0].n === 0 && left[0].avatars === 0 && left[0].p === 0, JSON.stringify(left[0]));
    return "only the Google user's bookmark remains";
  });

  // ------------------------------------------------------------------ phone
  await step("phone width: sign-in, onboarding and dashboard fit the screen", async () => {
    const m = await browser.newContext({ ...devices["iPhone 13"] });
    const mp = await m.newPage();
    watch(mp);
    await mp.goto(`${BASE}/account/sign-in/`);
    await mp.waitForSelector("[data-testid=sign-in-form]");
    assert(await noHScroll(mp), "sign-in scrolls sideways");
    await shot(mp, "10-phone-sign-in");
    await mp.fill("input[name=email]", "google.learner@example.test");
    await mp.close();
    await m.close();
    const p = await gctx.newPage();
    await p.setViewportSize({ width: 390, height: 844 });
    await go(p, "/dashboard/");
    await p.waitForSelector("[data-testid=dashboard]");
    await p.waitForSelector("[data-testid=dash-recommendations]");
    if (!(await noHScroll(p))) {
      const wide = await p.evaluate(() => [...document.querySelectorAll("main *")].filter((e) => e.getBoundingClientRect().right > window.innerWidth + 1).slice(0, 4).map((e) => `${e.tagName}.${String(e.className).slice(0, 60)}[${e.dataset.testid ?? ""}] ${Math.round(e.getBoundingClientRect().right)}`));
      assert(false, `dashboard scrolls sideways: ${wide.join(" | ")}`);
    }
    await shot(p, "11-phone-dashboard");
    await go(p, "/account/settings/");
    await p.waitForSelector("[data-testid=settings-form]");
    assert(await noHScroll(p), "settings scroll sideways");
  });

  await step("no page errors", async () => {
    const real = errors.filter((e) => !/Minified React error #418|hydrat/i.test(e));
    assert(!real.length, real.slice(0, 5).join("\n"));
    return errors.length ? `${errors.length} hydration warnings ignored` : "none";
  });

  await browser.close();
  server.close();
  await mock.stop();
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  if (process.env.REPORT) fs.writeFileSync(process.env.REPORT, JSON.stringify(results, null, 2));
  process.exit(failed.length ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
