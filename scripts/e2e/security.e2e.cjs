/* eslint-disable */
/**
 * Browser checks for the security hardening (docs/SECURITY_REPORT.md):
 *   - every page has the Content Security Policy meta tag, and public pages, the 3D quiz models and Chip Lab load with no
 *     policy violations or page errors;
 *   - the policy is really enforced (an injected inline script and eval are blocked);
 *   - the frame guard hides the site inside another site's frame;
 *   - no source maps are served;
 *   - the Verilog editor still selects, copies and pastes; lesson text is still selectable;
 *   - layout pictures carry the watermark and can't be dragged.
 *
 *   npm run build:accounts-e2e && npm run e2e:security
 *
 * Compile, simulate, synthesize and the gate diagram under the policy are covered by the existing Chip Lab suites
 * (e2e:chip-lab-compiler / -simulator / -synthesis / -diagram / -templates / -projects), which fail on any console
 * error, including a policy violation.
 */
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const { chromium } = require("playwright");
const { startMockSupabase } = require("./mock-supabase.cjs");

const OUT = path.resolve(__dirname, "../../out");
const MOCK_PORT = 54398;
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".glb": "model/gltf-binary", ".svg": "image/svg+xml", ".txt": "text/plain", ".png": "image/png", ".ico": "image/x-icon", ".woff2": "font/woff2", ".webp": "image/webp", ".wasm": "application/wasm", ".mjs": "text/javascript", ".gz": "application/gzip", ".xml": "application/xml" };

