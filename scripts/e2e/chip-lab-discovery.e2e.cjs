/* eslint-disable */
/**
 * Browser test of the way to Chip Lab: finding it on the site, the public overview, signing in, and what signed-in
 * people see instead (scenarios A to D of the brief). Real migrations and row-level security on a throwaway PostgreSQL.
 *
 *   npm run build:accounts-e2e && npm run e2e:chip-lab-discovery        (SHOTS_DIR=<dir> keeps screenshots)
 *
 * Access to Chip Lab's data without a session, and between users, is covered by chip-lab-auth.e2e.cjs.
 */
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const { chromium } = require("playwright");
const { startMockSupabase } = require("./mock-supabase.cjs");
const { answerLocation } = require("./answer-location.cjs");
const { assertBranded } = require("./branding-check.cjs");

const OUT = path.resolve(__dirname, "../../out");
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".webp": "image/webp", ".woff2": "font/woff2", ".wasm": "application/wasm", ".xml": "application/xml", ".txt": "text/plain" };
const SIZES = [["desktop", 1440, 900], ["laptop", 1024, 768], ["tablet", 768, 1024], ["phone", 390, 844], ["small phone", 320, 640]];
const T = (id) => `[data-testid=${id}]`;
const results = [];
const assert = (c, m) => {
  if (!c) throw new Error(m);
};
async function step(name, fn) {
  try {
    const d = await fn();
    results.push(true);
    console.log(`  ✓ ${name}${d ? ` — ${d}` : ""}`);
  } catch (e) {
    results.push(false);
    console.log(`  ✗ ${name} — ${e.message}`);
  }
}

