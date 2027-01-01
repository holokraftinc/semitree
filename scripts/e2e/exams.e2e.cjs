/* eslint-disable */
/**
 * Browser acceptance test for examinations (academic platform, Phase 7, docs/EXAMINATIONS.md).
 *
 *   npm run build:accounts-e2e && npm run e2e:exams      (STOP=1 ends at the first failure, SHOTS_DIR=<dir>)
 *
 * The static site against mock-supabase.cjs (real migrations and RLS on a throwaway PostgreSQL). A teacher writes an examination with
 * questions of the bank, a random draw, a coding task with private tests and a section with its own time; students take it, lose their
 * connection, their session and their time; the evaluation fails and works; the teacher watches, marks and releases. And what must not
 * reach a student's browser. Instead of waiting, times are moved in the database. The evaluation worker is played by this file through
 * the same functions the real one uses; the real one is tested by evaluation.e2e.cjs.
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
  if (!fs.existsSync(path.join(OUT, "college/exam/index.html"))) {
    console.error("out/college/exam is missing: run npm run build:accounts-e2e first.");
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
  let courseId, examId, taskId;
  const people = [["teacher@mail.test", "Ravi", "Menon", A, "faculty"], ["second@mail.test", "Leela", "Das", A, "faculty"], ["asha@mail.test", "Asha", "Rao", A, "student", "24EC001"], ["bala@mail.test", "Bala", "Iyer", A, "student", "24EC002"], ["chitra@mail.test", "Chitra", "Nair", A, "student", "24EC003"], ["outsider@mail.test", "Omar", "Khan", B, "student", "9"]];
  const pages = [];
  for (const [email, first, last, inst, role, roll] of people) {
    pages.push(await user(email, first, last));
    await member(email, inst, role, `${first} ${last}`, roll);
  }
  const [teacher, second, asha, bala, chitra, outsider] = pages;
  const ofEmail = async (email) => (await sql("select m.id from public.institution_memberships m join auth.users u on u.id = m.user_id where u.email = $1", [email]))[0].id;
  // A course that runs, with two sections: written directly, classroom.e2e.cjs tests how it gets there.
  courseId = (await sql("insert into public.courses (institution_id, department_id, title, code, status, created_by) select $1, $2, 'Digital Design', 'EC301', 'active', id from auth.users where email = 'teacher@mail.test' returning id", [A, ece.id]))[0].id;
  const section = async (name) => (await sql("insert into public.course_sections (course_id, name) values ($1, $2) returning id", [courseId, name]))[0].id;
  const sectionA = await section("A");
  const sectionB = await section("B");
  await sql("insert into public.course_staff (course_id, membership_id, role) values ($1, $2, 'instructor')", [courseId, await ofEmail("teacher@mail.test")]);
  for (const [who, s] of [["asha", sectionA], ["bala", sectionA], ["chitra", sectionB]]) await sql("insert into public.course_enrolments (course_id, section_id, membership_id, status) values ($1, $2, $3, 'active')", [courseId, s, await ofEmail(`${who}@mail.test`)]);

  const openIt = (page, more = "") => go(page, `/college/exam/?id=${examId}${more}`);
  const local = (minutes) => {
    const d = new Date(Date.now() + minutes * 60000);
    return new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  };
  /** Everything the students' browsers are sent, to look for what must never be in it. */
  const received = [];
  const listen = (ctx) =>
    ctx.on("response", (r) => {
      if (r.url().startsWith(mock.url)) r.text().then((t) => received.push(`${r.url()} ${t}`)).catch(() => {});
    });
  for (const p of [asha, bala]) listen(p.context());
  const SECRET = "SECRET-5e1d";
  const STARTER = "module counter (input clk, input rst, output reg [3:0] q);\n  // Write your code here.\nendmodule\n";
  const SOLVED = STARTER.replace("// Write your code here.", "always @(posedge clk) if (rst) q <= 0; else q <= q + 1;");
  const ready = (page) => page.waitForSelector(`${id("hdl-workspace")}[data-ready=true]`, { timeout: 30000 });
  const openFile = async (page, p) => {
    await page.click(`${id("explorer-file")}[data-path="${p}"]`);
    await page.waitForSelector(`${id("ws-editor")}[data-path="${p}"]`);
  };
  const editorText = (page) => page.evaluate(() => document.querySelector("[data-testid=ws-editor] .cm-content").cmTile.view.state.doc.toString());
  const setText = (page, t) =>
    page.evaluate((insert) => {
      const v = document.querySelector("[data-testid=ws-editor] .cm-content").cmTile.view;
      v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert }, userEvent: "input.type" });
    }, t);

  // ---------------------------------------------------------------- the worker, as grading-worker talks to the database
  const token = (await sql("select private.evaluation_add_worker('e2e') as t"))[0].t;
  const worker = async (fn, args) => {
    const r = await fetch(`${mock.url}/rest/v1/rpc/evaluation_worker_${fn}`, { method: "POST", headers: { "content-type": "application/json", apikey: ANON_KEY, authorization: `Bearer ${ANON_KEY}` }, body: JSON.stringify({ p_token: token, ...args }) });
    assert(r.ok, `worker ${fn}: ${await r.clone().text()}`);
    return r.json().catch(() => null);
  };
  /** Takes the next job and answers with what the tests print, or as a broken worker. */
  const work = async (answer) => {
    await sql("update public.evaluation_jobs set run_after = now() - interval '1 minute' where status = 'queued'");
    const j = await worker("claim", { p_info: { engine: "e2e" } });
    assert(j && j.job, "there is no job for the worker");
    const result = answer === "broken" ? { broken: true } : { compiler: "Icarus Verilog test", sandbox: "docker/runc", ms: 900, compile: { ok: true, output: "", student_output: "" }, tests: j.tests.map((t, i) => ({ n: i + 1, status: "ran", output: answer, detail: "", ms: 5 })) };
    await worker("complete", { p_job: j.job, p_lease: j.lease, p_result: result });
    return j;
  };
  const jobs = async () => (await sql("select count(*)::int n from public.evaluation_jobs where status = 'queued'"))[0].n;

  // ---------------------------------------------------------------- writing it
  await step("the teacher's question bank", async () => {
    const bank = (await sql("insert into public.question_banks (institution_id, name, course_id) values ($1, 'Digital basics', $2) returning id", [A, courseId]))[0].id;
    for (const q of [
      { kind: "mcq", prompt: "Which gate gives 1 only when both inputs are 1?", body: { options: ["AND", "OR", "XOR", "NOR"] }, key: { answer: 0 } },
      { kind: "calculation", prompt: "What is the period of a 100 MHz clock?", body: { unit: "ns" }, key: { answer: 10, tolerance: 0.1 } },
      { kind: "true-false", prompt: "A latch is edge triggered.", body: {}, key: { answer: false } },
      { kind: "true-false", prompt: "A flip-flop stores one bit.", body: {}, key: { answer: true } },
      { kind: "true-false", prompt: "NAND is universal.", body: {}, key: { answer: true } },
      { kind: "testbench", prompt: "Write a testbench for an inverter.", body: {}, key: {} },
    ]) {
      const r = await call(teacher, "academic_save_question", { p_bank: bank, p_question: null, p_data: { ...q, explanation: `${SECRET} ${q.kind}`, default_marks: 1, status: "active" } });
      assert(r.ok, JSON.stringify(r.body));
    }
  });
  const part = (n) => teacher.locator(id("exam-part")).nth(n);
  const pick = async (n, ...texts) => {
    await part(n).locator(id("choose-questions")).click();
    for (const t of texts) await teacher.locator(`${id("pick-dialog")} ${id("bank-question")}:has-text("${t}") label`).click();
    await teacher.click(id("picked"));
  };
  await step("a teacher writes an examination with four sections", async () => {
    await go(teacher, `/college/course/?id=${courseId}&tab=exams`);
    await teacher.click(id("add-exam"));
    await teacher.waitForSelector(id("exam-form"));
    await teacher.click(id("publish-exam"));
    await teacher.waitForSelector(id("form-problems"));
    assert((await sql("select count(*)::int n from public.assessments"))[0].n === 0, "an empty examination was saved");
    await teacher.fill("input[name=title]", "Mid-term examination");
    await teacher.selectOption("select[name=type]", "combined");
    await teacher.fill("textarea[name=description]", "Gates, clocks and a counter.");
    await teacher.fill("textarea[name=instructions]", "Work alone.\nAnswer every section.");
    await teacher.click(`${id("exam-sections-for")} label:has-text("Section A")`).catch(() => teacher.click(`${id("exam-sections-for")} label >> nth=1`));
    await teacher.fill("input[name=opens_at]", local(60));
    await teacher.fill("input[name=closes_at]", local(300));
    await teacher.fill("input[name=duration]", "90");
    await teacher.fill("input[name=late]", "30");
    await teacher.fill("input[name=max_attempts]", "2");
    await teacher.fill("input[name=passing_marks]", "8");
    await teacher.selectOption("select[name=release_level]", "correctness");
    await shot(teacher, "01-form");
    await part(0).getByLabel("Title of the section").fill("Section A: Basics");
    await part(0).getByLabel("Instructions for the section").fill("No calculators.");
    await pick(0, "both inputs", "100 MHz");
    await part(0).getByLabel("Marks of the section").fill("4");
    await teacher.waitForSelector(`${id("part-total")} >> text=2 of 4 marks`);
    await part(0).locator(id("share-marks")).click();
    for (const [n, t] of [[1, "Section B: Quick answers"], [2, "Section C: RTL coding"], [3, "Section D: Testbench"]]) {
      await teacher.click(id("add-section"));
      await part(n).getByLabel("Title of the section").fill(t);
    }
    await part(1).locator(id("add-draw")).click();
    const draw = part(1).locator(id("draw"));
    await draw.getByLabel("Type").selectOption("true-false");
    await draw.getByLabel("How many").fill("2");
    await part(1).getByLabel("Its own time in minutes").fill("5");
    await pick(3, "testbench for an inverter");
    await part(3).getByLabel("Marked").selectOption("manual");
    await part(3).getByLabel("Marks of the section").fill("5");
    await part(3).locator(id("share-marks")).click();
    await part(0).scrollIntoViewIfNeeded();
    await shot(teacher, "02-sections");
    await teacher.click(id("publish-exam"));
    await teacher.waitForSelector(`${id("form-problems")} >> text=Section C: RTL coding has no questions yet`);
  });
  await step("a coding task with private tests", async () => {
    await part(2).locator(id("add-task")).click();
    await teacher.waitForSelector(id("assignment-form"));
    examId = (await sql("select id from public.assessments"))[0].id;
    await teacher.fill("input[name=title]", "4-bit counter");
    await teacher.fill("input[name=max_marks]", "6");
    await teacher.fill("textarea[name=instructions]", "Write a 4-bit up counter with a synchronous reset.");
    await teacher.fill("input[name=top_module]", "counter");
    await teacher.click(id("paste-ports"));
    await teacher.fill(`${id("ports")} textarea`, "input clk, input rst, output reg [3:0] q");
    await teacher.click(id("read-ports"));
    await teacher.click(`${id("starter")} ${id("add-file")}`);
    await teacher.fill(`${id("starter")} input[aria-label="Name of file 1"]`, "rtl/counter.v");
    await teacher.fill(`${id("starter")} textarea`, STARTER);
    await teacher.click(`${id("samples")} ${id("add-case")}`);
    await teacher.fill(`${id("samples")} input >> nth=0`, "Four clocks after reset");
    await teacher.fill(`${id("samples")} textarea >> nth=1`, "q = 4");
    await teacher.click(`${id("hidden-files")} ${id("add-file")}`);
    await teacher.fill(`${id("hidden-files")} input[aria-label="Name of file 1"]`, "tb/private_tb.v");
    await teacher.fill(`${id("hidden-files")} textarea`, `// ${SECRET}\nmodule private_tb; endmodule\n`);
    await teacher.click(`${id("solution-files")} ${id("add-file")}`);
    await teacher.fill(`${id("solution-files")} input[aria-label="Name of file 1"]`, "rtl/counter.v");
    await teacher.fill(`${id("solution-files")} textarea`, `// ${SECRET}\n${SOLVED}`);
    const c = id("private-cases");
    await teacher.click(`${c} ${id("add-case")}`);
    await teacher.fill(`${c} input >> nth=0`, "Counts up");
    await teacher.fill(`${c} input[type=number] >> nth=0`, "6");
    await teacher.selectOption("select[aria-label='Testbench of case 1']", "tb/private_tb.v");
    await teacher.fill(`${c} textarea >> nth=1`, `${SECRET} q=4`);
    await teacher.check("text=Students see this test's name and result");
    await shot(teacher, "03-task-form");
    await teacher.click(id("save-assignment"));
    await teacher.waitForSelector(`${id("exam-form")} ${id("coding-task")}`);
    const [t] = await sql("select * from public.assignments");
    taskId = t.id;
    assert(t.exam_id === examId && t.part_id && t.status === "draft", JSON.stringify(t).slice(0, 300));
    await teacher.waitForSelector(`${id("coding-task")} >> text=Tests not switched on`);
  });
  await step("the teacher's solution passes, and the tests are switched on", async () => {
    await teacher.click(id("task-tests"));
    await teacher.waitForSelector(id("grading-view"));
    await teacher.click(id("check-solution"));
    await until("the check", async () => (await jobs()) === 1);
    await work(`${SECRET} q=4`);
    await teacher.waitForSelector(id("solution-passed"), { timeout: 20000 });
    await teacher.click(id("grading-on"));
    await teacher.waitForSelector("text=Automatic grading is on");
  });
  await step("saved and scheduled: 17 marks in four sections", async () => {
    await go(teacher, `/college/exam/edit/?id=${examId}`);
    await teacher.waitForSelector(`${id("coding-task")} >> text=Marked by tests`);
    const t = await text(teacher, id("exam-total"));
    assert(/4 sections, 6 questions, 17 marks/.test(t), t);
    await teacher.click(id("publish-exam"));
    await teacher.waitForSelector(id("staff-exam"));
    const [a] = await sql("select * from public.assessments where id = $1", [examId]);
    assert(a.status === "scheduled" && a.exam_type === "combined" && a.section_id === sectionA && a.late_start_minutes === 30 && a.duration_minutes === 90 && Number(a.passing_marks) === 8, JSON.stringify(a));
    const told = (await sql("select u.email from public.notifications n join auth.users u on u.id = n.user_id where n.kind = 'exam_published' order by 1")).map((x) => x.email);
    assert(told.join() === "asha@mail.test,bala@mail.test", told.join());
    await teacher.click(id("view-details"));
    await teacher.waitForSelector(`${id("exam-part")} >> nth=3`);
    await shot(teacher, "04-details");
  });

  // ---------------------------------------------------------------- who may start, and when
  await step("other sections, teachers of other courses and other colleges have no access", async () => {
    for (const p of [chitra, outsider, second]) {
      await openIt(p);
      await p.waitForSelector(id("no-access"));
      assert(!(await call(p, "academic_start_attempt", { p_assessment: examId })).ok, "a start was accepted");
    }
    await go(asha, `/college/exam/edit/?id=${examId}`);
    await asha.waitForSelector(id("no-access"));
    await go(asha, `/college/assignment/?id=${taskId}`);
    await asha.waitForSelector(id("no-access"));
  });
  const move = (opens) => sql("update public.assessments set opens_at = now() + $2::interval, status = case when $2::interval > interval '0' then 'scheduled' else 'published' end where id = $1", [examId, opens]);
  await step("before the start the rules can be read, and nothing else", async () => {
    await go(asha, `/college/course/?id=${courseId}`);
    await asha.click(`${id("exam")} a`);
    await asha.waitForSelector(id("exam-parts"));
    const t = await text(asha, id("student-quiz"));
    for (const w of ["Work alone.", "Section C: RTL coding", "1 coding task in Chip Lab", "5 minutes of its own", "Your teachers see when you start", "90 minutes"]) assert(t.includes(w), `"${w}" is missing: ${t}`);
    assert((await asha.locator(id("start-quiz")).count()) === 0, "it can be started");
    await shot(asha, "05-before-start");
    assert(!(await call(asha, "academic_start_attempt", { p_assessment: examId })).ok, "the database let a start through before its time");
  });
  await step("after the latest start nobody begins", async () => {
    await move("-45 minutes");
    await openIt(asha);
    await asha.waitForSelector(id("exam-parts"));
    assert((await asha.locator(id("start-quiz")).count()) === 0, "a late start is offered");
    const r = await call(asha, "academic_start_attempt", { p_assessment: examId });
    assert(!r.ok, "a late start was accepted");
    await move("-5 minutes");
  });

  // ---------------------------------------------------------------- taking it
  const settled = (page) => page.waitForSelector(`${id("save-state")}[data-state=saved]`);
  const sectionTab = (page, n) => page.locator(id("exam-section")).nth(n).click();
  const toKind = async (page, kind) => {
    for (let i = 0; i < (await page.locator(id("question-number")).count()); i++) {
      await page.locator(id("question-number")).nth(i).click();
      if ((await page.getAttribute(id("question"), "data-kind")) === kind) return;
    }
    throw new Error(`no ${kind} question here`);
  };
  const option = (page, t) => page.locator(id("option")).filter({ hasText: new RegExp(`^\\s*${t}$`) }).click();
  const attemptOf = async (email, n = 1) => (await sql("select a.* from public.assessment_attempts a join public.course_enrolments e on e.id = a.enrolment_id join public.institution_memberships m on m.id = e.membership_id join auth.users u on u.id = m.user_id where u.email = $1 and a.attempt_number = $2", [`${email}@mail.test`, n]))[0];
  const answers = async (email, n) => (await sql("select count(*)::int n from public.assessment_answers where attempt_id = $1 and response is not null", [(await attemptOf(email, n)).id]))[0].n;
  const events = async (a) => (await sql("select kind from public.attempt_events where attempt_id = $1 order by id", [a])).map((x) => x.kind);
  let first;
  await step("start: the time runs on the server, answers save themselves", async () => {
    await openIt(asha);
    await asha.click(id("start-quiz"));
    await asha.waitForSelector(id("exam-player"));
    first = await attemptOf("asha");
    assert(/^1:(30:00|29:5\d)$/.test((await text(asha, id("time-left"))).trim()), await text(asha, id("time-left")));
    assert(Math.abs(Date.parse(first.deadline_at) - Date.parse(first.started_at) - 90 * 60000) < 2000, "the deadline isn't 90 minutes later");
    assert((await asha.locator(id("exam-section")).count()) === 4, "not four sections");
    await toKind(asha, "mcq");
    await option(asha, "AND");
    await settled(asha);
    assert((await answers("asha")) === 1, "not saved");
    await shot(asha, "06-player");
  });
  await step("mark for review, save and continue, and into the next section", async () => {
    await toKind(asha, "calculation");
    await asha.fill(id("calc-input"), "10");
    await asha.click(id("flag"));
    await asha.locator(id("question-number")).nth(1).click();
    await asha.click(id("next"));
    await asha.waitForSelector(id("open-section"));
    await until("the save", async () => (await answers("asha")) === 2);
    await asha.click(id("exam-section"));
    await asha.waitForSelector(`${id("question-number")}[data-flagged=true]`);
  });
  await step("questions of a section with its own time aren't in the browser before it is opened", async () => {
    assert(!received.some((t) => /edge triggered|stores one bit|NAND is universal/.test(t)), "its questions were sent");
  });
  await step("refresh: the same attempt, question, answers and mark", async () => {
    const at = await asha.getAttribute(id("question"), "data-id");
    await asha.reload();
    await asha.waitForSelector(id("exam-player"));
    assert((await asha.getAttribute(id("exam-player"), "data-attempt")) === first.id, "another attempt");
    assert((await asha.getAttribute(id("question"), "data-id")) === at, "another question");
    assert(/2 of 6 answered/.test(await text(asha, id("answered-count"))), await text(asha, id("answered-count")));
    assert((await asha.locator(`${id("question-number")}[data-flagged=true]`).count()) === 1, "the mark is gone");
    const again = await call(asha, "academic_start_attempt", { p_assessment: examId });
    assert(again.ok && again.body.attempt_id === first.id && (await sql("select count(*)::int n from public.assessment_attempts"))[0].n === 1, "starting twice made a second attempt");
  });
  await step("the connection is lost: the answer waits in the browser and is saved afterwards", async () => {
    await toKind(asha, "calculation");
    await asha.context().setOffline(true);
    await asha.fill(id("calc-input"), "10.05");
    await asha.waitForSelector(`${id("save-state")}[data-state=offline]`);
    await shot(asha, "07-offline");
    await asha.context().setOffline(false);
    await settled(asha);
    const r = (await sql("select response from public.assessment_answers where attempt_id = $1", [first.id])).map((x) => JSON.stringify(x.response));
    assert(r.some((x) => x.includes("10.05")), r.join());
  });
  await step("an answer whose reply gets lost is saved once more, without harm", async () => {
    let lost = 0;
    await asha.route(`${mock.url}/rest/v1/rpc/academic_save_answers`, async (r) => {
      if (lost++) return r.continue();
      await r.fetch();
      await r.abort();
    });
    await asha.fill(id("calc-input"), "10.02");
    await until("a second try", () => lost > 1);
    await settled(asha);
    await asha.unroute(`${mock.url}/rest/v1/rpc/academic_save_answers`);
    assert((await answers("asha")) === 2, "not two answers");
  });
  await step("the session ends: after signing in again the attempt goes on", async () => {
    await asha.evaluate(() => Object.keys(localStorage).filter((k) => /access_token/.test(localStorage.getItem(k) ?? "")).forEach((k) => localStorage.removeItem(k)));
    await asha.context().clearCookies();
    await asha.reload();
    await asha.click(id("sign-in-with-code"));
    await asha.fill(id("code-email"), "asha@mail.test");
    await asha.click(id("email-send-code"));
    await asha.waitForSelector(id("email-verify-form"));
    await asha.fill(id("code-input"), emailTo("asha@mail.test", "otp").code);
    await asha.click(id("email-verify"));
    await asha.waitForSelector(id("exam-player"), { timeout: 20000 });
    assert(/2 of 6 answered/.test(await text(asha, id("answered-count"))), "answers are gone");
  });

  // ---------------------------------------------------------------- the coding task
  let designId;
  await step("a coding task opens in the Chip Lab editor, in a project of its own", async () => {
    await sectionTab(asha, 2);
    await asha.waitForSelector(id("code-task"));
    const t = await text(asha, id("code-task"));
    for (const w of ["4-bit counter", "synchronous reset", "output", "Four clocks after reset"]) assert(t.includes(w), `"${w}" is missing`);
    await shot(asha, "08-code-task");
    await asha.click(id("open-code"));
    await asha.waitForURL(/\/chip-lab\/design\/\?id=/);
    designId = new URL(asha.url()).searchParams.get("id");
    await ready(asha);
    await openFile(asha, "rtl/counter.v");
    assert((await editorText(asha)) === STARTER, "the starter code isn't there");
    assert(/^1:2\d:\d\d$/.test((await text(asha, id("code-time-left"))).trim()), "no time");
    for (const b of ["design-share", "design-delete", "design-save-as", "design-duplicate", "design-rename"]) assert((await asha.locator(id(b)).count()) === 0, `${b} is offered`);
  });
  await step("the code saves itself, and survives a refresh", async () => {
    await setText(asha, SOLVED);
    await until("autosave", async () => (await sql("select files from public.chip_lab_designs where id = $1", [designId]))[0].files["rtl/counter.v"] === SOLVED || (await new Promise((r) => setTimeout(r, 200)), false));
    await asha.reload();
    await ready(asha);
    await openFile(asha, "rtl/counter.v");
    assert((await editorText(asha)) === SOLVED, "the code is gone");
    await asha.evaluate(() => window.scrollTo(0, 0));
    await shot(asha, "09-chip-lab");
  });
  await step("it isn't among the saved designs or the assignments", async () => {
    await go(asha, "/chip-lab/");
    await asha.waitForSelector(id("new-design-form"));
    assert((await asha.locator(`a[href*="${designId}"]`).count()) === 0, "listed with the saved designs");
    await go(asha, `/college/course/?id=${courseId}`);
    await asha.waitForSelector(id("exam"));
    assert((await asha.locator(id("assignment")).count()) === 0, "listed with the assignments");
  });
  await step("back to the examination: same attempt and question, everything still answered", async () => {
    await go(asha, `/chip-lab/design/?id=${designId}`);
    await ready(asha);
    await asha.click(id("back-to-exam"));
    await asha.waitForSelector(`${id("code-task")}[data-state=saved]`);
    assert((await asha.getAttribute(id("exam-player"), "data-attempt")) === first.id, "another attempt");
    assert(/3 of 6 answered/.test(await text(asha, id("answered-count"))), await text(asha, id("answered-count")));
  });
  await step("submitting the code freezes it", async () => {
    await asha.click(id("submit-code"));
    await confirm(asha);
    await asha.waitForSelector(`${id("code-task")}[data-state=submitted]`);
    const [v] = await sql("select v.files from public.submission_versions v join public.assignment_submissions s on s.id = v.submission_id where s.assignment_id = $1", [taskId]);
    assert(v.files["rtl/counter.v"] === SOLVED, JSON.stringify(v));
    const r = await rest(asha, "PATCH", `chip_lab_designs?id=eq.${designId}`, { files: { "rtl/counter.v": "changed" } });
    assert((await sql("select files from public.chip_lab_designs where id = $1", [designId]))[0].files["rtl/counter.v"] === SOLVED, `the code was changed afterwards: ${JSON.stringify(r.body)}`);
  });

  // ---------------------------------------------------------------- a section with its own time
  await step("a section with its own time: opened on purpose, and closed by the server", async () => {
    await sectionTab(asha, 1);
    await asha.click(id("open-section"));
    await confirm(asha);
    await asha.waitForSelector(id("question"));
    assert(/[45]:\d\d left/.test(await text(asha, id("part-time"))), await text(asha, id("part-time")));
    await option(asha, "True");
    await settled(asha);
    await shot(asha, "10-timed-section");
    const pid = (await sql("select id from public.assessment_parts where assessment_id = $1 and position = 1", [examId]))[0].id;
    await sql("update public.assessment_attempts set parts = (select jsonb_agg(case when x ->> 'id' = $2 then x || jsonb_build_object('opened_at', (x ->> 'opened_at')::timestamptz - interval '10 minutes') else x end order by n) from jsonb_array_elements(parts) with ordinality o (x, n)) where id = $1", [first.id, pid]);
    await asha.click(id("next"));
    await option(asha, "True");
    await asha.waitForSelector("text=came after the time of the section");
    assert((await answers("asha")) === 4, `${await answers("asha")} answers instead of 4 (the code is one) after the time of the section`);
    await asha.reload();
    await asha.waitForSelector(id("exam-player"));
    await sectionTab(asha, 1);
    await asha.waitForSelector("text=The time of Section B: Quick answers is over");
    assert(await asha.locator(`${id("question")} ${id("option")}`).first().isDisabled(), "it can still be answered");
  });
  await step("ten minutes, five minutes, one minute", async () => {
    await sql("update public.assessment_attempts set started_at = started_at - interval '80 minutes' where id = $1", [first.id]);
    for (const [left, m] of [["9 minutes", 10], ["4 minutes", 5], ["50 seconds", 1]]) {
      await sql("update public.assessment_attempts set deadline_at = now() + $2::interval where id = $1", [first.id, left]);
      await asha.reload();
      await asha.waitForSelector(`${id("time-warning")}[data-minutes="${m}"]`);
    }
    await shot(asha, "11-warning");
    await sql("update public.assessment_attempts set started_at = $3, deadline_at = $2 where id = $1", [first.id, first.deadline_at, first.started_at]);
    await asha.reload();
    await asha.waitForSelector(id("exam-player"));
    assert((await asha.locator(id("time-warning")).count()) === 0, "it warns with an hour to go");
  });
  await step("what the browser reports, and a second browser, are recorded", async () => {
    await call(asha, "academic_report_events", { p_attempt: first.id, p_client: "00000000-0000-4000-8000-00000000000a", p_events: [{ kind: "left", seconds: 40 }, { kind: "paste", characters: 300 }] });
    const other = await newPage();
    listen(other.context());
    await go(other, "/chip-lab/");
    await other.context().addCookies(await asha.context().cookies());
    await other.evaluate((v) => Object.entries(v).forEach(([k, x]) => localStorage.setItem(k, x)), await asha.evaluate(() => Object.fromEntries(Object.entries(localStorage).filter(([, x]) => /access_token/.test(x)))));
    await openIt(other, "&view=take");
    await other.waitForSelector(`${id("exam-player")}, ${id("start-quiz")}`);
    if (await other.locator(id("start-quiz")).count()) await other.click(id("start-quiz"));
    await other.waitForSelector(id("exam-player"));
    await until("the events", async () => {
      const k = await events(first.id);
      return ["started", "resumed", "left", "paste", "code_opened", "code_submitted", "part_opened", "other_device"].every((x) => k.includes(x));
    });
    await other.context().close();
  });
  await step("no key, test, solution or mark reached a student, and none can be fetched", async () => {
    for (const [fn, args] of [["academic_review_exam", { p_attempt: first.id }], ["academic_exam_watch", { p_exam: examId }], ["academic_quiz_results", { p_quiz: examId }], ["academic_quiz_questions", { p_quiz: examId }], ["academic_grading", { p_assignment: taskId }], ["academic_evaluation_list", { p_assignment: taskId }], ["academic_check_solution", { p_assignment: taskId }], ["academic_start_assignment", { p_assignment: taskId }]]) assert(!(await call(asha, fn, args)).ok, `${fn} answers a student`);
    for (const t of ["bank_questions", "bank_question_keys", "assessment_items", "assessment_pools", "assessment_parts", "assignment_materials", "assignments", "evaluation_jobs", "submission_evaluations", "assessment_marks", "assessment_results"]) {
      const rows = await read(asha, t);
      assert(!Array.isArray(rows) || rows.length === 0, `a student reads ${t}: ${JSON.stringify(rows).slice(0, 200)}`);
    }
    for (const [t, v] of [["assessment_attempts", { deadline_at: "2030-01-01" }], ["assessment_answers", { response: 1 }], ["attempt_events", { kind: "resumed" }]]) {
      const r = await rest(asha, "PATCH", `${t}?attempt_id=eq.${first.id}`, v);
      assert(!r.ok || !r.body?.length, `a student changed ${t}`);
    }
    assert(!(await rest(asha, "DELETE", `attempt_events?attempt_id=eq.${first.id}`)).body?.length && (await events(first.id)).includes("paste"), "a student deleted events");
    for (const fn of ["academic_my_quiz", "academic_start_attempt", "academic_submit_attempt", "academic_attempt_result", "academic_open_code"]) {
      const r = await call(chitra, fn, { ...(fn === "academic_my_quiz" ? { p_quiz: examId } : fn === "academic_start_attempt" ? { p_assessment: examId } : { p_attempt: first.id }), ...(fn === "academic_open_code" && { p_task: taskId }), ...(fn === "academic_submit_attempt" && { p_answers: {} }) });
      assert(!r.ok || r.body === null, `${fn} answers another student: ${JSON.stringify(r.body).slice(0, 200)}`);
    }
    const bad = received.filter((t) => t.includes(SECRET) || /private_tb|hidden_files|solution_files|"tolerance"|"explanation"/.test(t));
    assert(!bad.length, bad.map((t) => t.slice(0, 300)).join("\n"));
  });
  await step("submitting, twice at the same moment, counts once", async () => {
    await sectionTab(asha, 3);
    await asha.fill(id("code-answer"), "module inv_tb; reg a; wire y; inv dut(a, y); endmodule");
    await settled(asha);
    await asha.click(id("submit-exam"));
    const s = await text(asha, id("hand-in-summary"));
    assert(/5 of 6/.test(s), s);
    await shot(asha, "12-submit");
    await Promise.all([confirm(asha), call(asha, "academic_submit_attempt", { p_attempt: first.id, p_answers: {} }), call(asha, "academic_submit_attempt", { p_attempt: first.id, p_answers: {} })]);
    await asha.waitForSelector(id("not-released"));
    const a = await attemptOf("asha");
    assert(a.status === "submitted" && a.submitted_at, a.status);
    assert((await events(first.id)).filter((x) => x === "submitted").length === 1, (await events(first.id)).join());
    assert((await sql("select count(*)::int n from public.submission_versions"))[0].n === 1, "the code was handed in twice");
    await shot(asha, "13-submitted");
  });

  // ---------------------------------------------------------------- the time runs out
  await step("the time runs out in Chip Lab: the last saved code is handed in", async () => {
    await openIt(bala);
    await bala.click(id("start-quiz"));
    await bala.waitForSelector(id("exam-player"));
    await toKind(bala, "mcq");
    await option(bala, "XOR");
    await settled(bala);
    await sectionTab(bala, 2);
    await bala.click(id("open-code"));
    await bala.waitForURL(/\/chip-lab\/design\/\?id=/);
    await ready(bala);
    await openFile(bala, "rtl/counter.v");
    const a = await attemptOf("bala");
    await sql("update public.assessment_attempts set deadline_at = now() + interval '14 seconds' where id = $1", [a.id]);
    await bala.reload();
    await ready(bala);
    await openFile(bala, "rtl/counter.v");
    await setText(bala, `${SOLVED}// last words\n`);
    await bala.waitForURL(/\/college\/exam\//, { timeout: 30000 });
    await bala.waitForSelector(id("not-released"));
    const b = await attemptOf("bala");
    assert(b.status === "submitted" && (await events(b.id)).includes("time_up"), `${b.status} ${(await events(b.id)).join()}`);
    const v = await sql("select v.files from public.submission_versions v join public.assignment_submissions s on s.id = v.submission_id order by v.submitted_at desc limit 1");
    assert(v[0].files["rtl/counter.v"].endsWith("// last words\n"), JSON.stringify(v[0]));
    const late = await call(bala, "academic_save_answers", { p_attempt: b.id, p_answers: {} });
    assert(!late.ok || late.body.status !== "in_progress", JSON.stringify(late.body));
  });
  await step("a second attempt with the browser closed is submitted without it, and a third is refused", async () => {
    await openIt(bala);
    await bala.click(id("start-quiz"));
    await bala.waitForSelector(id("exam-player"));
    await toKind(bala, "mcq");
    await option(bala, "AND");
    await settled(bala);
    const a = await attemptOf("bala", 2);
    await go(bala, "/");
    await sql("update public.assessment_attempts set started_at = started_at - interval '2 hours', deadline_at = now() - interval '1 minute' where id = $1", [a.id]);
    // The worker asks for work, and the database closes what is over first. The oldest job is Asha's code.
    await work(`${SECRET} q=4`);
    const b = await attemptOf("bala", 2);
    assert(b.status === "submitted" && Date.parse(b.submitted_at) <= Date.parse(b.deadline_at) + 1000, JSON.stringify([b.status, b.submitted_at, b.deadline_at]));
    assert(!(await call(bala, "academic_start_attempt", { p_assessment: examId })).ok, "a third attempt was accepted");
  });

  // ---------------------------------------------------------------- evaluation
  const code = async (email) => (await sql("select m.marks, m.source from public.assessment_marks m where m.attempt_id = $1 and m.question_id = $2", [(await attemptOf(email)).id, taskId]))[0];
  await step("the tests mark one student's code; for another the platform fails and nobody loses marks", async () => {
    let tries = 0;
    for (; tries < 8 && (await jobs()) > 0; tries++) await work("broken");
    assert(tries > 1, `given up after ${tries} tries`);
    const a = await code("asha");
    assert(a && Number(a.marks) === 6 && a.source === "automatic", JSON.stringify(a));
    assert(!(await code("bala")), JSON.stringify(await code("bala")));
    const b = await attemptOf("bala");
    assert((await events(b.id)).includes("evaluation_failed"), (await events(b.id)).join());
  });

  // ---------------------------------------------------------------- the teacher's side
  await step("the teacher sees who started, who is done, what was unusual, and the platform's failure", async () => {
    await sql("update public.assessments set section_id = null, section_ids = $2 where id = $1", [examId, [sectionA, sectionB]]);
    await openIt(teacher);
    await teacher.waitForSelector(id("monitor"));
    assert((await teacher.locator(id("student-row")).count()) === 3, "not three students");
    assert((await teacher.getAttribute(`${id("student-row")}:has-text("Chitra")`, "data-state")) === "not_started", "Chitra has started?");
    const u = await text(teacher, `${id("student-row")}:has-text("Asha") ${id("unusual")}`);
    assert(/Left the page/.test(u) && /Pasted/.test(u), u);
    assert(/failure of the platform/.test(await text(teacher, id("monitor"))), "the failure isn't mentioned");
    await shot(teacher, "14-monitor");
  });
  await step("code and answers of a student, marks by hand, feedback", async () => {
    await teacher.click(`${id("student-row")}:has-text("Asha") ${id("open-attempt")}`);
    await teacher.waitForSelector(id("exam-review"));
    await teacher.waitForSelector(`${id("reviewed-code")} ${id("submitted-files")}`);
    assert((await teacher.locator(id("review-part")).count()) === 4, "not four sections");
    await shot(teacher, "15-review");
    await teacher.locator(id("reviewed-code")).scrollIntoViewIfNeeded();
    await shot(teacher, "16-review-code");
    const last = teacher.locator(id("review-part")).nth(3);
    await last.locator(id("marks-input")).fill("4");
    await last.locator(id("save-marks")).click();
    await until("the marks", async () => Number((await sql("select waiting from public.assessment_results where attempt_id = $1", [first.id]))[0].waiting) === 0);
    await teacher.fill("textarea[name=feedback]", "Clean counter.");
    await teacher.click(id("save-feedback"));
    await teacher.waitForSelector(`${id("attempt-feedback")} li`);
    assert((await teacher.locator(`${id("event")}[data-kind=paste]`).count()) === 1, "the paste isn't in the history");
  });
  await step("the failed tests run again", async () => {
    const b = await attemptOf("bala");
    await openIt(teacher, `&attempt=${b.id}`);
    await teacher.click(id("run-tests"));
    await until("the job", async () => (await jobs()) === 1);
    await work("wrong");
    await until("the marks", async () => Number((await code("bala"))?.marks) === 0);
  });
  await step("results stay hidden until the teacher releases them", async () => {
    const r = await call(asha, "academic_attempt_result", { p_attempt: first.id });
    assert(!/score|"marks"|Clean counter|passed/.test(JSON.stringify(r.body)), JSON.stringify(r.body));
    await openIt(teacher);
    await teacher.click(id("release-results"));
    await confirm(teacher);
    await teacher.waitForSelector(`${id("release")} >> text=Results are released`);
  });
  await step("the student sees score, sections, answers, code and feedback, and no key", async () => {
    received.length = 0;
    await openIt(asha, `&attempt=${first.id}`);
    await asha.waitForSelector(id("result"));
    const t = await text(asha, id("result"));
    const [r] = await sql("select * from public.assessment_results where attempt_id = $1", [first.id]);
    assert(Number(r.total_marks) === 17 && Number(r.score) >= 14, JSON.stringify(r));
    for (const w of [`${Number(r.score)} of 17`, "Clean counter.", "Passed"]) assert(t.includes(w), `"${w}" is missing: ${t}`);
    assert((await asha.locator(id("section-score")).count()) === 4, "not four sections");
    await asha.waitForSelector(`${id("code-result")} >> text=Counts up`);
    await shot(asha, "17-result");
    await asha.locator(id("code-result")).scrollIntoViewIfNeeded();
    await shot(asha, "18-result-code");
    await new Promise((x) => setTimeout(x, 300));
    const bad = received.filter((x) => x.includes(SECRET) || /private_tb|solution_files/.test(x));
    assert(!bad.length, bad.map((x) => x.slice(0, 300)).join("\n"));
  });
  await step("phones: nothing scrolls sideways", async () => {
    for (const p of [asha, teacher, chitra]) await p.setViewportSize({ width: 390, height: 844 });
    await openIt(asha, `&attempt=${first.id}`);
    await asha.waitForSelector(id("code-result"));
    await fits(asha, "the result");
    await openIt(chitra);
    await chitra.click(id("start-quiz"));
    await chitra.waitForSelector(id("exam-player"));
    await fits(chitra, "the examination");
    await shot(chitra, "19-phone-player");
    await sectionTab(chitra, 2);
    await chitra.waitForSelector(id("code-task"));
    await fits(chitra, "a coding task");
    await chitra.click(id("open-code"));
    await chitra.waitForSelector(id("exam-code-bar"));
    await fits(chitra, "Chip Lab in an examination");
    await shot(chitra, "20-phone-chip-lab");
    for (const [u, sel, w] of [["", id("monitor"), "the monitor"], [`&attempt=${first.id}`, id("reviewed-code"), "the review"], ["&view=details", id("exam-part"), "the details"]]) {
      await openIt(teacher, u);
      await teacher.waitForSelector(sel);
      await fits(teacher, w);
    }
    await go(teacher, `/college/exam/edit/?id=${examId}`);
    await teacher.waitForSelector(id("exam-form"));
    await fits(teacher, "the form");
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
