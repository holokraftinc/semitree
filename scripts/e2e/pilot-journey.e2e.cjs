/* eslint-disable */
/**
 * One pilot college from its registration to the marks of its students, in one go (docs/PRODUCTION_READINESS.md).
 *
 *   npm run build:accounts-e2e && npm run e2e:pilot      (STOP=1 ends at the first failure, SHOTS_DIR=<dir>)
 *
 * The suites of the phases each start with data that was written directly. Here nothing is: every college, person, course, question, test and
 * mark comes from a page, against mock-supabase.cjs (real migrations, RLS and functions on a throwaway PostgreSQL) with the real mail
 * handler. The evaluation worker is played by this script; the real one is tested in evaluation.e2e.cjs. Then things go wrong: a slow
 * and a lost connection, an ended session, double clicks, a server that fails, refused uploads, no mail service, a file with 1,000 students.
 */
const http = require("node:http");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { chromium } = require("playwright");
const { answerLocation } = require("./answer-location.cjs");
const { startMockSupabase, registerFunction } = require("./mock-supabase.cjs");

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

(async () => {
  if (!fs.existsSync(path.join(OUT, "college/manage/index.html"))) {
    console.error("out/college/ is missing: run npm run build:accounts-e2e first.");
    process.exit(2);
  }
  const mock = await startMockSupabase(MOCK_PORT);
  const server = await serve();
  const BASE = `http://127.0.0.1:${server.address().port}`;

  // Resend's batch endpoint: keeps what it is given. failMail makes it refuse, as it does over the daily limit.
  const mails = [];
  let failMail = false;
  const RESEND_KEY = "re_e2e_secret_key";
  const resend = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    if (failMail) return res.writeHead(429, { "content-type": "application/json" }).end("{}");
    if (req.headers.authorization !== `Bearer ${RESEND_KEY}`) return res.writeHead(401).end("{}");
    const list = JSON.parse(Buffer.concat(chunks));
    mails.push(...list.map((m) => ({ ...m, to: [m.to].flat()[0] })));
    res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ data: list.map((_, i) => ({ id: String(i) })) }));
  });
  await new Promise((r) => resend.listen(0, "127.0.0.1", r));
  const bundle = path.join(os.tmpdir(), `academic-mail-${process.pid}.cjs`);
  require("esbuild").buildSync({ entryPoints: [path.resolve(__dirname, "../../supabase/functions/_shared/academic/mail.ts")], bundle: true, platform: "node", format: "cjs", outfile: bundle, logLevel: "silent" });
  const { handleMail, mailConfigFrom } = require(bundle);
  const env = { RESEND_API_KEY: RESEND_KEY, ACADEMIC_MAIL_FROM: "Semitree <colleges@mail.test>", SITE_URL: BASE, ALLOWED_ORIGINS: BASE, RESEND_API_URL: `http://127.0.0.1:${resend.address().port}/emails/batch` };
  let mailOn = true;
  registerFunction("academic-mail", (req, h) => handleMail(req, { config: mailConfigFrom((k) => (mailOn || k !== "RESEND_API_KEY" ? env[k] : undefined)), fetch: (u, i) => fetch(u, i), userIdFor: h.userIdFor, rpc: h.rpc }));
  const mailTo = async (to, re) => {
    for (let i = 0; i < 40; i++) {
      const m = [...mails].reverse().find((x) => x.to === to && (!re || re.test(x.subject + x.text)));
      if (m) return m;
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error(`no email to ${to}${re ? ` matching ${re}` : ""}; sent: ${mails.map((m) => `${m.to}: ${m.subject}`).join(" | ")}`);
  };
  const linkIn = (m) => m.text.match(/https?:\/\/\S+#t=[0-9a-f]{64}/)[0];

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
  const state = (page, s) => page.waitForSelector(`${id("invitation")}[data-state=${s}]`);
  const tab = async (page, t) => {
    await page.click(id(`tab-${t}`));
    await page.waitForSelector(`${id(`tab-${t}`)}[aria-current=page]`);
  };
  const confirm = async (page) => {
    await page.click(id("confirm-yes"));
    await page.waitForSelector(id("confirm-dialog"), { state: "hidden" });
  };
  const closeDialog = (page) => page.keyboard.press("Escape");
  /** Calls a database function with the session of the page, as somebody with the browser's developer tools could. */
  const call = async (page, fn, args) => {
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
    const r = await fetch(`${mock.url}/rest/v1/rpc/${fn}`, { method: "POST", headers: { "content-type": "application/json", apikey: ANON_KEY, authorization: `Bearer ${token}` }, body: JSON.stringify(args) });
    return { ok: r.ok, body: await r.json().catch(() => null) };
  };

  const NAME = "Malabar Institute of Technology";
  const SECRET = "SECRET-91c4";
  const STARTER = "module counter (input clk, input rst, output reg [3:0] q);\n  // Write your code here.\nendmodule\n";
  const TB = `module counter_tb;\n  reg clk = 0, rst = 1;\n  wire [3:0] q;\n  counter dut (.clk(clk), .rst(rst), .q(q));\n  always #5 clk = ~clk;\n  initial begin\n    #12 rst = 0;\n    #100;\n    if (q === 4'd10) $display("PASS"); else $display("FAIL q=%0d", q);\n    $finish;\n  end\nendmodule\n`;
  const SOLVED = STARTER.replace("// Write your code here.", "always @(posedge clk) if (rst) q <= 0; else q <= q + 1;");
  const until = async (what, fn) => {
    for (let i = 0; i < 200; i++) {
      if (await fn()) return;
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error(`${what} didn't happen`);
  };
  const ok = async (page, fn, args) => {
    const r = await call(page, fn, args);
    assert(r.ok, `${fn}: ${JSON.stringify(r.body)}`);
    return r.body;
  };
  const refused = async (page, fn, args, what) => {
    const r = await call(page, fn, args);
    assert(!/42883|PGRST202|PGRST203/.test(r.body?.code ?? ""), `${fn}: ${JSON.stringify(r.body)}`);
    assert(!r.ok, `${what} was allowed`);
  };
  const local = (minutes) => {
    const d = new Date(Date.now() + minutes * 60000);
    return new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  };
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
  const saved = async (page, dialog, button) => {
    await page.click(id(button));
    await page.waitForSelector(id(dialog), { state: "hidden" });
  };
  const upload = (page, csv, name = "class.csv") => page.setInputFiles(id("csv-input"), { name, mimeType: "text/csv", buffer: Buffer.from(csv) });
  const received = [];
  const listen = (page) =>
    page.context().on("response", (r) => {
      if (r.url().startsWith(mock.url)) r.text().then((t) => received.push(`${r.url()} ${t}`)).catch(() => {});
    });

  let collegeId, courseId, assignmentId, quizId, examId, taskId, designId, head, semitree, teacher, asha, bala;
  const course = (page, t) => go(page, `/college/course/?id=${courseId}${t ? `&tab=${t}` : ""}`);

  // ================================================================ the college
  await step("a college registers, Semitree approves it, and its administrator opens the dashboard", async () => {
    head = await user("head@mail.test", "Meera", "Nair");
    await go(head, "/college/register/");
    await head.waitForSelector(id("register-form"));
    for (const [k, x] of Object.entries({ name: NAME, official_email: "office@mit-example.test", website: "www.mit-example.test", state: "Kerala", city: "Kozhikode", address: "12 Beach Road, 673001" })) await head.fill(`input[name=${k}]`, x);
    await head.click(id("register-submit"));
    await head.waitForSelector(`${id("application")}[data-status=pending]`);
    collegeId = new URL(head.url()).searchParams.get("id");
    await go(head, `/college/manage/?id=${collegeId}`);
    await head.waitForSelector(id("no-access"));
    semitree = await user("semitree@mail.test", "Site", "Admin");
    await sql("insert into private.platform_admins (user_id) select id from auth.users where email = 'semitree@mail.test'");
    await go(semitree, "/college/review/");
    await semitree.waitForSelector(id("review-item"));
    await semitree.click(id("approve"));
    await semitree.check("input[name=admin][value=applicant]");
    await semitree.fill("input[name=domain]", "mit-example.test");
    await semitree.click(id("confirm-yes"));
    await mailTo("head@mail.test", /approved/i);
    await go(head, `/college/manage/?id=${collegeId}`);
    await head.waitForSelector(id("overview"));
    await shot(head, "01-overview");
  });
  await step("departments, an academic term, a teacher and students", async () => {
    for (const [name, code] of [["Electronics", "ECE"], ["Computer Science", "CSE"]]) {
      await tab(head, "departments");
      await head.click(id("add-department"));
      await head.fill("input[name=name]", name);
      await head.fill("input[name=code]", code);
      await head.click(`${id("department-dialog")} button[type=submit]`);
      await head.waitForSelector(id("department-dialog"), { state: "hidden" });
    }
    await tab(head, "terms");
    await head.click(id("add-term"));
    for (const [k, x] of Object.entries({ name: "Even semester", starts_on: "2027-01-04", ends_on: "2027-05-20" })) await head.fill(`input[name=${k}]`, x);
    await head.click(`${id("term-dialog")} button[type=submit]`);
    await head.waitForSelector(`${id("terms")} >> text=Even semester`);
    await tab(head, "staff");
    await head.click(id("invite-person"));
    await head.fill("input[name=email]", "teacher@mail.test");
    await head.selectOption("select[name=department]", { label: "Electronics (ECE)" });
    await head.click(id("send-invitation"));
    await head.waitForSelector(`${id("link-result")}[data-mail=sent]`);
    await closeDialog(head);
    await tab(head, "students");
    await head.click(id("import-students"));
    await upload(head, "email,name,roll_number,department,academic_year\nasha@mail.test,Asha Rao,24EC001,ECE,2026-27\nbala@mail.test,Bala Iyer,24EC002,ECE,2026-27\nchitra@mail.test,Chitra Nair,24EC003,ECE,2026-27");
    await head.waitForSelector(`${id("import-report")}[data-committed=false]`);
    await head.click(id("confirm-import"));
    await head.waitForSelector(`${id("import-mail")}[data-state=sent]`);
    await head.click(id("import-done"));
  });
  await step("the teacher and the students accept with the accounts they have", async () => {
    teacher = await user("teacher@mail.test", "Ravi", "Menon");
    asha = await user("asha@mail.test", "Asha", "Rao");
    bala = await user("bala@mail.test", "Bala", "Iyer");
    for (const [p, email] of [[teacher, "teacher@mail.test"], [asha, "asha@mail.test"], [bala, "bala@mail.test"]]) {
      await go(p, linkIn(await mailTo(email)));
      await p.click(id("invitation-accept"));
      await state(p, "joined");
    }
    [asha, bala].forEach(listen);
    const m = await sql("select role::text, status::text, roll_number from public.institution_memberships where institution_id = $1 order by role, roll_number", [collegeId]);
    assert(m.length === 4 && m.every((x) => x.status === "active") && m.filter((x) => x.role === "student").map((x) => x.roll_number).join() === "24EC001,24EC002", JSON.stringify(m));
  });

  // ================================================================ the course
  await step("a course with a section, students from the list and by a joining code, and materials", async () => {
    await go(teacher, "/college/");
    await teacher.click(id("open-courses"));
    await teacher.click(id("new-course"));
    await teacher.waitForSelector(id("course-form"));
    await teacher.fill("input[name=title]", "Digital Design");
    await teacher.fill("input[name=code]", "EC301");
    await teacher.selectOption("select[name=term]", { label: "Even semester" });
    await teacher.click(id("save-course"));
    await teacher.waitForSelector(id("course-overview"));
    courseId = new URL(teacher.url()).searchParams.get("id");
    await tab(teacher, "sections");
    await teacher.click(id("add-section"));
    await teacher.fill("input[name=name]", "A");
    await saved(teacher, "section-dialog", "save-section");
    await teacher.waitForSelector(`${id("section-card")} >> text=Section A`);
    await tab(teacher, "students");
    await teacher.click(id("enrol"));
    await teacher.selectOption(`${id("enrol-dialog")} select[name=section]`, { label: "Section A" }).catch(() => {});
    await teacher.locator(id("directory")).getByText("Asha Rao").click();
    await saved(teacher, "enrol-dialog", "add-chosen");
    await teacher.waitForSelector(`${id("student-row")} >> text=Asha Rao`);
    await tab(teacher, "materials");
    await teacher.click(id("add-topic"));
    await teacher.fill("input[name=title]", "Counters");
    await saved(teacher, "topic-dialog", "save-topic");
    await teacher.click(id("add-material"));
    await teacher.click(id("kind-file"));
    await teacher.setInputFiles("input[name=file]", { name: "counters.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF") });
    await teacher.fill("input[name=title]", "Lecture 1, counters");
    await teacher.selectOption("select[name=topic]", { label: "Counters" });
    await saved(teacher, "material-dialog", "save-material");
    await teacher.waitForSelector(`${id("material")} >> text=Lecture 1, counters`);
    await course(teacher);
    await teacher.click(id("publish-course"));
    await teacher.waitForSelector(id("publish-course"), { state: "detached" });
    const joining = await ok(teacher, "academic_create_join_code", { p_course: courseId, p_section: (await sql("select id from public.course_sections"))[0].id });
    const code = typeof joining === "string" ? joining : joining.code;
    await go(bala, "/college/courses/");
    await bala.click(id("join-course"));
    await bala.fill("input[name=code]", code);
    await bala.click(id("join"));
    await until("joining", async () => (await sql("select 1 from public.course_enrolments where status = 'active'")).length === 2);
    await refused(asha, "academic_create_join_code", { p_course: courseId, p_section: null }, "a student making a joining code");
  });
  await step("a student reads the material", async () => {
    await course(asha);
    const m = asha.locator(id("material"), { hasText: "Lecture 1" });
    await m.waitFor();
    await m.locator(id("mark-done")).check();
    await until("the progress", async () => (await sql("select 1 from public.course_resource_progress")).length === 1);
    await shot(asha, "02-student-course");
  });

  // ================================================================ an assignment with private tests
  const token = (await sql("select private.evaluation_add_worker('e2e') as t"))[0].t;
  const worker = async (fn, args) => {
    const r = await fetch(`${mock.url}/rest/v1/rpc/evaluation_worker_${fn}`, { method: "POST", headers: { "content-type": "application/json", apikey: ANON_KEY, authorization: `Bearer ${ANON_KEY}` }, body: JSON.stringify({ p_token: token, ...args }) });
    assert(r.ok, `worker ${fn}: ${await r.clone().text()}`);
    return r.json().catch(() => null);
  };
  const jobs = async () => (await sql("select count(*)::int n from public.evaluation_jobs where status = 'queued'"))[0].n;
  const work = async (answer) => {
    await until("the job", async () => (await jobs()) > 0);
    await sql("update public.evaluation_jobs set run_after = now() - interval '1 minute' where status = 'queued'");
    const j = await worker("claim", { p_info: { engine: "e2e" } });
    await worker("complete", { p_job: j.job, p_lease: j.lease, p_result: { compiler: "Icarus Verilog test", sandbox: "docker/runc", ms: 900, compile: { ok: true, output: "", student_output: "" }, tests: j.tests.map((t, i) => ({ n: i + 1, status: "ran", output: answer, detail: "", ms: 5 })) } });
    return j;
  };
  /** The form for an assignment or a coding task: a counter with a private testbench and a solution. */
  const counterForm = async (marks) => {
    await teacher.waitForSelector(id("assignment-form"));
    await teacher.fill("input[name=title]", "4-bit counter");
    await teacher.fill("input[name=max_marks]", String(marks));
    await teacher.fill("textarea[name=instructions]", "Write a 4-bit up counter with a synchronous reset.");
    await teacher.fill("input[name=top_module]", "counter");
    await teacher.click(`${id("starter")} ${id("add-file")}`);
    await teacher.fill(`${id("starter")} input[aria-label="Name of file 1"]`, "rtl/counter.v");
    await teacher.fill(`${id("starter")} textarea`, STARTER);
    await teacher.click(`${id("starter")} ${id("add-file")}`);
    await teacher.fill(`${id("starter")} input[aria-label="Name of file 2"]`, "tb/counter_tb.v");
    await teacher.fill(`${id("starter")} textarea`, TB);
    await teacher.click(`${id("hidden-files")} ${id("add-file")}`);
    await teacher.fill(`${id("hidden-files")} input[aria-label="Name of file 1"]`, "tb/private_tb.v");
    await teacher.fill(`${id("hidden-files")} textarea`, `// ${SECRET}\nmodule private_tb; endmodule\n`);
    await teacher.click(`${id("solution-files")} ${id("add-file")}`);
    await teacher.fill(`${id("solution-files")} input[aria-label="Name of file 1"]`, "rtl/counter.v");
    await teacher.fill(`${id("solution-files")} textarea`, `// ${SECRET}\n${SOLVED}`);
    const c = id("private-cases");
    await teacher.click(`${c} ${id("add-case")}`);
    await teacher.fill(`${c} input >> nth=0`, "Counts up");
    await teacher.fill(`${c} input[type=number] >> nth=0`, String(marks));
    await teacher.selectOption("select[aria-label='Testbench of case 1']", "tb/private_tb.v");
    await teacher.fill(`${c} textarea >> nth=1`, `${SECRET} q=4`);
    await teacher.check("text=Students see this test's name and result");
  };
  const switchOn = async () => {
    await teacher.waitForSelector(id("grading-view"));
    await teacher.click(id("check-solution"));
    await work(`${SECRET} q=4`);
    await teacher.waitForSelector(id("solution-passed"), { timeout: 20000 });
    if (await teacher.isVisible(id("record"))) await teacher.selectOption(id("record"), "record");
    await teacher.click(id("grading-on"));
    await teacher.waitForSelector("text=Automatic grading is on");
  };
  await step("the teacher writes an assignment, its private tests pass on the solution, and it is published", async () => {
    await course(teacher, "assignments");
    await teacher.click(id("add-assignment"));
    await counterForm(10);
    await teacher.fill("input[name=due]", local(7 * 1440));
    await teacher.fill("textarea[name=files]", "rtl/counter.v");
    await teacher.click(id("save-draft"));
    await teacher.waitForSelector(id("staff-assignment"));
    assignmentId = new URL(teacher.url()).searchParams.get("id");
    await teacher.click(id("view-grading"));
    await switchOn();
    await teacher.click(id("edit"));
    await teacher.waitForSelector(id("assignment-form"));
    await teacher.waitForFunction(() => document.querySelector("input[name=title]").value === "4-bit counter");
    await teacher.click(id("publish-assignment"));
    await teacher.waitForSelector(id("staff-assignment"));
    assert((await sql("select status from public.assignments where id = $1", [assignmentId]))[0].status === "published", "not published");
  });
  await step("the student solves it in Chip Lab: compiles, simulates, hands in", async () => {
    await go(asha, `/college/assignment/?id=${assignmentId}`);
    await asha.click(id("start-assignment"));
    await asha.waitForURL(/\/chip-lab\/design\/\?id=/);
    designId = new URL(asha.url()).searchParams.get("id");
    await ready(asha);
    await openFile(asha, "rtl/counter.v");
    await setText(asha, SOLVED);
    await asha.click(id("ws-simulate"));
    await asha.waitForSelector(id("ws-stop"), { timeout: 5000 }).catch(() => {});
    await asha.waitForFunction(() => !document.querySelector("[data-testid=ws-stop]"), null, { timeout: 60000 });
    await asha.click(id("output-tab-simulation"));
    await asha.waitForSelector(id("ws-sim-status"));
    assert((await asha.textContent("body")).includes("PASS"), "no PASS from the testbench");
    await shot(asha, "03-chip-lab");
    await asha.click(id("go-submit"));
    await asha.waitForSelector(id("going"));
    await asha.click(id("confirm-submit"));
    await asha.waitForSelector(id("handed-in"));
    const [v] = await sql("select files from public.submission_versions");
    assert(v.files["rtl/counter.v"] === SOLVED, "something else was handed in");
  });
  await step("the evaluation marks it; the student sees what is allowed, and the score after the release", async () => {
    await go(asha, `/college/assignment/?id=${assignmentId}`);
    await asha.waitForSelector(`${id("my-evaluation")} [data-state=queued]`);
    await work(`${SECRET} q=4`);
    await asha.reload();
    await asha.waitForSelector(`${id("my-evaluation")} [data-state=done]`);
    assert(!/10 of 10|Counts up/.test(await text(asha, "main")), "the score shows before its release");
    await go(teacher, `/college/assignment/?id=${assignmentId}`);
    await teacher.waitForSelector(id("submissions"));
    await teacher.click(`${id("submission")}:has-text("Asha Rao") ${id("review")}`);
    await teacher.waitForSelector(id("marking"));
    await teacher.fill("textarea[name=feedback]", "Clean counter.");
    await teacher.click(id("save-review"));
    await teacher.waitForSelector(`${id("marking")} ${id("feedback")}`);
    await shot(teacher, "04-review");
    await teacher.click(id("back-to-submissions"));
    await teacher.click(id("release-marks"));
    await confirm(teacher);
    await teacher.waitForSelector(`${id("release")} >> text=Students see their marks`);
    await asha.reload();
    await asha.waitForSelector(`${id("marks")} >> text=10 of 10`);
    assert((await text(asha, "main")).includes("Clean counter."), "no feedback");
  });

  // ================================================================ a quiz and an examination
  await step("questions, and a quiz that the student takes", async () => {
    await course(teacher, "questions");
    await teacher.click(id("new-bank"));
    await teacher.fill("input[name=bank-name]", "Digital basics");
    await teacher.click(id("save-bank"));
    for (const [prompt, right] of [["Which gate gives 1 only when both inputs are 1?", 0], ["Which gate gives 1 when any input is 1?", 1]]) {
      if (right === 0) await teacher.click(id("new-question"));
      await teacher.waitForSelector(`${id("question-form")} >> text=Write a question`);
      await teacher.selectOption("select[name=kind]", "mcq");
      await teacher.fill("textarea[name=prompt]", prompt);
      for (const [i, o] of ["AND", "OR", "XOR", "NOR"].entries()) await teacher.fill(`[aria-label="Choice ${i + 1}"]`, o);
      await teacher.locator(id("right")).nth(right).check();
      await teacher.fill("textarea[name=explanation]", `${SECRET} why`);
      await teacher.click(id(right === 0 ? "save-and-next" : "save-question"));
      if (right === 0) await teacher.waitForFunction(() => document.querySelector("textarea[name=prompt]")?.value === "");
      else await teacher.waitForSelector(id("question-form"), { state: "detached" });
    }
    await course(teacher, "quizzes");
    await teacher.click(id("add-quiz"));
    await teacher.waitForSelector(id("quiz-form"));
    await teacher.fill("input[name=title]", "Week 1 quiz");
    await teacher.click(id("choose-questions"));
    await teacher.locator(`${id("bank-question")}:has-text("both inputs") label`).click();
    await teacher.click(id("picked"));
    await teacher.fill("input[name=duration]", "20");
    await teacher.fill("input[name=closes_at]", local(600));
    await teacher.click(id("publish-quiz"));
    await teacher.waitForSelector(id("staff-quiz"));
    quizId = new URL(teacher.url()).searchParams.get("id");
    await course(asha);
    await asha.click(`${id("quizzes")} a`);
    await asha.click(id("start-quiz"));
    await asha.waitForSelector(id("quiz-player"));
    await asha.locator(id("option")).filter({ hasText: /^\s*AND$/ }).click();
    await asha.waitForSelector(`${id("save-state")}[data-state=saved]`);
    await asha.click(id("hand-in"));
    await confirm(asha);
    await asha.waitForSelector(id("not-released"));
  });
  await step("an examination with a question and a coding task", async () => {
    await course(teacher, "exams");
    await teacher.click(id("add-exam"));
    await teacher.waitForSelector(id("exam-form"));
    await teacher.fill("input[name=title]", "Mid-term examination");
    await teacher.selectOption("select[name=type]", "combined");
    await teacher.fill("input[name=opens_at]", local(60));
    await teacher.fill("input[name=closes_at]", local(300));
    await teacher.fill("input[name=duration]", "90");
    const part = (n) => teacher.locator(id("exam-part")).nth(n);
    await part(0).getByLabel("Title of the section").fill("Basics");
    await part(0).locator(id("choose-questions")).click();
    await teacher.locator(`${id("pick-dialog")} ${id("bank-question")}:has-text("any input") label`).click();
    await teacher.click(id("picked"));
    await teacher.click(id("add-section"));
    await part(1).getByLabel("Title of the section").fill("RTL coding");
    await part(1).locator(id("add-task")).click();
    await counterForm(6);
    await teacher.click(id("save-assignment"));
    await teacher.waitForSelector(`${id("exam-form")} ${id("coding-task")}`);
    examId = (await sql("select id from public.assessments where kind = 'exam'"))[0].id;
    taskId = (await sql("select id from public.assignments where exam_id = $1", [examId]))[0].id;
    await teacher.click(id("task-tests"));
    await switchOn();
    await go(teacher, `/college/exam/edit/?id=${examId}`);
    await teacher.waitForSelector(`${id("coding-task")} >> text=Marked by tests`);
    await teacher.click(id("publish-exam"));
    await teacher.waitForSelector(id("staff-exam"));
    await refused(asha, "academic_start_attempt", { p_assessment: examId }, "starting before the examination opens");
    // The examination starts now.
    await sql(`begin; set local session_replication_role = replica; update public.assessments set status = 'published', opens_at = now() - interval '1 minute' where id = '${examId}'; commit`);
  });
  await step("the student sits it: a question, code in Chip Lab, submitted for good", async () => {
    await go(asha, `/college/exam/?id=${examId}`);
    await asha.click(id("start-quiz"));
    await asha.waitForSelector(id("exam-player"));
    await asha.locator(id("option")).filter({ hasText: /^\s*OR$/ }).click();
    await asha.waitForSelector(`${id("save-state")}[data-state=saved]`);
    await asha.locator(id("exam-section")).nth(1).click();
    await asha.click(id("open-code"));
    await asha.waitForURL(/\/chip-lab\/design\/\?id=/);
    await ready(asha);
    await openFile(asha, "rtl/counter.v");
    await setText(asha, SOLVED);
    await asha.click(id("back-to-exam"));
    await asha.waitForSelector(`${id("code-task")}[data-state=saved]`);
    await asha.click(id("submit-exam"));
    await confirm(asha);
    await asha.waitForSelector(id("not-released"));
    await work(`${SECRET} q=4`);
    const [a] = await sql("select id, status from public.assessment_attempts where assessment_id = $1", [examId]);
    assert(a.status === "submitted", a.status);
    const r = await call(asha, "academic_save_answers", { p_attempt: a.id, p_answers: {} });
    assert(!r.ok || (await sql("select status from public.assessment_attempts where id = $1", [a.id]))[0].status === "submitted", "changed after submitting");
  });

  // ================================================================ marks
  await step("the gradebook has every mark; results are approved and released", async () => {
    await sql(`begin; set local session_replication_role = replica; update public.assessments set closes_at = now() - interval '1 minute'; update public.assignments set due_at = now() - interval '1 minute' where exam_id is null; commit`);
    for (const [q, p] of [[quizId, "quiz"], [examId, "exam"]]) {
      await go(teacher, `/college/${p}/?id=${q}${p === "quiz" ? "&view=results" : ""}`);
      await teacher.click(id("release-results"));
      await confirm(teacher);
      await teacher.waitForSelector(`${id("release")} >> text=Results are released`);
    }
    await course(teacher, "gradebook");
    await teacher.waitForSelector(id("gradebook-row"));
    const row = await text(teacher, `${id("gradebook-row")}:has-text("Asha Rao")`);
    assert(/18\/18/.test(row) && /100%/.test(row), row);
    await shot(teacher, "05-gradebook");
    await teacher.click(id("gradebook-results"));
    await teacher.waitForSelector(id("result-row"));
    await teacher.click(id("approve-all"));
    await confirm(teacher);
    await teacher.waitForSelector(id("release-all"));
    await teacher.click(id("release-all"));
    await confirm(teacher);
    await until("the release", async () => (await sql("select count(*)::int n from public.course_results where released_at is not null"))[0].n === 2);
  });
  await step("the student sees the final result and the feedback; the other student sees their own only", async () => {
    await go(asha, "/college/performance/");
    await asha.waitForSelector(id("final-result"));
    assert(/100%/.test(await text(asha, id("final-result"))) && /Clean counter/.test(await text(asha, "main")), await text(asha, "main"));
    await shot(asha, "06-student-result");
    await go(bala, "/college/performance/");
    await bala.waitForSelector(id("my-marks"));
    assert(!/Asha|24EC001|Clean counter/.test(await text(bala, "main")), "a student sees somebody else");
    await new Promise((r) => setTimeout(r, 300));
    const bad = received.filter((t) => t.includes(SECRET) || /private_tb|solution_files/.test(t));
    assert(!bad.length, `a student's browser was sent: ${bad.map((t) => t.slice(0, 300)).join("\n")}`);
  });
  await step("the student downloads everything kept about them, and reads what deleting the account leaves with the college", async () => {
    await go(asha, "/account/settings/#your-data");
    await asha.waitForSelector(id("export-data"));
    const [file] = await Promise.all([asha.waitForEvent("download"), asha.click(id("export-data"))]);
    const all = fs.readFileSync(await file.path(), "utf8");
    const { college } = JSON.parse(all);
    assert(college.memberships.length === 1 && college.submissions.length && college.attempts.length && college.grades.length && college.results.length !== 0, `missing: ${Object.entries(college).map(([k, v]) => `${k} ${Array.isArray(v) ? v.length : typeof v}`).join(", ")}`);
    assert(!all.includes(SECRET) && !/24EC002|bala@mail/.test(all), "the file has something that isn't the student's");
    assert(/roll number/.test(await text(asha, id("delete-college"))), "what the college keeps isn't said");
  });
  await step("the administrator sees courses, numbers and activity, and a teacher doesn't", async () => {
    await go(head, `/college/manage/?id=${collegeId}`);
    await head.waitForSelector(id("overview"));
    await tab(head, "analytics");
    await head.waitForSelector("text=Digital Design");
    await shot(head, "07-college-analytics");
    await tab(head, "activity");
    await head.waitForSelector(`main li, main tr`);
    await refused(teacher, "academic_college_analytics", { p_institution: collegeId }, "a teacher reading the college's analytics");
    await refused(teacher, "academic_create_invitation", { p_institution: collegeId, p_email: "x@mail.test", p_role: "institution_admin" }, "a teacher inviting an administrator");
  });
  await step("a membership is ended and given back: the access ends at once, the work stays", async () => {
    await tab(head, "students");
    const toggle = head.locator(id("member-row"), { hasText: "bala@mail.test" }).locator(id("toggle-member"));
    await toggle.click();
    await confirm(head);
    await refused(bala, "academic_course_overview", { p_course: courseId }, "a student without a membership opening the course");
    await until("the change", async () => (await sql("select status::text from public.institution_memberships where roll_number = '24EC002'"))[0].status !== "active");
    await head.locator(`${id("people")} select, main select`).first().selectOption("suspended");
    await toggle.click();
    if (await head.isVisible(id("confirm-yes"))) await confirm(head);
    await until("the membership", async () => (await sql("select status::text from public.institution_memberships where roll_number = '24EC002'"))[0].status === "active");
    assert((await sql("select count(*)::int n from public.course_results"))[0].n === 2, "results are gone");
  });
  await step("Chip Lab works as before for the student, and keeps the copy for the assignment apart", async () => {
    await go(asha, "/chip-lab/");
    await asha.waitForSelector(id("new-design-form"));
    assert((await asha.locator(`a[href*="${designId}"]`).count()) === 0, "the working copy is listed with the saved designs");
    await asha.fill(id("new-design-name"), "My own counter");
    await asha.click(id("new-design-create"));
    await ready(asha);
  });

  // ================================================================ when things go wrong
  const rpc = (fn) => `${mock.url}/rest/v1/rpc/${fn}*`;
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const count = async (t, where = "true") => (await sql(`select count(*)::int n from public.${t} where ${where}`))[0].n;
  await step("a slow connection: a sign of loading, then the page; two clicks make one course", async () => {
    await teacher.route(`${mock.url}/**`, async (r) => (await wait(700), r.continue().catch(() => {})));
    await go(teacher, "/college/courses/new/");
    await teacher.waitForSelector("[role=status], .animate-spin");
    await teacher.waitForSelector(id("course-form"));
    await teacher.fill("input[name=title]", "Slow course");
    await teacher.fill("input[name=code]", "SLOW1");
    await teacher.locator(id("save-course")).dblclick();
    await teacher.waitForSelector(id("course-overview"), { timeout: 30000 });
    await teacher.unroute(`${mock.url}/**`);
    assert((await count("courses", "code = 'SLOW1'")) === 1, "two courses");
  });
  await step("the server fails: the page says so and can try again; a form keeps its text and is saved once", async () => {
    const fail = (r) => r.fulfill({ status: 503, contentType: "application/json", body: '{"message":"upstream connect error"}' });
    await teacher.route(rpc("academic_gradebook"), fail);
    await course(teacher, "gradebook");
    await teacher.waitForSelector("text=Try again");
    assert(!/upstream|503/.test(await text(teacher, "main")), "the server's words are shown");
    await teacher.unroute(rpc("academic_gradebook"));
    await teacher.getByRole("button", { name: "Try again" }).click();
    await teacher.waitForSelector(id("gradebook-row"));
    await course(teacher, "sections");
    await teacher.click(id("add-section"));
    await teacher.fill("input[name=name]", "B");
    await teacher.route(`${mock.url}/rest/v1/course_sections*`, fail);
    await teacher.click(id("save-section"));
    await teacher.waitForSelector(`${id("section-dialog")} [role=alert]`);
    assert((await teacher.inputValue("input[name=name]")) === "B", "the text is gone");
    await teacher.unroute(`${mock.url}/rest/v1/course_sections*`);
    await saved(teacher, "section-dialog", "save-section");
    assert((await count("course_sections", "name = 'B'")) === 1, "not saved once");
  });
  await step("a refused and a broken upload: nothing half saved, and the second try works", async () => {
    await course(teacher, "materials");
    await teacher.click(id("add-material"));
    await teacher.click(id("kind-file"));
    await teacher.setInputFiles("input[name=file]", { name: "lab.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4\n%%EOF") });
    await teacher.fill("input[name=title]", "Lab sheet");
    const files = `${mock.url}/storage/v1/object/course-files/**`;
    await teacher.route(files, (r) => r.abort("connectionreset"));
    await teacher.click(id("save-material"));
    await teacher.waitForSelector(`${id("material-dialog")} >> text=The file couldn't be uploaded`);
    assert((await count("course_resources", "title = 'Lab sheet'")) === 0, "a material without its file");
    await teacher.unroute(files);
    // The file arrives, the material is saved, and the answer to that gets lost: the file has to stay.
    let lost = false;
    const rows = `${mock.url}/rest/v1/course_resources*`;
    await teacher.route(rows, async (r) => {
      if (lost || r.request().method() !== "POST") return r.continue();
      lost = true;
      await r.fetch();
      await r.abort("connectionreset");
    });
    await teacher.click(id("save-material"));
    await teacher.waitForSelector(`${id("material-dialog")} >> text=Couldn't reach Semitree`);
    await teacher.unroute(rows);
    const [f] = await sql("select file_path from public.course_resources where title = 'Lab sheet'");
    assert(f && (await sql("select 1 from storage.objects where name = $1", [f.file_path])).length === 1, "the file of a saved material was deleted");
    await closeDialog(teacher);
  });
  await step("the session ends while a question is being written: the text is there after signing in again", async () => {
    await go(teacher, `/college/question/?course=${courseId}`);
    await teacher.waitForSelector(id("question-form"));
    await teacher.fill("textarea[name=prompt]", "Typed before the session ended");
    // As after weeks, or after "sign out everywhere" on another device: the session is over and can't be renewed.
    await teacher.route(`${mock.url}/auth/v1/token?grant_type=refresh_token*`, (r) => r.fulfill({ status: 400, contentType: "application/json", body: '{"code":"refresh_token_not_found","message":"Invalid Refresh Token"}' }));
    await teacher.evaluate(() => {
      const all = Object.fromEntries(document.cookie.split("; ").map((c) => [c.slice(0, c.indexOf("=")), decodeURIComponent(c.slice(c.indexOf("=") + 1))]));
      const names = Object.keys(all).filter((k) => /auth-token/.test(k) && !/verifier/.test(k)).sort();
      const raw = names.map((k) => all[k]).join("");
      const json = raw.startsWith("base64-") ? atob(raw.slice(7).replace(/-/g, "+").replace(/_/g, "/")) : raw;
      const s = json.replace(/"expires_at":\d+/, '"expires_at":1000');
      names.forEach((k) => (document.cookie = `${k}=; path=/; max-age=0`));
      document.cookie = `${names[0].replace(/\.0$/, "")}=base64-${btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")}; path=/`;
    });
    await teacher.click(id("save-question-draft")).catch(() => teacher.click(id("save-question")));
    await teacher.waitForSelector(id("session-ended"));
    assert(!(await teacher.isVisible("textarea[name=prompt]")), "the form still shows");
    await shot(teacher, "08-session-ended");
    await teacher.unroute(`${mock.url}/auth/v1/token?grant_type=refresh_token*`);
    const [again] = await Promise.all([teacher.context().waitForEvent("page"), teacher.click(id("sign-in-new-tab"))]);
    await again.click(id("sign-in-with-code"));
    await again.fill(id("code-email"), "teacher@mail.test");
    await again.click(id("email-send-code"));
    await again.waitForSelector(id("email-verify-form"));
    await again.fill(id("code-input"), emailTo("teacher@mail.test", "otp").code);
    await again.click(id("email-verify"));
    await teacher.waitForSelector(id("session-ended"), { state: "detached" });
    assert((await teacher.inputValue("textarea[name=prompt]")) === "Typed before the session ended", "the text is gone");
  });
  await step("handing in when the answer gets lost: trying again is the same attempt", async () => {
    await sql(`begin; set local session_replication_role = replica; update public.assignments set due_at = now() + interval '1 day' where id = '${assignmentId}'; commit`);
    await go(bala, `/college/assignment/?id=${assignmentId}`);
    await bala.click(id("start-assignment"));
    await bala.waitForURL(/\/chip-lab\/design\/\?id=/);
    await ready(bala);
    await openFile(bala, "rtl/counter.v");
    await setText(bala, SOLVED);
    await bala.click(id("go-submit"));
    await bala.waitForSelector(id("going"));
    let lost = false;
    await bala.route(rpc("academic_hand_in"), async (r) => {
      if (lost) return r.continue();
      lost = true;
      await r.fetch();
      await r.abort("connectionreset");
    });
    await bala.click(id("confirm-submit"));
    await bala.waitForSelector("text=Couldn't reach Semitree");
    await bala.click(id("confirm-submit"));
    await bala.waitForSelector(id("handed-in"));
    await bala.unroute(rpc("academic_hand_in"));
    assert((await count("submission_versions v", "v.enrolment_id = (select e.id from public.course_enrolments e join public.institution_memberships m on m.id = e.membership_id where m.roll_number = '24EC002')")) === 1, "two attempts were used");
  });
  await step("no worker: the work waits in the queue, and is marked when the worker is back", async () => {
    await go(bala, `/college/assignment/?id=${assignmentId}`);
    await bala.waitForSelector(`${id("my-evaluation")} [data-state=queued]`);
    await work("wrong");
    await bala.reload();
    await bala.waitForSelector(`${id("my-evaluation")} [data-state=done]`);
  });
  await step("the mail service is down: 1,000 students are imported, with links to hand out", async () => {
    mailOn = false;
    await go(head, `/college/manage/?id=${collegeId}&tab=students`);
    await head.click(id("import-students"));
    const list = ["email,name,roll_number,department,academic_year", ...Array.from({ length: 1000 }, (_, i) => `n${i}@mail.test,New Student ${i},25EC${String(i).padStart(4, "0")},ECE,2026-27`)].join("\n");
    const t = Date.now();
    await upload(head, list);
    await head.waitForSelector(`${id("import-report")}[data-committed=false]`, { timeout: 30000 });
    await head.click(id("confirm-import"));
    await head.waitForSelector(`${id("import-report")}[data-committed=true]`, { timeout: 60000 });
    const took = Date.now() - t;
    await head.waitForSelector(`${id("import-mail")}[data-state=not_set_up]`, { timeout: 60000 });
    await shot(head, "09-import-1000");
    assert((await count("institution_invitations", "email like 'n%@mail.test' and status = 'pending'")) === 1000, "not all are invited");
    mailOn = true;
    return `${(took / 1000).toFixed(1)} s`;
  });

  // ================================================================ every page, on three sizes
  await step("every college page on desktop, tablet and phone: fits, has a heading, no dead link, every control has a name", async () => {
    await teacher.unrouteAll();
    const attempt = (await sql("select id, assessment_id from public.assessment_attempts order by started_at")).reduce((o, x) => ({ ...o, [x.assessment_id]: x.id }), {});
    const submission = (await sql("select s.id from public.assignment_submissions s join public.course_enrolments e on e.id = s.enrolment_id join public.institution_memberships m on m.id = e.membership_id where m.roll_number = '24EC001' and s.assignment_id = $1", [assignmentId]))[0].id;
    const question = (await sql("select id from public.bank_questions limit 1"))[0].id;
    const c = `/college/course/?id=${courseId}`;
    const a = `/college/assignment/?id=${assignmentId}`;
    const tabs = (base, list) => list.map((t) => `${base}&tab=${t}`);
    const all = [
      [head, "administrator", ["/college/", "/college/register/", `/college/application/?id=${collegeId}`, ...tabs(`/college/manage/?id=${collegeId}`, ["overview", "students", "staff", "courses", "invitations", "analytics", "departments", "terms", "activity", "settings"])]],
      [semitree, "semitree", ["/college/review/"]],
      [teacher, "teacher", ["/college/courses/", "/college/courses/new/", ...tabs(c, ["overview", "materials", "assignments", "questions", "quizzes", "exams", "gradebook", "analytics", "announcements", "students", "teachers", "sections", "activity", "settings"]), a, `${a}&view=submissions`, `${a}&view=grading`, `${a}&submission=${submission}`, `/college/assignment/edit/?id=${assignmentId}`,
        `/college/question/?course=${courseId}&id=${question}`, `/college/quiz/?id=${quizId}`, `/college/quiz/?id=${quizId}&view=results`, `/college/quiz/?id=${quizId}&view=results&attempt=${attempt[quizId]}`, `/college/quiz/edit/?id=${quizId}`, `/college/exam/?id=${examId}`, `/college/exam/?id=${examId}&attempt=${attempt[examId]}`, `/college/exam/edit/?id=${examId}`]],
      [asha, "student", ["/college/", "/college/courses/", "/college/join/", c, a, `/college/quiz/?id=${quizId}`, `/college/quiz/?id=${quizId}&attempt=${attempt[quizId]}`, `/college/exam/?id=${examId}`, `/college/exam/?id=${examId}&attempt=${attempt[examId]}`, "/college/performance/"]],
      [bala, "nothing-there", ["/college/course/?id=00000000-0000-4000-8000-000000000000", "/college/assignment/?id=00000000-0000-4000-8000-000000000000", "/college/quiz/?id=nonsense", "/college/exam/", "/college/manage/", "/college/invitation/"]],
    ];
    const bad = [];
    const links = new Set();
    let n = 0;
    for (const [size, width, height] of [["desktop", 1280, 900], ["tablet", 820, 1100], ["phone", 390, 800]])
      for (const [page, who, urls] of all) {
        await page.setViewportSize({ width, height });
        for (const [i, u] of urls.entries()) {
          await go(page, u);
          await page.waitForSelector("main h1", { timeout: 10000 }).catch(() => {});
          await page.waitForFunction(() => !document.querySelector("main .animate-spin, main .animate-pulse"), null, { timeout: 10000 }).catch(() => bad.push(`${size} ${u}: still loading`));
          await page.waitForTimeout(250);
          n++;
          const r = await page.evaluate(() => {
            const seen = (e) => e.getClientRects().length > 0;
            const name = (e) => (e.getAttribute("aria-label") || e.textContent.trim() || e.title || e.getAttribute("placeholder") || (e.labels && [...e.labels].map((l) => l.innerText).join()) || (e.getAttribute("aria-labelledby") && "x") || e.querySelector("img[alt], svg[aria-label]") ? "x" : "");
            return {
              over: document.documentElement.scrollWidth - window.innerWidth,
              h1: document.querySelectorAll("main h1").length,
              hrefs: [...document.querySelectorAll("a[href]")].map((x) => x.getAttribute("href")),
              nameless: [...document.querySelectorAll("main button, main a, main input:not([type=hidden]):not([type=file]), main select, main textarea")].filter((e) => seen(e) && !name(e)).map((e) => e.outerHTML.slice(0, 120)),
              words: (document.querySelector("main")?.innerText.match(/lorem|undefined|\bNaN\b|\[object|coming soon|Invalid Date|TODO/gi) ?? []).join(),
            };
          });
          if (r.over > 1) bad.push(`${size} ${u}: ${r.over}px too wide`);
          if (r.h1 !== 1) bad.push(`${size} ${u}: ${r.h1} headings of the first level`);
          if (r.words) bad.push(`${size} ${u}: "${r.words}"`);
          if (size === "desktop") bad.push(...r.nameless.map((x) => `${u}: no name: ${x}`));
          r.hrefs.forEach((h) => links.add(h));
          if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `ui-${size}-${who}-${String(i).padStart(2, "0")}.png`), fullPage: true });
        }
      }
    for (const h of links) {
      if (/^(https?:|mailto:|#|blob:)/.test(h)) continue;
      const p = decodeURIComponent(h.split(/[?#]/)[0]);
      if (!fs.existsSync(path.join(OUT, p, "index.html")) && !(fs.existsSync(path.join(OUT, p)) && fs.statSync(path.join(OUT, p)).isFile())) bad.push(`dead link: ${h}`);
    }
    assert(!bad.length, `\n${[...new Set(bad)].join("\n")}`);
    return `${n} views, ${links.size} different links`;
  });

  await step("no page errors", async () => assert(!errors.length, errors.slice(0, 5).join("\n")));

  await browser.close();
  server.close();
  resend.close();
  fs.unlinkSync(bundle);
  await mock.stop();
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  if (process.env.RESULTS_JSON) fs.writeFileSync(process.env.RESULTS_JSON, JSON.stringify(results, null, 2));
  process.exit(failed.length ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
