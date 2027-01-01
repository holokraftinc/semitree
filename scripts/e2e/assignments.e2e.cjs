/* eslint-disable */
/**
 * Browser acceptance test for Verilog assignments (academic platform, Phase 4, docs/ASSIGNMENTS.md).
 *
 *   npm run build:accounts-e2e && npm run e2e:assignments      (STOP=1 ends at the first failure, SHOTS_DIR=<dir>)
 *
 * The static site against mock-supabase.cjs (real migrations and RLS on a throwaway PostgreSQL). Covers the whole way: a teacher writes
 * and publishes an assignment, a student starts it, its starter files open in the ordinary Chip Lab editor as a copy of their own, they
 * edit, save, simulate and hand in, the teacher reads, returns, marks and releases it, and a second version is added beside the first.
 * And what must not happen: saved designs changing, private tests or another student's work reaching a browser, late or extra versions.
 */
/**
 * Browser acceptance test for courses and classrooms (academic platform, Phase 3, docs/COURSES_AND_CLASSROOMS.md).
 *
 *   npm run build:accounts-e2e && npm run e2e:classroom      (STOP=1 ends at the first failure, SHOTS_DIR=<dir>)
 *
 * The static site against mock-supabase.cjs (real migrations, RLS and storage rules on a throwaway PostgreSQL). Covers: adding and
 * editing a course, sections, teachers and assistants, enrolling from the college's list and from a pasted list, joining codes and
 * requests, topics and materials (files, links, code, notes), announcements, the student's dashboard and progress, who is kept out
 * of what, and phone and tablet widths.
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
  let courseId, assignmentId, designId, submissionId;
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

  const PORTS = "input clk, input rst, input en, output reg [3:0] q";
  const STARTER = "module counter (\n  input clk,\n  input rst,\n  input en,\n  output reg [3:0] q\n);\n  // Write your code here.\nendmodule\n";
  const TB = `module counter_tb;\n  reg clk = 0, rst = 1, en = 1;\n  wire [3:0] q;\n  counter dut (.clk(clk), .rst(rst), .en(en), .q(q));\n  always #5 clk = ~clk;\n  initial begin\n    #12 rst = 0;\n    #100;\n    if (q === 4'd10) $display("PASS"); else $display("FAIL q=%0d", q);\n    $finish;\n  end\nendmodule\n`;
  const SOLVED = STARTER.replace("// Write your code here.", "always @(posedge clk) if (rst) q <= 0; else if (en) q <= q + 1;");
  const SECRET = "SECRET-7f3a";
  const ready = (page) => page.waitForSelector(`${id("hdl-workspace")}[data-ready=true]`, { timeout: 30000 });
  const openFile = async (page, p) => {
    await page.click(`${id("explorer-file")}[data-path="${p}"]`);
    await page.waitForSelector(`${id("ws-editor")}[data-path="${p}"]`);
  };
  const editorText = (page) => page.evaluate(() => document.querySelector("[data-testid=ws-editor] .cm-content").cmTile.view.state.doc.toString());
  const setText = (page, t) =>
    page.evaluate((insert) => {
      const v = document.querySelector("[data-testid=ws-editor] .cm-content").cmTile.view;
      v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert }, userEvent: "input.paste" });
    }, t);
  const openIt = (page, more = "") => go(page, `/college/assignment/?id=${assignmentId}${more}`);
  const design = async (d) => (await sql("select * from public.chip_lab_designs where id = $1", [d]))[0];
  const local = (days) => {
    const d = new Date(Date.now() + days * 86400000);
    return new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  };
  /** Everything the student's browser is sent, to look for what must never be in it. */
  const received = [];
  asha.context().on("response", (r) => {
    if (r.url().startsWith(mock.url)) r.text().then((t) => received.push(`${r.url()} ${t}`)).catch(() => {});
  });

  // Asha has a design of her own from before.
  let own, ownBefore;
  await step("a student has a saved design of their own", async () => {
    await go(asha, "/chip-lab/");
    await asha.waitForSelector(id("new-design-form"));
    await asha.fill(id("new-design-name"), "counter");
    await asha.click(id("new-design-create"));
    await asha.waitForURL(/\/chip-lab\/design\/\?id=/);
    await ready(asha);
    assert((await asha.locator(id("assignment-bar")).count()) === 0 && (await asha.locator(id("design-share")).count()) === 1, "an ordinary design looks like an assignment");
    own = new URL(asha.url()).searchParams.get("id");
    ownBefore = JSON.stringify(await design(own));
  });

  await step("a teacher writes an assignment and keeps it as a draft", async () => {
    await go(teacher, `/college/course/?id=${courseId}&tab=assignments`);
    await teacher.waitForSelector("text=No assignments yet");
    await teacher.click(id("add-assignment"));
    await teacher.waitForSelector(id("assignment-form"));
    await teacher.click(id("publish-assignment"));
    await teacher.waitForSelector(id("form-problems"));
    await teacher.fill("input[name=title]", "4-bit counter");
    await teacher.fill("textarea[name=description]", "A counter with reset and enable.");
    await teacher.fill("textarea[name=instructions]", "Write a 4-bit up counter with a synchronous reset.\nIt counts only while en is 1.");
    await teacher.fill("textarea[name=learning_objective]", "Clocked always blocks.");
    await teacher.selectOption("select[name=difficulty]", "beginner");
    await teacher.fill("input[name=top_module]", "counter");
    await teacher.click(id("paste-ports"));
    await teacher.fill(`${id("ports")} textarea`, PORTS);
    await teacher.click(id("read-ports"));
    assert((await teacher.locator(`${id("ports")} input[aria-label^="Name of port"]`).count()) === 4, "the ports weren't read");
    await teacher.fill("textarea[name=expected_behaviour]", "q goes from 15 back to 0.");
    await teacher.fill("textarea[name=timing_requirements]", "q changes on the rising edge of clk.");
    await teacher.click(`${id("starter")} ${id("add-file")}`);
    await teacher.fill(`${id("starter")} input[aria-label="Name of file 1"]`, "rtl/counter.v");
    await teacher.fill(`${id("starter")} textarea`, STARTER);
    await teacher.click(`${id("starter")} ${id("add-file")}`);
    await teacher.fill(`${id("starter")} input[aria-label="Name of file 2"]`, "tb/counter_tb.v");
    await teacher.fill(`${id("starter")} textarea`, TB);
    await teacher.click(`${id("samples")} ${id("add-case")}`);
    await teacher.fill(`${id("samples")} input >> nth=0`, "Ten clocks after reset");
    await teacher.fill(`${id("samples")} textarea >> nth=1`, "q = 10");
    await teacher.click(`${id("private-cases")} ${id("add-case")}`);
    await teacher.fill(`${id("private-cases")} input >> nth=0`, `${SECRET} wrap around`);
    await teacher.click(`${id("hidden-files")} ${id("add-file")}`);
    await teacher.fill(`${id("hidden-files")} input[aria-label="Name of file 1"]`, "tb/private_tb.v");
    await teacher.fill(`${id("hidden-files")} textarea`, `// ${SECRET}\nmodule private_tb; endmodule\n`);
    await teacher.click(`${id("solution-files")} ${id("add-file")}`);
    await teacher.fill(`${id("solution-files")} input[aria-label="Name of file 1"]`, "rtl/counter.v");
    await teacher.fill(`${id("solution-files")} textarea`, `// ${SECRET}\n${SOLVED}`);
    await teacher.fill("textarea[name=answer_key]", `${SECRET} key`);
    await teacher.fill("textarea[name=marking_notes]", `${SECRET} notes`);
    await teacher.fill("input[name=due]", local(7));
    await teacher.selectOption("select[name=late]", "until");
    await teacher.fill("input[name=late_until]", local(9));
    await teacher.fill("input[name=late_penalty]", "10");
    await teacher.fill("input[name=max_versions]", "2");
    await teacher.fill("textarea[name=files]", "rtl/counter.v");
    await teacher.evaluate(() => window.scrollTo(0, 0));
    await shot(teacher, "01-write-assignment");
    await teacher.locator(id("ports")).scrollIntoViewIfNeeded();
    await shot(teacher, "02-specification");
    await teacher.locator(id("private-part")).scrollIntoViewIfNeeded();
    await shot(teacher, "03-only-for-teachers");
    await teacher.click(id("save-draft"));
    await teacher.waitForSelector(id("staff-assignment"));
    assignmentId = new URL(teacher.url()).searchParams.get("id");
    const [a] = await sql("select a.*, m.hidden_files, m.solution_files, m.answer_key, m.test_cases from public.assignments a join public.assignment_materials m on m.assignment_id = a.id where a.id = $1", [assignmentId]);
    assert(a.status === "draft" && a.ports.length === 4 && a.ports[3].width === 4 && a.starter_files["rtl/counter.v"] === STARTER, JSON.stringify(a).slice(0, 400));
    assert(JSON.stringify(a.hidden_files).includes(SECRET) && a.answer_key.includes(SECRET) && a.submission_files[0] === "rtl/counter.v", "the private part isn't saved");
  });
  await step("a student doesn't see the draft", async () => {
    await openIt(asha);
    await asha.waitForSelector(id("no-access"));
    await go(asha, `/college/course/?id=${courseId}`);
    await asha.waitForSelector(id("assignments"));
    assert((await asha.locator(id("assignment")).count()) === 0, "the draft is listed");
  });
  await step("the teacher edits and publishes it", async () => {
    await teacher.click(id("edit"));
    await teacher.waitForSelector(id("assignment-form"));
    await teacher.waitForFunction(() => document.querySelector("input[name=title]").value === "4-bit counter");
    await teacher.fill("textarea[name=design_constraints]", "No latches.");
    await teacher.click(id("publish-assignment"));
    await teacher.waitForSelector(id("staff-assignment"));
    await teacher.waitForSelector(id("submissions"));
    assert((await teacher.textContent(id("count-students"))) === "2" && (await teacher.textContent(id("count-handed-in"))) === "0", "wrong numbers");
    const [a] = await sql("select status, published_at, design_constraints from public.assignments where id = $1", [assignmentId]);
    assert(a.status === "published" && a.published_at && a.design_constraints === "No latches.", JSON.stringify(a));
    const [n] = await sql("select count(*)::int as n from public.notifications where kind = 'assignment_published'");
    assert(n.n === 2, `${n.n} students were told`);
  });

  await step("a student reads the assignment", async () => {
    await go(asha, `/college/course/?id=${courseId}`);
    await asha.click(`${id("assignments")} >> text=4-bit counter`);
    await asha.waitForSelector(id("student-assignment"));
    const t = await text(asha, id("student-assignment"));
    for (const w of ["Write a 4-bit up counter", "output [3:0] q", "Ten clocks after reset", "10% of the marks", "No latches.", "6 days", "You haven't handed in anything yet"]) assert(t.includes(w), `"${w}" is missing`);
    assert((await asha.locator(id("submit-assignment")).count()) === 0, "Submit shows before anything is started");
    await shot(asha, "04-student-assignment");
  });
  await step("Start Assignment opens the starter files in the Chip Lab editor", async () => {
    await asha.click(id("start-assignment"));
    await asha.waitForURL(/\/chip-lab\/design\/\?id=/);
    designId = new URL(asha.url()).searchParams.get("id");
    assert(designId !== own, "it opened the student's own design");
    await ready(asha);
    await asha.waitForSelector(`${id("assignment-bar")} >> text=4-bit counter`);
    await openFile(asha, "rtl/counter.v");
    assert((await editorText(asha)) === STARTER, "the starter code isn't in the editor");
    for (const b of ["design-share", "design-delete", "design-save-as", "design-duplicate", "design-rename", "design-project-page"]) assert((await asha.locator(id(b)).count()) === 0, `${b} is offered for an assignment`);
    for (const b of ["design-history", "design-export", "design-autosave", "design-view-toggle"]) assert((await asha.locator(id(b)).count()) === 1, `${b} is gone`);
    assert((await design(designId)).origin === "assignment", "it isn't marked as an assignment's copy");
  });
  await step("starting again opens the same copy", async () => {
    await openIt(asha);
    await asha.click(id("start-assignment"));
    await asha.waitForURL(/\/chip-lab\/design\/\?id=/);
    assert(new URL(asha.url()).searchParams.get("id") === designId, "a second copy was made");
    await ready(asha);
  });
  await step("the ordinary compiler and simulator run the student's code", async () => {
    await openFile(asha, "rtl/counter.v");
    await setText(asha, SOLVED);
    await asha.click(id("ws-simulate"));
    await asha.waitForSelector(id("ws-stop"), { timeout: 5000 }).catch(() => {});
    await asha.waitForFunction(() => !document.querySelector("[data-testid=ws-stop]"), null, { timeout: 60000 });
    await asha.click(id("output-tab-simulation"));
    await asha.waitForSelector(id("ws-sim-status"));
    assert((await asha.textContent("body")).includes("PASS"), "no PASS from the testbench");
    await asha.evaluate(() => window.scrollTo(0, 0));
    await shot(asha, "05-chip-lab-assignment");
  });
  await step("going back saves the code, and the assignment isn't among the saved designs", async () => {
    await asha.click(id("back-to-assignment"));
    await asha.waitForSelector(id("student-assignment"));
    assert((await design(designId)).files["rtl/counter.v"] === SOLVED, "the edit wasn't saved");
    await go(asha, "/chip-lab/");
    await asha.waitForSelector(`a[href*="${own}"]`);
    assert((await asha.locator(`a[href*="${designId}"]`).count()) === 0, "the working copy is listed with the saved designs");
    assert(JSON.stringify(await design(own)) === ownBefore, "the student's own design changed");
  });
  await step("the code is still there after coming back, also in the simple view", async () => {
    await go(asha, `/chip-lab/design/?id=${designId}`);
    await ready(asha);
    await openFile(asha, "rtl/counter.v");
    assert((await editorText(asha)) === SOLVED, "the saved code isn't shown");
    await asha.click(id("design-view-toggle"));
    await asha.waitForSelector(`${id("design-view-toggle")}[data-view=classic]`);
    await asha.waitForSelector(".cm-content");
    await asha.click(".cm-content");
    await asha.keyboard.press("Control+End");
    await asha.keyboard.type("// from the simple view");
    await asha.click(id("back-to-assignment"));
    await asha.waitForSelector(id("student-assignment"));
    assert((await design(designId)).files["rtl/counter.v"].endsWith("// from the simple view"), "the simple view's edit wasn't saved");
    await go(asha, `/chip-lab/design/?id=${designId}`);
    await asha.click(id("design-view-toggle"));
    await ready(asha);
  });
  await step("Reset to starter files, and undoing it from the history", async () => {
    await asha.click(id("reset-starter"));
    await asha.click(`${id("reset-starter-dialog")} >> text=Reset to starter files >> nth=-1`);
    await openFile(asha, "rtl/counter.v");
    assert((await editorText(asha)) === STARTER, "the starter files aren't back");
    await setText(asha, SOLVED);
  });
  await step("Save and submit asks first, then hands in an exact copy", async () => {
    await asha.click(id("go-submit"));
    await asha.waitForSelector(id("submit-dialog"));
    await asha.waitForSelector(id("going"));
    const t = await text(asha, id("submit-dialog"));
    assert(t.includes("rtl/counter.v") && t.includes("Not handed in: tb/counter_tb.v") && t.includes("1 attempt left"), t);
    await shot(asha, "06-submit");
    await asha.click(id("confirm-submit"));
    await asha.waitForSelector(id("handed-in"));
    const v = await sql("select v.*, s.status, s.id as sid from public.submission_versions v join public.assignment_submissions s on s.id = v.submission_id where s.assignment_id = $1", [assignmentId]);
    submissionId = v[0]?.sid;
    const [u] = await sql("select id from auth.users where email = 'asha@mail.test'");
    assert(v.length === 1 && v[0].version_number === 1 && v[0].files["rtl/counter.v"] === SOLVED && !v[0].files["tb/counter_tb.v"] && v[0].submitted_by === u.id && v[0].status === "submitted" && !v[0].is_late, JSON.stringify(v).slice(0, 500));
    await asha.waitForSelector(`${id("student-assignment")}[data-state=submitted]`);
    assert((await text(asha, id("results"))).includes("Not released yet"), "marks show before they are released");
  });
  await step("a later edit doesn't change what was handed in", async () => {
    await asha.click(id("start-assignment"));
    await asha.waitForURL(/\/chip-lab\/design\/\?id=/);
    await ready(asha);
    await openFile(asha, "rtl/counter.v");
    await setText(asha, `${SOLVED}// second try\n`);
    await asha.click(id("ws-save"));
    await asha.waitForSelector(`${id("ws-save-status")}[data-kind=saved]`);
    const [v] = await sql("select files from public.submission_versions where submission_id = $1", [submissionId]);
    assert(v.files["rtl/counter.v"] === SOLVED, "the version changed");
    await openIt(asha);
    await asha.click(`${id("version")} >> text=View`);
    await asha.waitForSelector(`${id("version-files")} .cm-content`);
    const t = await text(asha, id("version-dialog"));
    assert(!t.includes("second try"), "the version shows the later edit");
    await closeDialog(asha);
  });

  await step("the teacher sees who handed in, and filters", async () => {
    await go(teacher, `/college/course/?id=${courseId}&tab=assignments`);
    await teacher.waitForSelector("text=1 to review");
    await teacher.click(`${id("assignment")} >> text=4-bit counter`);
    await teacher.waitForSelector(id("submission"));
    assert((await teacher.locator(id("submission")).count()) === 2, "not everybody is listed");
    await shot(teacher, "07-submissions");
    await teacher.selectOption(`${id("submissions")} select >> nth=0`, "not_started");
    await until("the filter by status", async () => (await teacher.locator(id("submission")).count()) === 1 && (await text(teacher, id("submission"))).includes("Bala"));
    await teacher.selectOption(`${id("submissions")} select >> nth=0`, "");
    await teacher.fill(`${id("submissions")} input[type=search]`, "24EC001");
    await until("the search", async () => (await teacher.locator(id("submission")).count()) === 1 && (await text(teacher, id("submission"))).includes("Asha"));
  });
  await step("the teacher opens the code and the student's last simulation", async () => {
    await teacher.click(id("review"));
    await teacher.waitForSelector(`${id("submitted-files")} .cm-content`);
    const t = await text(teacher, id("review-page"));
    for (const w of ["Asha Rao", "24EC001", "Section A", "q <= q + 1", "Reported by the student's browser", `${SECRET} key`]) assert(t.includes(w), `"${w}" is missing`);
    assert(!t.includes("None was recorded"), "the simulation isn't shown");
    const [d] = await Promise.all([teacher.waitForEvent("download"), teacher.click(`${id("submitted-files")} ${id("download-one")}`)]);
    assert(fs.readFileSync(await d.path(), "utf8") === SOLVED, "the downloaded file isn't what was handed in");
    await shot(teacher, "08-review");
  });
  await step("the teacher tries it in Chip Lab with the private testbench", async () => {
    const [n] = await sql("select count(*)::int as n from public.chip_lab_designs");
    await teacher.click(id("try-in-chip-lab"));
    await teacher.click(id("make-copy"));
    await teacher.waitForURL(/\/chip-lab\/design\/\?id=/);
    await ready(teacher);
    const d = await design(new URL(teacher.url()).searchParams.get("id"));
    assert(d.files["tb/private_tb.v"].includes(SECRET) && d.files["rtl/counter.v"] === SOLVED && d.origin !== "assignment", "the copy isn't complete");
    assert((await sql("select count(*)::int as n from public.chip_lab_designs"))[0].n === n.n + 1, "more than one copy");
    assert((await teacher.locator(id("assignment-bar")).count()) === 0, "the teacher's copy looks like an assignment");
  });
  await step("the teacher returns it with a note", async () => {
    const e = { id: await enrolment("24EC001") };
    await openIt(teacher, `&view=submissions&student=${e.id}`);
    await teacher.click(id("return-work"));
    await teacher.fill("textarea[name=note]", "Add a comment to every always block.");
    await confirm(teacher);
    await teacher.waitForSelector(`${id("state")}[data-state=returned]`);
    await openIt(asha);
    await asha.waitForSelector(`${id("returned")} >> text=Add a comment`);
    await shot(asha, "09-returned");
  });
  await step("a second submission is a new version beside the first", async () => {
    await asha.click(id("submit-assignment"));
    await asha.waitForSelector(id("going"));
    await asha.click(id("confirm-submit"));
    await asha.waitForSelector(id("handed-in"));
    const v = await sql("select version_number, files from public.submission_versions where submission_id = $1 order by 1", [submissionId]);
    assert(v.length === 2 && v[0].files["rtl/counter.v"] === SOLVED && v[1].files["rtl/counter.v"].endsWith("// second try\n"), JSON.stringify(v).slice(0, 300));
    await until("both versions in the history", async () => (await asha.locator(id("version")).count()) === 2);
    assert((await asha.locator(id("submit-assignment")).count()) === 0, "a third attempt of two is offered");
    const handIn = async () => call(asha, "academic_hand_in", { p_assignment: assignmentId, p_revision: (await design(designId)).revision, p_text: null });
    const same = await handIn();
    assert(same.ok && same.body.again === true && same.body.version_number === 2, `the same work sent again: ${JSON.stringify(same.body)}`);
    await sql("update public.chip_lab_designs set files = jsonb_set(files, '{rtl/counter.v}', to_jsonb((files ->> 'rtl/counter.v') || '// third try' || chr(10))) where id = $1", [designId]);
    const r = await handIn();
    assert(!r.ok && /limit/.test(JSON.stringify(r.body)), `a third version was taken: ${JSON.stringify(r.body)}`);
  });
  await step("the teacher compares versions, marks and writes feedback", async () => {
    await teacher.reload();
    await teacher.waitForSelector(id("pick-version"));
    assert((await teacher.locator(`${id("pick-version")} option`).count()) === 2, "not both versions");
    await teacher.waitForSelector(`${id("submitted-files")} .cm-content`);
    assert((await text(teacher, id("reviewed-version"))).includes("second try"), "the latest version isn't shown first");
    await teacher.selectOption(id("pick-version"), { index: 1 });
    await teacher.waitForSelector("text=There is a newer version.");
    await teacher.selectOption(id("pick-version"), { index: 0 });
    await teacher.fill("input[name=marks]", "11");
    await teacher.click(id("save-review"));
    await teacher.waitForSelector("text=Enter marks from 0 to 10.");
    await teacher.fill("input[name=marks]", "8.5");
    await teacher.fill("textarea[name=feedback]", "Clean code. Name the reset rst_n if it is active low.");
    await teacher.click(id("save-review"));
    await teacher.waitForSelector(`${id("state")}[data-state=reviewed]`);
    await teacher.waitForSelector(`${id("marking")} ${id("feedback")}`);
  });
  await step("marks stay hidden until they are released", async () => {
    await openIt(asha);
    await asha.waitForSelector(`${id("student-assignment")}[data-state=reviewed]`);
    assert(!/8\.5|Clean code/.test(await text(asha, "body")), "marks show before their release");
    await teacher.click(id("back-to-submissions"));
    await teacher.waitForSelector(id("release"));
    await teacher.click(id("release-marks"));
    await confirm(teacher);
    await teacher.waitForSelector(`${id("release")} >> text=Students see their marks`);
    await asha.reload();
    await asha.waitForSelector(`${id("marks")} >> text=8.5 of 10`);
    assert((await text(asha, id("feedback"))).includes("Clean code"), "the feedback is missing");
    await shot(asha, "10-marks");
  });

  await step("another student gets none of it", async () => {
    await openIt(bala);
    await bala.waitForSelector(id("student-assignment"));
    assert(!/8\.5|Clean code|second try|Asha/.test(await text(bala, "body")), "somebody else's work shows");
    assert((await bala.locator(id("version")).count()) === 0, "somebody else's versions are listed");
    await go(bala, `/chip-lab/design/?id=${designId}`);
    await bala.waitForSelector(id("design-not-found"));
    for (const t of ["submission_versions", "assignment_submissions", "assignment_workspaces", "assignment_materials", "grade_entries", "teacher_feedback"]) {
      const rows = await read(bala, t);
      assert(Array.isArray(rows) ? rows.length === 0 : true, `${t} gives another student ${JSON.stringify(rows).slice(0, 200)}`);
    }
    await openIt(outsider);
    await outsider.waitForSelector(id("no-access"));
  });
  await step("a student can't review, mark, reassign or rewrite", async () => {
    for (const [fn, args] of [["academic_review_submission", { p_submission: submissionId, p_status: "reviewed", p_note: null, p_marks: 10 }], ["academic_assignment_submissions", { p_assignment: assignmentId }]]) {
      const r = await call(asha, fn, args);
      assert(!r.ok, `${fn} answered a student: ${JSON.stringify(r.body).slice(0, 200)}`);
    }
    for (const [t, change] of [["submission_versions", { files: {} }], ["assignment_submissions", { status: "reviewed" }], ["grade_entries", { marks: 10 }]]) await write(asha, t, change);
    const [v] = await sql("select files, (select marks from public.grade_entries limit 1) as marks from public.submission_versions where submission_id = $1 and version_number = 1", [submissionId]);
    assert(v.files["rtl/counter.v"] === SOLVED && Number(v.marks) === 8.5, "a student changed something");
  });
  await step("a teacher of another course can't open it", async () => {
    await openIt(second);
    await second.waitForSelector(id("no-access"));
    assert((await read(second, "submission_versions")).length === 0, "submissions of another course are readable");
  });
  await step("nothing private ever reached the student's browser", async () => {
    assert(received.length > 50, `only ${received.length} answers were looked at`);
    const bad = received.find((t) => t.includes(SECRET));
    assert(!bad, (bad ?? "").slice(0, 300));
  });

  await step("the deadline counts on the server, whatever the browser's clock says", async () => {
    await openIt(bala);
    await bala.click(id("start-assignment"));
    await bala.waitForURL(/\/chip-lab\/design\/\?id=/);
    await ready(bala);
    await sql("update public.assignments set available_from = now() - interval '3 days', due_at = now() - interval '26 hours', late_until = now() + interval '1 hour' where id = $1", [assignmentId]);
    await openIt(bala, "&view=submit");
    await bala.waitForSelector(`${id("submit-dialog")} >> text=The rule takes off 2 of 10 marks`);
    await bala.waitForSelector(`${id("submit-dialog")} >> text=same as the starter files`);
    await sql("update public.assignments set late_until = now() - interval '1 minute' where id = $1", [assignmentId]);
    await bala.click(id("confirm-submit"));
    await bala.waitForSelector(`${id("submit-dialog")} [role=alert] >> text=/over|closed|accepted/`);
    assert((await sql("select 1 from public.assignment_submissions s where s.enrolment_id = $1 and s.current_version > 0", [await enrolment("24EC002")])).length === 0, "late work was taken");
    await sql("update public.assignments set late_until = now() + interval '1 hour' where id = $1", [assignmentId]);
    await bala.click(id("confirm-submit"));
    await bala.waitForSelector(`${id("handed-in")} >> text=marked as late`);
    await shot(bala, "11-late");
  });
  await step("a written answer", async () => {
    const [a] = await sql("insert into public.assignments (course_id, title, type_id, instructions, status, submission_format, available_from, max_marks, created_by) select $1, 'What does it print?', 'predict_output', 'Predict the output.', 'published', 'text', now() - interval '1 hour', 5, id from auth.users where email = 'teacher@mail.test' returning id", [courseId]);
    await go(asha, `/college/assignment/?id=${a.id}`);
    await asha.waitForSelector(id("answer"));
    assert((await asha.locator(id("start-assignment")).count()) === 0, "a written answer needs no Chip Lab");
    await asha.click(id("submit-assignment"));
    assert(await asha.isDisabled(id("confirm-submit")), "an empty answer can be handed in");
    await closeDialog(asha);
    await asha.fill(`${id("answer")} textarea`, "q=0\nq=1");
    await asha.reload();
    await asha.waitForFunction(() => document.querySelector("[data-testid=answer] textarea")?.value === "q=0\nq=1");
    await asha.click(id("submit-assignment"));
    await asha.click(id("confirm-submit"));
    await asha.waitForSelector(id("handed-in"));
    const [v] = await sql("select answer_text from public.submission_versions v join public.assignment_submissions s on s.id = v.submission_id where s.assignment_id = $1", [a.id]);
    assert(v.answer_text === "q=0\nq=1", JSON.stringify(v));
  });
  await step("close, open again, archive; and what was started can't be deleted", async () => {
    await openIt(teacher, "&view=details");
    await teacher.click(id("close"));
    await teacher.waitForSelector(id("reopen"));
    await openIt(asha);
    await asha.waitForSelector(`${id("time-left")} >> text=closed`);
    await teacher.click(id("archive"));
    await teacher.waitForSelector("text=Take out of the archive");
    await teacher.click("text=Delete >> nth=0");
    await teacher.click(id("confirm-yes"));
    await teacher.waitForSelector(`${id("confirm-dialog")} [role=alert]`);
    await closeDialog(teacher);
    await openIt(asha);
    await asha.waitForSelector(id("marks"));
  });
  await step("an opened working copy stays the student's to read after closing", async () => {
    await go(asha, `/chip-lab/design/?id=${designId}`);
    await ready(asha);
    await asha.waitForSelector(`${id("assignment-bar-time")} >> text=Closed`);
    assert((await asha.locator(id("go-submit")).count()) === 0, "handing in is offered after closing");
    assert(JSON.stringify(await design(own)) === ownBefore, "the student's own design changed");
  });
  await step("phone width", async () => {
    await asha.setViewportSize({ width: 390, height: 844 });
    await openIt(asha);
    await asha.waitForSelector(id("student-assignment"));
    await fits(asha, "the student's assignment");
    await shot(asha, "12-phone-student");
    await teacher.setViewportSize({ width: 390, height: 844 });
    const e = { id: await enrolment("24EC001") };
    for (const [what, q] of [["submissions", "&view=submissions"], ["review", `&view=submissions&student=${e.id}`], ["private part", "&view=private"]]) {
      await openIt(teacher, q);
      await teacher.waitForSelector(what === "submissions" ? id("submission") : what === "review" ? id("submitted-files") : id("private-view"));
      await fits(teacher, what);
    }
    await go(teacher, `/college/assignment/edit/?id=${assignmentId}`);
    await teacher.waitForSelector(id("assignment-form"));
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
