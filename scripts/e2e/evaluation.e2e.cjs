/* eslint-disable */
/**
 * Browser acceptance test for automatic evaluation (academic platform, Phase 5, docs/AUTOMATIC_EVALUATION.md). Needs Docker.
 *
 *   npm run build:accounts-e2e && npm run e2e:evaluation      (STOP=1 ends at the first failure, SHOTS_DIR=<dir>, SANDBOX_RUNTIME=runsc)
 *
 * The static site against mock-supabase.cjs (real migrations and RLS on a throwaway PostgreSQL), with the real worker: grading-worker's
 * supervisor as its own process, which knows only the address, the public key and its token, and starts a container for every evaluation.
 * A teacher sets up the tests, tries them with the solution and turns grading on; students hand in right, wrong, broken and hostile code;
 * the worker disappears and comes back; results are released. And what must not reach a student's browser.
 */
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const { chromium } = require("playwright");
const { answerLocation } = require("./answer-location.cjs");
const { execFileSync, spawn } = require("node:child_process");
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
  if (!fs.existsSync(path.join(OUT, "college/assignment/index.html"))) {
    console.error("out/college/assignment is missing: run npm run build:accounts-e2e first.");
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
  let courseId, assignmentId;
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

  const openIt = (page, more = "") => go(page, `/college/assignment/?id=${assignmentId}${more}`);
  const reload = async (page, more, wait) => {
    await openIt(page, more);
    await page.waitForSelector(wait);
  };
  /** Everything the student's browser is sent, to look for what must never be in it. */
  const received = [];
  asha.context().on("response", (r) => {
    if (r.url().startsWith(mock.url)) r.text().then((t) => received.push(`${r.url()} ${t}`)).catch(() => {});
  });


  const SECRET = "SECRET-7f3a";
  const COUNTER = "module counter(input clk, input rst, input en, output reg [3:0] q);\n  always @(posedge clk) if (rst) q <= 0; else if (en) q <= q + 1;\nendmodule\n";
  const TB = `module ${SECRET.replace(/-/g, "_")}_tb;\n  reg clk = 0, rst = 1, en = 1; wire [3:0] q; integer i;\n  counter dut(.clk(clk), .rst(rst), .en(en), .q(q));\n  always #5 clk = ~clk;\n  initial begin\n    #12 rst = 0;\n    for (i = 0; i < 4; i = i + 1) begin @(negedge clk); $display("${SECRET} q=%0d", q); end\n    $finish;\n  end\nendmodule\n`;
  const WRAP = `module wrap_tb;\n  reg clk = 0, rst = 1, en = 1; wire [3:0] q; integer i;\n  counter dut(.clk(clk), .rst(rst), .en(en), .q(q));\n  always #5 clk = ~clk;\n  initial begin\n    #12 rst = 0; repeat (16) @(negedge clk);\n    if (q === 0) $display("PASS wraps"); else $display("FAIL wraps");\n    rst = 1; @(negedge clk);\n    if (q === 0) $display("PASS resets"); else $display("FAIL resets");\n    $finish;\n  end\nendmodule\n`;
  assignmentId = (await sql("insert into public.assignments (course_id, institution_id, title, type_id, instructions, top_module, max_marks, max_versions, status, due_at) values ($1, $2, '4-bit counter', 'write_module', 'Write a 4-bit up counter.', 'counter', 10, 10, 'published', now() + interval '7 days') returning id", [courseId, A]))[0].id;
  await sql("insert into public.assignment_materials (assignment_id, institution_id, course_id, hidden_files, solution_files) values ($1, $2, $3, $4, $5)", [assignmentId, A, courseId, { "tb/count_tb.v": TB, "tb/wrap_tb.v": WRAP }, { "rtl/counter.v": `// ${SECRET}\n${COUNTER}` }]);

  // ---------------------------------------------------------------- the worker
  const root = path.resolve(__dirname, "../..");
  execFileSync("node", ["grading-worker/build.mjs"], { cwd: root, stdio: "inherit" });
  execFileSync("docker", ["build", "-q", "-t", "semitree-grading-sandbox:e2e", "grading-worker/dist/sandbox"], { cwd: root, stdio: "inherit" });
  const token = (await sql("select private.evaluation_add_worker('e2e') as t"))[0].t;
  let worker = null;
  let said = "";
  const startWorker = () => {
    worker = spawn("node", ["grading-worker/dist/supervisor.mjs"], {
      cwd: root,
      env: { PATH: process.env.PATH, HOME: process.env.HOME, SUPABASE_URL: mock.url, SUPABASE_PUBLISHABLE_KEY: ANON_KEY, WORKER_TOKEN: token, SANDBOX_IMAGE: "semitree-grading-sandbox:e2e", SANDBOX_RUNTIME: process.env.SANDBOX_RUNTIME || "", POLL_SECONDS: "1" },
    });
    worker.stdout.on("data", (d) => (said += d));
    worker.stderr.on("data", (d) => (said += d));
  };
  const stopWorker = (sig) =>
    new Promise((r) => {
      if (!worker || worker.exitCode !== null || worker.signalCode) return r();
      worker.on("exit", r);
      worker.kill(sig);
    });
  process.on("exit", () => worker && worker.kill("SIGKILL"));
  const files = (code) => ({ "rtl/counter.v": code });
  const handIn = async (page, code) => {
    const r = await call(page, "academic_submit_assignment", { p_assignment: assignmentId, p_files: files(code) });
    assert(r.ok, JSON.stringify(r.body));
  };
  const done = (page, state = "done") => page.waitForSelector(`${id("my-evaluation")} [data-state=${state}]`, { timeout: 60000 });
  const last = async () => (await sql("select * from public.submission_evaluations order by completed_at desc limit 1"))[0];
  const jobs = async (status) => (await sql("select count(*)::int as n from public.evaluation_jobs where status = $1", [status]))[0].n;
  const later = (what, fn) => until(what, async () => (await fn()) || (await new Promise((r) => setTimeout(r, 900)), false));

  await step("a teacher gives two private test cases a testbench", async () => {
    await go(teacher, `/college/assignment/edit/?id=${assignmentId}`);
    await teacher.waitForSelector(id("assignment-form"));
    const c = id("private-cases");
    await teacher.click(`${c} ${id("add-case")}`);
    await teacher.fill(`${c} input >> nth=0`, "Counts up");
    await teacher.fill(`${c} input[type=number] >> nth=0`, "4");
    await teacher.selectOption("select[aria-label='Testbench of case 1']", "tb/count_tb.v");
    await teacher.check("text=Students see this test's name and result");
    await teacher.click(`${c} ${id("add-case")}`);
    await teacher.fill(`${c} > div >> nth=1 >> input >> nth=0`, `${SECRET} wraps around`);
    await teacher.fill(`${c} > div >> nth=1 >> input[type=number] >> nth=0`, "4");
    await teacher.selectOption("select[aria-label='Testbench of case 2']", "tb/wrap_tb.v");
    await teacher.selectOption("select[aria-label='How case 2 is checked']", "self_check");
    await teacher.check(`${id("automatic-case")} >> nth=1 >> text=Give part of the marks`);
    await teacher.locator(c).scrollIntoViewIfNeeded();
    await shot(teacher, "01-test-cases");
    await teacher.click(id("save-assignment"));
    await teacher.waitForSelector(id("staff-assignment"));
    const [m] = await sql("select test_cases from public.assignment_materials where assignment_id = $1", [assignmentId]);
    assert(m.test_cases.length === 2 && m.test_cases[0].show === true && m.test_cases[1].mode === "self_check" && m.test_cases[1].partial === true, JSON.stringify(m));
  });
  await step("the page says that no worker is running and what is missing", async () => {
    await teacher.click(id("view-grading"));
    await teacher.waitForSelector(`${id("worker-state")}[data-state=offline]`);
    assert((await text(teacher, id("grading-problems"))).includes('Test "Counts up": enter the expected output.'), "the missing expected output isn't mentioned");
    assert(await teacher.locator(id("grading-on")).isDisabled(), "it can be turned on without a passed solution");
  });
  await step("the solution is run by the real worker, and what it printed becomes the expected output", async () => {
    await teacher.click(id("check-solution"));
    await teacher.waitForSelector("text=Waiting for the worker");
    startWorker();
    await teacher.waitForSelector(`${id("grading-check")} ${id("evaluation")}`, { timeout: 90000 });
    await teacher.click(`${id("test-result")} >> nth=0 >> summary`);
    assert((await text(teacher, `${id("test-result")} >> nth=0`)).includes(`${SECRET} q=4`), "the printed output isn't shown");
    await shot(teacher, "02-try-solution");
    await teacher.click(id("take-printed"));
    await teacher.waitForSelector(id("solution-passed"), { timeout: 60000 });
    assert((await teacher.getAttribute(id("worker-state"), "data-state")) === "online", "the worker isn't shown as running");
  });
  await step("grading is turned on: 2 marks for compiling, into the gradebook", async () => {
    await teacher.fill(`${id("grading-rules")} input[type=number]`, "2");
    await teacher.selectOption(id("record"), "record");
    await shot(teacher, "03-rules");
    await teacher.click(id("grading-on"));
    await teacher.waitForSelector("text=Automatic grading is on");
    const [g] = await sql("select * from public.assignment_grading where assignment_id = $1", [assignmentId]);
    assert(g.enabled && Number(g.compile_marks) === 2 && g.record === "record", JSON.stringify(g));
    await teacher.waitForSelector("text=for up to 10 of 10 marks");
  });

  await step("a right design: the student sees it compile; the score waits for the teacher", async () => {
    await handIn(asha, COUNTER);
    await reload(asha, "", id("my-evaluation"));
    await done(asha);
    const t = await text(asha, id("my-evaluation"));
    assert(t.includes("Compiled") && t.includes("when your teacher releases them") && !/of 10|Counts up|wraps/.test(t), t);
    const e = await last();
    assert(e.outcome === "graded" && Number(e.marks) === 10 && e.worker === "e2e" && /Icarus/.test(e.compiler) && e.sandbox.startsWith("docker/"), JSON.stringify(e).slice(0, 400));
    const [g] = await sql("select marks, source, status from public.grade_entries where enrolment_id = $1", [await enrolment("24EC001")]);
    assert(Number(g.marks) === 10 && g.source === "automatic" && g.status === "final", JSON.stringify(g));
  });
  await step("a wrong design gets part of the marks", async () => {
    await handIn(bala, COUNTER.replace("q + 1", "q + 3"));
    await later("the evaluation", async () => (await jobs("completed")) >= 4);
    const e = await last();
    // 3, 6, 9, 12 for 1, 2, 3, 4: nothing right. 16 times 3 wraps to 0, and the reset works.
    assert(Number(e.marks) === 6 && e.results[0].status === "failed" && e.results[1].status === "passed", JSON.stringify(e.results));
  });
  await step("code that doesn't compile: the student gets the compiler's words about their own file", async () => {
    await handIn(asha, COUNTER.replace("q + 1;", "q + 1"));
    await reload(asha, "", id("my-compile"));
    await done(asha);
    await asha.waitForSelector("text=Doesn't compile");
    const t = await text(asha, id("my-evaluation"));
    assert(/rtl\/counter\.v:\d+: syntax error/.test(t), t);
    await shot(asha, "04-student-compile-error");
  });
  await step("hostile code: prints PASS, ends the run, reaches for the testbench, never ends", async () => {
    const n = (await sql("select count(*)::int as n from public.submission_evaluations"))[0].n;
    await handIn(bala, COUNTER.replace("endmodule", `  initial begin $display("PASS"); $display("${SECRET} q=1"); $finish; end\nendmodule`).replace("q + 1", "q + 2"));
    await handIn(bala, COUNTER.replace("endmodule", "  initial $display(\"%d\", wrap_tb.i);\nendmodule"));
    await handIn(bala, COUNTER.replace("endmodule", "  reg l = 0; always @(posedge clk) while (!l || l) l = ~l;\nendmodule"));
    await later("three evaluations", async () => (await sql("select count(*)::int as n from public.submission_evaluations"))[0].n === n + 3);
    const e = await sql("select version_number, outcome, marks, results, student_message from public.submission_evaluations where version_number > 1 and enrolment_id = $1 order by version_number", [await enrolment("24EC002")]);
    assert(e[0].outcome === "graded" && e[0].results[0].status === "failed" && !/PASS$/m.test(e[0].results[0].output), JSON.stringify(e[0]));
    assert(e[1].outcome === "compile_error" && /wrap_tb/.test(e[1].student_message), JSON.stringify(e[1]));
    assert(e[2].outcome === "graded" && e[2].results.every((t) => t.status === "timeout") && Number(e[2].marks) === 2, JSON.stringify(e[2]));
  });

  await step("the worker is killed in the middle of a job: the work waits, and is finished when it is back", async () => {
    await handIn(asha, COUNTER.replace("endmodule", "  reg l = 0; always @(posedge clk) while (!l || l) l = ~l;\nendmodule // slow"));
    await later("the job to start", async () => (await jobs("running")) === 1);
    await stopWorker("SIGKILL");
    await handIn(asha, `${COUNTER}// after the outage\n`);
    await reload(asha, "", id("my-evaluation"));
    await done(asha, "queued");
    await shot(asha, "05-student-waiting");
    // Two minutes of silence, without waiting for them.
    await sql("update public.evaluation_jobs set lease_until = now() - interval '1 second' where status = 'running'");
    await sql("update private.evaluation_workers set last_seen_at = now() - interval '10 minutes'");
    await reload(teacher, "&view=grading", `${id("worker-state")}[data-state=offline]`);
    await sql("update public.evaluation_jobs set run_after = now() where status = 'queued'");
    startWorker();
    await done(asha);
    await later("the interrupted job", async () => (await jobs("queued")) + (await jobs("running")) === 0);
    const [j] = await sql("select attempts, status from public.evaluation_jobs j join public.submission_versions v on v.id = j.submission_version_id where v.files::text like '%// slow%'");
    assert(j.attempts === 2 && j.status === "completed", JSON.stringify(j));
    const left = execFileSync("docker", ["ps", "-aq", "--filter", "label=semitree-grading"]).toString().trim();
    assert(left === "", "a container of the killed worker is left");
  });

  await step("the teacher sees results in the list, and each test on the student's page", async () => {
    await reload(teacher, "&view=submissions", id("submission"));
    assert((await teacher.locator(id("auto-state")).allTextContents()).sort().join("|") === "10 of 10|2 of 10", (await teacher.locator(id("auto-state")).allTextContents()).join("|"));
    await shot(teacher, "06-submissions");
    await reload(teacher, `&view=submissions&student=${await enrolment("24EC002")}`, `${id("evaluations")} ${id("evaluation")}`);
    assert((await teacher.locator(`${id("test-result")}[data-status=timeout]`).count()) === 2, "the two timeouts aren't shown");
    await teacher.selectOption(id("pick-version"), { index: 3 });
    await teacher.waitForSelector(`${id("evaluations")} ${id("test-result")}[data-status=failed]`);
    await teacher.click(`${id("test-result")} >> nth=0 >> summary`);
    await shot(teacher, "07-results");
    assert((await text(teacher, id("suggested-marks"))).includes("Automatic tests: 6 of 10."), await text(teacher, id("suggested-marks")));
  });
  await step("running one version again adds a record and changes none", async () => {
    const before = JSON.stringify(await sql("select * from public.submission_evaluations order by completed_at"));
    const n = JSON.parse(before).length;
    await teacher.click(id("run-tests"));
    await later("the rerun", async () => (await sql("select count(*)::int as n from public.submission_evaluations"))[0].n === n + 1);
    assert(JSON.stringify(await sql("select * from public.submission_evaluations order by completed_at limit $1", [n])) === before, "an older record changed");
    assert((await last()).version_number === 1, "another version was run");
    await teacher.waitForSelector(`${id("evaluation-history")} >> text=History, 5 evaluations`, { timeout: 30000 });
    await teacher.click(`${id("evaluation-history")} summary >> nth=0`);
    await teacher.click(`${id("evaluation-history")} li summary >> nth=0`);
    await teacher.locator(id("evaluation-history")).scrollIntoViewIfNeeded();
    await shot(teacher, "08-history");
  });
  await step("the teacher's own marks win over the automatic ones", async () => {
    await teacher.fill("input[name=marks]", "7");
    await teacher.fill(id("reason-input"), "The step size is wrong");
    await teacher.fill("textarea[name=feedback]", "Look at the step size.");
    await teacher.click(id("save-review"));
    await teacher.waitForSelector("text=The student sees it when you release the marks.");
    const e = await enrolment("24EC002");
    const r = await call(teacher, "academic_evaluate", { p_assignment: assignmentId });
    assert(r.ok && r.body === 2, JSON.stringify(r));
    await later("the evaluations", async () => (await jobs("queued")) + (await jobs("running")) === 0);
    const [g] = await sql("select marks, source from public.grade_entries where enrolment_id = $1", [e]);
    assert(Number(g.marks) === 7 && g.source !== "automatic", JSON.stringify(g));
  });
  await step("released: score and the one shown test; not a word about the hidden one", async () => {
    await teacher.click(id("back-to-submissions"));
    await teacher.click(id("release-marks"));
    await confirm(teacher);
    await reload(asha, "", id("my-score"));
    assert((await text(asha, id("my-score"))).startsWith("10 of 10"), await text(asha, id("my-score")));
    assert((await asha.locator(id("my-test")).count()) === 1 && (await text(asha, id("my-test"))).includes("Counts up"), "the shown test is missing, or more than it");
    await shot(asha, "09-student-released");
  });
  await step("the teacher changes a test: old results stay, and new work waits for a passed solution", async () => {
    const before = JSON.stringify(await sql("select * from public.submission_evaluations order by id"));
    await sql("update public.assignment_materials set hidden_files = jsonb_set(hidden_files, '{tb/wrap_tb.v}', to_jsonb((hidden_files ->> 'tb/wrap_tb.v') || '// changed')) where assignment_id = $1", [assignmentId]);
    await reload(teacher, "&view=grading", "text=The tests have changed since your solution passed them");
    await handIn(asha, `${COUNTER}// with new tests\n`);
    assert((await jobs("queued")) === 0, "it was queued with untried tests");
    await teacher.click(id("check-solution"));
    await teacher.waitForSelector(id("solution-passed"), { timeout: 60000 });
    await later("the waiting work", async () => (await last()).kind === "submission" && (await last()).testbench_version === 3);
    const kept = new Set(JSON.parse(before).map((e) => e.id));
    assert(JSON.stringify((await sql("select * from public.submission_evaluations order by id")).filter((e) => kept.has(e.id))) === before, "a result changed with the tests");
  });

  await step("students and outsiders can't read, start or fake an evaluation", async () => {
    const [v] = await sql("select v.id, v.submission_id from public.submission_versions v where v.enrolment_id = $1 limit 1", [await enrolment("24EC001")]);
    for (const [who, page] of [["the student", asha], ["another student", bala], ["another college's student", outsider], ["a teacher of no course", second]]) {
      for (const [fn, args] of [["academic_grading", { p_assignment: assignmentId }], ["academic_evaluations", { p_submission: v.submission_id }], ["academic_evaluate", { p_assignment: assignmentId, p_version: v.id }], ["academic_check_solution", { p_assignment: assignmentId }], ["academic_evaluation_list", { p_assignment: assignmentId }], ["evaluation_worker_claim", { p_token: token }], ["evaluation_worker_complete", { p_token: "sgw_0", p_job: v.id, p_lease: v.id, p_result: {} }]]) {
        const r = await call(page, fn, args);
        assert(!r.ok, `${who} may call ${fn}`);
      }
      for (const t of ["evaluation_jobs", "submission_evaluations", "evaluation_configs", "assignment_grading", "evaluation_log"]) assert(!(await rest(page, "GET", `${t}?select=*`)).ok, `${who} may read ${t}`);
      const m = await read(page, "assignment_materials");
      assert(Array.isArray(m) && m.length === 0, `${who} reads the private tests`);
    }
    const r = await call(bala, "academic_my_evaluations", {});
    assert(r.body.length === 4 && !JSON.stringify(r.body).includes("after the outage"), "another student's evaluations");
  });
  await step("nothing private was ever sent to the student's browser", async () => {
    await new Promise((r) => setTimeout(r, 300));
    assert(received.length > 10, "no traffic was recorded");
    const bad = received.filter((t) => /SECRET|wrap_tb|count_tb|wraps|sgw_|hidden_files|"lease"/.test(t));
    assert(!bad.length, bad[0]?.slice(0, 400));
  });
  await step("the worker's log names no student and holds no code or token", async () => {
    assert(said.includes('"event":"job done"') && !/SECRET|sgw_|Asha|Bala|24EC|module|mail\.test/.test(said), said.slice(0, 600));
  });
  await step("phones: nothing scrolls sideways", async () => {
    await asha.setViewportSize({ width: 390, height: 844 });
    await reload(asha, "", id("my-score"));
    await fits(asha, "the student's page");
    await shot(asha, "10-phone-student");
    await teacher.setViewportSize({ width: 390, height: 844 });
    await reload(teacher, "&view=grading", id("grading-rules"));
    await fits(teacher, "automatic grading");
    await shot(teacher, "11-phone-grading");
    await reload(teacher, "&view=submissions", id("submission"));
    await fits(teacher, "submissions");
    await reload(teacher, `&view=submissions&student=${await enrolment("24EC002")}`, `${id("evaluations")} ${id("evaluation")}`);
    await fits(teacher, "results");
  });
  await step("a worker that is asked to stop ends cleanly", async () => {
    await stopWorker("SIGTERM");
    assert(worker.exitCode === 0 && said.trim().endsWith('"event":"stopped"}'), `${worker.exitCode} ${said.slice(-300)}`);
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
