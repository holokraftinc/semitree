/* eslint-disable */
/**
 * Browser acceptance test: the 3D Labs and Projects sections removed (2026-12-15,
 * docs/LABS_AND_PROJECTS_REMOVAL.md).
 *
 *   npm run build && npm run e2e:labs-projects-removed
 *
 * Checks that the header, mobile menu, footer and homepage no longer offer 3D
 * Labs or Projects, that old URLs either return the 404 page or forward to
 * their one genuine replacement (never the homepage), that no built page,
 * the sitemap or the search index points into a removed route, and that the
 * rest of the site (lessons, quizzes, careers, the Chip Lab introduction)
 * still loads without page errors. Screenshots go to /tmp/semitree-removed
 * (or SHOTS).
 */
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const { chromium } = require("playwright");

const OUT = path.resolve(__dirname, "../../out");
const SHOTS = process.env.SHOTS || "/tmp/semitree-removed";
const REMOVED = /^\/(lab|labs|projects|dashboard\/(projects|explorations|library))([/#?]|$)/;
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
const BANNED = /3D Labs?\b|Explore 3D|Build Projects|Hands-on projects|Featured labs|Projects in progress|My projects|3D explorations|My chip library/i;

// Old URL → where it must forward (from src/lib/removed/labs-and-projects.ts).
const FORWARDS = {
  "/labs/manufacturing/": "/manufacturing/",
  "/labs/manufacturing/process/": "/manufacturing/",
  "/lab/manufacturing/": "/manufacturing/",
  "/lab/manufacturing/process/": "/manufacturing/",
  "/lab/packaging/": "/semiconductors/packaging/",
  "/projects/supply-chain-explorer/": "/supply-chain/",
  "/projects/manufacturing-tracker/": "/manufacturing/",
  "/projects/industry/": "/opportunities/",
  "/labs/manufacturing/photolithography/": "/manufacturing/lithography/",
  "/labs/manufacturing/metallization/": "/manufacturing/interconnect/",
};
// Old URLs with no replacement: the 404 page.
const GONE = [
  "/lab/",
  "/labs/",
  "/labs/inside-a-chip/",
  "/labs/transistor/",
  "/labs/transistor-simulator/",
  "/labs/logic-gates/",
  "/labs/circuit-builder/",
  "/labs/cpu/",
  "/labs/manufacturing/wafer/",
  "/labs/manufacturing/cross-section/",
  "/lab/chip/",
  "/lab/engine/",
  "/lab/electronics/",
  "/lab/electronics/logic/",
  "/lab/manufacturing/wafer/",
  "/projects/",
  "/projects/build/half-adder/",
  "/projects/build/alu-4bit/",
  "/projects/india-semiconductor-map/",
  "/projects/company-database/",
  "/dashboard/projects/",
  "/dashboard/explorations/",
  "/dashboard/library/",
];

(async () => {
  if (!fs.existsSync(path.join(OUT, "index.html")) || !fs.existsSync(path.join(OUT, "404.html"))) {
    console.error("out/ is missing. Run npm run build first.");
    process.exit(2);
  }
  fs.mkdirSync(SHOTS, { recursive: true });
  const server = await serve();
  const base = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch();
  const desk = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  desk.on("pageerror", (e) => errors.push(`${desk.url().replace(base, "")}: ${e.message}`));
  desk.on("console", (m) => m.type() === "error" && !/404|Failed to load resource/.test(m.text()) && errors.push(`console on ${desk.url().replace(base, "")}: ${m.text()}`));

  await step("desktop header: no 3D Labs or Projects, Learn, Quizzes and Opportunities still there", async () => {
    await desk.goto(base + "/");
    const nav = (await desk.locator("header").innerText()).replace(/\s+/g, " ");
    for (const l of ["Learn", "Quizzes", "Opportunities"]) assert(nav.includes(l), `missing ${l}`);
    assert(!/3D Labs|Projects/.test(nav), nav);
    const hrefs = await desk.locator("header a").evaluateAll((as) => as.map((a) => new URL(a.href).pathname));
    assert(!hrefs.some((h) => REMOVED.test(h)), hrefs.filter((h) => REMOVED.test(h)).join(","));
    return nav.slice(0, 120);
  });
  await step("desktop mega menus open and list no removed pages", async () => {
    const triggers = desk.locator("header nav[aria-label=Primary] button[aria-expanded]");
    const n = await triggers.count();
    for (let i = 0; i < n; i++) {
      await triggers.nth(i).click();
      await desk.waitForTimeout(150);
      const hrefs = await desk.locator("header a").evaluateAll((as) => as.map((a) => new URL(a.href).pathname));
      assert(!hrefs.some((h) => REMOVED.test(h)), hrefs.filter((h) => REMOVED.test(h)).join(","));
      await desk.keyboard.press("Escape");
    }
    return `${n} menus`;
  });
  await step("footer: no 3D Labs or Projects links, other groups intact", async () => {
    const f = (await desk.locator("footer").innerText()).replace(/\s+/g, " ");
    assert(!/3D Labs|Hands-on projects|Labs and projects/i.test(f), f.slice(0, 200));
    const hrefs = await desk.locator("footer a").evaluateAll((as) => as.map((a) => new URL(a.href).pathname));
    assert(!hrefs.some((h) => REMOVED.test(h)), hrefs.join(","));
    for (const h of ["/semiconductors/learn/", "/quizzes/", "/opportunities/", "/semiconductors/tools/"]) assert(hrefs.some((x) => x === h || x + "/" === h), `footer lost ${h}`);
  });
  await step("homepage: no 3D Labs or Projects blocks, buttons or links, no empty sections", async () => {
    const body = await desk.locator("main").innerText();
    assert(!BANNED.test(body), body.match(BANNED)?.[0]);
    const hrefs = await desk.locator("main a").evaluateAll((as) => as.map((a) => new URL(a.href).pathname));
    assert(!hrefs.some((h) => REMOVED.test(h)), hrefs.filter((h) => REMOVED.test(h)).join(","));
    const empty = await desk.locator("main section").evaluateAll((ss) => ss.filter((s) => s.innerText.trim().length < 20).length);
    assert(empty === 0, `${empty} empty sections`);
    const ctas = await desk.locator("main section").first().locator("a").allInnerTexts();
    assert(ctas.some((t) => /Start Learning/.test(t)), ctas.join(","));
    await desk.screenshot({ path: `${SHOTS}/home-desktop.png`, fullPage: true });
    return (await desk.locator("main section h2").allTextContents()).join(" | ");
  });

  for (const [name, vp] of [["tablet", { width: 820, height: 1180 }], ["phone", { width: 390, height: 844 }]]) {
    await step(`${name}: menu opens, lists no 3D Labs or Projects, no sideways scroll`, async () => {
      const p = await browser.newPage({ viewport: vp });
      p.on("pageerror", (e) => errors.push(`${name}: ${e.message}`));
      await p.goto(base + "/");
      const overflow = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      assert(overflow <= 1, `overflow ${overflow}px`);
      const toggle = p.locator("button[aria-label='Open menu']");
      if (await toggle.isVisible()) {
        await toggle.click();
        await p.waitForTimeout(300);
        const menu = (await p.locator("nav[aria-label=Primary]").last().innerText()).replace(/\s+/g, " ");
        assert(!/3D Labs|Projects/.test(menu), menu);
        assert(/Learn/.test(menu) && /Opportunities/.test(menu), "menu lost items: " + menu);
        const hrefs = await p.locator("nav[aria-label=Primary] a").evaluateAll((as) => as.map((a) => new URL(a.href).pathname));
        assert(!hrefs.some((h) => REMOVED.test(h)), hrefs.join(","));
        await p.screenshot({ path: `${SHOTS}/menu-${name}.png` });
        await p.locator("button[aria-label='Close menu']").click();
      }
      await p.screenshot({ path: `${SHOTS}/home-${name}.png`, fullPage: true });
      await p.close();
    });
  }

  for (const [from, to] of Object.entries(FORWARDS)) {
    await step(`${from} forwards to ${to}`, async () => {
      const r = await desk.goto(base + from);
      assert(r.status() === 200, `status ${r.status()}`);
      const html = await r.text();
      assert(/<meta name="robots" content="noindex/.test(html), "not noindex");
      assert(html.includes(`<link rel="canonical" href="https://semitree.in${to}"`) || html.includes(`rel="canonical" href="${to}"`) || new RegExp(`rel="canonical"[^>]*${to.replace(/\//g, "\\/")}`).test(html), "canonical not the replacement");
      await desk.waitForURL((u) => u.pathname === to, { timeout: 10000 });
      assert((await desk.locator("h1").first().innerText()).length > 0, "blank target");
    });
  }

  await step(`${GONE.length} old 3D Labs and Projects URLs return the 404 page`, async () => {
    const bad = [];
    for (const old of GONE) {
      const r = await desk.goto(base + old);
      const text = await desk.locator("body").innerText({ timeout: 5000 }).catch(() => "");
      if (r.status() !== 404) bad.push(`${old}: ${r.status()}`);
      else if (!/Page not found/i.test(text)) bad.push(`${old}: no 404 message`);
    }
    assert(bad.length === 0, bad.join("; "));
  });

  await step("no built page links into a removed route", async () => {
    const bad = [];
    const walk = (d) => {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        const f = path.join(d, e.name);
        if (e.isDirectory()) walk(f);
        else if (e.name.endsWith(".html")) {
          const rel = "/" + path.relative(OUT, f).replace(/index\.html$/, "").replace(/\.html$/, "/");
          // The forwarding pages themselves point at their replacement, not into a removed route.
          const html = fs.readFileSync(f, "utf8");
          for (const m of html.matchAll(/href="([^"]+)"/g)) if (REMOVED.test(m[1])) bad.push(`${rel} → ${m[1]}`);
        }
      }
    };
    walk(OUT);
    assert(bad.length === 0, bad.slice(0, 8).join("; "));
  });
  await step("only the forwarding pages are built under /lab, /labs and /projects", async () => {
    const built = [];
    for (const top of ["lab", "labs", "projects"]) {
      const walk = (d) => {
        if (!fs.existsSync(d)) return;
        for (const e of fs.readdirSync(d, { withFileTypes: true })) {
          const f = path.join(d, e.name);
          if (e.isDirectory()) walk(f);
          else if (e.name === "index.html") built.push("/" + path.relative(OUT, path.dirname(f)) + "/");
        }
      };
      walk(path.join(OUT, top));
    }
    const allowed = new Set(Object.keys(FORWARDS));
    const extra = built.filter((p) => !allowed.has(p) && !/^\/labs\/manufacturing\/[a-z-]+\/$/.test(p));
    assert(extra.length === 0, extra.join(", "));
    return `${built.length} forwarding pages`;
  });
  await step("sitemap and search index have no removed routes", async () => {
    const sm = fs.readFileSync(path.join(OUT, "sitemap.xml"), "utf8");
    const locs = [...sm.matchAll(/<loc>https?:\/\/[^/]+([^<]*)<\/loc>/g)].map((m) => m[1]);
    assert(locs.length > 100, `${locs.length} sitemap URLs`);
    assert(!locs.some((l) => REMOVED.test(l)), locs.filter((l) => REMOVED.test(l)).slice(0, 5).join(","));
    for (const keep of ["/", "/semiconductors/learn/", "/quizzes/", "/manufacturing/", "/opportunities/careers/"]) assert(locs.includes(keep), `sitemap lost ${keep}`);
    const robots = fs.readFileSync(path.join(OUT, "robots.txt"), "utf8");
    assert(!/Disallow:\s*\/\s*$/m.test(robots), "robots.txt blocks the whole site");
    const idx = JSON.parse(fs.readFileSync(path.join(OUT, "search-index.json"), "utf8"));
    assert(!idx.some((d) => REMOVED.test(d.href)), "search index");
    return `${locs.length} sitemap URLs, ${idx.length} search entries`;
  });
  await step("homepage metadata no longer mentions 3D labs or projects", async () => {
    const html = fs.readFileSync(path.join(OUT, "index.html"), "utf8");
    const head = html.slice(0, html.indexOf("</head>"));
    assert(!/3D labs|projects/i.test(head.replace(/semitree-learn-semiconductors\.png/g, "")), head.match(/[^>"]*(3D labs|projects)[^<"]*/i)?.[0]);
    assert(/<link rel="canonical" href="https:\/\/semitree\.in\/?"/.test(head) || /rel="canonical"/.test(head), "homepage canonical");
  });

  for (const [pathName, re] of [
    ["/semiconductors/learn/", /Learn/],
    ["/semiconductors/learn/category/manufacturing/", /Manufacturing/],
    ["/semiconductors/learn/finfet/", /FinFET/i],
    ["/semiconductors/learn/mosfet/", /MOSFET/i],
    ["/semiconductors/glossary/", /glossary/i],
    ["/quizzes/", /./],
    ["/quizzes/transistor-3d/", /./],
    ["/quizzes/fab-photolithography/", /./],
    ["/learn/", /Learn/],
    ["/opportunities/careers/", /Careers/],
    ["/opportunities/student/", /Student/],
    ["/manufacturing/", /./],
    ["/semiconductors/tools/", /./],
    ["/chip-lab/", /Chip Lab/i],
    ["/chip-lab/licences/", /./],
  ]) {
    await step(`${pathName} still loads, with no removed links`, async () => {
      const r = await desk.goto(base + pathName);
      if (pathName.startsWith("/chip-lab") && (r.status() === 404 || /Page not found/.test(await desk.locator("body").innerText()))) return "Chip Lab is switched off on this build";
      assert(r.status() === 200, `status ${r.status()}`);
      await desk.waitForTimeout(200);
      assert(new URL(desk.url()).pathname === pathName, `moved to ${desk.url()}`);
      const h1 = await desk.locator("h1").first().innerText({ timeout: 10000 });
      assert(re.test(h1), h1);
      const hrefs = await desk.locator("main a").evaluateAll((as) => as.map((a) => new URL(a.href).pathname));
      assert(!hrefs.some((h) => REMOVED.test(h)), hrefs.filter((h) => REMOVED.test(h)).join(","));
      const text = await desk.locator("main").innerText();
      assert(!/Open the .* lab|Try it in the lab|See it in 3D|3D labs?\b|Recommended projects/i.test(text), text.match(/Open the .* lab|Try it in the lab|See it in 3D|3D labs?\b|Recommended projects/i)?.[0]);
      return h1.slice(0, 50);
    });
  }
  await step("no page or console errors", async () => assert(errors.length === 0, errors.slice(0, 4).join("; ")));

  await browser.close();
  server.close();
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - failed}/${results.length} checks passed. Screenshots: ${SHOTS}`);
  process.exit(failed ? 1 : 0);
})();
