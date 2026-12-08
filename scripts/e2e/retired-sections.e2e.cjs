/* eslint-disable */
/**
 * Browser acceptance test: Explore India and Industry removed (2026-12-08).
 *
 *   NEXT_PUBLIC_LAB_ENABLED=true npm run build && npm run e2e:retired
 *
 * Checks the header, mobile menu and footer no longer list them, the old URLs
 * forward to the homepage, the homepage has none of their blocks, no built page
 * links into a removed route, and Opportunities, Learn, Labs, Projects and
 * Quizzes still load. Screenshots go to /tmp/semitree-retired (or SHOTS).
 */
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const { chromium } = require("playwright");

const OUT = path.resolve(__dirname, "../../out");
const SHOTS = process.env.SHOTS || "/tmp/semitree-retired";
const RETIRED = /^\/(india|industry|companies|suppliers|ecosystem|events|semiconductors\/testing\/india)([/#?]|$)/;
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml", ".txt": "text/plain", ".png": "image/png", ".woff2": "font/woff2" };
function serve() {
  const server = http.createServer((req, res) => {
    const p = decodeURIComponent(new URL(req.url, "http://x").pathname);
    let file = path.join(OUT, p);
    if (!file.startsWith(OUT)) return res.writeHead(403).end();
    if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, "index.html");
    if (!fs.existsSync(file)) return res.writeHead(404).end("not found");
    res.writeHead(200, { "content-type": TYPES[path.extname(file)] ?? "application/octet-stream" });
    fs.createReadStream(file).pipe(res);
  });
  return new Promise((r) => server.listen(0, "127.0.0.1", () => r(server)));
}
const results = [];
async function step(name, fn) {
  try {
    const detail = await fn();
    results.push({ name, ok: true });
    console.log(`  ✓ ${name}${detail ? ` — ${detail}` : ""}`);
  } catch (err) {
    results.push({ name, ok: false });
    console.log(`  ✗ ${name} — ${err && err.message ? err.message : err}`);
  }
}
const assert = (c, m) => {
  if (!c) throw new Error(m);
};
const BANNED = /Explore India|Discover India|SEMICON India|India semiconductor today/i;

(async () => {
  fs.mkdirSync(SHOTS, { recursive: true });
  const server = await serve();
  const base = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch();
  const desk = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  desk.on("pageerror", (e) => errors.push(e.message));

  await step("desktop header lists Learn, 3D Labs, Projects, Quizzes, Opportunities only", async () => {
    await desk.goto(base + "/");
    const nav = (await desk.locator("header").innerText()).replace(/\s+/g, " ");
    for (const l of ["Learn", "3D Labs", "Projects", "Quizzes", "Opportunities"]) assert(nav.includes(l), `missing ${l}`);
    assert(!/Explore India|Industry/.test(nav), nav);
    return nav.slice(0, 120);
  });
  await step("footer has no Explore India or Industry links", async () => {
    const f = await desk.locator("footer").innerText();
    assert(!/Explore India|\bIndustry\b|India and industry|Company directory/.test(f), f.slice(0, 200));
    const hrefs = await desk.locator("footer a").evaluateAll((as) => as.map((a) => new URL(a.href).pathname));
    assert(hrefs.includes("/opportunities/") || hrefs.includes("/opportunities"), "Opportunities missing from footer");
    assert(!hrefs.some((h) => RETIRED.test(h)), hrefs.join(","));
  });
  await step("homepage has no India/Industry/SEMICON blocks", async () => {
    const body = await desk.locator("main").innerText();
    assert(!BANNED.test(body), body.match(BANNED)?.[0]);
    for (const id of ["india-today-h", "india-map-h", "value-chain-h", "ecosystem-stats-h"]) assert((await desk.locator(`#${id}`).count()) === 0, id);
    const hrefs = await desk.locator("a").evaluateAll((as) => as.map((a) => new URL(a.href).pathname));
    assert(!hrefs.some((h) => RETIRED.test(h)), hrefs.filter((h) => RETIRED.test(h)).join(","));
    await desk.screenshot({ path: `${SHOTS}/home-desktop.png`, fullPage: true });
    const sections = await desk.locator("main section h2").allTextContents();
    return sections.join(" | ");
  });

  for (const [name, vp] of [["tablet", { width: 820, height: 1180 }], ["phone", { width: 390, height: 844 }]]) {
    await step(`${name}: menu has no Explore India or Industry; layout has no horizontal overflow`, async () => {
      const p = await browser.newPage({ viewport: vp });
      await p.goto(base + "/");
      const overflow = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      assert(overflow <= 1, `overflow ${overflow}px`);
      const toggle = p.locator("button[aria-label='Open menu']");
      if (await toggle.isVisible()) {
        await toggle.click();
        await p.waitForTimeout(300);
        const menu = (await p.locator("nav[aria-label=Primary]").last().innerText()).replace(/\s+/g, " ");
        assert(!/Explore India|Industry/.test(menu), menu);
        assert(/Opportunities/.test(menu), "Opportunities missing: " + menu);
        await p.screenshot({ path: `${SHOTS}/menu-${name}.png` });
        await p.locator("button[aria-label='Close menu']").click();
      }
      await p.screenshot({ path: `${SHOTS}/home-${name}.png`, fullPage: true });
      await p.close();
    });
  }

  for (const old of ["/india/", "/india/states/gujarat/", "/industry/", "/industry/companies/", "/industry/companies/tata-electronics/", "/industry/map/", "/industry/map/india/", "/companies/", "/suppliers/", "/ecosystem/", "/events/", "/events/semicon-india-2026/", "/semiconductors/testing/india/"]) {
    await step(`${old} forwards to the homepage`, async () => {
      const r = await desk.goto(base + old);
      assert(r.status() === 200, `status ${r.status()}`);
      const html = await r.text();
      assert(/<meta name="robots" content="noindex/.test(html), "not noindex");
      await desk.waitForURL((u) => u.pathname === "/", { timeout: 10000 });
      assert((await desk.locator("main h1").first().innerText()).length > 0, "blank homepage");
    });
  }

  await step("no built page links into a removed route", async () => {
    const bad = [];
    const walk = (d) => {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        const f = path.join(d, e.name);
        if (e.isDirectory()) walk(f);
        else if (e.name.endsWith(".html")) {
          const html = fs.readFileSync(f, "utf8");
          for (const m of html.matchAll(/href="([^"]+)"/g)) if (RETIRED.test(m[1])) bad.push(`${path.relative(OUT, f)} → ${m[1]}`);
        }
      }
    };
    walk(OUT);
    assert(bad.length === 0, bad.slice(0, 5).join("; "));
  });
  await step("sitemap and search index have no removed routes", async () => {
    const sm = fs.readFileSync(path.join(OUT, "sitemap.xml"), "utf8");
    assert(!/semitree\.in\/(india|industry|companies|suppliers|ecosystem|events)\//.test(sm), "sitemap");
    const idx = JSON.parse(fs.readFileSync(path.join(OUT, "search-index.json"), "utf8"));
    assert(!idx.some((d) => RETIRED.test(d.href)), "search index");
    return `${idx.length} search entries`;
  });

  for (const [pathName, re] of [["/opportunities/", /Opportunit/], ["/opportunities/careers/", /Careers/], ["/opportunities/student/", /Student/], ["/semiconductors/learn/", /./], ["/quizzes/", /./], ["/projects/", /./], ["/lab/", /./], ["/labs/inside-a-chip/", /./], ["/supply-chain/", /./], ["/semiconductors/ecosystem/", /ecosystem/i]]) {
    await step(`${pathName} still loads`, async () => {
      const r = await desk.goto(base + pathName);
      assert(r.status() === 200, `status ${r.status()}`);
      await desk.waitForTimeout(200);
      assert(new URL(desk.url()).pathname === pathName, `moved to ${desk.url()}`);
      const h1 = await desk.locator("h1").first().innerText({ timeout: 10000 });
      assert(re.test(h1), h1);
      return h1;
    });
  }
  await step("no page errors", async () => assert(errors.length === 0, errors.slice(0, 3).join("; ")));

  await browser.close();
  server.close();
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - failed}/${results.length} checks passed. Screenshots: ${SHOTS}`);
  process.exit(failed ? 1 : 0);
})();
