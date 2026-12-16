/* eslint-disable */
/**
 * Browser acceptance test: quizzes behind sign-in, attempts graded and stored by the database, quiz history, and
 * the approximate-location consent (2026-12-16, migration 17).
 *
 *   npm run build:accounts-e2e && npm run e2e:quiz-tracking
 *
 * Runs the static build against mock-supabase.cjs: the real migrations and course content on a throwaway
 * PostgreSQL, Row Level Security on every request, a small Auth API (fake Google consent, email and password) and
 * a stand-in for the capture-location Edge Function that "finds" Bengaluru (the real function's logic is unit
 * tested in supabase/functions/_shared).
 *
 * SHOTS_DIR=<dir> saves screenshots.
 */
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { chromium, devices } = require("playwright");
const { startMockSupabase } = require("./mock-supabase.cjs");

const ROOT = path.resolve(__dirname, "../..");
const OUT = path.join(ROOT, "out");
const MOCK_PORT = 54398;
const ANON_KEY = "e2e-anon-key";
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".glb": "model/gltf-binary", ".svg": "image/svg+xml", ".txt": "text/plain", ".png": "image/png", ".ico": "image/x-icon", ".woff2": "font/woff2", ".webp": "image/webp", ".wasm": "application/wasm" };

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
async function shot(page, name, fullPage = false) {
  if (!SHOTS) return;
  fs.mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage });
}

const QUIZZES = JSON.parse(execFileSync("npx", ["tsx", path.join(__dirname, "dump-quizzes.mts")], { cwd: ROOT, encoding: "utf8", maxBuffer: 32 * 1024 * 1024 }));
const quiz = (id) => QUIZZES.find((q) => q.id === id);
const GATE = { NOT: ([a]) => +!a, AND: ([a, b]) => +(a && b), OR: ([a, b]) => +(a || b), NAND: ([a, b]) => +!(a && b), NOR: ([a, b]) => +!(a || b), XOR: ([a, b]) => +(a !== b), XNOR: ([a, b]) => +(a === b) };
const logicOut = (q) => {
  const v = { ...q.inputs };
  for (const n of q.nodes) v[n.id] = GATE[n.gate](n.from.map((f) => v[f]));
  return v[q.ask];
};

async function modelReady(page, modelId) {
  await page.waitForFunction(
    (id) => {
      const e = window.__semitreeEngine;
      if (!e) return false;
      const m = e.store.getState().model;
      return m.status === "loaded" && e.scene.loaded && !e.runtime.getState().transitioning && m.id === id;
    },
    modelId,
    { timeout: 60000 },
  );
  await page.waitForTimeout(500);
}

/**
 * Answers the question on screen the way a student would: the right answer when `right`, otherwise a wrong one.
 * Nothing is marked right or wrong until the quiz is submitted, so this only checks that the answer was taken.
 */
async function answer(page, q, right = true) {
  const card = page.locator(`[data-testid=question-${q.id}]`);
  await card.waitFor({ timeout: 15000 });
  if (q.kind === "mcq") {
    const opts = card.locator("[data-testid=option]");
    // The database serves options in the authored order, so the index is the same.
    await opts.nth(right ? q.answer : (q.answer + 1) % q.options.length).click();
  } else if (q.kind === "true-false") await card.locator("[data-testid=option]").nth(right === q.answer ? 0 : 1).click();
  else if (q.kind === "logic") await card.locator(`[data-testid=logic-${right ? logicOut(q) : 1 - logicOut(q)}]`).click();
  else if (q.kind === "calculation") await card.locator("[data-testid=calc-input]").fill(String(right ? q.answer : q.answer + 1000));
  else if (q.kind === "match") {
    for (const p of q.pairs) await card.locator(`[data-testid="match-${p.left}"]`).selectOption(right ? p.right : { index: 1 });
  } else if (q.kind === "order") {
    if (right) {
      for (let target = 0; target < q.items.length; target++) {
        for (let guard = 0; guard < 30; guard++) {
          const texts = await card.locator("[data-testid=order-item] span.flex-1").allTextContents();
          const at = texts.indexOf(q.items[target]);
          if (at <= target) break;
          await card.locator("[data-testid=order-item]").nth(at).locator("[data-testid=move-up]").click();
        }
      }
    }
    if (await card.locator("[data-testid=order-keep]").count()) await card.locator("[data-testid=order-keep]").click();
  } else if (q.kind === "identify") {
    await card.locator(`[data-testid=pick-${q.answer[0]}]`).click();
  } else if (q.kind === "model") {
    await modelReady(page, q.modelId);
    const id = q.answer[q.answer.length - 1];
    await page.evaluate((id) => window.__semitreeEngine.api.select(id), id);
    await page.waitForFunction(() => !/Nothing selected/.test(document.querySelector("[data-testid=model-picked]")?.textContent ?? "Nothing selected"), null, { timeout: 15000 });
  } else throw new Error(`no driver for ${q.kind}`);
}

