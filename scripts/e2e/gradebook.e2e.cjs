/* eslint-disable */
/**
 * Browser acceptance test for the gradebook (academic platform, Phase 8, docs/GRADEBOOK.md).
 *
 *   npm run build:accounts-e2e && npm run e2e:gradebook      (STOP=1 ends at the first failure, SHOTS_DIR=<dir>)
 *
 * The static site against mock-supabase.cjs (real migrations and RLS on a throwaway PostgreSQL). Students hand in an assignment and a quiz;
 * the teacher marks, comments on code, adds a column, sets shares and grades, changes marks with a reason, approves, releases and corrects
 * final results, and downloads the gradebook; the numbers on every page and in both files have to be the same. Students see what was
 * released and nothing else; administrators see their own college and nothing else.
 */
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { chromium } = require("playwright");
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
const all = [];
let fatal = false;
async function step(name, fn) {
  if (fatal) return;
  const t = Date.now();
  try {
    const detail = await fn();
    results.push({ name, ok: true, detail, ms: Date.now() - t });
    console.log(`  ✓ ${name}${detail ? ` — ${detail}` : ""}`);
  } catch (err) {
    if (process.env.STOP) fatal = true;
    if (SHOTS) for (const [i, p] of all.entries()) await p.screenshot({ path: path.join(SHOTS, `failed-${i}.png`), fullPage: true }).catch(() => {});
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
  if (!fs.existsSync(path.join(OUT, "college/performance/index.html"))) {
    console.error("out/college/performance is missing: run npm run build:accounts-e2e first.");
    process.exit(2);
  }
  const mock = await startMockSupabase(MOCK_PORT);
  const server = await serve();
  const BASE = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch();
  const errors = [];
  const newPage = async (opts = {}) => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true, deviceScaleFactor: SHOTS ? 2 : 1, ...opts });
    ctx.on("page", (p) => {
      answerLocation(p);
      p.on("pageerror", (e) => errors.push(`${p.url()}: ${e.message}`));
      p.on("console", (m) => m.type() === "error" && !/Failed to load resource|status of 4[0-9][0-9]/.test(m.text()) && errors.push(`${p.url()}: ${m.text()}`));
    });
    const page = await ctx.newPage();
    all.push(page);
    page.setDefaultTimeout(15000);
    return page;
  };
  const sql = async (q, args) => (await mock.pool.query(q, args)).rows;
  const go = (page, p) => page.goto(p.startsWith("http") ? p : BASE + p, { waitUntil: "domcontentloaded" });
  const id = (t) => `[data-testid=${t}]`;
  const text = async (page, sel) => (await page.textContent(sel)).replace(/\s+/g, " ");
  const emailTo = (to, kind) => [...mock.emails].reverse().find((e) => e.to === to && e.kind === kind);
  const fits = async (page, what) => assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), `${what} scrolls sideways`);

  /** An existing Semitree user, signed in through Chip Lab as before the academic platform. */
  async function user(email, first, last) {
    const page = await newPage();
    await go(page, "/chip-lab/");
    await page.click(id("chip-lab-start"));
    await page.fill(id("code-email"), email);
    await page.click(id("email-send-code"));
    await page.waitForSelector(id("email-verify-form"));
    await page.fill(id("code-input"), emailTo(email, "otp").code);
    await page.click(id("email-verify"));
    await page.waitForURL(/\/account\/onboarding\//);
    await sql("update public.profiles set username = $2, first_name = $3, last_name = $4, onboarding_completed = true where id = (select id from auth.users where email = $1)", [email, email.split("@")[0].replace(/\W/g, "_"), first, last]);
    return page;
  }
  const confirm = async (page) => {
    await page.click(id("confirm-yes"));
    await page.waitForSelector(id("confirm-dialog"), { state: "hidden" });
  };
  const closeDialog = (page) => page.keyboard.press("Escape");
  /** Calls a database function with the session of the page, as somebody with the browser's developer tools could. */
  const rest = async (page, method, path, args) => {
    const token = await page.evaluate(() => {
      for (const v of [...Object.values(localStorage), ...document.cookie.split("; ").map((c) => decodeURIComponent(c.slice(c.indexOf("=") + 1)))]) {
        try {
          const j = JSON.parse(v.startsWith("base64-") ? atob(v.slice(7)) : v);
          if (j && j.access_token) return j.access_token;
        } catch {}
      }
      return null;
    });
    assert(token, "no session found in the page");
    const r = await fetch(`${mock.url}/rest/v1/${path}`, { method, headers: { "content-type": "application/json", apikey: ANON_KEY, authorization: `Bearer ${token}` }, body: args && JSON.stringify(args) });
    return { ok: r.ok, body: await r.json().catch(() => null) };
  };
  const call = async (page, fn, args) => {
    const r = await rest(page, "POST", `rpc/${fn}`, args);
    // A refusal counts only if the function was really asked.
    assert(!/42883|PGRST202|PGRST203/.test(r.body?.code ?? ""), `${fn}: ${JSON.stringify(r.body)}`);
    return r;
  };

  const read = async (page, table) => (await rest(page, "GET", `${table}?select=*`)).body;
  const write = (page, table, change) => rest(page, "PATCH", `${table}?id=not.is.null`, change);
  const until = async (what, fn) => {
    for (let i = 0; i < 150; i++) {
      if (await fn()) return;
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error(`${what} didn't happen`);
  };

  // Two approved colleges and a course, written directly: how they get there is tested in college.e2e.cjs and classroom.e2e.cjs.
  const A = (await sql("insert into public.institutions (name, country, status) values ('Malabar Institute of Technology', 'India', 'approved') returning id"))[0].id;
  const B = (await sql("insert into public.institutions (name, country, status) values ('Deccan College', 'India', 'approved') returning id"))[0].id;
  const department = async (name, code) => (await sql("insert into public.departments (institution_id, name, code) values ($1, $2, $3) returning id", [A, name, code]))[0].id;
  const ece = await department("Electronics", "ECE");
  const cse = await department("Computer Science", "CSE");
  await sql("insert into public.academic_terms (institution_id, academic_year, name, starts_on, ends_on, status) values ($1, '2026-27', 'Even semester', '2027-01-04', '2027-05-20', 'active')", [A]);
  const member = async (email, inst, role, name, roll, dept) => {
    await sql("insert into auth.users (email, email_confirmed_at) select $1, now() where not exists (select 1 from auth.users where email = $1)", [email]);
    return (await sql("insert into public.institution_memberships (institution_id, user_id, role, department_id, display_name, roll_number, academic_year) select $2, id, $3, $6, $4, $5, case when $3 = 'student' then '2026-27' end from auth.users where email = $1 returning id", [email, inst, role, name, roll ?? null, dept ?? null]))[0].id;
  };
  const pages = {};
  const m = {};
  for (const [key, first, last, inst, role, roll, dept] of [
    ["teacher", "Ravi", "Menon", A, "faculty", null, ece],
    ["other", "Leela", "Das", A, "faculty", null, cse],
    ["asha", "Asha", "Rao", A, "student", "24EC001", ece],
    ["bala", "Bala", "Iyer", A, "student", "24EC002", ece],
    ["admin", "Anita", "Pillai", A, "institution_admin", null, null],
    ["hod", "Hari", "Varma", A, "department_admin", null, cse],
    ["adminb", "Omar", "Khan", B, "institution_admin", null, null],
  ]) {
    pages[key] = await user(`${key}@mail.test`, first, last);
    m[key] = await member(`${key}@mail.test`, inst, role, `${first} ${last}`, roll, dept);
  }
  m.chitra = await member("chitra@mail.test", A, "student", "Chitra Nair", "24EC003", ece);
  const { teacher, other, asha, bala, admin, hod, adminb } = pages;
  const course = async (title, code, dept, staff) => {
    const c = (await sql("insert into public.courses (institution_id, department_id, title, code, status) values ($1, $2, $3, $4, 'active') returning id", [A, dept, title, code]))[0].id;
    await sql("insert into public.course_staff (course_id, membership_id, role) values ($1, $2, 'instructor')", [c, staff]);
    return c;
  };
  const courseId = await course("Digital Design", "EC301", ece, m.teacher);
  const otherId = await course("Programming", "CS101", cse, m.other);
  const section = async (name) => (await sql("insert into public.course_sections (course_id, name) values ($1, $2) returning id", [courseId, name]))[0].id;
  const [sa, sb] = [await section("A"), await section("B")];
  const enrolled = {};
  for (const [who, s] of [["asha", sa], ["bala", sa], ["chitra", sb]]) enrolled[who] = (await sql("insert into public.course_enrolments (course_id, section_id, membership_id, status) values ($1, $2, $3, 'active') returning id", [courseId, s, m[who]]))[0].id;

  const ok = async (page, fn, args) => {
    const r = await call(page, fn, args);
    assert(r.ok, `${fn}: ${JSON.stringify(r.body)}`);
    return r.body;
  };
  const refused = async (page, fn, args, what) => assert(!(await call(page, fn, args)).ok, `${what} was allowed`);
  /** Everything a student's browser is sent, to look for marks that aren't released. */
  const received = [];
  asha.context().on("response", (r) => {
    if (r.url().startsWith(mock.url)) r.text().then((t) => received.push(`${r.url()} ${t}`)).catch(() => {});
  });
  const tab = (page, t) => go(page, `/college/course/?id=${courseId}&tab=${t}`);
  const row = (name) => teacher.locator(id("gradebook-row")).filter({ hasText: name });
  const column = (title) => teacher.locator(id("column")).filter({ hasText: title });
  const cell = async (name, title) => {
    const titles = await teacher.locator(id("column")).allTextContents();
    return row(name).locator("td").nth(titles.findIndex((t) => t.startsWith(title)));
  };
  const openCell = async (name, title) => {
    await (await cell(name, title)).locator("button").click();
    await teacher.waitForSelector(id("cell-dialog"));
  };
  const saved = async () => {
    await teacher.waitForSelector(id("cell-dialog"), { state: "hidden" });
  };
  const total = async (name) => (await row(name).locator(id("row-total")).textContent()) + "|" + (await row(name).locator(id("row-percent")).textContent());
  const toRow = (t) => row("Asha Rao").locator(id("row-total")).filter({ hasText: t }).waitFor();
  const download = async (page, button) => {
    const [d] = await Promise.all([page.waitForEvent("download"), page.click(id(button))]);
    const file = path.join(os.tmpdir(), `semitree-${Date.now()}-${d.suggestedFilename()}`);
    await d.saveAs(file);
    const data = fs.readFileSync(file);
    fs.rmSync(file);
    return { name: d.suggestedFilename(), data };
  };

  // ---------------------------------------------------------------- work of students
  let quizId, counterId, attemptId;
  await step("an assignment and a quiz are handed in", async () => {
    await ok(teacher, "academic_save_rules", { p_course: courseId, p_rules: { method: "points" } });
    await sql("insert into public.assignments (course_id, institution_id, title, max_marks, status, due_at, type_id, submission_format, created_by) select $1, $2, 'Counter', 20, 'published', now() + interval '1 hour', 'predict_output', 'text', id from auth.users where email = 'teacher@mail.test'", [courseId, A]);
    counterId = (await sql("select id from public.assignments"))[0].id;
    const bank = (await sql("insert into public.question_banks (institution_id, name, course_id) values ($1, 'Basics', $2) returning id", [A, courseId]))[0].id;
    const q = async (data) => (await ok(teacher, "academic_save_question", { p_bank: bank, p_question: null, p_data: { default_marks: 1, status: "active", ...data } })).id;
    const mcq = await q({ kind: "mcq", prompt: "Which gate gives 1 when any input is 1?", body: { options: ["AND", "OR"] }, key: { answer: 1 }, topic: "Gates" });
    const code = await q({ kind: "code", prompt: "Write an AND gate.", body: {}, key: {}, subject: "rtl_design" });
    quizId = await ok(teacher, "academic_save_quiz", { p_course: courseId, p_quiz: null, p_data: { title: "Quiz 1", opens_at: new Date(Date.now() - 3600000).toISOString(), closes_at: new Date(Date.now() + 86400000).toISOString(), max_attempts: 1, release_level: "correctness", items: [{ question_id: mcq, marks: 2, negative_marks: 0, position: 1 }, { question_id: code, marks: 3, negative_marks: 0, position: 2 }], pools: [] } });
    await sql("update public.assessments set status = 'published' where id = $1", [quizId]);
    await ok(asha, "academic_hand_in", { p_assignment: counterId, p_revision: null, p_text: "It counts 0, 1, 2, 3." });
    attemptId = (await ok(asha, "academic_start_attempt", { p_assessment: quizId })).attempt_id;
    await ok(asha, "academic_save_answers", { p_attempt: attemptId, p_answers: { [mcq]: 1, [code]: "assign y = a & b;" } });
    await ok(asha, "academic_submit_attempt", { p_attempt: attemptId });
    await sql("update public.assignments set due_at = now() - interval '1 hour'");
    await sql(`begin; set local session_replication_role = replica; update public.assessments set closes_at = now() - interval '1 minute' where id = '${quizId}'; commit`);
  });
  await step("the gradebook shows what waits and what is missing", async () => {
    await tab(teacher, "gradebook");
    await teacher.waitForSelector(id("gradebook-row"));
    assert((await teacher.locator(id("gradebook-row")).count()) === 3, "not three students");
    assert(/to mark/.test(await (await cell("Asha Rao", "Counter")).textContent()), "handed in work doesn't wait");
    assert(/2 to mark/.test(await (await cell("Asha Rao", "Quiz 1")).textContent()), "the automatic marks of the quiz are missing");
    assert(/missing/.test(await (await cell("Bala Iyer", "Counter")).textContent()), "missing work isn't shown");
    assert(/24EC001, Section A/.test(await row("Asha Rao").textContent()), "no roll number");
    assert((await total("Asha Rao")).startsWith("–"), "a total without marks");
  });

  // ---------------------------------------------------------------- marking
  await step("marks and a code review comment on an assignment", async () => {
    await openCell("Asha Rao", "Counter");
    await teacher.click(id("open-work"));
    await teacher.waitForSelector(id("marking"));
    await teacher.fill("input[name=marks]", "16");
    await teacher.selectOption(id("feedback-kind"), "improvement");
    await teacher.fill("textarea[name=feedback]", "Say what happens after 15.");
    await teacher.click(id("save-review"));
    await teacher.waitForSelector(`${id("marking")} ${id("feedback")} >> text=Suggested improvement`);
    await shot(teacher, "01-review");
  });
  await step("the questions of a quiz, in part, and final marks need a reason", async () => {
    await go(teacher, `/college/quiz/?id=${quizId}&view=results&attempt=${attemptId}`);
    await teacher.waitForSelector(id("marks-input"));
    await teacher.locator(id("marks-input")).first().fill("1");
    await teacher.locator(id("save-marks")).first().click();
    await teacher.waitForFunction(() => document.querySelectorAll("[data-testid=change-marks]").length === 2);
    await teacher.locator(id("change-marks")).nth(1).click();
    await teacher.locator(id("marks-input")).first().fill("1.5");
    await teacher.locator(id("save-marks")).first().click();
    await teacher.waitForSelector("text=Say in a few words why the marks change.");
    await teacher.fill(id("reason-input"), "The port list is right");
    await teacher.locator(id("save-marks")).first().click();
    await teacher.waitForFunction(() => document.querySelectorAll("[data-testid=change-marks]").length === 2);
    const [log] = await sql("select detail from public.academic_audit_log where entity = 'assessment_marks' order by id desc limit 1");
    assert(log.detail.reason === "The port list is right" && Number(log.detail.old.marks) === 1 && Number(log.detail.new.marks) === 1.5, JSON.stringify(log.detail));
  });
  await step("a column of one's own for the lab record, and one for bonus marks", async () => {
    await tab(teacher, "gradebook");
    for (const [title, max, kind] of [["Lab record", "10", "internal"], ["Extra task", "5", "bonus"]]) {
      await teacher.click(id("add-column"));
      await teacher.fill(`${id("column-dialog")} input[name=title]`, title);
      await teacher.fill(`${id("column-dialog")} input[name=max]`, max);
      await teacher.selectOption(id("column-category"), kind);
      if (kind === "internal") await shot(teacher, "02-column");
      await teacher.click(id("save-column"));
      await column(title).waitFor();
    }
    for (const [who, title, marks] of [["Asha Rao", "Lab record", "8"], ["Bala Iyer", "Lab record", "5"], ["Chitra Nair", "Lab record", "9"], ["Asha Rao", "Extra task", "3"]]) {
      await openCell(who, title);
      await teacher.fill(`${id("cell-dialog")} input[name=marks]`, marks);
      assert(!(await teacher.isVisible(id("reason"))), "first marks ask for a reason");
      await teacher.click(id("save-cell"));
      await saved();
    }
    await toRow("78.57");
    assert(/27.5\/35/.test(await row("Asha Rao").textContent()), "raw marks aren't 16 + 3.5 + 8 of 35");
  });

  // ---------------------------------------------------------------- rules
  await step("shares, bonus, a pass mark and grades", async () => {
    await teacher.click(id("gradebook-rules"));
    await teacher.click(`label:has(${id("method-weighted")}), ${id("method-weighted")}`);
    await teacher.fill("input[name=total]", "200");
    for (const [k, v] of [["assignment", "40"], ["quiz", "20"], ["internal", "30"]]) await teacher.fill(`input[name=weight-${k}]`, v);
    await teacher.click(id("save-rules"));
    await teacher.waitForSelector("text=The shares add up to 90");
    await teacher.fill("input[name=weight-internal]", "40");
    await teacher.fill("input[name=pass]", "80");
    await teacher.fill("input[name=bonus]", "4");
    await teacher.click(id("example-grades"));
    await shot(teacher, "03-rules");
    await teacher.click(id("save-rules"));
    await until("the rules", async () => (await sql("select method from public.course_grading where course_id = $1", [courseId]))[0]?.method === "weighted" && (await sql("select total_marks from public.course_grading where course_id = $1", [courseId]))[0].total_marks == 200);
    await teacher.click(id("gradebook-marks"));
    // 40 x 16/20 + 20 x 3.5/5 + 40 x 8/10 = 78 %, of 200 marks 156, and 3 bonus marks.
    await toRow("159");
    assert(/79.5%/.test(await total("Asha Rao")), await total("Asha Rao"));
    // 40 x 0 + 20 x 0 + 40 x 5/10 = 20 %, of 200 marks 40.
    assert(/^40\|20%/.test(await total("Bala Iyer")) && /below the pass mark/.test(await row("Bala Iyer").textContent()), await total("Bala Iyer"));
  });
  await step("changing marks asks why, and the history keeps both", async () => {
    await openCell("Asha Rao", "Lab record");
    await teacher.fill(`${id("cell-dialog")} input[name=marks]`, "9");
    await teacher.click(id("save-cell"));
    await teacher.waitForSelector(`${id("cell-dialog")} >> text=Say in a few words why the marks change.`);
    await teacher.fill(id("reason-input"), "Found a missing page");
    await shot(teacher, "04-change");
    await teacher.click(id("save-cell"));
    await saved();
    await toRow("167");
    await openCell("Asha Rao", "Lab record");
    await teacher.waitForSelector(`${id("grade-history")} >> text=8 → 9`);
    const h = await text(teacher, id("grade-history"));
    assert(/Found a missing page/.test(h) && /You, /.test(h), h);
    await closeDialog(teacher);
    await saved();
    // What a teacher typed is reviewed already; the marks of the quiz come from its questions.
    await openCell("Asha Rao", "Quiz 1");
    await teacher.waitForSelector(`${id("cell-dialog")} >> text=not reviewed`);
    await teacher.click(id("mark-reviewed"));
    await saved();
    await until("the review", async () => (await sql("select reviewed_by from public.grade_entries where enrolment_id = $1 and marks = 3.5", [enrolled.asha]))[0]?.reviewed_by);
    await refused(teacher, "academic_record_grade", { p_grade_item: (await sql("select id from public.grade_items where title = 'Lab record'"))[0].id, p_enrolment: enrolled.asha, p_marks: 1, p_status: "final" }, "a change without a reason, past the page,");
  });
  await step("the gradebook", async () => {
    await teacher.evaluate(() => scrollTo(0, 0));
    await shot(teacher, "05-gradebook");
  });

  // ---------------------------------------------------------------- what students see before the release
  await step("a student sees no mark before it is released", async () => {
    await go(asha, "/college/performance/");
    await asha.waitForSelector(id("my-marks"));
    await asha.waitForSelector(id("no-marks"));
    assert(/2 pieces of work wait/.test(await text(asha, id("waiting-marks"))), await text(asha, id("waiting-marks")));
    assert(!/Say what happens after 15/.test(await text(asha, "main")), "unreleased feedback is on the page");
    await shot(asha, "06-student-before");
    await new Promise((r) => setTimeout(r, 300));
    const leak = received.find((t) => /Say what happens after 15|Found a missing page|"marks": ?(16|9|3\.5)\b|78\.57|83\.5/.test(t));
    assert(!leak, `a student's browser was sent: ${leak?.slice(0, 400)}`);
    for (const t of ["grade_entries", "course_results", "course_grading", "teacher_feedback", "assessment_marks"]) {
      const r = await rest(asha, "GET", `${t}?select=*`);
      assert(!r.ok || r.body.length === 0 || (t === "course_grading" && r.body.length === 1), `a student reads ${t}: ${JSON.stringify(r.body).slice(0, 200)}`);
    }
    for (const [fn, args] of [["academic_gradebook", { p_course: courseId }], ["academic_export_gradebook", { p_course: courseId }], ["academic_course_analytics", { p_course: courseId }], ["academic_grade_history", { p_course: courseId }], ["academic_college_analytics", { p_institution: A }], ["academic_export_college", { p_institution: A }]]) await refused(asha, fn, args, `${fn} by a student`);
  });
  await step("marks are released column by column", async () => {
    for (const title of ["Counter", "Lab record"]) {
      await column(title).click();
      await teacher.click(id("release-column"));
      if (await teacher.isVisible(id("confirm-yes"))) await confirm(teacher);
      await column(title).filter({ hasText: /Released/ }).filter({ hasNotText: "Not released" }).waitFor();
      if (await teacher.isVisible(id("column-dialog"))) await closeDialog(teacher);
    }
    await go(asha, "/college/performance/");
    await asha.waitForSelector(id("so-far"));
    // (40 x 0.8 + 40 x 0.9) / 80: the quiz and the bonus aren't released.
    const t = await text(asha, id("my-marks"));
    assert(/85%/.test(t) && /25 of 30 raw marks/.test(t), t);
    assert(!/3\.5/.test(t), "marks of the quiz are shown");
    const f = await text(asha, id("my-feedback"));
    assert(/Suggested improvement/.test(f) && /Say what happens after 15/.test(f), f);
    await shot(asha, "07-student");
    await tab(asha, "marks");
    await asha.waitForSelector(`#marks ${id("so-far")}`);
    await go(bala, "/college/performance/");
    await bala.waitForSelector(id("my-marks"));
    const b = await text(bala, "main");
    assert(/Not handed in/.test(b) && !/Asha|24EC001|16 of 20/.test(b), "a student sees somebody else");
  });

  // ---------------------------------------------------------------- final results
  await step("complete results are approved, then released", async () => {
    await teacher.click(id("gradebook-results"));
    await teacher.waitForSelector(id("result-row"));
    await shot(teacher, "08-results");
    await teacher.click(id("approve-all"));
    await confirm(teacher);
    await teacher.waitForFunction(() => document.querySelectorAll("[data-testid=release]").length === 3);
    await go(asha, "/college/performance/");
    await asha.waitForSelector(id("my-marks"));
    assert(!(await asha.isVisible(id("final-result"))), "an approved result is shown before its release");
    await teacher.click(id("release-all"));
    await confirm(teacher);
    await until("the release", async () => (await sql("select count(*)::int n from public.course_results where released_at is not null"))[0].n === 3);
    await go(asha, "/college/performance/");
    const r = await text(asha, id("final-result"));
    assert(/167 of 200/.test(r) && /83.5%/.test(r) && /Grade A\+/.test(r) && /passed/.test(r), r);
    await shot(asha, "09-final");
    const [n] = await sql("select data from public.notifications n join auth.users u on u.id = n.user_id where u.email = 'asha@mail.test' and kind = 'result_released'");
    assert(n && n.data.course_id === courseId, "no notification");
  });
  await step("a released result changes only by a correction with a reason", async () => {
    await teacher.click(id("gradebook-marks"));
    await openCell("Asha Rao", "Counter");
    await teacher.fill(`${id("cell-dialog")} input[name=marks]`, "18");
    await teacher.fill(id("reason-input"), "Added up wrong");
    await teacher.click(id("save-cell"));
    await saved();
    await toRow("175");
    await go(asha, "/college/performance/");
    assert(/167 of 200/.test(await text(asha, id("final-result"))), "a released result changed by itself");
    await teacher.click(id("gradebook-results"));
    const r = teacher.locator(id("result-row")).filter({ hasText: "Asha Rao" });
    await r.filter({ hasText: "Now it would be 175" }).waitFor();
    await r.locator(id("approve")).click();
    await teacher.fill(`${id("confirm-dialog")} ${id("reason-input")}`, "Marks of the counter were added up wrong");
    await shot(teacher, "10-correction");
    await confirm(teacher);
    await r.filter({ hasText: "The student still sees 167" }).waitFor();
    await go(asha, "/college/performance/");
    assert(/167 of 200/.test(await text(asha, id("final-result"))), "a correction is shown before its release");
    await r.locator(id("release")).click();
    await confirm(teacher);
    await r.filter({ hasText: "Released" }).waitFor();
    await go(asha, "/college/performance/");
    const t = await text(asha, id("final-result"));
    assert(/175 of 200/.test(t) && /corrected/.test(t) && /added up wrong/.test(t), t);
    assert((await sql("select count(*)::int n from public.course_results where enrolment_id = $1", [enrolled.asha]))[0].n === 2, "the first result is gone");
  });
  await step("the history of the course", async () => {
    await teacher.click(id("gradebook-history"));
    await teacher.waitForSelector(`${id("history")} >> text=Corrected final result approved`);
    const t = await text(teacher, id("history"));
    for (const w of ["16 → 18", "8 → 9", "Added up wrong", "Final result released", "Marks released", "Grading rules", "You, ", "Question: 1 → 1.5"]) assert(t.includes(w), `the history lacks "${w}"`);
    await shot(teacher, "11-history");
  });

  // ---------------------------------------------------------------- files
  await step("CSV and Excel files have the same numbers as the page", async () => {
    await teacher.click(id("gradebook-marks"));
    await toRow("175");
    const csv = await download(teacher, "export-csv");
    const lines = csv.data.toString("utf8").replace(/^\ufeff/, "").trim().split("\r\n");
    assert(lines.length === 4, `${lines.length} lines`);
    assert(/Quiz 1 \(of 5, NOT RELEASED\)/.test(lines[0]) && /Counter \(of 20\)/.test(lines[0]), lines[0]);
    const a = lines.find((l) => l.includes("Asha Rao"));
    assert(a.startsWith("24EC001,Asha Rao,A,") && a.includes(",175,87.5,A+,") && a.endsWith(",released"), a);
    assert(lines.find((l) => l.includes("Bala Iyer")).includes("missing"), "missing work isn't named");
    assert(!/@mail\.test/.test(lines.join()), "the file has email addresses");
    const x = await download(teacher, "export-xlsx");
    assert(/^EC301-gradebook-\d{4}-\d\d-\d\d\.xlsx$/.test(x.name) && x.data.subarray(0, 2).toString() === "PK", x.name);
    const inside = x.data.toString("utf8");
    assert(inside.includes("<v>175</v>") && inside.includes("<v>87.5</v>") && inside.includes("NOT RELEASED") && !/<f>/.test(inside), "the workbook has other numbers");
    if (SHOTS) fs.writeFileSync(path.join(SHOTS, "gradebook.xlsx"), x.data);
    assert((await sql("select count(*)::int n from public.academic_audit_log where entity = 'grade_export'"))[0].n === 2, "exports aren't in the log");
  });

  // ---------------------------------------------------------------- analytics
  await step("analytics of the course add up", async () => {
    await tab(teacher, "analytics");
    await teacher.waitForSelector(id("course-analytics"));
    const p = await text(teacher, id("participation"));
    assert(/1 of 3/.test(p), p);
    // 87.5, 20 and 36 per cent.
    assert(/47.83%/.test(await text(teacher, id("course-analytics"))), "the average isn't (87.5 + 20 + 36) / 3");
    const s = await text(teacher, id("support"));
    assert(/Bala Iyer/.test(s) && /Chitra Nair/.test(s) && !/Asha Rao/.test(s), s);
    assert(/Gates/.test(await text(teacher, id("topics"))) && /100%/.test(await text(teacher, id("topics"))), "topics");
    assert(/50%/.test(await text(teacher, id("questions"))), "1.5 of 3 isn't 50 %");
    await shot(teacher, "12-analytics");
    if (SHOTS) await teacher.screenshot({ path: path.join(SHOTS, "12-analytics-full.png"), fullPage: true });
    await teacher.selectOption(id("scores-of"), { label: "Counter" });
    await teacher.waitForSelector(`${id("distribution")} >> text=Average 90%`);
  });
  await step("administrators see their college, department administrators their department", async () => {
    await go(admin, `/college/manage/?id=${A}&tab=analytics`);
    await admin.waitForSelector(id("college-analytics"));
    const t = await text(admin, id("college-analytics"));
    assert(/EC301 Digital Design/.test(t) && /CS101 Programming/.test(t) && /Electronics/.test(t), t.slice(0, 500));
    await shot(admin, "13-college");
    if (SHOTS) await admin.screenshot({ path: path.join(SHOTS, "13-college-full.png"), fullPage: true });
    const csv = (await download(admin, "export-csv")).data.toString("utf8");
    assert(/Asha Rao/.test(csv) && /,175,200,87.5,A\+,yes,released/.test(csv), csv);
    await go(hod, `/college/manage/?id=${A}&tab=analytics`);
    await hod.waitForSelector(id("college-analytics"));
    const h = await text(hod, id("college-analytics"));
    assert(/CS101/.test(h) && !/EC301/.test(h), "a department administrator sees another department");
  });
  await step("nobody reads another course or college", async () => {
    for (const [who, page] of [["a teacher of another course", other], ["an administrator of another college", adminb], ["an administrator of another department", hod]])
      for (const [fn, args] of [["academic_gradebook", { p_course: courseId }], ["academic_export_gradebook", { p_course: courseId }], ["academic_course_analytics", { p_course: courseId }], ["academic_grade_history", { p_course: courseId }], ["academic_approve_results", { p_course: courseId, p_enrolments: [enrolled.asha] }]]) await refused(page, fn, args, `${fn} by ${who}`);
    for (const fn of ["academic_college_analytics", "academic_export_college"]) {
      await refused(adminb, fn, { p_institution: A }, `${fn} by another college`);
      await refused(teacher, fn, { p_institution: A }, `${fn} by a teacher`);
    }
    await ok(other, "academic_gradebook", { p_course: otherId });
    await tab(other, "gradebook");
    await other.waitForSelector("main h1, main h2");
    assert(!/Asha Rao/.test(await text(other, "main")), "another teacher sees the gradebook");
  });
  await step("phones and the dark theme", async () => {
    for (const p of [teacher, asha, admin]) await p.setViewportSize({ width: 390, height: 844 });
    for (const [p, where, sel, name] of [[teacher, `/college/course/?id=${courseId}&tab=gradebook`, "gradebook-row", "14-phone-gradebook"], [teacher, `/college/course/?id=${courseId}&tab=analytics`, "participation", "15-phone-analytics"], [asha, "/college/performance/", "my-marks", "16-phone-student"], [admin, `/college/manage/?id=${A}&tab=analytics`, "by-department", "17-phone-college"]]) {
      await go(p, where);
      await p.waitForSelector(id(sel));
      await fits(p, name);
      await shot(p, name);
    }
    for (const v of ["results", "rules", "history"]) {
      await tab(teacher, "gradebook");
      await teacher.click(id(`gradebook-${v}`));
      await teacher.waitForTimeout(300);
      await fits(teacher, v);
    }
    await asha.setViewportSize({ width: 1280, height: 900 });
    await asha.emulateMedia({ colorScheme: "dark" });
    await asha.evaluate(() => document.documentElement.classList.add("dark"));
    await shot(asha, "18-dark");
  });
  await step("no page errors", async () => {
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
