/* eslint-disable */
/**
 * Browser acceptance test for question banks and course quizzes (academic platform, Phase 6, docs/COURSE_QUIZZES.md).
 *
 *   npm run build:accounts-e2e && npm run e2e:course-quizzes      (STOP=1 ends at the first failure, SHOTS_DIR=<dir>)
 *
 * The static site against mock-supabase.cjs (real migrations and RLS on a throwaway PostgreSQL). Covers the whole way: a teacher fills a
 * bank with every type of question, builds a quiz of chosen and drawn ones and publishes it; students take it, lose the connection,
 * reload, run out of time and hand in; the teacher marks by hand, reads the numbers and releases the results, a little at a time.
 * And what must not happen: an answer key in a student's browser, another college reading along, answers changed after handing in.
 */
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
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
  if (!fs.existsSync(path.join(OUT, "college/quiz/index.html"))) {
    console.error("out/college/quiz is missing: run npm run build:accounts-e2e first.");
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
  const call = (page, fn, args) => rest(page, "POST", `rpc/${fn}`, args);

  const read = async (page, table) => (await rest(page, "GET", `${table}?select=*`)).body;
  const write = (page, table, change) => rest(page, "PATCH", `${table}?id=not.is.null`, change);
  const until = async (what, fn) => {
    for (let i = 0; i < 60; i++) {
      if (await fn()) return;
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error(`${what} didn't happen`);
  };

  // Two approved colleges, written directly: how they get there is tested in college.e2e.cjs.
  const A = (await sql("insert into public.institutions (name, country, status) values ('Malabar Institute of Technology', 'India', 'approved') returning id"))[0].id;
  const B = (await sql("insert into public.institutions (name, country, status) values ('Deccan College', 'India', 'approved') returning id"))[0].id;
  const [ece] = await sql("insert into public.departments (institution_id, name, code) values ($1, 'Electronics', 'ECE') returning id", [A]);
  await sql("insert into public.departments (institution_id, name, code) values ($1, 'Computer Science', 'CSE')", [A]);
  await sql("insert into public.academic_terms (institution_id, academic_year, name, starts_on, ends_on, status) values ($1, '2026-27', 'Even semester', '2027-01-04', '2027-05-20', 'active')", [A]);
  const member = async (email, inst, role, name, roll) => {
    await sql("insert into auth.users (email, email_confirmed_at) select $1, now() where not exists (select 1 from auth.users where email = $1)", [email]);
    await sql("insert into public.institution_memberships (institution_id, user_id, role, department_id, display_name, roll_number, academic_year) select $2::uuid, id, $3, case when $2::uuid = $6::uuid and $3 <> 'institution_admin' then $7::uuid end, $4, $5, case when $3 = 'student' then '2026-27' end from auth.users where email = $1", [email, inst, role, name, roll ?? null, A, ece.id]);
  };
  let courseId, quizId;
  const people = [["teacher@mail.test", "Ravi", "Menon", A, "faculty"], ["second@mail.test", "Leela", "Das", A, "faculty"], ["asha@mail.test", "Asha", "Rao", A, "student", "24EC001"], ["bala@mail.test", "Bala", "Iyer", A, "student", "24EC002"], ["outsider@mail.test", "Omar", "Khan", B, "student", "9"]];
  const pages = [];
  for (const [email, first, last, inst, role, roll] of people) {
    pages.push(await user(email, first, last));
    await member(email, inst, role, `${first} ${last}`, roll);
  }
  const [teacher, second, asha, bala, outsider] = pages;
  const members = async (role) => (await sql("select id from public.institution_memberships where institution_id = $1 and role = $2 order by roll_number", [A, role])).map((m) => m.id);
  // A course that runs, with a section and two students: written directly, classroom.e2e.cjs tests how it gets there.
  courseId = (await sql("insert into public.courses (institution_id, department_id, title, code, status, created_by) select $1, $2, 'Digital Design', 'EC301', 'active', id from auth.users where email = 'teacher@mail.test' returning id", [A, ece.id]))[0].id;
  const sectionA = (await sql("insert into public.course_sections (course_id, name) values ($1, 'A') returning id", [courseId]))[0].id;
  const ravi = (await sql("select m.id from public.institution_memberships m join auth.users u on u.id = m.user_id where u.email = 'teacher@mail.test'"))[0].id;
  await sql("insert into public.course_staff (course_id, membership_id, role) values ($1, $2, 'instructor')", [courseId, ravi]);
  for (const m of await members("student")) await sql("insert into public.course_enrolments (course_id, section_id, membership_id, status) values ($1, $2, $3, 'active')", [courseId, sectionA, m]);
  const enrolment = async (roll) => (await sql("select e.id from public.course_enrolments e join public.institution_memberships m on m.id = e.membership_id where m.roll_number = $1 and e.course_id = $2", [roll, courseId]))[0].id;

  const openIt = (page, more = "") => go(page, `/college/quiz/?id=${quizId}${more}`);
  const local = (minutes) => {
    const d = new Date(Date.now() + minutes * 60000);
    return new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  };
  /** Everything the students' browsers are sent, to look for what must never be in it. */
  const received = [];
  for (const p of [asha, bala])
    p.context().on("response", (r) => {
      if (r.url().startsWith(mock.url)) r.text().then((t) => received.push(`${r.url()} ${t}`)).catch(() => {});
    });
  const SECRET = "SECRET-91c4";
  const FAULTY = "module inv (input a, output y);\n  assign y = ~a\nendmodule";

  // ---------------------------------------------------------------- the bank
  const newQuestion = async (kind, prompt, more) => {
    await teacher.waitForSelector(`${id("question-form")} >> text=Write a question`);
    await teacher.selectOption("select[name=kind]", kind);
    await teacher.fill("textarea[name=prompt]", prompt);
    await more();
    await teacher.fill("textarea[name=explanation]", `${SECRET} ${kind}`);
  };
  const next = async () => {
    await teacher.click(id("save-and-next"));
    await teacher.waitForFunction(() => document.querySelector("textarea[name=prompt]")?.value === "");
  };
  await step("a teacher adds a bank", async () => {
    await go(teacher, `/college/course/?id=${courseId}&tab=questions`);
    await teacher.click(id("new-bank"));
    await teacher.fill("input[name=bank-name]", "Digital basics");
    assert((await teacher.locator("text=For the whole college").count()) === 0, "a teacher is offered a bank of the whole college");
    await teacher.click(id("save-bank"));
    await teacher.click(id("new-question"));
    await teacher.waitForSelector(id("question-form"));
  });
  await step("a question without its answer isn't saved", async () => {
    await teacher.click(id("save-question"));
    await teacher.waitForSelector(id("form-problems"));
    assert(Number((await sql("select count(*) n from public.bank_questions"))[0].n) === 0, "saved");
  });
  await step("choices, several choices, true or false", async () => {
    await newQuestion("mcq", "Which gate gives 1 only when both inputs are 1?", async () => {
      for (const [i, o] of ["AND", "OR", "XOR", "NOR"].entries()) await teacher.fill(`[aria-label="Choice ${i + 1}"]`, o);
      await teacher.locator(id("right")).nth(0).check();
      await teacher.fill("input[name=negative]", "0.5");
      await teacher.fill("input[name=marks]", "2");
      await teacher.fill("input[name=topic]", "Gates");
      await teacher.fill("input[name=tags]", "midterm, gates");
      await teacher.selectOption("select[name=difficulty]", "beginner");
    });
    await teacher.click(id("preview"));
    await teacher.waitForSelector(`${id("preview-dialog")} ${id("option")}`);
    await closeDialog(teacher);
    await shot(teacher, "01-question");
    await next();
    await newQuestion("multi", "Which of these are universal gates?", async () => {
      for (const [i, o] of ["NAND", "NOR", "AND", "OR"].entries()) await teacher.fill(`[aria-label="Choice ${i + 1}"]`, o);
      await teacher.locator(id("right")).nth(0).check();
      await teacher.locator(id("right")).nth(1).check();
      await teacher.check("label:has-text('Give part of the marks') input");
      await teacher.fill("input[name=marks]", "2");
    });
    await next();
    await newQuestion("true-false", "A latch is edge triggered.", () => teacher.selectOption("select[name=truth]", "false"));
    await next();
  });
  await step("blanks, a number, a short text", async () => {
    await newQuestion("blanks", "Binary 1010 is ____ in decimal and ____ in hexadecimal.", async () => {
      await teacher.fill("textarea[name=blank-1]", "10");
      await teacher.click(id("add-blank"));
      await teacher.fill("textarea[name=blank-2]", "A\n0xA");
      await teacher.check("label:has-text('Give part of the marks') input");
      await teacher.fill("input[name=marks]", "2");
    });
    await next();
    await newQuestion("calculation", "What is the period of a 100 MHz clock?", async () => {
      await teacher.fill("input[name=number]", "10");
      await teacher.fill("input[name=tolerance]", "0.1");
      await teacher.fill("input[name=unit]", "ns");
    });
    await next();
    await newQuestion("text", "What does RTL stand for?", () => teacher.fill("textarea[name=accepted]", "register transfer level"));
    await next();
  });
  await step("what code prints, the line with the mistake, writing code", async () => {
    await newQuestion("output", "What does this print?", async () => {
      await teacher.fill("textarea[name=code]", 'module t;\n  initial $display("%0d", 4\'b0101 + 1);\nendmodule');
      await teacher.fill("textarea[name=prints]", "6");
    });
    await next();
    await newQuestion("error-line", "Which line has the mistake?", async () => {
      await teacher.fill("textarea[name=code]", FAULTY);
      await teacher.fill("input[name=faulty]", "2");
    });
    await next();
    await newQuestion("code", "Write a D flip-flop.", async () => {
      await teacher.fill("textarea[name=model]", `// ${SECRET}\nmodule dff(input clk, d, output reg q); always @(posedge clk) q <= d; endmodule`);
      await teacher.fill("input[name=marks]", "5");
    });
    await next();
    await newQuestion("testbench", "Write a testbench for an inverter.", async () => {});
    await teacher.click(id("save-question-draft"));
    await teacher.waitForSelector(id("question-browser"));
    assert((await teacher.locator(id("bank-question")).count()) === 10, `${await teacher.locator(id("bank-question")).count()} questions in the bank`);
  });
  await step("a question with a picture", async () => {
    await teacher.click(id("new-question"));
    await newQuestion("true-false", "The picture shows a multiplexer.", async () => {
      await teacher.selectOption("select[name=truth]", "true");
      await teacher.setInputFiles(id("picture-file"), { name: "mux.png", mimeType: "image/png", buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64") });
      await teacher.waitForSelector(id("question-image"));
    });
    await teacher.click(id("save-question"));
    await teacher.waitForSelector(id("form-problems"));
    await teacher.fill("input[name=image_alt]", "A trapezoid with two inputs");
    await teacher.click(id("save-question"));
    await teacher.waitForSelector(id("question-browser"));
  });
  await step("searching, filtering, changing and retiring", async () => {
    await teacher.selectOption("select[aria-label=Type]", "blanks");
    await until("the filter", async () => (await teacher.locator(id("bank-question")).count()) === 1);
    await teacher.selectOption("select[aria-label=Type]", "");
    await teacher.selectOption("select[aria-label=Tag]", "midterm");
    await until("the tag filter", async () => (await teacher.locator(id("bank-question")).count()) === 1);
    await shot(teacher, "02-bank");
    await teacher.click(`${id("bank-question")} a`);
    await teacher.waitForSelector(id("question-form"));
    await teacher.fill("textarea[name=prompt]", "Which gate gives 1 only when both of its inputs are 1?");
    await teacher.click(id("save-question"));
    await teacher.waitForSelector(id("question-browser"));
    await teacher.click(`${id("bank-question")}:has-text("both of its inputs") a`);
    await teacher.click(id("versions"));
    await until("two versions", async () => (await teacher.locator(`${id("version-list")} > li`).count()) === 2);
    await closeDialog(teacher);
  });

  // ---------------------------------------------------------------- the quiz
  await step("a teacher builds a quiz of chosen questions and a random draw", async () => {
    await go(teacher, `/college/course/?id=${courseId}&tab=quizzes`);
    await teacher.click(id("add-quiz"));
    await teacher.waitForSelector(id("quiz-form"));
    await teacher.click(id("publish-quiz"));
    await teacher.waitForSelector(`${id("quiz-questions")} [role=alert]`);
    await teacher.fill("input[name=title]", "Week 1 quiz");
    await teacher.fill("textarea[name=instructions]", "Work alone.\nNo calculators.");
    await teacher.selectOption("select[name=section]", { label: "Section A" }).catch(() => teacher.selectOption("select[name=section]", sectionA));
    await teacher.check("label:has-text('Negative marking') input");
    await teacher.click(id("choose-questions"));
    const pick = async (t) => teacher.locator(`${id("bank-question")}:has-text("${t}") label`).click();
    for (const t of ["both of its inputs", "universal gates", "Binary 1010", "100 MHz", "RTL stand", "this print", "line has the mistake", "D flip-flop"]) await pick(t);
    assert((await teacher.locator(`${id("bank-question")}:has-text("testbench for")`).count()) === 0, "a draft can be chosen");
    await shot(teacher, "03-choose");
    await teacher.click(id("picked"));
    assert((await teacher.locator(id("chosen")).count()) === 8, "not all chosen ones are in the quiz");
    await teacher.click(id("add-draw"));
    const draw = teacher.locator(id("draw"));
    await draw.getByLabel("Type").selectOption("true-false");
    await draw.getByLabel("How many").fill("3");
    await teacher.waitForSelector(`${id("fitting")} >> text=too few`);
    await draw.getByLabel("How many").fill("1");
    await teacher.waitForSelector(`${id("fitting")} >> text=2 questions`);
    const total = await text(teacher, id("quiz-total"));
    assert(/9 questions, 16 marks/.test(total), total);
    await teacher.fill("input[name=duration]", "20");
    await teacher.fill("input[name=max_attempts]", "2");
    await teacher.fill("input[name=passing_marks]", "8");
    await teacher.fill("input[name=closes_at]", local(600));
    await teacher.selectOption("select[name=release_level]", "score");
    await shot(teacher, "04-quiz-form");
    await teacher.click(id("save-quiz-draft"));
    await teacher.waitForSelector(id("staff-quiz"));
    quizId = new URL(teacher.url()).searchParams.get("id");
  });
  await step("a draft is the teachers' own", async () => {
    await openIt(asha);
    await asha.waitForSelector(id("no-access"));
    await go(asha, `/college/course/?id=${courseId}`);
    await asha.waitForSelector(`${id("quizzes")} >> text=No quizzes yet`);
    await teacher.click(id("publish"));
    await teacher.waitForSelector(id("close"));
  });
  await step("only the course sees it, and no student opens the bank or the form", async () => {
    for (const p of [outsider, second]) {
      await openIt(p);
      await p.waitForSelector(id("no-access"));
    }
    for (const u of [`/college/quiz/edit/?id=${quizId}`, `/college/quiz/edit/?course=${courseId}`, `/college/question/?course=${courseId}`]) {
      await go(asha, u);
      await asha.waitForSelector(id("no-access"));
    }
    for (const t of ["bank_questions", "question_banks", "bank_question_keys", "bank_question_versions", "assessment_items", "assessment_pools"]) {
      const rows = await read(asha, t);
      assert(!Array.isArray(rows) || rows.length === 0, `a student reads ${t}: ${JSON.stringify(rows).slice(0, 200)}`);
    }
  });

  // ---------------------------------------------------------------- taking it
  const TOTAL = 9;
  const kindNow = (page) => page.getAttribute(id("question"), "data-kind");
  const toKind = async (page, kind) => {
    for (let i = 0; i < TOTAL; i++) {
      await page.locator(id("question-number")).nth(i).click();
      if ((await kindNow(page)) === kind) return;
    }
    throw new Error(`no ${kind} question in the paper`);
  };
  const option = (page, t) => page.locator(id("option")).filter({ hasText: new RegExp(`^\\s*${t}$`) }).click();
  const stored = async (page) => Object.fromEntries((await sql("select question_id, response from public.assessment_answers where attempt_id = $1", [await page.getAttribute(id("quiz-player"), "data-attempt")])).map((r) => [r.question_id, r.response]));
  const settled = (page) => page.waitForSelector(`${id("save-state")}[data-state=saved]`);
  await step("the page before the start says the rules", async () => {
    await go(asha, `/college/course/?id=${courseId}`);
    await asha.click(`${id("quizzes")} a`);
    await asha.waitForSelector(id("quiz-intro"));
    assert(/Work alone/.test(await text(asha, id("instructions"))), "no instructions");
    await shot(asha, "05-before");
    await asha.click(id("start-quiz"));
    await asha.waitForSelector(id("quiz-player"));
    assert((await asha.locator(id("question-number")).count()) === TOTAL, "wrong number of questions");
    assert(/^(20:00|19:5\d)$/.test((await text(asha, id("time-left"))).trim()), await text(asha, id("time-left")));
  });
  await step("answers of every type are saved by themselves", async () => {
    await toKind(asha, "mcq");
    await option(asha, "AND");
    await shot(asha, "06-player");
    await toKind(asha, "multi");
    await option(asha, "NAND");
    await toKind(asha, "blanks");
    await asha.locator(id("blank")).nth(0).fill("10");
    await asha.locator(id("blank")).nth(1).fill("b");
    await toKind(asha, "calculation");
    await asha.fill(id("calc-input"), "10.05");
    await toKind(asha, "text");
    await asha.fill(id("text-answer"), "Register transfer logic");
    await toKind(asha, "output");
    await asha.fill(id("output-answer"), "6");
    await settled(asha);
    assert(Object.keys(await stored(asha)).length === 6, JSON.stringify(await stored(asha)));
    assert(/6 of 9 answered/.test(await text(asha, id("answered-count"))), await text(asha, id("answered-count")));
  });
  await step("previous, next and a mark for review", async () => {
    await asha.locator(id("question-number")).nth(0).click();
    assert(await asha.isDisabled(id("previous")), "there is something before the first question");
    await asha.click(id("next"));
    assert((await asha.getAttribute(`${id("question-number")} >> nth=1`, "aria-current")) === "step", "next doesn't go on");
    await asha.click(id("previous"));
    await asha.click(id("flag"));
    await asha.waitForSelector(`${id("question-number")}[data-flagged=true]`);
    await until("the mark in the database", async () => (await sql("select flagged from public.assessment_attempts"))[0].flagged.length === 1);
  });
  await step("a reload brings answers, marks and the same order back", async () => {
    const order = async () => {
      const out = [];
      for (let i = 0; i < TOTAL; i++) {
        await asha.locator(id("question-number")).nth(i).click();
        out.push(await asha.getAttribute(id("question"), "data-id"), ...(await asha.locator(id("option")).allTextContents()));
      }
      return out.join("|");
    };
    const before = await order();
    const attempt = await asha.getAttribute(id("quiz-player"), "data-attempt");
    await asha.reload();
    await asha.waitForSelector(id("quiz-player"));
    assert((await asha.getAttribute(id("quiz-player"), "data-attempt")) === attempt, "a new attempt began");
    assert((await order()) === before, "the order changed");
    assert(/6 of 9/.test(await text(asha, id("answered-count"))), "answers are gone");
    assert((await asha.locator(`${id("question-number")}[data-flagged=true]`).count()) === 1, "the mark is gone");
  });
  await step("without a connection answers stay in the browser, also over a reload", async () => {
    await toKind(asha, "error-line");
    await asha.route(`${mock.url}/rest/v1/rpc/academic_save_answers`, (r) => r.abort());
    await asha.fill(id("line"), "2");
    await asha.waitForSelector(`${id("save-state")}[data-state=offline]`);
    assert(Object.keys(await stored(asha)).length === 6, "it was saved after all");
    await shot(asha, "07-offline");
    await asha.unroute(`${mock.url}/rest/v1/rpc/academic_save_answers`);
    asha.once("dialog", (d) => d.accept());
    await asha.reload();
    await asha.waitForSelector(id("quiz-player"));
    await settled(asha);
    assert(Object.keys(await stored(asha)).length === 7, JSON.stringify(await stored(asha)));
  });
  await step("nothing about the answers reached the browser, and asking for it is refused", async () => {
    await toKind(asha, "code");
    await asha.fill(id("code-answer"), "module dff(input clk, d, output reg q);\n  always @(posedge clk) q <= d;\nendmodule");
    await settled(asha);
    const attempt = await asha.getAttribute(id("quiz-player"), "data-attempt");
    for (const [fn, args] of [["academic_review_attempt", { p_attempt: attempt }], ["academic_quiz_results", { p_quiz: quizId }], ["academic_quiz_questions", { p_quiz: quizId }], ["academic_list_questions", { p_institution: A }]]) {
      const r = await call(asha, fn, args);
      const s = JSON.stringify(r.body);
      assert(!r.ok || !/prompt|answer/.test(s), `${fn}: ${s.slice(0, 200)}`);
    }
    const res = await call(asha, "academic_attempt_result", { p_attempt: attempt });
    assert(!/explanation|"answer"|score":\s*[1-9]/.test(JSON.stringify(res.body)), JSON.stringify(res.body));
    assert(!(await rest(asha, "POST", "assessment_results", { attempt_id: attempt, score: 99 })).ok, "a student wrote a score");
    for (const t of ["assessment_results", "assessment_marks", "assessment_answers", "assessment_attempts"]) {
      const r = await rest(asha, "PATCH", `${t}?attempt_id=not.is.null`, { score: 99 });
      assert(!r.ok || !r.body?.length, `a student changed ${t}`);
    }
    const bad = received.filter((t) => t.includes(SECRET) || /"explanation"|"accepted"|"tolerance"/.test(t));
    assert(!bad.length, bad.map((t) => t.slice(0, 300)).join("\n"));
  });
  await step("handing in asks once, and is final", async () => {
    await asha.click(id("hand-in"));
    const s = await text(asha, id("hand-in-summary"));
    assert(/8 of 9/.test(s) && /1 is marked/.test(s), s);
    await shot(asha, "08-hand-in");
    await confirm(asha);
    await asha.waitForSelector(id("not-released"));
    const [a] = await sql("select * from public.assessment_attempts");
    assert(a.status !== "in_progress" && a.submitted_at, JSON.stringify(a.status));
    const again = await call(asha, "academic_submit_attempt", { p_attempt: a.id, p_answers: {} });
    const [b] = await sql("select * from public.assessment_attempts");
    assert(JSON.stringify(b) === JSON.stringify(a), `a second hand-in changed the attempt: ${JSON.stringify(again.body)}`);
    assert(!/\d+ of 16/.test(await text(asha, id("student-quiz"))), "the score shows already");
  });
  await step("when the time is over the saved answers are handed in", async () => {
    await openIt(bala);
    await bala.click(id("start-quiz"));
    await bala.waitForSelector(id("quiz-player"));
    await toKind(bala, "mcq");
    await option(bala, "XOR");
    await settled(bala);
    const attempt = await bala.getAttribute(id("quiz-player"), "data-attempt");
    await sql("update public.assessment_attempts set deadline_at = now() + interval '4 seconds' where id = $1", [attempt]);
    await bala.reload();
    await bala.waitForSelector(id("quiz-player"));
    await bala.waitForSelector("text=The time was over", { timeout: 20000 });
    await bala.waitForSelector(id("not-released"));
    const [a] = await sql("select status, (select count(*)::int from public.assessment_answers where attempt_id = a.id) answers from public.assessment_attempts a where id = $1", [attempt]);
    assert(a.status === "submitted" && a.answers === 1, JSON.stringify(a));
    const late = await call(bala, "academic_save_answers", { p_attempt: attempt, p_answers: {} });
    assert(!late.ok || late.body.status === "closed", JSON.stringify(late.body));
  });

  // ---------------------------------------------------------------- the teacher's side
  await step("the teacher sees who took part and marks by hand", async () => {
    await go(teacher, `/college/course/?id=${courseId}&tab=quizzes`);
    await teacher.waitForSelector(`${id("participation")} >> text=2 of 2 students took part`);
    await teacher.click(`${id("quiz")} a`);
    await teacher.waitForSelector(id("results"));
    assert((await teacher.locator(id("result-row")).count()) === 2, "not two students");
    await shot(teacher, "09-results");
    await teacher.click(`${id("result-row")}:has-text("Asha") ${id("open-attempt")}`);
    await teacher.waitForSelector(id("attempt-review"));
    const verdicts = Object.fromEntries(await teacher.locator(id("reviewed-question")).evaluateAll((l) => l.map((x) => [x.querySelector("[data-testid=prompt]").textContent.slice(0, 12), x.dataset.verdict])));
    assert(verdicts["Which gate g"] === "right" && verdicts["Which of the"] === "partly" && verdicts["Binary 1010 "] === "partly" && verdicts["What is the "] === "right" && verdicts["What does RT"] === "waiting" && verdicts["What does th"] === "right" && verdicts["Which line h"] === "right" && verdicts["Write a D fl"] === "waiting", JSON.stringify(verdicts));
    const score = await text(teacher, id("tile-score"));
    assert(score.trim() === "7 of 16", score);
    await teacher.check(id("only-waiting"));
    assert((await teacher.locator(id("reviewed-question")).count()) === 2, "not two to mark");
    await shot(teacher, "10-marking");
    const code = teacher.locator(id("reviewed-question")).filter({ hasText: "D flip-flop" });
    await code.locator(id("marks-input")).fill("9");
    await code.locator(id("save-marks")).click();
    await code.locator("text=from 0 to 5").waitFor();
    await code.locator(id("marks-input")).fill("4.5");
    await code.locator(id("save-marks")).click();
    await until("one left", async () => (await teacher.locator(id("reviewed-question")).count()) === 1);
    await teacher.fill(id("marks-input"), "0");
    await teacher.click(id("save-marks"));
    await teacher.waitForSelector("text=Everything is marked");
    await teacher.fill("textarea[name=feedback]", "Good work on the flip-flop.");
    await teacher.click(id("save-feedback"));
    await teacher.waitForSelector(`${id("attempt-feedback")} li`);
    assert((await text(teacher, id("tile-score"))).trim() === "11.5 of 16", await text(teacher, id("tile-score")));
  });
  await step("how each question went, and marking again after a corrected key", async () => {
    await teacher.click(id("back-to-results"));
    await teacher.click(id("view-questions"));
    await teacher.waitForSelector(id("question-stat"));
    await shot(teacher, "11-questions");
    const [x] = await sql("select id from public.bank_questions where prompt like '%both of its%'");
    await go(teacher, `/college/question/?course=${courseId}&id=${x.id}`);
    await teacher.waitForSelector(id("question-form"));
    await teacher.locator(id("right")).nth(2).check();
    await teacher.click(id("save-question"));
    await teacher.waitForSelector(id("question-browser"));
    await openIt(teacher, "&view=questions");
    await teacher.click(`${id("question-stat")}:has-text("both of its") ${id("remark")}`);
    await confirm(teacher);
    const scores = (await sql("select a.score from public.assessment_results a order by a.score")).map((r) => Number(r.score));
    assert(scores.join() === "2,9", scores.join());
  });
  const level = async (l) => {
    await go(teacher, `/college/quiz/edit/?id=${quizId}`);
    await teacher.waitForSelector(id("quiz-form"));
    assert((await teacher.locator(id("choose-questions")).count()) === 0, "the questions can still be changed");
    await teacher.selectOption("select[name=release_level]", l);
    await teacher.click(id("save-quiz"));
    await teacher.waitForSelector(id("staff-quiz"));
  };
  await step("results come out when the teacher says so: first the score only", async () => {
    await openIt(teacher, "&view=results");
    await teacher.click(id("release-results"));
    await shot(teacher, "12-release");
    await confirm(teacher);
    await teacher.waitForSelector(`${id("release")} >> text=Results are released`);
    await openIt(asha);
    await asha.click(id("open-attempt"));
    await asha.waitForSelector(`${id("result")}[data-level=score]`);
    assert((await text(asha, id("tile-score"))).trim() === "9 of 16", await text(asha, id("tile-score")));
    assert(/Good work/.test(await text(asha, id("feedback"))), "no feedback");
    assert((await asha.locator(id("reviewed-question")).count()) === 0, "questions show");
  });
  await step("right or wrong, and the answers only without an attempt left", async () => {
    await level("correctness");
    await openIt(asha);
    await asha.click(id("open-attempt"));
    await asha.waitForSelector(id("reviewed-question"));
    assert((await asha.locator(id("right-answer")).count()) === 0, "right answers show");
    await level("explanations");
    await asha.reload();
    await asha.waitForSelector("text=The right answers appear here when");
    assert((await asha.locator(id("right-answer")).count()) + (await asha.locator(id("explanation")).count()) === 0, "answers show with an attempt left");
    assert(!received.some((t) => t.includes(SECRET)), "an explanation reached a browser too early");
    await asha.click(id("back-to-quiz"));
    await asha.click(id("start-quiz"));
    await asha.waitForSelector(id("quiz-player"));
    assert(/0 of 9/.test(await text(asha, id("answered-count"))), "the second attempt has answers");
    await asha.click(id("hand-in"));
    await confirm(asha);
    await asha.waitForSelector(id("explanation"));
    await shot(asha, "13-result");
    await asha.click(id("back-to-quiz"));
    await asha.waitForSelector(`${id("quiz-intro")} >> text=all 2 attempts`);
  });
  await step("one student never sees the other's attempt", async () => {
    const rows = await read(bala, "assessment_attempts");
    const mine = (await sql("select a.id from public.assessment_attempts a join public.course_enrolments e on e.id = a.enrolment_id join public.institution_memberships m on m.id = e.membership_id where m.roll_number = '24EC001'")).map((r) => r.id);
    assert(!Array.isArray(rows) || !rows.some((r) => mine.includes(r.id)), "Bala reads Asha's attempts");
    for (const p of [bala, outsider]) {
      const r = await call(p, "academic_attempt_result", { p_attempt: mine[0] });
      assert(!r.ok || !r.body || !/score/.test(JSON.stringify(r.body)), JSON.stringify(r.body));
    }
    await openIt(bala, `&attempt=${mine[0]}`);
    await bala.waitForSelector("text=couldn't be loaded");
  });
  await step("history: the course, and My quizzes", async () => {
    await go(asha, `/college/course/?id=${courseId}`);
    const m = await text(asha, `${id("quizzes")} ${id("marks")}`);
    assert(m.trim() === "9 of 16", m);
    await shot(asha, "14-course");
    await go(asha, "/dashboard/quizzes/");
    await asha.waitForSelector(`${id("quiz")} >> text=Week 1 quiz`);
    await go(outsider, "/dashboard/quizzes/");
    await outsider.waitForLoadState("networkidle");
    assert((await outsider.locator("text=Week 1 quiz").count()) === 0, "another college sees it");
  });
  await step("closing ends what is open, and a taken quiz can't be deleted", async () => {
    await openIt(bala);
    await bala.click(id("start-quiz"));
    await bala.waitForSelector(id("quiz-player"));
    await openIt(teacher);
    await teacher.click(id("close"));
    await confirm(teacher);
    await teacher.waitForSelector(id("archive"));
    assert(Number((await sql("select count(*) n from public.assessment_attempts where status = 'in_progress'"))[0].n) === 0, "an attempt is still open");
    await toKind(bala, "mcq");
    await option(bala, "OR");
    await bala.waitForSelector(id("result"));
    await teacher.click(id("delete"));
    await teacher.click(id("confirm-yes"));
    await teacher.waitForSelector(`${id("confirm-dialog")} [role=alert]`);
    await closeDialog(teacher);
    await teacher.click(id("archive"));
    await teacher.waitForSelector("text=Take out of the archive");
  });
  await step("a scheduled quiz waits, and then opens", async () => {
    const first = quizId;
    await go(teacher, `/college/quiz/edit/?course=${courseId}`);
    await teacher.fill("input[name=title]", "Week 2 quiz");
    await teacher.click(id("add-draw"));
    await teacher.locator(id("draw")).getByLabel("How many").fill("2");
    await teacher.fill("input[name=opens_at]", local(120));
    await teacher.click(id("publish-quiz"));
    await teacher.waitForSelector(id("staff-quiz"));
    quizId = new URL(teacher.url()).searchParams.get("id");
    await openIt(asha);
    await asha.waitForSelector(`${id("student-quiz")}[data-state=upcoming]`);
    assert((await asha.locator(id("start-quiz")).count()) === 0, "it can be started");
    const r = await call(asha, "academic_start_attempt", { p_assessment: quizId });
    assert(!r.ok, "the database starts it early");
    await sql("update public.assessments set opens_at = now() - interval '1 minute' where id = $1", [quizId]);
    await asha.reload();
    await asha.waitForSelector(id("start-quiz"));
    quizId = first;
  });
  await step("phone and tablet widths", async () => {
    for (const [name, width, height] of [["phone", 390, 844], ["tablet", 820, 1180]]) {
      await asha.setViewportSize({ width, height });
      await teacher.setViewportSize({ width, height });
      const [second2] = await sql("select id from public.assessments where title = 'Week 2 quiz'");
      await go(asha, `/college/quiz/?id=${second2.id}`);
      await asha.click(id("start-quiz"));
      await asha.waitForSelector(id("quiz-player"));
      await fits(asha, `taking the quiz (${name})`);
      await shot(asha, `15-${name}-player`);
      await openIt(asha);
      await asha.locator(id("open-attempt")).first().click();
      await asha.waitForSelector(id("reviewed-question"));
      await fits(asha, `the result (${name})`);
      for (const [u, sel] of [[`/college/course/?id=${courseId}&tab=questions`, id("bank-question")], [`/college/course/?id=${courseId}&tab=quizzes`, id("quiz")], [`/college/quiz/?id=${quizId}`, id("result-row")], [`/college/quiz/?id=${quizId}&view=questions`, id("question-stat")], [`/college/quiz/edit/?id=${second2.id}`, id("quiz-form")], [`/college/question/?course=${courseId}`, id("question-form")]]) {
        await go(teacher, u);
        await teacher.waitForSelector(sel);
        await fits(teacher, `${u} (${name})`);
      }
    }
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