async function takeQuiz(page, q, wrong = new Set()) {
  await page.waitForSelector("[data-testid=quiz-player]", { timeout: 20000 });
  for (let i = 0; i < q.questions.length; i++) {
    await answer(page, q.questions[i], !wrong.has(i));
    if (i < q.questions.length - 1) await page.click("[data-testid=quiz-next]");
  }
}

(async () => {
  if (!fs.existsSync(path.join(OUT, "quizzes/index.html")) || !fs.existsSync(path.join(OUT, "dashboard/quizzes/attempt/index.html"))) {
    console.error("out/ is missing or old: run npm run build:accounts-e2e first.");
    process.exit(2);
  }
  const mock = await startMockSupabase(MOCK_PORT, { confirmEmail: false });
  const server = await serve();
  const BASE = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch({ args: ["--use-gl=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
  const errors = [];
  const watch = (p) => {
    p.on("pageerror", (e) => errors.push(`${p.url()}: ${e.message}`));
    p.on("console", (m) => m.type() === "error" && !/Failed to load resource|status of 40[0-9]|net::ERR_FAILED|Failed to fetch/.test(m.text()) && errors.push(`${p.url()}: ${m.text()}`));
  };
  const newContext = async (opts = {}) => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 }, ...opts });
    ctx.on("page", watch);
    return ctx;
  };
  const sql = async (q, args) => (await mock.pool.query(q, args)).rows;
  const go = (page, p) => page.goto(BASE + p, { waitUntil: "domcontentloaded" });
  const api = async (p, { method = "GET", token, body, headers = {} } = {}) => {
    const r = await fetch(`${mock.url}${p}`, {
      method,
      headers: { apikey: ANON_KEY, authorization: `Bearer ${token ?? ANON_KEY}`, "content-type": "application/json", ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    let json = null;
    try {
      json = await r.json();
    } catch {}
    return { status: r.status, json };
  };
  const GITA = "google.learner@example.test";
  const gitaId = async () => (await sql("select id from auth.users where email = $1", [GITA]))[0]?.id;

  console.log("Visitors");
  const guestCtx = await newContext();
  const guest = await guestCtx.newPage();
  await step("public pages stay public", async () => {
    for (const p of ["/", "/semiconductors/learn/", "/semiconductors/glossary/", "/about/", "/privacy/"]) {
      await go(guest, p);
      await guest.waitForTimeout(400);
      assert(new URL(guest.url()).pathname === p, `${p} redirected to ${guest.url()}`);
    }
    return "home, learn, glossary, about, privacy";
  });
  await step("a quiz link sends a visitor to the sign-in page, keeping the quiz as the destination", async () => {
    await go(guest, "/quizzes/logic-outputs/");
    await guest.waitForURL(/\/account\/sign-in\/\?next=%2Fquizzes%2Flogic-outputs%2F/, { timeout: 15000 });
    await shot(guest, "01-visitor-redirected-to-sign-in");
    return new URL(guest.url()).search;
  });
  await step("the quiz list, quiz history and a saved result also need sign-in", async () => {
    for (const p of ["/quizzes/", "/dashboard/quizzes/", "/dashboard/quizzes/attempt/?id=00000000-0000-4000-8000-000000000000", "/semiconductors/learn/quiz/"]) {
      await go(guest, p);
      await guest.waitForURL(/\/account\/sign-in\//, { timeout: 15000 });
    }
    return "4 pages";
  });
  await step("the old quiz address forwards to the quiz page (and so to sign-in)", async () => {
    await go(guest, "/semiconductors/learn/quiz/manufacturing-sample/");
    await guest.waitForURL(/\/account\/sign-in\/\?next=%2Fquizzes%2Fmanufacturing-sample%2F/, { timeout: 15000 });
  });
  await step("quiz pages hold no questions or answers (only title and counts)", async () => {
    const html = fs.readFileSync(path.join(OUT, "quizzes/logic-outputs/index.html"), "utf8");
    const q = quiz("logic-outputs");
    for (const x of q.questions) assert(!html.includes(x.explanation.slice(0, 30)), `explanation of ${x.id} in the page`);
    assert(!html.includes(q.questions[0].prompt.slice(0, 30)), "a question prompt is in the page");
    return "no prompts or explanations in the HTML";
  });
  await step("direct API calls without a session get no quiz data and can't start or submit", async () => {
    const list = await api("/rest/v1/quizzes?select=id,questions");
    assert(list.status === 403, `quizzes ${list.status}`);
    const keys = await api("/rest/v1/quiz_answer_keys?select=*");
    assert(keys.status === 403, `keys ${keys.status}`);
    const start = await api("/rest/v1/rpc/start_quiz_attempt", { method: "POST", body: { p_quiz_id: "logic-outputs" } });
    assert(start.status === 403, `start ${start.status}`);
    const submit = await api("/rest/v1/rpc/submit_quiz_attempt", { method: "POST", body: { p_attempt_id: "00000000-0000-4000-8000-000000000000", p_answers: {} } });
    assert(submit.status === 403, `submit ${submit.status}`);
    const attempts = await api("/rest/v1/quiz_attempts?select=*");
    assert(attempts.status === 403, `attempts ${attempts.status}`);
    const geo = await api("/functions/v1/capture-location", { method: "POST", body: {} });
    assert(geo.status === 401, `capture-location ${geo.status}`);
    return "403 × 5, function 401";
  });
  await step("Chip Lab is still protected", async () => {
    await go(guest, "/chip-lab/design/?id=x");
    await guest.waitForURL(/\/chip-lab\/sign-in\//, { timeout: 15000 });
  });

  console.log("Sign in with Google and come back to the quiz");
  const ctx = await newContext();
  const page = await ctx.newPage();
  await step("new Google user: sign-in → onboarding → back to the requested quiz", async () => {
    await go(page, "/quizzes/logic-outputs/");
    await page.waitForURL(/\/account\/sign-in\//, { timeout: 15000 });
    await page.click("[data-testid=google-sign-in]");
    await page.waitForURL(/\/account\/onboarding\/\?next=%2Fquizzes%2Flogic-outputs%2F/, { timeout: 20000 });
    await sql("update public.profiles set username = 'gita_l', onboarding_completed = true where id = (select id from auth.users where email = $1)", [GITA]);
    await page.reload();
    await page.waitForURL((u) => u.pathname === "/quizzes/logic-outputs/", { timeout: 20000 });
    await page.waitForSelector("[data-testid=quiz-begin]:not([disabled])", { timeout: 20000 });
    return "landed on /quizzes/logic-outputs/";
  });

  console.log("Location consent");
  await step("the location disclosure is shown once signed in, and nothing is stored yet", async () => {
    await page.waitForSelector("[data-testid=location-consent]", { timeout: 15000 });
    const t = await page.locator("[data-testid=location-consent]").textContent();
    assert(t.includes("approximate city, region and country") && t.includes("not your precise location"), t.slice(0, 120));
    assert((await sql("select count(*)::int n from public.student_locations where user_id = $1", [await gitaId()]))[0].n === 0, "row before consent");
    assert(mock && (await page.evaluate(() => typeof navigator.geolocation.getCurrentPosition === "function")), "sanity");
    await shot(page, "02-location-disclosure");
    return "disclosure shown";
  });
  await step("Allow stores the approximate location from the server, without asking the browser for GPS", async () => {
    await ctx.grantPermissions([]); // no geolocation permission is ever granted, and none is asked for
    await page.click("[data-testid=location-allow]");
    await page.waitForSelector("[data-testid=location-consent]", { state: "detached", timeout: 15000 });
    await page.waitForSelector("[data-testid=auth-notice]", { timeout: 10000 });
    const row = (await sql("select consent, country, country_code, region, city, timezone, location_source, location_collected_at from public.student_locations where user_id = $1", [await gitaId()]))[0];
    assert(row && row.consent === "granted" && row.city === "Bengaluru" && row.region === "Karnataka" && row.country_code === "IN" && row.location_source === "ip_geolocation" && row.location_collected_at, JSON.stringify(row));
    const cols = (await sql("select column_name from information_schema.columns where table_name = 'student_locations'")).map((r) => r.column_name);
    assert(!cols.some((c) => /ip|lat|lon|address/.test(c)), `columns ${cols}`);
    await shot(page, "03-location-saved-notice");
    return `${row.city}, ${row.region}, ${row.country}`;
  });
  await step("the disclosure is not shown again", async () => {
    await page.reload();
    await page.waitForSelector("[data-testid=quiz-begin]:not([disabled])", { timeout: 20000 });
    await page.waitForTimeout(1500);
    assert((await page.locator("[data-testid=location-consent]").count()) === 0, "shown again");
  });

  console.log("Taking a quiz");
  const lq = quiz("logic-outputs");
  let first;
  await step("Start creates an in-progress attempt for this student, with the quiz version", async () => {
    await shot(page, "04-quiz-start");
    await page.click("[data-testid=quiz-begin]");
    await page.waitForSelector("[data-testid=quiz-player]");
    first = await page.locator("[data-testid=quiz-player]").getAttribute("data-attempt");
    const row = (await sql("select user_id, quiz_id, quiz_version, quiz_title, status, started_at from public.quiz_attempts where id = $1", [first]))[0];
    assert(row && row.user_id === (await gitaId()) && row.quiz_id === "logic-outputs" && row.status === "in_progress" && row.quiz_version === 1 && row.started_at, JSON.stringify(row));
    return `attempt ${first.slice(0, 8)}…, version ${row.quiz_version}`;
  });
  await step("answers can be changed before submitting, and nothing is graded in the browser", async () => {
    await answer(page, lq.questions[0], false);
    await answer(page, lq.questions[0], true);
    assert((await page.locator("[data-testid=feedback]").count()) === 0, "feedback before submission");
    assert((await page.locator("[data-testid=quiz-answered]").textContent()).startsWith("1 of"), "answered count");
    await page.click("[data-testid=quiz-next]");
    for (let i = 1; i < lq.questions.length; i++) {
      await answer(page, lq.questions[i], i !== 1);
      if (i < lq.questions.length - 1) await page.click("[data-testid=quiz-next]");
    }
    await shot(page, "05-quiz-answering");
    return "6 answered, 1 wrong on purpose";
  });
  await step("submitting (twice, quickly) grades once in the database and shows the result", async () => {
    await page.locator("[data-testid=quiz-submit]").dblclick();
    await page.waitForSelector("[data-testid=quiz-result]", { timeout: 20000 });
    const h = await page.locator("[data-testid=quiz-result] h2").textContent();
    assert(h.includes(`You scored ${lq.questions.length - 1} of ${lq.questions.length}`), h);
    const row = (await sql("select status, score, total_questions, correct_answers, incorrect_answers, unanswered_questions, percentage, duration_seconds, submitted_at from public.quiz_attempts where id = $1", [first]))[0];
    assert(row.status === "completed" && row.score === 5 && row.total_questions === 6 && row.correct_answers === 5 && row.incorrect_answers === 1 && row.unanswered_questions === 0 && Number(row.percentage) === 83.33 && row.duration_seconds >= 0 && row.submitted_at, JSON.stringify(row));
    const n = (await sql("select count(*)::int n from public.quiz_attempts where user_id = $1 and status = 'completed'", [await gitaId()]))[0].n;
    assert(n === 1, `${n} completed attempts`);
    const answers = (await sql("select count(*)::int n, count(*) filter (where is_correct)::int ok from public.quiz_attempt_answers where attempt_id = $1", [first]))[0];
    assert(answers.n === 6 && answers.ok === 5, JSON.stringify(answers));
    const res = await page.locator("[data-testid=quiz-result]").textContent();
    assert(res.includes(lq.questions[0].explanation.slice(0, 20)), "explanations after submission");
    await shot(page, "06-quiz-result", true);
    return `${h}; one attempt stored; 6 answers`;
  });
  await step("the attempt is listed under the quiz", async () => {
    await page.waitForSelector("[data-testid=attempt-row][data-status=completed]");
    assert((await page.locator("[data-testid=attempt-row]").count()) === 1, "rows");
  });

  let second;
  await step("Try again starts a new attempt and keeps the first", async () => {
    await page.click("[data-testid=quiz-restart]");
    await page.waitForSelector("[data-testid=quiz-player]");
    second = await page.locator("[data-testid=quiz-player]").getAttribute("data-attempt");
    assert(second && second !== first, "same attempt");
    const rows = await sql("select id, status, score from public.quiz_attempts where user_id = $1 order by started_at", [await gitaId()]);
    assert(rows.length === 2 && rows[0].score === 5 && rows[1].status === "in_progress", JSON.stringify(rows));
    return "2 attempts";
  });

  await step("a dropped connection keeps the answers; a reload resumes the attempt; submit works once back online", async () => {
    await answer(page, lq.questions[0], true);
    await page.click("[data-testid=quiz-next]");
    await answer(page, lq.questions[1], true);
    await page.route("**/rest/v1/rpc/submit_quiz_attempt", (r) => r.abort("internetdisconnected"));
    for (let i = 1; i < lq.questions.length - 1; i++) await page.click("[data-testid=quiz-next]");
    await page.click("[data-testid=quiz-submit]");
    await page.click("[data-testid=quiz-confirm-submit]");
    await page.waitForSelector("[data-testid=quiz-error]", { timeout: 15000 });
    const msg = await page.locator("[data-testid=quiz-error]").textContent();
    assert(/offline|kept on this device/i.test(msg), msg);
    assert((await sql("select status from public.quiz_attempts where id = $1", [second]))[0].status === "in_progress", "graded while offline");
    await shot(page, "07-quiz-offline");
    await page.reload();
    await page.waitForSelector("[data-testid=quiz-open-attempt]", { timeout: 20000 });
    await page.click("[data-testid=quiz-begin]");
    await page.waitForSelector("[data-testid=quiz-player]");
    assert((await page.locator("[data-testid=quiz-player]").getAttribute("data-attempt")) === second, "a different attempt was opened");
    assert((await page.locator("[data-testid=quiz-answered]").textContent()).startsWith("2 of"), await page.locator("[data-testid=quiz-answered]").textContent());
    await page.unroute("**/rest/v1/rpc/submit_quiz_attempt");
    for (let i = 2; i < lq.questions.length; i++) {
      await page.locator("[data-testid=quiz-nav]").nth(i).click();
      await answer(page, lq.questions[i], true);
    }
    await page.click("[data-testid=quiz-submit]");
    await page.waitForSelector("[data-testid=quiz-result]", { timeout: 20000 });
    const h = await page.locator("[data-testid=quiz-result] h2").textContent();
    assert(h.includes("6 of 6"), h);
    return "resumed with 2 answers kept, then 6 of 6";
  });

  await step("timed mode: a clock counts down", async () => {
    await go(page, "/quizzes/match-parts/");
    await page.waitForSelector("[data-testid=quiz-timed]");
    await page.check("[data-testid=quiz-timed]");
    await page.click("[data-testid=quiz-begin]");
    const a = await page.locator("[data-testid=quiz-clock]").textContent();
    await page.waitForTimeout(2200);
    const b = await page.locator("[data-testid=quiz-clock]").textContent();
    const sec = (t) => Number(t.split(":")[0]) * 60 + Number(t.split(":")[1]);
    assert(sec(b) < sec(a), `${a} → ${b}`);
    return `${a} → ${b}`;
  });

  await step("an expired session mid-quiz goes to sign-in, back to the quiz, and the answers are still there", async () => {
    const mq = quiz("match-parts");
    await answer(page, mq.questions[0], true);
    await page.waitForTimeout(300);
    await fetch(`${mock.url}/__test/expire-sessions`, { method: "POST" });
    await page.click("[data-testid=quiz-next]");
    await page.click("[data-testid=quiz-next]");
    await page.click("[data-testid=quiz-submit]");
    await page.click("[data-testid=quiz-confirm-submit]");
    await page.waitForURL(/\/account\/sign-in\/\?next=%2Fquizzes%2Fmatch-parts%2F/, { timeout: 20000 });
    await page.click("[data-testid=google-sign-in]");
    await page.waitForURL((u) => u.pathname === "/quizzes/match-parts/", { timeout: 20000 });
    await page.waitForSelector("[data-testid=quiz-open-attempt]", { timeout: 20000 });
    await page.click("[data-testid=quiz-begin]");
    await page.waitForSelector("[data-testid=quiz-player]");
    const t = await page.locator("[data-testid=quiz-answered]").textContent();
    assert(t.startsWith("1 of"), t);
    return "signed in again, 1 answer kept";
  });

  console.log("Every quiz grades correctly on the server");
  await step(`all ${QUIZZES.length} quizzes: right answers score 100 % (every question kind, graded by the database)`, async () => {
    const done = [];
    for (const q of QUIZZES) {
      await go(page, `/quizzes/${q.id}/`);
      await page.waitForSelector("[data-testid=quiz-begin]:not([disabled])", { timeout: 20000 });
      if (await page.locator("[data-testid=quiz-start-over]").count()) await page.click("[data-testid=quiz-start-over]");
      else await page.click("[data-testid=quiz-begin]");
      await takeQuiz(page, q);
      await page.click("[data-testid=quiz-submit]");
      await page.waitForSelector("[data-testid=quiz-result]", { timeout: 20000 });
      const h = await page.locator("[data-testid=quiz-result] h2").textContent();
      if (!h.includes(`${q.questions.length} of ${q.questions.length}`)) throw new Error(`${q.id}: ${h}`);
      if (q.questions.some((x) => x.kind === "model") && !done.some((d) => d.includes("model"))) await shot(page, "08-quiz-3d-result");
      done.push(`${q.id}${q.questions.some((x) => x.kind === "model") ? " (model)" : ""}`);
    }
    const kinds = new Set(QUIZZES.flatMap((q) => q.questions.map((x) => x.kind)));
    return `${done.length} quizzes; kinds ${[...kinds].join(", ")}`;
  });

  console.log("Quiz history");
  await step("My quizzes shows totals, the latest attempt, best and latest per quiz, and every attempt", async () => {
    await go(page, "/dashboard/quizzes/");
    await page.waitForSelector("[data-testid=quiz-history]", { timeout: 20000 });
    const attempts = Number(await page.locator("[data-testid=quiz-stat-attempts]").textContent());
    const db = (await sql("select count(*)::int n, count(distinct quiz_id)::int q, count(distinct quiz_id) filter (where status = 'completed')::int c from public.quiz_attempts where user_id = $1", [await gitaId()]))[0];
    assert(attempts === db.n, `${attempts} vs ${db.n}`);
    assert(Number(await page.locator("[data-testid=quiz-stat-distinct]").textContent()) === db.q, "distinct");
    assert(Number(await page.locator("[data-testid=quiz-stat-completed]").textContent()) === db.c, "completed");
    assert((await page.locator("[data-testid=quiz-stat-best]").textContent()) === "100%", "best");
    assert(await page.locator("[data-testid=quiz-latest]").count(), "latest");
    const lo = await page.locator("[data-testid=quiz-summary-row]", { hasText: lq.title }).textContent();
    // 83 % → 100 % → 100 % (the run through every quiz added the third): best and latest are 100 %.
    assert(/100%100%/.test(lo.replace(/\s/g, "")), lo);
    assert((await page.locator("[data-testid=quiz-history-row]").count()) === db.n, "rows");
    await shot(page, "09-my-quizzes", true);
    return `${db.n} attempts, ${db.q} quizzes, ${db.c} completed`;
  });
  await step("a previous result reopens with its answers and explanations", async () => {
    await page.locator("[data-testid=quiz-history-row]", { hasText: lq.title }).filter({ hasText: "83%" }).locator("[data-testid=quiz-history-open]").click();
    await page.waitForSelector("[data-testid=quiz-result]", { timeout: 20000 });
    const h = await page.locator("[data-testid=quiz-result] h2").textContent();
    assert(h.includes("5 of 6"), h);
    assert((await page.locator("[data-testid=result-row][data-correct=false]").count()) === 1, "one wrong");
    assert((await page.locator("[data-testid=quiz-result]").textContent()).includes(lq.questions[1].prompt.slice(0, 20)), "prompts shown");
    await shot(page, "10-reopened-result", true);
    return h;
  });

  console.log("Another student and direct API attacks");
  const RAVI = "ravi.student@example.test";
  const signup = await api("/auth/v1/signup", { method: "POST", body: { email: RAVI, password: "ravi-password-1" } });
  const raviToken = signup.json?.access_token;
  const raviId = (await sql("select id from auth.users where email = $1", [RAVI]))[0]?.id;
  await sql("update public.profiles set username = 'ravi_m', onboarding_completed = true where id = $1", [raviId]);
  const gitaAttempt = first;
  await step("another student can't read, open or change Gita's attempts", async () => {
    assert(raviToken, `no token: ${JSON.stringify(signup.json).slice(0, 120)}`);
    const list = await api(`/rest/v1/quiz_attempts?select=id&id=eq.${gitaAttempt}`, { token: raviToken });
    assert(list.status === 200 && list.json.length === 0, JSON.stringify(list));
    const res = await api("/rest/v1/rpc/get_quiz_attempt_result", { method: "POST", token: raviToken, body: { p_attempt_id: gitaAttempt } });
    assert(res.status >= 400, `result ${res.status}`);
    const upd = await api(`/rest/v1/quiz_attempts?id=eq.${gitaAttempt}`, { method: "PATCH", token: raviToken, body: { score: 0 } });
    assert(upd.status === 403, `update ${upd.status}`);
    const sub = await api("/rest/v1/rpc/submit_quiz_attempt", { method: "POST", token: raviToken, body: { p_attempt_id: second, p_answers: {} } });
    assert(sub.status >= 400, `submit someone else's ${sub.status}`);
    const loc = await api("/rest/v1/student_locations?select=*", { token: raviToken });
    assert(loc.status === 200 && loc.json.length === 0, "sees a location");
    assert((await sql("select score from public.quiz_attempts where id = $1", [gitaAttempt]))[0].score === 5, "score changed");
    return "nothing visible or changeable";
  });
  await step("a student can't set their own score, insert an attempt, or record a location", async () => {
    const start = await api("/rest/v1/rpc/start_quiz_attempt", { method: "POST", token: raviToken, body: { p_quiz_id: "india-sample" } });
    assert(start.status === 200, `start ${start.status}`);
    const id = start.json.attempt_id;
    assert(!JSON.stringify(start.json.quiz).includes("explanation") && !JSON.stringify(start.json.quiz).includes('"answer"'), "answers in start");
    const upd = await api(`/rest/v1/quiz_attempts?id=eq.${id}`, { method: "PATCH", token: raviToken, body: { score: 4, status: "completed" } });
    assert(upd.status === 403, `own update ${upd.status}`);
    const ins = await api("/rest/v1/quiz_attempts", { method: "POST", token: raviToken, body: { quiz_id: "india-sample", score: 4, total_questions: 4, status: "completed" } });
    assert(ins.status === 403, `insert ${ins.status}`);
    const sub = await api("/rest/v1/rpc/submit_quiz_attempt", { method: "POST", token: raviToken, body: { p_attempt_id: id, p_answers: { score: 4, percentage: 100 } } });
    assert(sub.status === 200 && sub.json.score === 0 && sub.json.unanswered === 4, JSON.stringify(sub.json).slice(0, 160));
    const again = await api("/rest/v1/rpc/submit_quiz_attempt", { method: "POST", token: raviToken, body: { p_attempt_id: id, p_answers: {} } });
    assert(again.json.duplicate === true && (await sql("select count(*)::int n from public.quiz_attempts where user_id = $1", [raviId]))[0].n === 1, "duplicate");
    const rec = await api("/rest/v1/rpc/record_ip_location", { method: "POST", token: raviToken, body: { p_user: raviId, p_status: "ok", p_country_code: "FR", p_country: "France", p_region: "x", p_city: "Paris", p_timezone: "Europe/Paris" } });
    assert(rec.status === 403, `record ${rec.status}`);
    const fn = await api("/functions/v1/capture-location", { method: "POST", token: raviToken, body: {} });
    assert(fn.status === 409, `capture without consent ${fn.status}`);
    const forge = await api(`/rest/v1/student_locations`, { method: "POST", token: raviToken, body: { user_id: raviId, consent: "granted", city: "Paris" } });
    assert(forge.status === 403, `insert location ${forge.status}`);
    return "score 0 of 4 from the database; duplicates ignored";
  });

  const rctx = await newContext({ ...devices["Pixel 7"] });
  const rpage = await rctx.newPage();
  await step("phone: a student who declines location can still take quizzes", async () => {
    await go(rpage, "/quizzes/india-sample/");
    await rpage.waitForURL(/\/account\/sign-in\//, { timeout: 15000 });
    await rpage.fill("[data-testid=sign-in-form] input[type=email]", RAVI);
    await rpage.fill("[data-testid=sign-in-form] input[type=password]", "ravi-password-1");
    await rpage.click("[data-testid=sign-in-submit]");
    await rpage.waitForURL((u) => u.pathname === "/quizzes/india-sample/", { timeout: 20000 });
    await rpage.waitForSelector("[data-testid=location-consent]", { timeout: 15000 });
    await shot(rpage, "11-phone-location-disclosure");
    await rpage.click("[data-testid=location-decline]");
    await rpage.waitForSelector("[data-testid=location-consent]", { state: "detached" });
    const row = (await sql("select consent, country, city from public.student_locations where user_id = $1", [raviId]))[0];
    assert(row.consent === "declined" && row.country === null && row.city === null, JSON.stringify(row));
    await rpage.click("[data-testid=quiz-begin]");
    await takeQuiz(rpage, quiz("india-sample"));
    await shot(rpage, "12-phone-quiz");
    await rpage.click("[data-testid=quiz-submit]");
    await rpage.waitForSelector("[data-testid=quiz-result]", { timeout: 20000 });
    const fits = await rpage.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
    assert(fits, "sideways scroll");
    await shot(rpage, "13-phone-result");
    return "declined, quiz taken, 4 of 4";
  });
  await step("phone: My quizzes fits the screen", async () => {
    await go(rpage, "/dashboard/quizzes/");
    await rpage.waitForSelector("[data-testid=quiz-history]", { timeout: 20000 });
    const fits = await rpage.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
    assert(fits, "sideways scroll");
    await shot(rpage, "14-phone-my-quizzes", true);
  });

  console.log("Location settings");
  await step("Settings shows the shared location; the student can correct it", async () => {
    await go(page, "/account/settings/#location");
    await page.waitForSelector("[data-testid=location-settings]", { timeout: 20000 });
    await page.waitForFunction(() => /Bengaluru/.test(document.querySelector("[data-testid=location-status]")?.textContent ?? ""), null, { timeout: 15000 });
    await page.locator("[data-testid=settings-location]").scrollIntoViewIfNeeded();
    await shot(page, "15-settings-location");
    await page.click("[data-testid=location-correct]");
    await page.selectOption("[data-testid=location-country]", "IN");
    await page.fill("[data-testid=location-region]", "Kerala");
    await page.fill("[data-testid=location-city]", "Kochi");
    await page.click("[data-testid=location-save]");
    await page.waitForFunction(() => /Kochi/.test(document.querySelector("[data-testid=location-status]")?.textContent ?? ""), null, { timeout: 15000 });
    const row = (await sql("select city, region, country, location_source from public.student_locations where user_id = $1", [await gitaId()]))[0];
    assert(row.city === "Kochi" && row.region === "Kerala" && row.country === "India" && row.location_source === "user_corrected", JSON.stringify(row));
    return "Kochi, Kerala, India (entered by the student)";
  });
  await step("updating from the connection is limited to once a day (a corrected location can be refreshed)", async () => {
    await page.click("[data-testid=location-refresh]");
    await page.waitForFunction(() => /Bengaluru/.test(document.querySelector("[data-testid=location-status]")?.textContent ?? ""), null, { timeout: 15000 });
    return "refreshed to Bengaluru";
  });
  await step("stop sharing deletes the stored location", async () => {
    await page.click("[data-testid=location-stop]");
    await page.waitForFunction(() => /Not shared/.test(document.querySelector("[data-testid=location-status]")?.textContent ?? ""), null, { timeout: 15000 });
    const row = (await sql("select consent, country, region, city, timezone, location_collected_at from public.student_locations where user_id = $1", [await gitaId()]))[0];
    assert(row.consent === "declined" && !row.country && !row.region && !row.city && !row.timezone && !row.location_collected_at, JSON.stringify(row));
    await shot(page, "16-settings-location-off");
    return "consent declined, values cleared";
  });
  await step("turning it back on works, and a failed lookup leaves it empty without errors", async () => {
    await fetch(`${mock.url}/__test/geo`, { method: "POST", body: JSON.stringify({ fails: true }) });
    await page.click("[data-testid=location-settings-allow]");
    await page.waitForFunction(() => /no location has been found yet/.test(document.querySelector("[data-testid=location-status]")?.textContent ?? ""), null, { timeout: 15000 });
    const row = (await sql("select consent, city, lookup_status from public.student_locations where user_id = $1", [await gitaId()]))[0];
    assert(row.consent === "granted" && row.city === null && row.lookup_status === "failed", JSON.stringify(row));
    await fetch(`${mock.url}/__test/geo`, { method: "POST", body: JSON.stringify({ fails: false }) });
    return "granted, empty, lookup failed";
  });

  await step("the data export includes quiz attempts, graded answers and the location row", async () => {
    const tok = await api("/auth/v1/token?grant_type=password", { method: "POST", body: { email: RAVI, password: "ravi-password-1" } });
    const ex = await api("/rest/v1/rpc/export_my_data", { method: "POST", token: tok.json.access_token, body: {} });
    assert(ex.status === 200 && ex.json.quiz_attempts.length >= 2 && ex.json.quiz_attempt_answers.length >= 4 && ex.json.student_locations.length === 1, JSON.stringify(Object.keys(ex.json || {})));
    return `${ex.json.quiz_attempts.length} attempts, ${ex.json.quiz_attempt_answers.length} answers`;
  });

  await browser.close();
  server.close();
  await mock.stop();

  const relevant = errors.filter((e) => !/favicon|ERR_INTERNET_DISCONNECTED|internetdisconnected|ERR_TUNNEL|ERR_NAME_NOT_RESOLVED|WebGL|GPU stall|three/i.test(e));
  if (relevant.length) {
    console.log("\nBrowser errors:");
    relevant.slice(0, 20).forEach((e) => console.log("  " + e));
  }
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  if (process.env.E2E_REPORT) fs.writeFileSync(process.env.E2E_REPORT, JSON.stringify({ results, errors: relevant }, null, 2));
  process.exit(failed.length || relevant.length ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