(async () => {
  if (!fs.existsSync(path.join(OUT, "chip-lab/index.html"))) {
    console.error("out/chip-lab/ is missing: npm run build:accounts-e2e first.");
    process.exit(2);
  }
  const mock = await startMockSupabase(54398);
  const server = http.createServer((req, res) => {
    let file = path.join(OUT, decodeURIComponent(new URL(req.url, "http://x").pathname));
    if (!file.startsWith(OUT)) return res.writeHead(403).end();
    if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, "index.html");
    if (!fs.existsSync(file)) return res.writeHead(404).end("not found");
    res.writeHead(200, { "content-type": TYPES[path.extname(file)] ?? "application/octet-stream" });
    fs.createReadStream(file).pipe(res);
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const BASE = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch();
  const errors = [];
  const newPage = async (opts = {}) => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: process.env.SHOTS_DIR ? 2 : 1, ...opts });
    // Google's script is never fetched in a test. A stand-in takes the events the site would send it.
    await ctx.route(/googletagmanager|google-analytics/, (r) => r.abort());
    const page = await ctx.newPage();
    answerLocation(page);
    page.setDefaultTimeout(20000);
    page.on("pageerror", (e) => errors.push(`${page.url()}: ${e.message}`));
    page.on("console", (m) => m.type() === "error" && !/Failed to load resource|ERR_FAILED/.test(m.text()) && errors.push(`${page.url()}: ${m.text()}`));
    return page;
  };
  const go = (page, p) => page.goto(BASE + p, { waitUntil: "domcontentloaded" });
  const at = (page, p) => page.waitForURL((u) => u.pathname + u.search === p);
  const shot = async (page, name, full = false) => {
    if (!process.env.SHOTS_DIR) return;
    fs.mkdirSync(process.env.SHOTS_DIR, { recursive: true });
    if (full) {
      // Pictures further down load when they come near the screen.
      await page.evaluate(async () => {
        for (let y = 0; y < document.body.scrollHeight; y += 500) {
          window.scrollTo(0, y);
          await new Promise((r) => setTimeout(r, 60));
        }
        window.scrollTo(0, 0);
      });
      await page.waitForTimeout(200);
    }
    await page.screenshot({ path: path.join(process.env.SHOTS_DIR, `${name}.png`), fullPage: full });
  };
  /** The Chip Lab events sent to Google Analytics on this page since it loaded (gtag puts its arguments in dataLayer). */
  const sent = (page) => page.evaluate(() => (window.dataLayer ?? []).filter((e) => e[0] === "event").map((e) => ({ name: e[1], ...e[2] })));
  const names = async (page) => (await sent(page)).map((e) => e.name);
  const signedOut = (page) => page.waitForSelector(T("header-sign-in"));
  const html = (p) => fs.readFileSync(path.join(OUT, p, "index.html"), "utf8");

  const page = await newPage();

  // ---------------------------------------------------------------- a new visitor
  await step("homepage: the headline and both buttons are there, and Explore opens the public overview", async () => {
    await go(page, "/");
    await signedOut(page);
    const card = page.locator(T("home-chip-lab"));
    assert((await card.locator("h2").innerText()) === "Explore Semiconductor Design and Verification with Chip Lab", "headline");
    assert((await card.locator(T("home-chip-lab-sign-in")).innerText()) === "Sign in to Chip Lab", "sign-in button");
    const y = (await page.locator(T("home-chip-lab-explore")).boundingBox()).y;
    assert(y < 900, `the button is below the first screen (${Math.round(y)}px)`);
    await shot(page, "home-desktop", false);
    await page.click(T("home-chip-lab-explore"));
    await at(page, "/chip-lab/");
    await page.waitForSelector(T("chip-lab-intro"));
    return `button at ${Math.round(y)}px of 900`;
  });
  await step("overview: the brief's sections, honest statuses, no login, no tool names", async () => {
    const h = await page.locator(`${T("chip-lab-intro")} h1, ${T("chip-lab-intro")} h2`).allInnerTexts();
    for (const x of ["Semitree Chip Lab", "What you can do in Chip Lab", "How it works", "Chip Lab, coming to your desktop", "Ready to explore Chip Lab?"]) assert(h.includes(x), `missing "${x}": ${h}`);
    const cards = await page.locator(`#capabilities h3`).allInnerTexts();
    assert(cards.join() === "RTL Studio,Simulation Studio,Project Workspace", cards.join());
    const available = await page.locator("#capabilities").innerText();
    assert(!/UVM|assertion|coverage/i.test(available), "an unavailable feature is among the available ones");
    assert(/UVM[\s\S]*Not available yet/.test(await page.locator(T("chip-lab-not-yet")).innerText()), "UVM isn't marked as unavailable");
    const desktop = (await page.locator(`${T("desktop-apps-notice")} li`).allInnerTexts()).map((t) => t.replace(/\s+/g, " "));
    assert(desktop.join() === "Windows Coming Soon,macOS Coming Soon", desktop.join());
    assert(!(await page.locator(`${T("desktop-apps-notice")} :is(a, button)`).count()), "the desktop section has something to click");
    assert(!(await page.locator(T("new-design-form")).count()), "the workspace is shown");
    await assertBranded(page, "Chip Lab overview");
    const broken = await page.evaluate(async () => {
      const imgs = [...document.querySelectorAll("[data-testid=chip-lab-intro] img")];
      for (const i of imgs) i.loading = "eager";
      await Promise.all(imgs.map((i) => i.decode().catch(() => {})));
      return imgs.filter((i) => !i.naturalWidth || !i.alt).length + (imgs.length ? 0 : 1);
    });
    assert(!broken, "a picture is missing or has no alt text");
  });
  await step("overview: Explore goes to the capabilities on the same page", async () => {
    await page.click(T("chip-lab-explore"));
    await page.waitForFunction(() => Math.abs(document.querySelector("#capabilities").getBoundingClientRect().top) < 200);
    assert(new URL(page.url()).pathname === "/chip-lab/", page.url());
  });
  await step("navigation: one Chip Lab item in the header, the phone menu and the footer, on every kind of page", async () => {
    const isLab = (sel) => page.locator(sel).evaluateAll((a) => a.filter((x) => new URL(x.href).pathname === "/chip-lab/").length);
    const where = ["/", "/semiconductors/learn/", "/semiconductors/learn/mosfet/", "/manufacturing/", "/supply-chain/", "/opportunities/", "/semiconductors/tools/", "/about/", "/privacy/", "/chip-lab/"];
    for (const p of where) {
      await page.setViewportSize({ width: 1440, height: 900 });
      await go(page, p);
      await signedOut(page);
      assert((await isLab("header nav a")) === 1, `${p}: header`);
      assert((await isLab("footer a")) === 1, `${p}: footer`);
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await go(page, "/about/");
    await signedOut(page);
    await page.click("[aria-label='Open menu']");
    assert((await isLab("#mobile-nav-panel a")) === 1, "phone menu");
    await shot(page, "menu-phone");
    await page.locator("#mobile-nav-panel a", { hasText: "Chip Lab" }).click();
    await at(page, "/chip-lab/");
    await page.waitForSelector(T("chip-lab-intro"));
    await page.setViewportSize({ width: 1440, height: 900 });
    return `${where.length} pages`;
  });
  await step("lessons: the ones about chip design link to the overview, the others don't", async () => {
    const yes = ["/semiconductors/learn/rtl/", "/semiconductors/learn/verilog-introduction/", "/semiconductors/learn/flip-flops/", "/semiconductors/learn/category/vlsi-design/", "/semiconductors/design/", "/explore/"];
    const no = ["/semiconductors/learn/lithography/", "/semiconductors/learn/packaging/", "/semiconductors/learn/india-semiconductor-mission/", "/semiconductors/learn/category/manufacturing/", "/manufacturing/"];
    for (const p of yes) assert((html(p).match(/data-testid="chip-lab-cta"/g) ?? []).length === 1, `${p}: no link`);
    for (const p of no) assert(!html(p).includes('data-testid="chip-lab-cta"'), `${p}: has the link`);
    await go(page, yes[1]);
    await signedOut(page);
    await page.locator(T("chip-lab-cta")).scrollIntoViewIfNeeded();
    await shot(page, "lesson-desktop");
    await page.click(T("chip-lab-cta"));
    await at(page, "/chip-lab/");
  });
  await step("search engines: the overview is in the HTML and the sitemap; every other Chip Lab page is noindex", async () => {
    const h = html("/chip-lab/");
    assert(/<h1[^>]*>Semitree /.test(h) && /What you can do in Chip Lab/.test(h), "the overview isn't in the page's HTML");
    assert(h.includes("<title>Semitree Chip Lab | Semiconductor RTL Design and Simulation</title>"), "title");
    assert((h.match(/name="description"/g) ?? []).length === 1 && (h.match(/rel="canonical"/g) ?? []).length === 1, "description or canonical not exactly once");
    assert(/rel="canonical" href="https:\/\/[^"]+\/chip-lab\/"/.test(h) && !/noindex/.test(h.split("</head>")[0]), "canonical or robots");
    const map = [...fs.readFileSync(path.join(OUT, "sitemap.xml"), "utf8").matchAll(/<loc>[^<]*(\/chip-lab\/[^<]*)<\/loc>/g)].map((m) => m[1]);
    assert(map.join() === "/chip-lab/", `sitemap: ${map}`);
    for (const p of ["design", "project", "shared", "sign-in", "licences"]) assert(/name="robots" content="noindex/.test(html(`/chip-lab/${p}/`)), `${p} can be indexed`);
  });
  await step("every size: homepage, overview and sign-in page don't scroll sideways", async () => {
    for (const [name, width, height] of SIZES) {
      await page.setViewportSize({ width, height });
      for (const [what, p, sel] of [["home", "/", "home-chip-lab"], ["overview", "/chip-lab/", "chip-lab-intro"], ["sign-in", "/chip-lab/sign-in/", "chip-lab-login"]]) {
        await go(page, p);
        await page.waitForSelector(T(sel));
        const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        assert(over <= 0, `${what} ${name}: ${over}px too wide`);
        await shot(page, `${what}-${name.replace(" ", "-")}`, true);
      }
    }
    await page.setViewportSize({ width: 1440, height: 900 });
    return SIZES.map((s) => s[1]).join(", ");
  });
  await step("sign-in page: Google, the desktop note, a way back to Semitree and to the overview", async () => {
    await go(page, "/chip-lab/sign-in/");
    for (const id of ["google-sign-in", "desktop-apps-notice", "back-to-semitree", "chip-lab-learn-more"]) await page.waitForSelector(T(id));
    await page.click(T("back-to-semitree"));
    await at(page, "/");
  });

  // ---------------------------------------------------------------- signing in
  await step("Sign in with Google on the overview: consent, first-time profile, then the workspace", async () => {
    await go(page, "/chip-lab/");
    await page.waitForFunction(() => document.querySelector("[data-testid=overview-google-sign-in]:not([disabled])"));
    await signedOut(page);
    assert((await names(page)).filter((n) => n === "chip_lab_overview_viewed").length === 1, `events: ${await names(page)}`);
    await page.click(T("overview-google-sign-in"));
    await page.waitForURL(/\/account\/onboarding\/\?next=%2Fchip-lab%2F/);
    await page.waitForFunction(() => (window.dataLayer ?? []).some((e) => e[1] === "chip_lab_signed_in"));
    const ok = (await sent(page)).filter((e) => e.name === "chip_lab_signed_in");
    assert(ok.length === 1 && ok[0].method === "google", JSON.stringify(ok));
    await mock.pool.query("update public.profiles set username = 'gita_l', onboarding_completed = true");
    await go(page, "/chip-lab/");
    await page.waitForSelector(T("new-design-form"));
    assert(!(await page.locator(`${T("desktop-apps-notice")}, ${T("chip-lab-intro")}`).count()), "the overview is still there");
    assert((await names(page)).includes("chip_lab_first_opened"), "first visit not counted");
    await go(page, "/chip-lab/");
    await page.waitForSelector(T("new-design-form"));
    assert(!(await names(page)).includes("chip_lab_first_opened"), "the second visit counted as the first");
  });
  await step("signed in: the header, footer and homepage go straight to the workspace, with no login screen", async () => {
    for (const sel of ["header nav a", "footer a"]) {
      await go(page, "/about/");
      await page.waitForSelector(T("user-menu"));
      const seen = [];
      const on = (f) => f === page.mainFrame() && seen.push(new URL(f.url()).pathname);
      page.on("framenavigated", on);
      await page.locator(sel, { hasText: /^Chip Lab$/ }).click();
      await page.waitForSelector(T("new-design-form"));
      page.off("framenavigated", on);
      assert(seen.every((p) => p === "/chip-lab/"), `went through ${seen}`);
    }
    await go(page, "/");
    await page.waitForSelector(T("home-chip-lab-open"));
    assert(!(await page.locator(T("home-chip-lab-sign-in")).count()), "the homepage still asks to sign in");
    await page.click(T("home-chip-lab-open"));
    await page.waitForSelector(T("new-design-form"));
    await shot(page, "workspace-desktop");
  });
  await step("signed in: opening /chip-lab/ never shows the overview, not even for a moment", async () => {
    await page.addInitScript(() => {
      window.__intro = 0;
      const look = () => {
        const e = document.querySelector("[data-testid=chip-lab-intro]");
        if (e && e.getClientRects().length) window.__intro++;
        requestAnimationFrame(look);
      };
      look();
    });
    await go(page, "/chip-lab/");
    await page.waitForSelector(T("new-design-form"));
    const n = await page.evaluate(() => window.__intro);
    assert(n === 0, `visible for ${n} frames`);
    assert(!(await page.evaluate(() => document.documentElement.classList.contains("chip-lab-opening"))), "the class stayed");
  });
  let design;
  await step("signed in: a design is made and is in Saved designs", async () => {
    await page.fill(T("new-design-name"), "Kept design");
    await page.click(T("new-design-create"));
    await page.waitForURL(/\/chip-lab\/design\/\?id=/);
    design = new URL(page.url()).searchParams.get("id");
    await go(page, "/chip-lab/");
    await page.waitForSelector("text=Kept design");
  });

  // ---------------------------------------------------------------- signed out, opening protected pages
  await step("signed out: protected pages go to sign-in and back, with the query and fragment kept", async () => {
    const guest = await newPage();
    const want = `/chip-lab/design/?id=${design}&studio=sim&show=history#top`;
    await go(guest, `/chip-lab/project/?id=${design}`);
    await guest.waitForURL(/\/chip-lab\/sign-in\//);
    assert(new URL(guest.url()).searchParams.get("next") === `/chip-lab/project/?id=${design}`, guest.url());
    await go(guest, want);
    await guest.waitForURL(/\/chip-lab\/sign-in\//);
    assert(new URL(guest.url()).searchParams.get("next") === want, guest.url());
    const html = await guest.content();
    assert(!html.includes("Kept design"), "the design's name reached a visitor");
    await guest.click(T("google-sign-in"));
    // Simulation Studio takes its own parameters out of the address once it has read them, so look at what was asked for.
    await guest.waitForURL((u) => u.pathname === "/chip-lab/design/" && u.searchParams.get("id") === design);
    await guest.waitForSelector(T("sim-studio"));
    await guest.context().close();
  });
  await step("an old session cookie that no longer works still leaves a visitor on the overview", async () => {
    const guest = await newPage();
    await guest.context().addCookies([{ name: "sb-127-auth-token", value: "not-a-session", url: BASE }]);
    await go(guest, "/chip-lab/");
    await guest.waitForSelector(T("chip-lab-intro"), { state: "visible" });
    await guest.context().close();
  });
  await step("without JavaScript the overview can still be read", async () => {
    const plain = await newPage({ javaScriptEnabled: false });
    await go(plain, "/chip-lab/");
    assert(await plain.locator("h1", { hasText: "Semitree Chip Lab" }).isVisible(), "no overview");
    await plain.context().close();
  });

  // ---------------------------------------------------------------- analytics
  await step("analytics: each step is counted once, with nothing personal in it", async () => {
    const guest = await newPage();
    await go(guest, "/about/");
    await signedOut(guest);
    await guest.waitForFunction(() => !!window.gtag);
    await guest.locator("header nav a", { hasText: /^Chip Lab$/ }).click();
    await guest.waitForSelector(T("chip-lab-intro"));
    await guest.click(T("chip-lab-start"));
    await guest.waitForSelector(T("chip-lab-login"));
    await guest.fill(T("code-email"), "secret.person@example.test");
    await guest.click(T("email-send-code"));
    await guest.waitForSelector(T("email-verify-form"));
    await guest.fill(T("code-input"), mock.emails.filter((e) => e.to === "secret.person@example.test").pop().code);
    await guest.click(T("email-verify"));
    await guest.waitForURL(/\/account\/onboarding\//);
    const ev = await sent(guest);
    const got = ev.map((e) => e.name).join();
    assert(got === "chip_lab_nav_clicked,chip_lab_overview_viewed,chip_lab_sign_in_clicked,chip_lab_sign_in_started,chip_lab_signed_in", got);
    const all = JSON.stringify(ev);
    assert(!/secret|example\.test|\?|next=/.test(all), all);
    await guest.context().close();
    return got;
  });
  await step("no page errors", async () => assert(!errors.length, errors.slice(0, 5).join("\n")));

  await browser.close();
  server.close();
  await mock.stop();
  const ok = results.filter(Boolean).length;
  console.log(`\n${ok}/${results.length} checks passed`);
  process.exit(ok === results.length ? 0 : 1);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
