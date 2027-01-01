/* eslint-disable */
/**
 * Browser acceptance test for college onboarding (academic platform, Phase 2, docs/COLLEGE_ONBOARDING.md).
 *
 *   npm run build:accounts-e2e && npm run e2e:college      (ONLY=<regex>, SHOTS_DIR=<dir>)
 *
 * The static site, mock-supabase.cjs (real migrations, RLS and functions on a throwaway PostgreSQL) running the REAL
 * academic-mail handler, and a small server standing in for Resend. Covers: registering, waiting, approval, the
 * administrator's invitation, departments, terms, inviting an existing and a new person, every state of the invitation page,
 * the CSV import, member management, settings and logo, who is kept out of what, and phone and tablet widths.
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
  let collegeId, head, office, semitree, teacher, student, other, otherCollege;

  await step("a visitor is asked to sign in before registering a college", async () => {
    const p = await newPage();
    await go(p, "/college/register/");
    await p.waitForURL(/\/account\/sign-in\/\?next=%2Fcollege%2Fregister%2F/);
    await p.context().close();
  });
  await step("an existing Chip Lab user registers a college with a logo", async () => {
    head = await user("head@mail.test", "Meera", "Nair");
    await go(head, "/college/");
    await head.waitForSelector(id("my-colleges"));
    await shot(head, "01-my-colleges-empty");
    await go(head, "/college/register/");
    await head.waitForSelector(id("register-form"));
    await head.click(id("register-submit"));
    assert((await head.locator("[aria-invalid=true]").count()) >= 5, "an empty form isn't explained");
    const v = { name: NAME, official_email: "office@mit-example.test", website: "www.mit-example.test", state: "Kerala", city: "Kozhikode", address: "12 Beach Road, 673001" };
    for (const [k, x] of Object.entries(v)) await head.fill(`input[name=${k}]`, x);
    assert((await head.inputValue("input[name=contact_name]")) === "Meera Nair", "the contact name isn't filled in");
    await head.setInputFiles("input[name=logo]", { name: "logo.png", mimeType: "image/png", buffer: makePng(900, 600) });
    await shot(head, "02-register");
    await head.click(id("register-submit"));
    await head.waitForSelector(`${id("application")}[data-status=pending]`);
    collegeId = new URL(head.url()).searchParams.get("id");
    await head.waitForSelector(`${id("college-logo")} img, img${id("college-logo")}`);
    await shot(head, "03-pending");
    const [row] = await sql("select status, website, logo_path, (select count(*)::int from public.institution_memberships) as members from public.institutions where id = $1", [collegeId]);
    assert(row.status === "pending" && row.members === 0 && row.logo_path && row.website === "https://www.mit-example.test", JSON.stringify(row));
  });
  await step("a waiting college can't be administered, and can't be registered twice", async () => {
    await go(head, `/college/manage/?id=${collegeId}`);
    await head.waitForSelector(id("no-access"));
    const again = await call(head, "academic_apply_institution", { p_name: `The ${NAME}`, p_country: "India", p_official_email: "office@mit-example.test", p_contact_name: "Meera", p_contact_email: "head@mail.test", p_website: "https://mit-example.test", p_state: "Kerala", p_city: "Kozhikode", p_address: "12 Beach Road", p_type: "college" });
    assert(!again.ok, "the same college was registered twice");
    return again.body.message;
  });
  await step("only Semitree's administrators see the approval page", async () => {
    await go(head, "/college/review/");
    await head.waitForSelector(id("no-access"));
    const r = await call(head, "academic_review_institution", { p_institution: collegeId, p_status: "approved", p_admin: "applicant" });
    assert(!r.ok, "an applicant approved their own college");
  });
  await step("Semitree approves it and invites the owner of the official address", async () => {
    semitree = await user("semitree@mail.test", "Site", "Admin");
    await sql("insert into private.platform_admins (user_id) select id from auth.users where email = 'semitree@mail.test'");
    await go(semitree, "/college/");
    await semitree.click(id("open-review"));
    await semitree.waitForSelector(id("review-item"));
    await shot(semitree, "04-review");
    await semitree.click(id("approve"));
    await semitree.click(id("confirm-yes"));
    await semitree.waitForSelector("text=Choose who runs the college.");
    await semitree.check("input[name=admin][value=official]");
    await semitree.fill("input[name=domain]", "mit-example.test");
    await shot(semitree, "05-approve");
    await semitree.click(id("confirm-yes"));
    await semitree.waitForSelector(`${id("link-result")}[data-mail=sent]`);
    await closeDialog(semitree);
    await mailTo("head@mail.test", /approved/i);
    await go(head, `/college/manage/?id=${collegeId}`);
    await head.waitForSelector(id("no-access"));
    await go(head, "/college/");
    await head.waitForSelector(id("notifications"));
    return "applicant told, but not made administrator";
  });
  await step("a new person signs up from the invitation, confirms, onboards and joins", async () => {
    const link = linkIn(await mailTo("office@mit-example.test"));
    office = await newPage();
    await go(office, link);
    await state(office, "signed_out");
    assert(!office.url().includes("#"), "the secret stays in the address bar");
    const seen = await text(office, id("invitation"));
    assert(seen.includes(NAME) && !seen.includes("office@mit-example.test"), "the page shows the whole address to a visitor");
    await shot(office, "06-invitation-visitor");
    await office.click(id("invitation-sign-up"));
    await office.waitForURL(/\/account\/sign-up\/\?next=%2Fcollege%2Finvitation%2F/);
    await office.fill("input[name=email]", "office@mit-example.test");
    await office.fill("input[name=new-password]", "silicon4chips");
    await office.fill("input[name=confirm-password]", "silicon4chips");
    await office.click(id("sign-up-agree"));
    await office.click(id("sign-up-submit"));
    await office.waitForSelector(id("check-email"));
    const joined = () => sql("select 1 from public.institution_memberships where institution_id = $1", [collegeId]);
    assert((await joined()).length === 0, "a membership before the address was confirmed");
    await office.goto(emailTo("office@mit-example.test", "confirm").link);
    await office.waitForSelector(id("onboarding-basic"));
    await office.fill(id("first-name"), "Principal");
    await office.fill(id("last-name"), "Office");
    await office.fill(id("username"), "mit_office");
    await office.waitForSelector("text=Available.");
    await office.click(id("onboarding-next"));
    await office.click(id("user-type-college"));
    for (const [k, v] of Object.entries({ institution: "MIT", course: "B.Tech", branch: "ECE", current_year: "3", field_of_study: "Electronics", graduation_year: "2027" })) await office.fill(id(`field-${k}`), v);
    await office.click(id("onboarding-next"));
    await office.waitForSelector(id("onboarding-interests"));
    await office.click(id("interest-transistors"));
    await office.click(id("goal-semiconductor-basics"));
    await office.click(id("onboarding-next"));
    await office.click(id("level-intermediate"));
    await office.click(id("onboarding-next"));
    await office.waitForSelector(id("onboarding-privacy"));
    await office.click(id("onboarding-next"));
    await state(office, "ready");
    assert((await joined()).length === 0, "joined without accepting");
    await shot(office, "07-invitation-ready");
    await office.click(id("invitation-accept"));
    await state(office, "joined");
    await shot(office, "08-joined");
    await go(office, link);
    await state(office, "accepted");
    await go(office, `/college/manage/?id=${collegeId}`);
    await office.waitForSelector(id("overview"));
    await shot(office, "09-overview-new");
  });
  await step("departments and academic years are added", async () => {
    for (const [name, code] of [["Electronics and Communication", "ece"], ["Computer Science", "CSE"]]) {
      await tab(office, "departments");
      await office.click(id("add-department"));
      await office.fill("input[name=name]", name);
      await office.fill("input[name=code]", code);
      await office.click(`${id("department-dialog")} button[type=submit]`);
      await office.waitForSelector(id("department-dialog"), { state: "hidden" });
      await office.waitForSelector(`${id("departments")} >> text=${name}`);
    }
    await tab(office, "terms");
    await office.click(id("add-term"));
    await office.fill("input[name=name]", "Even semester");
    await office.fill("input[name=starts_on]", "2027-01-04");
    await office.fill("input[name=ends_on]", "2026-05-20");
    await office.click(`${id("term-dialog")} button[type=submit]`);
    await office.waitForSelector("text=The last day has to be after the first day.");
    await office.fill("input[name=ends_on]", "2027-05-20");
    await office.click(`${id("term-dialog")} button[type=submit]`);
    await office.waitForSelector(id("term-dialog"), { state: "hidden" });
    await office.waitForSelector(`${id("terms")} >> text=Even semester`);
    await shot(office, "10-terms");
  });
  await step("a teacher with an account is invited; another account can't use the link", async () => {
    teacher = await user("teacher@mail.test", "Ravi", "Menon");
    other = await user("other@mail.test", "Someone", "Else");
    await tab(office, "staff");
    await office.click(id("invite-person"));
    await office.fill("input[name=email]", "Teacher@mail.test");
    await office.selectOption("select[name=department]", { label: "Electronics and Communication (ECE)" });
    await shot(office, "11-invite-teacher");
    await office.click(id("send-invitation"));
    await office.waitForSelector(`${id("link-result")}[data-mail=sent]`);
    await shot(office, "12-invited");
    const link = linkIn(await mailTo("teacher@mail.test"));
    await closeDialog(office);
    await go(other, link);
    await state(other, "wrong_account");
    await shot(other, "13-wrong-account");
    const stolen = await call(other, "academic_accept_invitation", { p_token: link.split("#t=")[1], p_accept: true });
    assert(stolen.body?.status === "wrong_account", `the wrong account got ${JSON.stringify(stolen.body)}`);
    await go(teacher, link);
    await state(teacher, "ready");
    await teacher.click(id("invitation-accept"));
    await state(teacher, "joined");
    const n = await sql("select count(*)::int as n from auth.users where email = 'teacher@mail.test'");
    assert(n[0].n === 1, "a second account was made");
    await mailTo("office@mit-example.test", /accepted/i);
  });
  await step("send again replaces the link, cancel ends it, and expired and broken links say so", async () => {
    await office.click(id("invite-person"));
    await office.fill("input[name=email]", "late@mail.test");
    await office.click(id("send-invitation"));
    const first = await office.inputValue(id("invitation-link"));
    await office.waitForSelector(`${id("link-result")}[data-mail=sent]`);
    await closeDialog(office);
    await tab(office, "invitations");
    // Straight away: a new link, but no second email within a minute.
    await office.click(id("resend"));
    await office.waitForSelector(`${id("resend-dialog")} ${id("link-result")}[data-mail=failed]`);
    await closeDialog(office);
    await sql("update public.institution_invitations set last_sent_at = now() - interval '2 minutes' where email = 'late@mail.test'");
    await office.click(id("resend"));
    await office.waitForSelector(`${id("resend-dialog")} ${id("link-result")}[data-mail=sent]`);
    const second = await office.inputValue(id("invitation-link"));
    assert(first !== second, "the same link was sent again");
    await closeDialog(office);
    await shot(office, "14-invitations");
    await go(other, first);
    await state(other, "invalid");
    await shot(other, "15-invalid");
    await sql("update public.institution_invitations set expires_at = now() - interval '1 hour', created_at = now() - interval '20 days' where email = 'late@mail.test'");
    await go(other, second);
    await state(other, "expired");
    await shot(other, "16-expired");
    await office.selectOption(id("filter-status"), "expired");
    await office.click(id("cancel-invitation"));
    await confirm(office);
    await go(other, second);
    await state(other, "revoked");
    await go(other, "/college/invitation/#t=123");
    await state(other, "invalid");
  });
  const CSV = [
    "email,name,roll_number,department,academic_year,role",
    "asha@mail.test,Asha Rao,ECE-001,ECE,2026-27,institution_admin",
    "bala@mail.test,Bala K,ECE-002,ECE,2026-27,student",
    "not-an-email,Chitra,ECE-003,ECE,2026-27,student",
    "asha@mail.test,Asha Again,ECE-004,ECE,2026-27,student",
    "dev@mail.test,Dev,ECE-002,ECE,2026-27,student",
    "esha@mail.test,Esha,ECE-005,MECH,2026-27,student",
    "teacher@mail.test,Ravi,ECE-006,ECE,2026-27,student",
    "farid@mail.test,,ECE-007,ECE,2026-27,student",
  ].join("\n");
  const upload = (page, csv, name = "class.csv") => page.setInputFiles(id("csv-input"), { name, mimeType: "text/csv", buffer: Buffer.from(csv) });
  const download = async (page, t) => {
    const [d] = await Promise.all([page.waitForEvent("download"), page.click(id(t))]);
    return fs.readFileSync(await d.path(), "utf8");
  };
  await step("CSV import: sample, preview with every problem, nothing saved before confirming", async () => {
    await tab(office, "students");
    await office.click(id("import-students"));
    await office.waitForSelector(id("import-dialog"));
    await shot(office, "17-import-start");
    const sample = await download(office, "download-sample");
    assert(/email,name,roll_number,department,academic_year/.test(sample), sample);
    await upload(office, "name,roll\nAsha,1");
    await office.waitForSelector(id("import-error"));
    await shot(office, "18-import-refused");
    await upload(office, CSV);
    await office.waitForSelector(`${id("import-report")}[data-committed=false]`);
    await shot(office, "19-import-preview");
    const t = await text(office, id("import-report"));
    assert(t.includes("“role”"), "the ignored role column isn't mentioned");
    const n = await sql("select count(*)::int as n from public.institution_invitations where role = 'student'");
    assert(n[0].n === 0, "the preview saved invitations");
    await office.click("text=/^All rows/");
    return (await office.locator(id("import-row")).evaluateAll((l) => l.map((x) => x.dataset.result))).join(", ");
  });
  await step("CSV import: only good rows are invited, only as students, with a report and emails", async () => {
    await office.click(id("confirm-import"));
    await office.waitForSelector(`${id("import-report")}[data-committed=true]`);
    await office.waitForSelector(`${id("import-mail")}[data-state=sent]`);
    await shot(office, "20-import-report");
    const rows = await sql("select email::text, role::text from public.institution_invitations where status = 'pending' order by email");
    const report = await download(office, "download-report");
    assert(rows.every((r) => r.role === "student"), JSON.stringify(rows));
    assert(!rows.some((r) => /dev@|esha@|farid@|not-an/.test(r.email)), JSON.stringify(rows));
    assert(report.split(/\r?\n/).filter(Boolean).length === 9, `the report has not every row:\n${report}`);
    await mailTo("asha@mail.test");
    await office.click(id("import-done"));
    return rows.map((r) => r.email).join(", ");
  });
  await step("without an email provider, or when it refuses, the links can be downloaded", async () => {
    mailOn = false;
    await office.click(id("import-students"));
    await upload(office, "email,name\ngita@mail.test,Gita");
    await office.click(id("confirm-import"));
    await office.waitForSelector(`${id("import-mail")}[data-state=not_set_up]`);
    const links = await download(office, "download-links");
    assert(/gita@mail\.test,Gita,,http:\/\/\S+#t=[0-9a-f]{64}/.test(links), links);
    await office.click(id("import-done"));
    mailOn = true;
    failMail = true;
    await office.click(id("invite-person"));
    await office.fill("input[name=email]", "hari@mail.test");
    await office.fill("input[name=name]", "Hari");
    await office.click(id("send-invitation"));
    await office.waitForSelector(`${id("link-result")}[data-mail=failed]`);
    failMail = false;
    await closeDialog(office);
  });
  await step("students join; lists filter by department, year, course and search", async () => {
    student = await user("asha@mail.test", "Asha", "Rao");
    await go(student, "/college/");
    await student.waitForSelector(id("my-invitations"));
    await shot(student, "21-my-invitations");
    await student.click(id("accept-invitation"));
    await student.waitForSelector(id("college-card"));
    assert((await student.locator(id("manage-college")).count()) === 0, "a student sees a manage button");
    const bala = await user("bala@mail.test", "Bala", "K");
    await go(bala, linkIn(await mailTo("bala@mail.test")));
    await bala.click(id("invitation-accept"));
    await state(bala, "joined");
    await bala.context().close();
    // Courses are created in a later phase: one is put in the database to test the filter.
    await sql(`insert into public.courses (institution_id, department_id, term_id, code, title, created_by)
      select $1, d.id, t.id, 'EC301', 'Digital Design', u.id from public.departments d, public.academic_terms t, auth.users u
      where d.institution_id = $1 and d.code = 'ECE' and t.institution_id = $1 and u.email = 'office@mit-example.test'`, [collegeId]);
    await sql(`insert into public.course_enrolments (institution_id, course_id, membership_id)
      select $1, c.id, m.id from public.courses c, public.institution_memberships m join auth.users u on u.id = m.user_id
      where c.institution_id = $1 and m.institution_id = $1 and u.email = 'asha@mail.test'`, [collegeId]);
    await go(office, `/college/manage/?id=${collegeId}&tab=students`);
    const rows = office.locator(id("member-row"));
    const count = async (n, what) => {
      for (let i = 0; i < 50 && (await rows.count()) !== n; i++) await office.waitForTimeout(100);
      assert((await rows.count()) === n, `${what}: ${await rows.count()} rows, not ${n}`);
    };
    await count(2, "all");
    await shot(office, "22-students");
    await office.selectOption(id("filter-course"), { index: 1 });
    await count(1, "course");
    await office.selectOption(id("filter-course"), "");
    await office.selectOption(id("filter-department"), { label: "Computer Science" });
    await count(0, "other department");
    await office.selectOption(id("filter-department"), "");
    await office.selectOption(id("filter-academic-year"), "2026-27");
    await count(2, "year");
    await office.fill(id("search"), "ECE-002");
    await count(1, "roll number");
    await office.fill(id("search"), "");
    await count(2, "all again");
  });
  await step("a deactivated member loses access at once and is told; reactivating and editing work", async () => {
    // Typing in the same moment as the form opens, as a slow computer lets happen, must not lose the other fields.
    await office.locator(id("member-row"), { hasText: "asha@mail.test" }).locator(id("edit-member")).evaluate(async (b) => {
      b.click();
      const find = () => document.querySelector("[data-testid=edit-dialog] input[name=roll]");
      for (let i = 0; i < 1000 && !find(); i++) await null;
      const roll = find();
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(roll, "ECE-002");
      roll.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await office.waitForTimeout(100);
    const typed = [await office.inputValue(`${id("edit-dialog")} input[name=name]`), await office.inputValue(`${id("edit-dialog")} input[name=roll]`)];
    assert(typed[0] === "Asha Rao" && typed[1] === "ECE-002", `the form holds ${typed}`);
    await office.click(`${id("edit-dialog")} button[type=submit]`);
    await office.waitForSelector(`${id("edit-dialog")} [role=alert]`);
    await office.fill(`${id("edit-dialog")} input[name=roll]`, "ECE-101");
    await office.click(`${id("edit-dialog")} button[type=submit]`);
    await office.waitForSelector("text=Roll number ECE-101");
    await office.locator(id("member-row"), { hasText: "asha@mail.test" }).locator(id("toggle-member")).click();
    await shot(office, "23-deactivate");
    await confirm(office);
    await mailTo("asha@mail.test", /deactivated/i);
    const seen = await call(student, "academic_my_institutions", {});
    assert(Array.isArray(seen.body) && seen.body.length === 0, "a deactivated student still belongs to the college");
    await office.selectOption(id("filter-status"), "suspended");
    await office.locator(id("member-row"), { hasText: "asha@mail.test" }).locator(id("toggle-member")).click();
    await confirm(office);
    assert((await call(student, "academic_my_institutions", {})).body.length === 1, "reactivating didn't work");
  });
  await step("a department administrator manages the people of that department only", async () => {
    await tab(office, "staff");
    await office.click(id("invite-person"));
    await office.fill("input[name=email]", "hod@mail.test");
    await office.selectOption("select[name=role]", "department_admin");
    await office.click(id("send-invitation"));
    await office.waitForSelector("text=Choose the department.");
    await office.selectOption("select[name=department]", { label: "Computer Science (CSE)" });
    await office.click(id("send-invitation"));
    await office.waitForSelector(`${id("link-result")}[data-mail=sent]`);
    await closeDialog(office);
    const hod = await user("hod@mail.test", "Latha", "Pillai");
    await go(hod, linkIn(await mailTo("hod@mail.test")));
    await hod.click(id("invitation-accept"));
    await state(hod, "joined");
    await hod.click("text=Manage the college");
    await hod.waitForSelector("text=No students yet");
    const tabs = await hod.locator(`${id("manage-nav")} button`).allTextContents();
    assert(tabs.join() === "Students,Teachers and staff,Courses,Invitations,Analytics", `tabs: ${tabs}`);
    assert(!(await call(hod, "academic_overview", { p_institution: collegeId })).ok, "a department administrator reads the college's numbers");
    const r = await call(hod, "academic_create_invitation", { p_institution: collegeId, p_email: "z@mail.test", p_role: "institution_admin" });
    assert(!r.ok, "a department administrator invited a college administrator");
    await hod.context().close();
  });
  await step("students, teachers and other colleges are kept out", async () => {
    for (const p of [student, teacher, other]) {
      await go(p, `/college/manage/?id=${collegeId}`);
      await p.waitForSelector(id("no-access"));
      for (const [fn, args] of [
        ["academic_overview", { p_institution: collegeId }],
        ["academic_list_members", { p_institution: collegeId }],
        ["academic_list_invitations", { p_institution: collegeId }],
        ["academic_create_invitation", { p_institution: collegeId, p_email: "x@mail.test", p_role: "institution_admin" }],
        ["academic_import_students", { p_institution: collegeId, p_rows: [{ email: "x@mail.test", name: "X" }], p_commit: true }],
      ]) assert(!(await call(p, fn, args)).ok, `${fn} was allowed`);
    }
    // The administrator of college B, against college A.
    otherCollege = (await call(other, "academic_apply_institution", { p_name: "Second College", p_country: "India", p_official_email: "o@second.test", p_contact_name: "Someone", p_contact_email: "other@mail.test", p_website: "https://second.test", p_state: "Goa", p_city: "Panaji", p_address: "1 Road", p_type: "college" })).body;
    const ok = await call(semitree, "academic_review_institution", { p_institution: otherCollege, p_status: "approved", p_admin: "applicant" });
    assert(ok.ok, JSON.stringify(ok.body));
    await go(other, `/college/manage/?id=${otherCollege}`);
    await other.waitForSelector(id("overview"));
    await go(other, `/college/manage/?id=${collegeId}`);
    await other.waitForSelector(id("no-access"));
    for (const fn of ["academic_overview", "academic_list_members", "academic_activity"]) assert(!(await call(other, fn, { p_institution: collegeId })).ok, `${fn} crossed colleges`);
  });
  await step("the dashboard counts what is in the database", async () => {
    await go(office, `/college/manage/?id=${collegeId}`);
    await office.waitForSelector(id("overview"));
    const read = async (k) => Number(await office.textContent(id(`count-${k}`)));
    const n = { students: await read("students"), teachers: await read("teachers"), departments: await read("departments"), courses: await read("courses"), pending: await read("pending") };
    const [d] = await sql("select (select count(*)::int from public.institution_memberships where institution_id = $1 and role = 'student' and status = 'active') as students, (select count(*)::int from public.institution_invitations where institution_id = $1 and status = 'pending' and expires_at > now()) as pending", [collegeId]);
    assert(n.students === d.students && n.pending === d.pending && n.teachers === 1 && n.departments === 2 && n.courses === 1, JSON.stringify({ n, d }));
    assert((await text(office, id("active-terms"))).includes("Even semester"), "no active term");
    await shot(office, "24-overview");
    await tab(office, "activity");
    await office.waitForSelector(id("activity-list"));
    await shot(office, "25-activity");
    return JSON.stringify(n);
  });
  await step("details, logo and joining are saved", async () => {
    await tab(office, "settings");
    await office.waitForSelector("input[name=contact_name]");
    await office.fill("input[name=address]", "14 Beach Road");
    await office.click(id("save-details"));
    await office.waitForSelector("text=Saved.");
    await office.setInputFiles(id("logo-input"), { name: "new.png", mimeType: "image/png", buffer: makePng(200, 200) });
    await office.fill("input[name=invitation_days]", "7");
    await office.click(id("save-joining"));
    let r;
    for (let i = 0; i < 50; i++) {
      [r] = await sql("select address, invitation_days, logo_path, (select count(*)::int from storage.objects where bucket_id = 'institution-logos') as files from public.institutions where id = $1", [collegeId]);
      if (r.invitation_days === 7 && r.files === 1) break;
      await office.waitForTimeout(100);
    }
    assert(r.address === "14 Beach Road" && r.invitation_days === 7 && r.files === 1, JSON.stringify(r));
    await shot(office, "26-settings");
  });
  await step("every page fits a phone and a tablet", async () => {
    for (const [name, w] of [["phone", 375], ["tablet", 820]]) {
      await office.setViewportSize({ width: w, height: 800 });
      for (const t of ["overview", "students", "staff", "invitations", "departments", "terms", "activity", "settings"]) {
        await go(office, `/college/manage/?id=${collegeId}&tab=${t}`);
        await office.waitForSelector(id(t));
        await office.waitForLoadState("networkidle");
        await fits(office, `${t} at ${w}`);
        if (["overview", "students", "settings"].includes(t)) await shot(office, `30-${name}-${t}`);
      }
      await go(office, `/college/manage/?id=${collegeId}&tab=students`);
      await office.click(id("import-students"));
      await upload(office, CSV);
      await office.waitForSelector(id("import-report"));
      await fits(office, `import at ${w}`);
      await shot(office, `30-${name}-import`);
      await go(office, "/college/register/");
      await office.waitForSelector(id("register-form"));
      await fits(office, `register at ${w}`);
      await semitree.setViewportSize({ width: w, height: 800 });
      await go(semitree, "/college/review/");
      await semitree.click(id("review-approved"));
      await semitree.waitForSelector(id("review-item"));
      await fits(semitree, `review at ${w}`);
    }
    await office.setViewportSize({ width: 1280, height: 900 });
  });
  await step("a suspended college closes for its administrator", async () => {
    const r = await call(semitree, "academic_review_institution", { p_institution: collegeId, p_status: "suspended", p_note: "Checking the address." });
    assert(r.ok, JSON.stringify(r.body));
    await go(office, `/college/manage/?id=${collegeId}`);
    await office.waitForSelector(`${id("college-closed")}, ${id("no-access")}`);
    assert(!(await call(office, "academic_create_invitation", { p_institution: collegeId, p_email: "y@mail.test", p_role: "faculty" })).ok, "a suspended college still invites");
  });
  await step("Chip Lab works as before for a member", async () => {
    await go(student, "/chip-lab/");
    await student.waitForSelector(id("new-design-form"));
    await student.fill(id("new-design-name"), "Counter");
    await student.click(id("new-design-create"));
    await student.waitForSelector(`${id("hdl-workspace")}[data-ready=true]`, { timeout: 30000 });
  });
  await step("no email key or invitation secret in the site or the database, and no page errors", async () => {
    const files = require("node:child_process").spawnSync("grep", ["-rlE", "RESEND|api\\.resend\\.com|re_[A-Za-z0-9]{16}", path.join(OUT, "_next"), path.join(OUT, "college")], { encoding: "utf8" }).stdout.trim();
    assert(!files, `mail settings in ${files}`);
    const secret = linkIn(await mailTo("bala@mail.test")).split("#t=")[1];
    const db = JSON.stringify(await sql("select (select json_agg(t) from private.academic_invitation_tokens t) a, (select json_agg(t) from public.institution_invitations t) b, (select json_agg(t) from public.academic_audit_log t) c"));
    assert(!db.includes(secret), "an invitation secret is stored readable");
    assert(!errors.length, errors.slice(0, 5).join("\n"));
  });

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
