/* eslint-disable */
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
  if (!fs.existsSync(path.join(OUT, "college/course/index.html"))) {
    console.error("out/college/course is missing: run npm run build:accounts-e2e first.");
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

  const saved = async (page, dialog, button) => {
    await page.click(id(button));
    await page.waitForSelector(id(dialog), { state: "hidden" });
  };
  const until = async (what, fn) => {
    for (let i = 0; i < 60; i++) {
      if (await fn()) return;
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error(`${what} didn't happen`);
  };
  const material = (page, title) => page.locator(id("material"), { hasText: title });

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
  let teacher, second, assistant, asha, bala, admin, outsider, courseId, code;
  const people = [["teacher@mail.test", "Ravi", "Menon", A, "faculty"], ["second@mail.test", "Leela", "Das", A, "faculty"], ["assistant@mail.test", "Arun", "Pillai", A, "teaching_assistant"], ["asha@mail.test", "Asha", "Rao", A, "student", "24EC001"], ["bala@mail.test", "Bala", "Iyer", A, "student", "24EC002"], ["admin@mail.test", "Meera", "Nair", A, "institution_admin"], ["outsider@mail.test", "Omar", "Khan", B, "faculty"]];
  const pages = [];
  for (const [email, first, last, inst, role, roll] of people) {
    pages.push(await user(email, first, last));
    await member(email, inst, role, `${first} ${last}`, roll);
  }
  [teacher, second, assistant, asha, bala, admin, outsider] = pages;
  for (let i = 3; i <= 12; i++) await member(`s${i}@mail.test`, A, "student", `Student ${String(i).padStart(2, "0")}`, `24EC${String(i).padStart(3, "0")}`);
  const open = async (page, t) => {
    await go(page, `/college/course/?id=${courseId}${t ? `&tab=${t}` : ""}`);
    await page.waitForSelector(id("course"));
  };

  await step("a teacher adds a course with a picture, from an empty page", async () => {
    await go(teacher, "/college/");
    await teacher.click(id("open-courses"));
    await teacher.waitForSelector("text=No courses yet");
    await teacher.click(id("new-course"));
    await teacher.waitForSelector(id("course-form"));
    await teacher.click(id("save-course"));
    await teacher.waitForSelector("text=Enter the name of the course.");
    await teacher.fill("input[name=title]", "Digital Design");
    await teacher.fill("input[name=code]", "EC301");
    await teacher.fill("textarea[name=description]", "Gates, adders and state machines, with Verilog.");
    assert(await teacher.isDisabled("select[name=department]"), "a teacher of one department can choose another");
    await teacher.selectOption("select[name=term]", { label: "Even semester" });
    const from = await teacher.inputValue("input[name=starts_on]");
    assert(from === "2027-01-04", `${from}, ${await teacher.inputValue("select[name=term]")}: the dates of the semester aren't taken over`);
    await teacher.setInputFiles("input[name=picture]", { name: "p.png", mimeType: "image/png", buffer: makePng(1200, 600) });
    await shot(teacher, "01-new-course");
    await teacher.click(id("save-course"));
    await teacher.waitForSelector(id("course-overview"));
    courseId = new URL(teacher.url()).searchParams.get("id");
    await teacher.waitForSelector(`img${id("course-picture")}`);
    const [c] = await sql("select status, department_id, thumbnail_path from public.courses where id = $1", [courseId]);
    assert(c.status === "draft" && c.department_id === ece.id && c.thumbnail_path, JSON.stringify(c));
    await shot(teacher, "02-overview-new");
  });
  await step("the details are edited", async () => {
    await tab(teacher, "settings");
    await teacher.waitForSelector(id("course-form"));
    await teacher.fill("input[name=title]", "Digital Design with Verilog");
    await teacher.fill("input[name=ends_on]", "2026-12-01");
    await teacher.click(id("save-course"));
    await teacher.waitForSelector("text=The course can't end before it starts.");
    await teacher.fill("input[name=ends_on]", "2027-05-10");
    await teacher.click(id("save-course"));
    await teacher.waitForSelector("h1 >> text=Digital Design with Verilog");
  });
  await step("sections with a timetable", async () => {
    await tab(teacher, "sections");
    for (const [name, places] of [["A", "3"], ["B", ""]]) {
      await teacher.click(id("add-section"));
      await teacher.fill("input[name=name]", name);
      await teacher.fill("input[name=schedule]", "Mon and Wed, 9:00 to 10:00");
      await teacher.fill("input[name=room]", `Lab ${name}`);
      await teacher.fill("input[name=capacity]", places);
      await saved(teacher, "section-dialog", "save-section");
      await teacher.waitForSelector(`${id("section-card")} >> text=Section ${name}`);
    }
    await teacher.click(id("add-section"));
    await teacher.fill("input[name=name]", "a");
    await teacher.click(id("save-section"));
    const twice = await Promise.race([teacher.waitForSelector("text=already has a section with this name").then(() => true), teacher.waitForSelector(id("section-dialog"), { state: "hidden" }).then(() => false)]);
    assert(twice, "two sections with the same name");
    await closeDialog(teacher);
    await shot(teacher, "03-sections");
  });
  await step("a second teacher for one section, and an assistant", async () => {
    await tab(teacher, "teachers");
    await teacher.click(id("add-teacher"));
    await teacher.click(`${id("people-choice")} >> text=Leela Das`);
    await teacher.click(`${id("teacher-dialog")} >> label:has-text("Section B")`);
    await shot(teacher, "04-add-teacher");
    await saved(teacher, "teacher-dialog", "save-teacher");
    await teacher.click(id("add-teacher"));
    await teacher.selectOption("select[name=role]", "teaching_assistant");
    await teacher.click(`${id("people-choice")} >> text=Arun Pillai`);
    await teacher.click(`${id("teacher-dialog")} >> label:has-text("Section A")`);
    await saved(teacher, "teacher-dialog", "save-teacher");
    await until("three people", async () => (await teacher.locator(id("staff-row")).count()) === 3);
    await teacher.locator(id("staff-row"), { hasText: "Ravi" }).getByRole("button", { name: "Remove" }).click();
    await teacher.click(id("confirm-yes"));
    await teacher.waitForSelector("text=A course needs at least one teacher.");
    await closeDialog(teacher);
    await shot(teacher, "05-teachers");
  });
  await step("students are enrolled from the college's list, and from a pasted list", async () => {
    await tab(teacher, "students");
    await teacher.click(id("enrol"));
    const dir = teacher.locator(id("directory"));
    await dir.getByText("Asha Rao").click();
    assert(!(await dir.textContent()).includes("asha@mail.test"), "the directory shows whole addresses");
    await shot(teacher, "06-enrol");
    await saved(teacher, "enrol-dialog", "add-chosen");
    await teacher.waitForSelector(`${id("student-row")} >> text=Asha Rao`);
    await teacher.click(id("enrol"));
    await teacher.selectOption(`${id("enrol-dialog")} select[name=section]`, { label: "Section B" });
    await teacher.click(id("enrol-list"));
    await teacher.fill("textarea[name=lines]", "Roll no,Name\n24EC003,x\ns4@mail.test,y\n24EC003,z\n24EC999,?");
    await teacher.click(id("check-list"));
    await teacher.waitForSelector("text=2 of 4 can be added. Nothing is saved yet.");
    assert((await sql("select 1 from public.course_enrolments")).length === 1, "saved before it was confirmed");
    await shot(teacher, "07-enrol-list");
    await teacher.click(id("commit-list"));
    await teacher.waitForSelector("text=2 students added.");
    await closeDialog(teacher);
    await until("three students", async () => (await teacher.locator(id("student-row")).count()) === 3);
    await teacher.fill(`${id("students")} ${id("search")}`, "24EC004");
    await until("the search", async () => (await teacher.locator(id("student-row")).count()) === 1);
    await teacher.fill(`${id("students")} ${id("search")}`, "");
    await teacher.selectOption(id("filter-section"), { label: "A" });
    await until("the filter", async () => (await teacher.locator(id("student-row")).count()) === 1);
    await teacher.selectOption(id("filter-section"), "");
    await until("everybody again", async () => (await teacher.locator(id("student-row")).count()) === 3);
  });
  await step("a student is moved, removed and put back", async () => {
    const row = teacher.locator(id("student-row"), { hasText: "Student 03" });
    await row.locator("input").check();
    await teacher.selectOption(id("move-students"), { label: "Section A" });
    await until("the move", async () => (await row.textContent()).includes("Section A"));
    await row.locator("input").check();
    await teacher.click(id("remove-students"));
    await confirm(teacher);
    await until("the removal", async () => (await teacher.locator(id("student-row")).count()) === 2);
    await teacher.selectOption(id("filter-status"), "removed");
    await teacher.locator(id("student-row"), { hasText: "Student 03" }).locator("input").check();
    await teacher.click(id("restore-students"));
    await teacher.selectOption(id("filter-status"), "active");
    await until("the return", async () => (await teacher.locator(id("student-row")).count()) === 3);
    await shot(teacher, "08-students");
  });
  await step("students see nothing of a draft; publishing opens it", async () => {
    await open(asha).catch(() => {});
    await asha.waitForSelector(id("no-access"));
    await tab(teacher, "overview");
    await teacher.click(id("publish-course"));
    await teacher.waitForSelector(id("publish-course"), { state: "detached" });
    await open(asha);
    await asha.waitForSelector(id("student-course"));
  });
  await step("a joining code with approval; a switched-off code; other colleges", async () => {
    await tab(teacher, "students");
    await teacher.click(id("new-code"));
    await teacher.fill("input[name=uses]", "30");
    await saved(teacher, "code-dialog", "save-code");
    code = (await teacher.textContent(id("code"))).trim();
    await shot(teacher, "09-code");
    await go(outsider, `/college/join/#c=${code}`);
    await outsider.waitForFunction((c) => document.querySelector("input[name=code]")?.value === c, code);
    await outsider.click(id("join"));
    await outsider.waitForSelector("text=Ask the college to invite you first.");
    await go(bala, "/college/courses/");
    await bala.waitForSelector("text=You aren't in a course yet");
    await bala.click(id("join-course"));
    await bala.fill("input[name=code]", code.toLowerCase().replace("-", " "));
    await shot(bala, "10-join");
    await bala.click(id("join"));
    await bala.waitForSelector(`${id("joined")}[data-status=waiting]`);
    await go(bala, "/college/courses/");
    await bala.waitForSelector(id("waiting"));
    await go(teacher, "/college/courses/");
    await teacher.waitForSelector("text=1 student waits for your approval");
    await open(teacher, "students");
    await teacher.waitForSelector(id("requests"));
    await shot(teacher, "11-request");
    await teacher.click(id("accept-request"));
    await until("the student in the list", async () => (await teacher.locator(id("student-row")).count()) === 4);
    await open(bala);
    await bala.waitForSelector(id("student-course"));
    await teacher.locator(id("code-row")).getByRole("button", { name: "Switch off" }).click();
    await confirm(teacher);
    const r = await call(asha, "academic_join_course", { p_code: code });
    assert(r.body.status === "invalid", JSON.stringify(r.body));
  });
  await step("topics, and materials of every kind", async () => {
    await tab(teacher, "materials");
    await teacher.waitForSelector("text=No materials yet");
    for (const t of ["Adders", "Combinational circuits", "Next month"]) {
      await teacher.click(id("add-topic"));
      await teacher.fill("input[name=title]", t);
      if (t === "Next month") await teacher.click(`${id("topic-dialog")} >> text=Students can see it`);
      await saved(teacher, "topic-dialog", "save-topic");
      await teacher.waitForSelector(`${id("topic")} >> text=${t}`);
    }
    await teacher.click('[aria-label="Move Adders down"]');
    await until("the new order", async () => /^Combinational/.test((await teacher.locator(id("topic")).first().textContent()).trim()));
    const add = async (kind, topic, fill) => {
      await teacher.click(id("add-material"));
      await teacher.click(id(`kind-${kind}`));
      await fill();
      await teacher.selectOption("select[name=topic]", { label: topic });
    };
    const pdf = Buffer.from("%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF");
    await add("file", "Combinational circuits", async () => {
      await teacher.setInputFiles("input[name=file]", { name: "virus.exe", mimeType: "application/octet-stream", buffer: Buffer.from("MZ") });
      await teacher.waitForSelector("text=This type of file can't be uploaded.");
      await teacher.setInputFiles("input[name=file]", { name: "Week_1 gates.pdf", mimeType: "application/pdf", buffer: pdf });
      await teacher.fill("input[name=title]", "Lecture 1, gates");
      await teacher.fill("textarea[name=description]", "Read pages 1 to 12 before Monday.");
    });
    await shot(teacher, "12-add-material");
    await saved(teacher, "material-dialog", "save-material");
    await add("file", "Combinational circuits", () => teacher.setInputFiles("input[name=file]", { name: "mux_tb.v", mimeType: "", buffer: Buffer.from("module mux_tb; endmodule\n") }));
    assert((await teacher.inputValue("select[name=category]")) === "testbench", "a testbench isn't recognised");
    await saved(teacher, "material-dialog", "save-material");
    await add("code", "Adders", async () => {
      await teacher.fill("input[name=title]", "Half adder");
      await teacher.fill("input[name=file_name]", "half_adder.v");
      await teacher.fill("textarea[name=body]", "module half_adder(input a, b, output s, c);\n  assign s = a ^ b;\n  assign c = a & b;\nendmodule");
    });
    await saved(teacher, "material-dialog", "save-material");
    await add("link", "Adders", async () => {
      await teacher.fill("input[name=url]", "javascript:alert(1)");
      await teacher.fill("input[name=title]", "Reference");
      await teacher.click(id("save-material"));
      await teacher.waitForSelector("text=Enter the address of a page");
      await teacher.fill("input[name=url]", "example.org/adders");
    });
    await saved(teacher, "material-dialog", "save-material");
    await add("note", "Next month", async () => {
      await teacher.fill("input[name=title]", "Plan");
      await teacher.fill("textarea[name=body]", "State machines.");
    });
    await saved(teacher, "material-dialog", "save-material");
    await until("five materials", async () => (await teacher.locator(id("material")).count()) === 5);
    await shot(teacher, "13-materials");
    await teacher.selectOption(id("filter-type"), "testbench");
    await until("the filter", async () => (await teacher.locator(id("material")).count()) === 1);
    await teacher.selectOption(id("filter-type"), "");
    const files = await sql("select r.file_name, r.file_size::int, r.mime_type, r.url from public.course_resources r where kind in ('file', 'link') order by created_at");
    assert(files[0].mime_type === "application/pdf" && files[1].mime_type === "text/plain" && files[2].url === "https://example.org/adders", JSON.stringify(files));
  });
  await step("announcements: published, for one section, draft, archived", async () => {
    await tab(teacher, "announcements");
    for (const [title, section, publish] of [["Welcome to the course", "", true], ["Section B meets in Lab B", "Section B", true], ["Test on Friday", "", false], ["Old news", "", true]]) {
      await teacher.click(id("add-announcement"));
      await teacher.fill("input[name=title]", title);
      await teacher.fill("textarea[name=body]", "Please read this.\nThank you.");
      if (section) await teacher.selectOption(`${id("announcement-dialog")} select[name=section]`, { label: section });
      if (!publish) await teacher.uncheck("input[name=publish]");
      await saved(teacher, "announcement-dialog", "save-announcement");
      await teacher.waitForSelector(`${id("announcement")} >> text=${title}`);
    }
    await teacher.locator(id("announcement"), { hasText: "Old news" }).locator(id("archive")).click();
    await until("the archive", async () => (await teacher.locator(id("announcement")).count()) === 3);
    await shot(teacher, "14-announcements");
  });
  await step("the student's dashboard shows what is published for them, and nothing else", async () => {
    await sql("insert into public.assignments (institution_id, course_id, title, max_marks, status, due_at) values ($1, $2, 'Lab 1: adders', 10, 'published', now() + interval '3 days')", [A, courseId]);
    await go(asha, "/college/courses/");
    await asha.waitForSelector(id("student-dashboard"));
    const all = await text(asha, id("student-dashboard"));
    for (const t of ["Digital Design with Verilog", "Ravi Menon", "Section A", "0 of 4 materials done", "Lab 1: adders", "Welcome to the course", "Half adder"]) assert(all.includes(t), `${t} is missing: ${all}`);
    for (const t of ["Leela Das", "Section B meets", "Test on Friday", "Old news", "Plan"]) assert(!all.includes(t), `${t} is shown to Asha`);
    await shot(asha, "15-student-dashboard");
  });
  await step("a student opens, downloads and marks materials", async () => {
    await asha.click(`${id("my-courses")} a`);
    await asha.waitForSelector(id("student-course"));
    const all = await text(asha, id("materials"));
    assert(!all.includes("Next month") && !all.includes("Plan"), "an unpublished topic is shown");
    const [popup] = await Promise.all([asha.context().waitForEvent("page"), material(asha, "Lecture 1").locator(id("open-file")).click()]);
    await popup.waitForURL(/object\/sign\/course-files/).catch(() => {});
    await popup.close();
    const [dl] = await Promise.all([asha.waitForEvent("download"), material(asha, "mux tb").locator(id("download-file")).click()]);
    assert(dl.suggestedFilename() === "mux_tb.v", dl.suggestedFilename());
    assert(fs.readFileSync(await dl.path(), "utf8").includes("module mux_tb"), "another file came back");
    await material(asha, "Half adder").locator("summary").click();
    await material(asha, "Half adder").locator(id("mark-done")).check();
    await asha.waitForSelector("text=1 of 4 materials done");
    await shot(asha, "16-student-course");
    await asha.reload();
    await asha.waitForSelector("text=1 of 4 materials done");
    await asha.fill(id("search"), "reference");
    await until("the search", async () => (await asha.locator(id("material")).count()) === 1);
  });
  await step("unpublishing, editing and deleting reach the student at once", async () => {
    await tab(teacher, "materials");
    await material(teacher, "Reference").locator(id("toggle-material")).click();
    await until("the change", async () => (await material(teacher, "Reference").textContent()).includes("Draft"));
    await material(teacher, "Lecture 1").getByRole("button", { name: "Edit" }).click();
    await teacher.setInputFiles("input[name=file]", { name: "gates-2.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4 second") });
    await saved(teacher, "material-dialog", "save-material");
    await teacher.waitForSelector(`${id("material")} >> text=gates-2.pdf`);
    await material(teacher, "mux tb").getByRole("button", { name: "Delete" }).click();
    await confirm(teacher);
    await until("the files", async () => (await sql("select count(*)::int as n from storage.objects where bucket_id = 'course-files'"))[0].n === 2);
    await open(asha);
    await asha.waitForSelector(id("material"));
    assert((await asha.locator(id("material")).count()) === 2, "the student still sees them");
  });
  await step("the teacher of one section and the assistant get their part only", async () => {
    await open(second);
    assert((await second.locator(id("tab-settings")).count()) === 0 && (await second.locator(id("tab-activity")).count()) === 0, "settings for the teacher of one section");
    await tab(second, "students");
    await second.waitForSelector(id("student-row"));
    assert(!(await text(second, id("student-list"))).includes("Asha"), "Section B's teacher sees Section A");
    await tab(second, "materials");
    assert((await second.locator(id("add-topic")).count()) === 0, "topics for the teacher of one section");
    await second.waitForSelector(id("add-material"));
    await open(assistant, "students");
    await assistant.waitForSelector(`${id("student-row")} >> text=Asha`);
    assert((await assistant.locator(id("enrol")).count()) === 0, "an assistant without the right may enrol");
    const [e] = await sql("select e.id from public.course_enrolments e join public.institution_memberships m on m.id = e.membership_id where m.roll_number = '24EC001'");
    for (const p of [second, assistant, bala, outsider]) assert(!(await call(p, "academic_update_enrolments", { p_enrolments: [e.id], p_status: "removed" })).ok, "somebody else removed Asha");
  });
  await step("other colleges, and students who are taken off, see nothing", async () => {
    for (const p of [outsider]) {
      await open(p).catch(() => {});
      await p.waitForSelector(id("no-access"));
    }
    await tab(teacher, "students");
    await teacher.locator(id("student-row"), { hasText: "Bala" }).locator("input").check();
    await teacher.click(id("remove-students"));
    await confirm(teacher);
    await go(bala, "/college/courses/");
    await bala.waitForSelector("text=You aren't in a course yet");
    await go(bala, "/college/");
    await bala.waitForSelector("text=You were taken off the course EC301 Digital Design with Verilog");
  });
  await step("the numbers and the activity come from the database", async () => {
    await tab(teacher, "overview");
    await until("the numbers", async () => (await teacher.textContent(id("count-students"))) === "3");
    assert((await teacher.textContent(id("count-materials"))) === "3", "materials");
    await shot(teacher, "17-overview");
    await tab(teacher, "activity");
    await teacher.waitForSelector(`${id("activity")} li`);
    const all = await text(teacher, id("activity"));
    for (const t of ["You enrolled Asha Rao", "Bala Iyer asked to join the course", "You took Bala Iyer off the course", "You published the course"]) assert(all.includes(t), `${t} is missing: ${all.slice(0, 1500)}`);
  });
  await step("the college's administrator sees every course, and can keep adding them to itself", async () => {
    await go(admin, `/college/manage/?id=${A}&tab=courses`);
    await admin.waitForSelector(id("course-card"));
    await shot(admin, "18-admin-courses");
    await tab(admin, "settings");
    await admin.uncheck("input[name=teachers_create_courses]");
    await admin.click(id("save-joining"));
    await until("the switch", async () => (await sql("select teachers_create_courses as t from public.institutions where id = $1", [A]))[0].t === false);
    await go(teacher, "/college/courses/new/");
    await teacher.waitForSelector(id("no-access"));
  });
  await step("every page fits a phone and a tablet", async () => {
    for (const [name, w] of [["phone", 375], ["tablet", 820]]) {
      await teacher.setViewportSize({ width: w, height: 800 });
      await asha.setViewportSize({ width: w, height: 800 });
      for (const t of ["overview", "sections", "teachers", "students", "materials", "announcements", "activity", "settings"]) {
        await open(teacher, t);
        await teacher.waitForSelector(id(t === "settings" ? "course-settings" : t === "overview" ? "course-overview" : t));
        await teacher.waitForLoadState("networkidle");
        await fits(teacher, `${t} at ${w}`);
        await shot(teacher, `30-${name}-${t}`);
      }
      await tab(teacher, "materials");
      await teacher.click(id("add-material"));
      await fits(teacher, `material dialog at ${w}`);
      await shot(teacher, `30-${name}-add-material`);
      await closeDialog(teacher);
      await tab(teacher, "students");
      await teacher.click(id("enrol"));
      await teacher.waitForSelector(`${id("directory")} label`);
      await fits(teacher, `enrol dialog at ${w}`);
      await shot(teacher, `30-${name}-enrol`);
      await closeDialog(teacher);
      await go(asha, "/college/courses/");
      await asha.waitForSelector(id("student-dashboard"));
      await fits(asha, `dashboard at ${w}`);
      await shot(asha, `30-${name}-student-dashboard`);
      await open(asha);
      await asha.waitForSelector(id("material"));
      await fits(asha, `course at ${w}`);
      await shot(asha, `30-${name}-student-course`);
    }
    await teacher.setViewportSize({ width: 1280, height: 900 });
  });
  await step("an archived course stays readable, and closes to newcomers", async () => {
    await open(teacher, "settings");
    await teacher.click(id("set-archived"));
    await confirm(teacher);
    await tab(teacher, "students");
    await teacher.waitForSelector(id("student-row"));
    assert((await teacher.locator(id("enrol")).count()) === 0, "students can be added to an archived course");
    await open(asha);
    await asha.waitForSelector(id("material"));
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
