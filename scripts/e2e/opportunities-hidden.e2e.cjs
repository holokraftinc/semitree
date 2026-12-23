/* eslint-disable */
/**
 * Browser acceptance test: the Opportunities section is hidden (2026-12-23,
 * docs/OPPORTUNITIES_HIDDEN.md).
 *
 *   npm run build && npm run e2e:opportunities-hidden
 *
 * Checks the header, mobile menu, footer and homepage, that old URLs return the
 * 404 page, that no built page, the sitemap or the search index points into the
 * section, and that the rest of the site still loads without errors.
 * Screenshots go to /tmp/semitree-opportunities (or SHOTS).
 */
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const { chromium } = require("playwright");

const OUT = path.resolve(__dirname, "../../out");
const SHOTS = process.env.SHOTS || "/tmp/semitree-opportunities";
const HIDDEN = /^(https:\/\/semitree\.in)?\/opportunities([/#?]|$)/;
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml", ".txt": "text/plain", ".xml": "application/xml", ".png": "image/png", ".woff2": "font/woff2", ".wasm": "application/wasm" };

/** Serves out/ like GitHub Pages: a missing file gets 404.html with status 404. */
function serve() {
  const server = http.createServer((req, res) => {
    const p = decodeURIComponent(new URL(req.url, "http://x").pathname);
    let file = path.join(OUT, p);
    if (!file.startsWith(OUT)) return res.writeHead(403).end();
    if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, "index.html");
    if (!fs.existsSync(file)) {
      res.writeHead(404, { "content-type": "text/html" });
      return fs.createReadStream(path.join(OUT, "404.html")).pipe(res);
    }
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
const PROBLEM_SLUGS = [...fs.readFileSync(path.resolve(__dirname, "../../src/lib/opportunities/opportunities.ts"), "utf8").matchAll(/^\s+slug: "([a-z0-9-]+)"/gm)].map((m) => m[1]);
const GONE = ["/opportunities/", "/opportunities", "/opportunities/careers/", "/opportunities/student/", "/projects/industry/", ...PROBLEM_SLUGS.map((s) => `/opportunities/problems/${s}/`)];

(async () => {
  if (!fs.existsSync(path.join(OUT, "index.html"))) {
    console.error("out/ is missing. Run npm run build first.");
    process.exit(2);
  }
  fs.mkdirSync(SHOTS, { recursive: true });
  const server = await serve();
  const base = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch();
  const errors = [];
  const watch = (p) => {
    p.on("pageerror", (e) => errors.push(`${p.url().replace(base, "")}: ${e.message}`));
    p.on("console", (m) => m.type() === "error" && !/Failed to load resource/.test(m.text()) && errors.push(`console on ${p.url().replace(base, "")}: ${m.text()}`));
    return p;
  };
  const hrefs = (loc) => loc.evaluateAll((as) => as.map((a) => a.getAttribute("href")));
  const desk = watch(await browser.newPage({ viewport: { width: 1440, height: 900 } }));

  await step("desktop header and its menus: no Opportunities, Learn and Quizzes still there", async () => {
    await desk.goto(base + "/");
    const header = desk.locator("header");
    const nav = (await header.innerText()).replace(/\s+/g, " ");
    assert(!/Opportunit|Careers/i.test(nav), nav);
    for (const l of ["Learn", "Quizzes"]) assert(nav.includes(l), `missing ${l}`);
    const triggers = header.locator("nav[aria-label=Primary] button[aria-expanded]");
    for (let i = 0; i < (await triggers.count()); i++) {
      await triggers.nth(i).click();
      const bad = (await hrefs(header.locator("a"))).filter((h) => HIDDEN.test(h));
      assert(bad.length === 0, bad.join(","));
      await desk.keyboard.press("Escape");
    }
    return nav;
  });

  for (const [name, vp] of [["desktop", { width: 1440, height: 900 }], ["tablet", { width: 820, height: 1180 }], ["phone", { width: 390, height: 844 }]]) {
    await step(`${name}: homepage, footer and menu have no Opportunities, no empty section, no sideways scroll`, async () => {
      const p = watch(await browser.newPage({ viewport: vp }));
      await p.goto(base + "/");
      const text = (await p.locator("main").innerText()) + (await p.locator("footer").innerText());
      assert(!/opportunit|problems worth solving|where this learning can take you/i.test(text), text.match(/.*(opportunit|problems worth solving).*/i)?.[0]);
      const bad = (await hrefs(p.locator("a"))).filter((h) => HIDDEN.test(h));
      assert(bad.length === 0, bad.join(","));
      const empty = await p.locator("main section, footer nav").evaluateAll((ss) => ss.filter((s) => s.innerText.trim().length < 15).length);
      assert(empty === 0, `${empty} empty sections`);
      if (name === "desktop") {
        const [cols, items] = await p.locator("footer .grid").first().evaluate((g) => [getComputedStyle(g).gridTemplateColumns.split(" ").length, g.children.length]);
        assert(cols === items, `footer grid has ${cols} columns for ${items} groups`);
      }
      const overflow = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      assert(overflow <= 1, `overflow ${overflow}px`);
      await p.screenshot({ path: `${SHOTS}/home-${name}.png`, fullPage: true });
      const toggle = p.locator("button[aria-label='Open menu']");
      if (await toggle.isVisible()) {
        await toggle.click();
        const menu = p.locator("nav[aria-label=Primary]").last();
        await menu.waitFor();
        await p.waitForTimeout(300);
        const t = (await menu.innerText()).replace(/\s+/g, " ");
        assert(/Learn/.test(t) && !/Opportunit/i.test(t), t);
        await p.screenshot({ path: `${SHOTS}/menu-${name}.png` });
      }
      const h2 = (await p.locator("main section h2").allTextContents()).join(" | ");
      await p.close();
      return h2;
    });
  }

  await step(`${GONE.length} Opportunities URLs return the 404 page`, async () => {
    assert(PROBLEM_SLUGS.length > 0, "no problem slugs found");
    for (const u of GONE) {
      const r = await desk.goto(base + u);
      assert(r.status() === 404, `${u}: ${r.status()}`);
      assert(/Page not found/i.test(await desk.locator("body").innerText()), `${u}: no 404 message`);
    }
  });

  await step("no built file links to or contains an Opportunities page", async () => {
    assert(!fs.existsSync(path.join(OUT, "opportunities")), "out/opportunities exists");
    const bad = [];
    let pages = 0;
    const walk = (d) => {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        const f = path.join(d, e.name);
        if (e.isDirectory()) walk(f);
        else if (e.name.endsWith(".html")) {
          pages++;
          for (const m of fs.readFileSync(f, "utf8").matchAll(/href=\\?"([^"\\]+)/g)) if (HIDDEN.test(m[1])) bad.push(`${path.relative(OUT, f)} → ${m[1]}`);
        }
      }
    };
    walk(OUT);
    assert(bad.length === 0, bad.slice(0, 8).join("; "));
    return `${pages} pages`;
  });

  await step("sitemap and search index have no Opportunities entries", async () => {
    const sm = fs.readFileSync(path.join(OUT, "sitemap.xml"), "utf8");
    assert(!/opportunities/.test(sm), "sitemap");
    const n = (sm.match(/<loc>/g) ?? []).length;
    assert(n > 200, `${n} sitemap URLs`);
    const idx = JSON.parse(fs.readFileSync(path.join(OUT, "search-index.json"), "utf8"));
    assert(!idx.some((d) => HIDDEN.test(d.href)), "search index");
    return `${n} sitemap URLs, ${idx.length} search entries`;
  });

  for (const u of ["/semiconductors/learn/", "/semiconductors/learn/finfet/", "/semiconductors/design/", "/semiconductors/ecosystem/", "/supply-chain/", "/supply-chain/raw-materials/", "/manufacturing/", "/quizzes/", "/submit/", "/explore/", "/about/", "/chip-lab/"]) {
    await step(`${u} still loads`, async () => {
      const r = await desk.goto(base + u);
      assert(r.status() === 200, `status ${r.status()}`);
      const h1 = await desk.locator("h1").first().innerText({ timeout: 10000 });
      assert(h1 && !/not found/i.test(h1), h1);
      return h1;
    });
  }
  await step("no page or console errors", async () => assert(errors.length === 0, errors.slice(0, 5).join("; ")));

  await browser.close();
  server.close();
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - failed}/${results.length} passed`);
  process.exit(failed ? 1 : 0);
})();