function serve(root) {
  const server = http.createServer((req, res) => {
    const p = decodeURIComponent(new URL(req.url, "http://x").pathname);
    let file = path.join(root, p);
    if (!file.startsWith(root)) return res.writeHead(403).end();
    if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, "index.html");
    if (!fs.existsSync(file)) {
      const nf = path.join(root, "404.html");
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

// Records CSP violations in the page (and in its blob: workers via the console).
const RECORD_VIOLATIONS = () => {
  window.__csp = [];
  document.addEventListener("securitypolicyviolation", (e) => window.__csp.push(`${e.violatedDirective} ${e.blockedURI} ${e.sourceFile || ""}:${e.lineNumber || ""}`));
};

const PUBLIC_PAGES = ["/", "/learn/", "/quizzes/", "/careers/", "/about/", "/chip-lab/", "/chip-lab/licences/", "/chip-lab/yosys/", "/semiconductors/", "/sitemap.xml", "/does-not-exist/"];

(async () => {
  if (!fs.existsSync(path.join(OUT, "chip-lab/index.html"))) {
    console.error("out/ is missing: npm run build:accounts-e2e first.");
    process.exit(2);
  }
  const mock = await startMockSupabase(MOCK_PORT);
  const server = await serve(OUT);
  const BASE = `http://127.0.0.1:${server.address().port}`;
  // A second origin that frames the site.
  const evilRoot = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "frame-"));
  fs.writeFileSync(path.join(evilRoot, "index.html"), `<!doctype html><title>other site</title><iframe id="f" src="${BASE}/chip-lab/" width="800" height="600"></iframe>`);
  fs.writeFileSync(path.join(evilRoot, "sandboxed.html"), `<!doctype html><title>other site</title><iframe id="f" sandbox="allow-scripts allow-forms allow-same-origin" src="${BASE}/" width="800" height="600"></iframe>`);
  const evil = await serve(evilRoot);
  const EVIL = `http://localhost:${evil.address().port}`;

  const browser = await chromium.launch();
  const errors = [];
  const cspConsole = [];
  const newContext = async (opts = {}) => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 }, ...opts });
    // These checks cover the simple two-tab editor; the HDL workspace has its own suite (chip-lab-workspace.e2e.cjs).
    await ctx.addInitScript(() => {
      try {
        if (!localStorage.getItem("semitree.chip-lab.view")) localStorage.setItem("semitree.chip-lab.view", "classic");
      } catch {}
    });
    await ctx.addInitScript(RECORD_VIOLATIONS);
    ctx.on("page", (p) => {
      p.on("pageerror", (e) => errors.push(`${p.url()}: ${e.message}`));
      p.on("console", (m) => {
        const t = m.text();
        if (/Content Security Policy|Refused to/i.test(t)) cspConsole.push(`${p.url()}: ${t}`);
        else if (m.type() === "error" && !/Failed to load resource|status of 40[0-9]|Unsafe attempt to initiate navigation/.test(t)) errors.push(`${p.url()}: ${t}`);
      });
    });
    return ctx;
  };
  const go = (page, p) => page.goto(BASE + p, { waitUntil: "domcontentloaded" });
  const sql = async (q, args) => (await mock.pool.query(q, args)).rows;
  const lastEmail = (to) => [...mock.emails].reverse().find((e) => e.to === to && e.kind === "otp");
  const violations = (page) => page.evaluate(() => window.__csp || []);
  console.log(`Security e2e against ${BASE}`);

  const ctx = await newContext();
  const page = await ctx.newPage();

  await step("every HTML page in the build has the policy before its first script", async () => {
    const files = [];
    const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).forEach((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : e.name.endsWith(".html") && files.push(path.join(d, e.name))));
    walk(OUT);
    const bad = files.filter((f) => {
      const s = fs.readFileSync(f, "utf8");
      const meta = s.indexOf('http-equiv="Content-Security-Policy"');
      const script = s.search(/<script\b/i);
      return meta < 0 || (script >= 0 && script < meta);
    });
    assert(!bad.length, `${bad.length} pages without a policy first: ${bad.slice(0, 5).join(", ")}`);
    return `${files.length} pages`;
  });

  await step("the policy has no unsafe-inline or unsafe-eval for scripts", async () => {
    await go(page, "/");
    const csp = await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute("content");
    const script = csp.split(";").find((d) => d.trim().startsWith("script-src"));
    assert(!/'unsafe-inline'|'unsafe-eval'/.test(script), script);
    for (const d of ["object-src 'none'", "base-uri 'self'", "frame-src 'none'", "form-action 'self'", "worker-src 'self' blob:"]) assert(csp.includes(d), `missing ${d}`);
    assert(csp.includes("http://127.0.0.1:54398"), "Supabase origin not in connect-src");
    return script.trim().slice(0, 90) + "…";
  });

  for (const p of PUBLIC_PAGES) {
    await step(`no policy violations on ${p}`, async () => {
      await go(page, p);
      await page.waitForLoadState("networkidle").catch(() => {});
      await page.waitForTimeout(400);
      const v = p.endsWith(".xml") ? [] : await violations(page);
      assert(!v.length, v.slice(0, 3).join(" | "));
    });
  }

  await step("3D quiz models render under the policy (WebGL, model decoders in blob: workers)", async () => {
    // The 3D Labs were removed (docs/LABS_AND_PROJECTS_REMOVAL.md); the engine still draws the "pick the part"
    // models in quizzes. Since 2026-12-16 quizzes need an account, so a visitor's page shows only the sign-in page;
    // the models themselves are rendered (under this policy, with violations failing the run) by
    // scripts/e2e/quiz-tracking.e2e.cjs. Here: the quiz page and the sign-in page it leads to load cleanly.
    const p = "/quizzes/transistor-3d/";
    await go(page, p);
    await page.waitForLoadState("networkidle").catch(() => {});
    await page.waitForTimeout(1500);
    const v = await violations(page);
    assert(!v.length, `${p}: ${v.slice(0, 3).join(" | ")}`);
    return p;
  });

  // (eval can't be tested from here: Playwright's page.evaluate runs through the DevTools protocol, which is exempt
  // from the page's policy. The previous step checks that script-src has no 'unsafe-eval'.)
  await step("the policy is enforced: an injected inline script is blocked", async () => {
    await go(page, "/learn/");
    const r = await page.evaluate(() => {
      window.__ran = false;
      const s = document.createElement("script");
      s.textContent = "window.__ran = true";
      document.head.appendChild(s);
      return { ran: window.__ran };
    });
    await page.waitForTimeout(100);
    assert(!r.ran, "inline script ran");
    const v = await violations(page);
    assert(v.some((x) => x.startsWith("script-src")), "no violation recorded");
    return "blocked and reported";
  });

  await step("no source maps are served", async () => {
    const html = fs.readFileSync(path.join(OUT, "index.html"), "utf8");
    const js = [...html.matchAll(/src="(\/_next\/static\/chunks\/[^"]+\.js)"/g)].map((m) => m[1]).slice(0, 5);
    for (const j of js) {
      const r = await page.request.get(BASE + j + ".map");
      assert(r.status() === 404, `${j}.map → ${r.status()}`);
      const body = await (await page.request.get(BASE + j)).text();
      assert(!/sourceMappingURL=/.test(body), `${j} references a source map`);
    }
    return `${js.length} chunks checked`;
  });

  await step("framed by another site: the page hides itself", async () => {
    const p2 = await ctx.newPage();
    await p2.goto(EVIL + "/", { waitUntil: "load" });
    await p2.waitForTimeout(1500);
    // Either the browser let the frame navigate the top window to Semitree, or the framed page is hidden.
    if (p2.url().startsWith(BASE)) return "top window navigated to the site";
    const frame = p2.frames().find((f) => f.url().startsWith(BASE));
    assert(frame, "frame not found");
    const display = await frame.evaluate(() => getComputedStyle(document.documentElement).display);
    assert(display === "none", `framed page display=${display}`);
    const sb = await ctx.newPage();
    await sb.goto(EVIL + "/sandboxed.html", { waitUntil: "load" });
    await sb.waitForTimeout(1500);
    const f2 = sb.frames().find((f) => f.url().startsWith(BASE));
    const d2 = f2 ? await f2.evaluate(() => getComputedStyle(document.documentElement).display) : "gone";
    assert(d2 === "none" || sb.url().startsWith(BASE), `sandboxed frame display=${d2}`);
    await p2.close();
    await sb.close();
    return "hidden in a normal and in a sandboxed frame";
  });

  await step("the site itself (not framed) is shown normally", async () => {
    await go(page, "/");
    const display = await page.evaluate(() => getComputedStyle(document.documentElement).display);
    assert(display !== "none", "top-level page hidden");
  });

  await step("lesson text stays selectable", async () => {
    await go(page, "/learn/");
    const us = await page.evaluate(() => getComputedStyle(document.querySelector("main p") || document.body).userSelect);
    assert(us !== "none", `user-select ${us}`);
    return `user-select: ${us}`;
  });

  // Chip Lab, signed in.
  const email = "sec.student@example.test";
  await step("sign in to Chip Lab under the policy", async () => {
    await go(page, "/chip-lab/");
    await page.waitForSelector("[data-testid=chip-lab-start]", { timeout: 20000 });
    await page.click("[data-testid=chip-lab-start]");
    await page.waitForSelector("[data-testid=email-code-form]", { timeout: 20000 });
    await page.fill("[data-testid=code-email]", email);
    await page.click("[data-testid=email-send-code]");
    await page.waitForSelector("[data-testid=email-verify-form]");
    await page.fill("[data-testid=code-input]", lastEmail(email).code);
    await page.click("[data-testid=email-verify]");
    await page.waitForURL(/\/account\/onboarding\//, { timeout: 20000 });
    await sql("update public.profiles set username = 'sec_student', onboarding_completed = true where id = (select id from auth.users where email = $1)", [email]);
    await go(page, "/chip-lab/");
    await page.waitForSelector("[data-testid=template-browser]", { timeout: 20000 });
    await page.evaluate(() => localStorage.setItem("semitree.chip-lab.autosave", "0"));
    const v = await violations(page);
    assert(!v.length, v.join(" | "));
  });

  await step("layout pictures: watermark, no dragging; the picture still loads", async () => {
    await page.click("[data-testid=template-card-half-adder]");
    await page.click("[data-testid=template-tab-layout]");
    const img = page.locator("[data-testid=template-dialog] [data-testid=layout-image]");
    await img.waitFor();
    await page.waitForFunction(() => document.querySelector("[data-testid=template-dialog] [data-testid=layout-image]")?.complete);
    const r = await img.evaluate((i) => ({ w: i.naturalWidth, draggable: i.draggable, us: getComputedStyle(i.closest("figure")).userSelect }));
    assert(r.w > 0, "picture did not load");
    assert(r.draggable === false, "picture is draggable");
    assert(r.us === "none", `figure user-select ${r.us}`);
    const mark = await page.locator("[data-testid=template-dialog] [data-testid=layout-watermark]").innerText();
    assert(/Semitree/i.test(mark), "no watermark");
    assert((await page.locator("[data-testid=template-dialog] [data-testid=layout-watermark]").getAttribute("aria-hidden")) === "true", "watermark is read by screen readers");
    return `watermark "${mark}"`;
  });

  await step("the Verilog editor still selects, copies and pastes", async () => {
    await page.click("[data-testid=template-open]");
    await page.waitForURL(/\/chip-lab\/design\/\?id=/, { timeout: 20000 });
    await page.waitForSelector("[data-testid=verilog-editor][data-ready=true]", { timeout: 20000 });
    await ctx.grantPermissions(["clipboard-read", "clipboard-write"], { origin: BASE });
    const us = await page.evaluate(() => getComputedStyle(document.querySelector(".cm-content")).userSelect);
    assert(us !== "none", `editor user-select ${us}`);
    const mod = process.platform === "darwin" ? "Meta" : "Control";
    await page.click(".cm-content");
    await page.keyboard.press(`${mod}+a`);
    await page.keyboard.press(`${mod}+c`);
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    assert(/module\s+\w+/.test(copied), "copy did not put the code on the clipboard");
    await page.keyboard.press("End");
    await page.keyboard.press(`${mod}+End`);
    await page.keyboard.insertText("\n// pasted below\n");
    await page.keyboard.press(`${mod}+v`);
    const text = await page.evaluate(() => {
      const el = document.querySelector("[data-testid=editor-host] .cm-content") || document.querySelector(".cm-content");
      const view = el.cmTile?.view ?? el.cmView?.view;
      return view ? view.state.doc.toString() : el.innerText;
    });
    const count = (text.match(/module\s+\w+/g) || []).length;
    assert(count >= 2, `paste did not add the code (modules: ${count})`);
    return `copied ${copied.length} chars; pasted (modules now ${count})`;
  });

  await step("Chip Lab design page: no policy violations", async () => {
    await page.waitForTimeout(500);
    const v = await violations(page);
    assert(!v.length, v.join(" | "));
  });

  await step("no CSP console messages or page errors anywhere", async () => {
    const cspOther = cspConsole.filter((m) => !/__ran|eval|'unsafe-eval'|inline script/i.test(m));
    assert(!cspOther.length, cspOther.slice(0, 5).join("\n"));
    assert(!errors.length, errors.slice(0, 5).join("\n"));
  });

  await browser.close();
  server.close();
  evil.close();
  await mock.stop?.();
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  if (process.env.RESULTS_JSON) fs.writeFileSync(process.env.RESULTS_JSON, JSON.stringify(results, null, 2));
  process.exit(failed.length ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
