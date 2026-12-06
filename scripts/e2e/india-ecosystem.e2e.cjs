/* eslint-disable */
/**
 * Browser acceptance test for Phase 11: India ecosystem.
 *
 *   NEXT_PUBLIC_LAB_ENABLED=true npm run build && npm run e2e:india
 *
 * Acceptance: a student can move from a technical learning topic to relevant Indian companies, industry segments and career pathways.
 */
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const { chromium } = require("playwright");

const OUT = path.resolve(__dirname, "../../out");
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

(async () => {
  const server = await serve();
  const base = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch();
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  const go = async (p) => {
    await page.goto(base + p, { waitUntil: "load" });
    await page.waitForTimeout(250);
  };

  await step("explorer lists entries with status, source and verification date", async () => {
    await go("/industry/map/india/");
    const rows = page.locator("[data-testid=explorer-row]");
    const n = await rows.count();
    assert(n >= 15, `only ${n} rows`);
    const text = (await page.locator("[data-testid=explorer-table]").innerText()).toLowerCase();
    for (const h of ["Company", "Location", "Status", "Source", "Last verified"]) assert(text.includes(h.toLowerCase()), `no column ${h}`);
    const statuses = new Set(await rows.evaluateAll((els) => els.map((e) => e.getAttribute("data-status"))));
    assert(statuses.has("operational") && statuses.has("under-construction"), `statuses ${[...statuses]}`);
    return `${n} rows`;
  });
  await step("explorer filters by segment and status, and says so when a segment is empty", async () => {
    await page.locator("[data-testid=seg-osat]").click();
    const segs = new Set(await page.locator("[data-testid=explorer-row]").evaluateAll((els) => els.map((e) => e.getAttribute("data-segment"))));
    assert(segs.size === 1 && segs.has("osat"), `segments ${[...segs]}`);
    await page.locator("[data-testid=status-under-construction]").click();
    const st = new Set(await page.locator("[data-testid=explorer-row]").evaluateAll((els) => els.map((e) => e.getAttribute("data-status"))));
    assert(st.size <= 1 && (st.size === 0 || st.has("under-construction")), "status filter");
    await page.locator("[data-testid=seg-materials]").click();
    await page.locator("[data-testid=status-all]").click();
    const empty = await page.locator("[data-testid=explorer-empty]").count();
    const rows = await page.locator("[data-testid=explorer-row]").count();
    assert(empty === 1 || rows > 0, "neither rows nor an empty message");
    return `materials rows ${rows}`;
  });
  await step("a link from a career role opens the explorer on that segment", async () => {
    await go("/industry/map/india/?segment=atmp#explorer");
    const segs = new Set(await page.locator("[data-testid=explorer-row]").evaluateAll((els) => els.map((e) => e.getAttribute("data-segment"))));
    assert(segs.size === 1 && segs.has("atmp"), `segments ${[...segs]}`);
  });

  await step("photolithography lesson shows equipment, companies, roles and India", async () => {
    await go("/semiconductors/learn/lithography/");
    const p = page.locator("[data-testid=industry-connection]");
    assert((await p.count()) === 1, "no panel");
    assert((await p.locator("[data-testid=industry-equipment] >> *").count()) > 0, "no equipment");
    assert((await p.locator("[data-testid=industry-companies] a").count()) > 0, "no companies");
    assert((await p.locator("[data-testid=industry-roles] a").count()) > 0, "no roles");
    assert(/Photolithography/.test(await p.innerText()), "topic");
  });
  await step("packaging lesson shows ATMP and OSAT entries and the packaging engineer", async () => {
    await go("/semiconductors/learn/packaging/");
    const p = page.locator("[data-testid=industry-connection]");
    const txt = await p.innerText();
    assert(/ATMP facilities in India/.test(txt) && /OSAT in India/.test(txt), "segment links");
    assert((await p.locator("[data-testid=industry-india] li").count()) > 0, "no Indian entries");
    assert(/Packaging engineer/.test(txt), "no role");
  });
  await step("VLSI lesson shows design centres, EDA companies and design roles", async () => {
    await go("/semiconductors/learn/rtl/");
    const p = page.locator("[data-testid=industry-connection]");
    const txt = await p.innerText();
    assert(/RTL design engineer/.test(txt) && /Verification engineer/.test(txt), "roles");
    assert(/Design centres in India/.test(txt), "design centres link");
    assert((await p.locator("[data-testid=industry-companies] a").count()) > 0, "no EDA companies");
  });
  await step("acceptance: from the lesson to an Indian segment and a career role", async () => {
    await go("/semiconductors/learn/packaging/");
    await page.locator("[data-testid=industry-connection] a", { hasText: "ATMP facilities in India" }).click();
    await page.waitForSelector("[data-testid=explorer-row]");
    const segs = new Set(await page.locator("[data-testid=explorer-row]").evaluateAll((els) => els.map((e) => e.getAttribute("data-segment"))));
    assert(segs.size === 1 && segs.has("atmp"), "explorer not on ATMP");
    await go("/semiconductors/learn/packaging/");
    await page.locator("[data-testid=industry-roles] a", { hasText: "Packaging engineer" }).click();
    await page.waitForSelector("#packaging-engineer");
    assert(page.url().endsWith("/opportunities/careers/#packaging-engineer") || page.url().includes("/opportunities/careers"), "career page");
  });

  await step("careers page covers the nine roles with all sections and no salary or vacancy", async () => {
    await go("/opportunities/careers/");
    const ids = ["design-engineer", "verification-engineer", "physical-design-engineer", "dft-engineer", "process-engineer", "equipment-engineer", "packaging-engineer", "test-engineer", "supply-chain-professional"];
    for (const id of ids) assert((await page.locator(`#${id}`).count()) === 1, `no ${id}`);
    const card = (await page.locator("#dft-engineer").innerText()).toLowerCase();
    for (const h of ["What they do", "Skills", "Learning path", "3D labs", "Recommended projects", "Related industry segments"]) assert(card.includes(h.toLowerCase()), `no section ${h}`);
    assert((await page.locator("#dft-engineer [data-testid=role-learning] li").count()) >= 3, "learning path");
    const all = await page.locator("main").innerText();
    assert(!/₹|\bLPA\b|salary|vacanc/i.test(all.replace(/Semitree shows no vacancies and no salaries\./, "")), "salary or vacancy text");
  });

  await step("student opportunities: verified and example items are labelled; none is invented", async () => {
    await go("/opportunities/student/");
    for (const k of ["internship", "workshop", "hackathon", "event", "training", "research"]) assert((await page.locator(`[data-testid=opps-${k}]`).count()) === 1, `no section ${k}`);
    const verified = await page.locator("[data-testid=opportunity][data-verified=true]").count();
    const examples = await page.locator("[data-testid=opportunity][data-verified=false]").count();
    assert(verified >= 5 && examples >= 3, `verified ${verified}, examples ${examples}`);
    assert((await page.locator("[data-testid=opps-internship-none]").count()) === 1, "internship section should say none verified");
    const h = page.locator("[data-testid=opportunity]", { hasText: "SEMICON India Hackathon 2026" });
    assert((await h.getAttribute("data-state")) === "closed", "hackathon state");
    assert(/24 Jul 2026 to 16 Aug 2026/.test(await h.innerText()), "hackathon dates");
    assert((await page.locator("[data-testid=opportunity][data-verified=true] a[href^=https]").count()) === verified, "every verified item links to its source");
  });

  await step("industry projects page maps the five problems to projects", async () => {
    await go("/projects/industry/");
    assert((await page.locator("[data-testid=industry-problem]").count()) === 5, "five problems");
    assert(/educational/i.test(await page.locator("[data-testid=industry-disclaimer]").innerText()), "disclaimer");
    await page.locator("#packaging-visualization a", { hasText: "Open up a chip package" }).click();
    await page.waitForURL(/projects\/build\/open-a-package/);
  });

  await step("no page errors", async () => assert(errors.length === 0, errors.join(" | ").slice(0, 300)));

  await browser.close();
  server.close();
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - failed}/${results.length} checks passed`);
  process.exit(failed ? 1 : 0);
})();
