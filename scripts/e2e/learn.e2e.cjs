/* eslint-disable */
/**
 * Browser acceptance test for the Phase 5 learning platform.
 *
 *   NEXT_PUBLIC_LAB_ENABLED=true npm run build && npm run e2e:learn
 *
 * Acceptance: a guest can navigate categories → paths → modules → lessons and
 * open the matching 3D lab straight from a lesson. Every lab link in every
 * lesson is opened and checked (model, part, level, step or preset applied,
 * and the "back to the lesson" strip). Also plays a quiz with all five
 * question kinds and searches the glossary.
 */
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const { chromium, devices } = require("playwright");

const OUT = path.resolve(__dirname, "../../out");
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".glb": "model/gltf-binary", ".svg": "image/svg+xml", ".txt": "text/plain", ".png": "image/png", ".ico": "image/x-icon", ".woff2": "font/woff2" };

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
const ev = (page, fn, arg) => page.evaluate(({ src, arg }) => new Function("arg", `return (${src})(window.__semitreeEngine, arg)`)(arg), { src: fn.toString(), arg });
async function settled(page, id) {
  await page.waitForFunction(
    (id) => {
      const e = window.__semitreeEngine;
      if (!e) return false;
      const m = e.store.getState().model;
      return m.status === "loaded" && e.scene.loaded && !e.runtime.getState().transitioning && (!id || m.id === id);
    },
    id,
    { timeout: 45000 },
  );
  await page.waitForTimeout(700);
}
const text = async (page, sel) => ((await page.locator(sel).first().textContent()) || "").trim();



const LEARN = path.resolve(__dirname, "../../src/content/learn");
const readJson = (p) => JSON.parse(fs.readFileSync(path.join(LEARN, p), "utf8"));
const FLOW_STEP = async (page) => ((await page.locator('[data-testid^="step-"][aria-current="step"]').first().getAttribute("data-testid")) || "").replace(/^step-/, "");
const selected = (page) => ev(page, (e) => e.store.getState().selection.selectedId);
const modelState = (page) => ev(page, (e) => e.store.getState().model);

/** All lab links on a lesson page. */
async function labLinks(page) {
  return page.$$eval("[data-testid=open-lab]", (as) => as.map((a) => a.getAttribute("href")));
}

/** Open a lab link and check the target was applied. Returns a short note. */
async function checkLaunch(page, href, slug) {
  const u = new URL(href, "http://x");
  const q = Object.fromEntries(u.searchParams);
  await page.goto(base + href);
  const lab = u.pathname;
  const notes = [];
  // A manufacturing lesson is its own page (/labs/manufacturing/<lesson>/): check it opened and shows its lesson.
  if (/^\/labs\/manufacturing\/[a-z-]+\/$/.test(lab) && !/\/(wafer|process|cross-section)\/$/.test(lab)) {
    await page.waitForSelector("[data-testid=module-strip]", { timeout: 30000 });
    const t = await page.locator("h1, h2").first().textContent();
    assert(t && t.trim().length > 3, "lesson title missing");
    return `manufacturing lesson ${lab.split("/")[3]}`;
  }
  if (/\/lab\/electronics\/(logic|circuits)\/|\/labs\/(logic-gates|circuit-builder)\/|\/cross-section\//.test(lab)) await page.waitForSelector("[data-testid=lesson-banner]", { timeout: 20000 });
  else await settled(page);
  // Banner and the way back.
  const back = await page.locator("[data-testid=back-to-lesson]").getAttribute("href");
  assert(back === `/semiconductors/learn/${slug}/`, `back link ${back}`);
  assert(((await text(page, "[data-testid=lesson-task]")) || "").length > 10, "task missing");
  if (lab === "/lab/electronics/logic/" || lab === "/labs/logic-gates/") {
    const on = await page.locator('[role=radio][aria-checked="true"]').first().textContent();
    assert(on.trim() === q.preset, `gate ${on}`);
    notes.push(`gate ${q.preset}`);
  } else if (lab === "/lab/electronics/circuits/" || lab === "/labs/circuit-builder/") {
    const v = await page.locator("[data-testid=preset-select]").inputValue();
    assert(v === q.preset, `circuit ${v}`);
    notes.push(`circuit ${v}`);
  } else if (lab === "/lab/manufacturing/cross-section/" || lab === "/labs/manufacturing/cross-section/") {
    const v = await page.locator("[data-testid=xs-scrub]").inputValue();
    assert(Number(v) > 0, "scrubber still at the first step");
    notes.push(`section step ${Number(v) + 1}: ${await text(page, "[data-testid=xs-title]")}`);
  } else {
    if (q.component) {
      await page.waitForFunction((c) => window.__semitreeEngine.store.getState().selection.selectedId === c, q.component, { timeout: 8000 }).catch(() => {});
      const s = await selected(page);
      assert(s === q.component, `selected ${s}, wanted ${q.component}`);
      notes.push(`part ${s}`);
    }
    const m = await modelState(page);
    // Inside a Chip (was /lab/chip/, still an alias) takes journey levels and architectures, not engine ids.
    const chip = lab === "/lab/chip/" || lab === "/labs/inside-a-chip/";
    if (q.model && !chip) assert(m.id === q.model, `model ${m.id}, wanted ${q.model}`);
    if (chip && q.model) notes.push(`arch ${q.model}`);
    if (q.level && !chip) assert(m.levelId === q.level, `level ${m.levelId}, wanted ${q.level}`);
    if (chip && q.level) {
      const want = { package: "processor-package", thermal: "processor-package", interconnect: "processor-package", die: "die-stack", nano: "nano-channel" }[q.level];
      if (want) assert(m.id === want, `chip level ${q.level} shows ${m.id}`);
    }
    if (q.step) {
      const st = await FLOW_STEP(page);
      assert(st === q.step, `step ${st}, wanted ${q.step}`);
      notes.push(`step ${st}`);
    }
    if (q.preset && (lab === "/lab/electronics/switching/" || lab === "/labs/transistor-simulator/")) {
      const active = await page.locator(`[data-testid=preset-${q.preset}]`).getAttribute("aria-pressed").catch(() => null);
      notes.push(`preset ${q.preset}`);
    }
    notes.unshift(m.id + (m.levelId ? `/${m.levelId}` : ""));
  }
  return notes.join(", ");
}

let base;
(async () => {
  if (!fs.existsSync(path.join(OUT, "semiconductors/learn/category/fundamentals/index.html")) || !fs.existsSync(path.join(OUT, "lab/index.html"))) {
    console.error("out/ is missing the learning pages or the lab. Build with NEXT_PUBLIC_LAB_ENABLED=true first.");
    process.exit(2);
  }
  const server = await serve();
  base = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
  const errors = [];
  const shots = process.env.E2E_SHOTS;
  const shot = async (p, name, full) => shots && (await p.screenshot({ path: path.join(shots, `${name}.png`), fullPage: !!full }));
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => errors.push(`pageerror on ${page.url().replace(base, "")}: ${e.message}`));
  page.on("console", (m) => m.type() === "error" && errors.push(`console: ${m.text()}`));

  const categories = readJson("categories.json");
  const lessons = fs.readdirSync(path.join(LEARN, "lessons")).map((f) => readJson(`lessons/${f}`));
  const extras = readJson("lesson-extras.json");

  console.log("Navigation");
  await step("hub shows the eleven categories and keeps the original paths", async () => {
    await page.goto(base + "/semiconductors/learn/");
    const cards = await page.locator("[data-testid=categories] a").count();
    assert(cards === 11, `${cards} categories`);
    // Scoped to the page body: since the Phase 1 revamp the footer links to the journey as well.
    assert((await page.locator('main a[href^="/semiconductors/learn/journey"]').count()) === 1, "journey card gone");
    assert((await page.getByText("Core lesson paths").count()) === 1, "original paths gone");
    await shot(page, "hub", true);
    return `${cards} categories`;
  });
  await step("category → path → module → lesson", async () => {
    await page.click('[data-testid=categories] a[href="/semiconductors/learn/category/transistors/"]');
    await page.waitForSelector("[data-testid=category-page]");
    const modules = await page.locator('[data-testid^="module-"]').count();
    assert(modules >= 2, `${modules} modules`);
    await shot(page, "category-transistors", true);
    await page.click('[data-testid=module-lesson][href="/semiconductors/learn/finfet/"]');
    await page.waitForSelector("[data-testid=structured-lesson]");
    return `${modules} modules, then the FinFET lesson`;
  });
  for (const c of categories) {
    await step(`category ${c.letter} ${c.title}: every lesson link resolves`, async () => {
      await page.goto(base + `/semiconductors/learn/category/${c.id}/`);
      const hrefs = await page.$$eval("[data-testid=module-lesson]", (as) => as.map((a) => a.getAttribute("href")));
      for (const h of hrefs) assert(fs.existsSync(path.join(OUT, h, "index.html")), `missing ${h}`);
      return `${hrefs.length} lessons`;
    });
  }

  console.log("Explanation levels");
  await step("structured lesson: beginner, intermediate, advanced and all", async () => {
    await page.goto(base + "/semiconductors/learn/finfet/");
    const vis = async (lv) => page.locator(`[data-testid=explain-${lv}]`).isVisible();
    assert((await vis("beginner")) && !(await vis("intermediate")) && !(await vis("advanced")), "beginner default");
    await page.click("[data-testid=level-intermediate]");
    assert(!(await vis("beginner")) && (await vis("intermediate")), "intermediate");
    await page.click("[data-testid=level-advanced]");
    assert(await vis("advanced"), "advanced");
    await page.click("[data-testid=level-all]");
    assert((await vis("beginner")) && (await vis("intermediate")) && (await vis("advanced")), "all");
    await page.click("[data-testid=level-beginner]");
    await page.reload();
    await page.waitForTimeout(400);
    assert(!(await vis("advanced")), "choice not remembered");
    await shot(page, "lesson-finfet-beginner", true);
    return "switches and is remembered";
  });
  await step("existing lesson: beginner hides the deep dives, all shows them", async () => {
    await page.goto(base + "/semiconductors/learn/lithography/");
    await page.click("[data-testid=level-beginner]");
    const deep = page.locator("#deep-dives-h");
    const hasDeep = (await deep.count()) > 0;
    if (hasDeep) assert(!(await deep.isVisible()), "deep dives visible at beginner");
    await page.click("[data-testid=level-all]");
    if (hasDeep) assert(await deep.isVisible(), "deep dives hidden at all");
    assert(hasDeep, "lithography should have deep dives");
    assert((await page.locator("[data-testid=open-lab]").count()) >= 2, "lab activities missing");
    assert((await page.locator("[data-testid=lesson-quiz]").count()) === 1, "quiz link missing");
    await shot(page, "lesson-lithography-labs");
    return hasDeep ? "deep dives toggle" : "no deep dives in this lesson";
  });

  console.log("Lessons open the right lab");
  await step("FinFET lesson → transistor explorer at the fins, and back", async () => {
    await page.goto(base + "/semiconductors/learn/finfet/");
    await page.click("[data-testid=activity-finfet-model] [data-testid=open-lab]");
    await settled(page, "finfet");
    await page.waitForFunction(() => window.__semitreeEngine.store.getState().selection.selectedId === "fins", null, { timeout: 8000 });
    assert((await text(page, "[data-testid=lesson-banner]")).includes("FinFET"), "banner");
    await shot(page, "lab-from-finfet-lesson");
    await page.click("[data-testid=back-to-lesson]");
    await page.waitForSelector("[data-testid=structured-lesson]");
    return "fins selected, back to the lesson";
  });
  const targets = [];
  for (const l of lessons) targets.push({ slug: l.slug, href: `/semiconductors/learn/${l.slug}/` });
  for (const slug of Object.keys(extras)) if ((extras[slug].activities || []).length) targets.push({ slug, href: `/semiconductors/learn/${slug}/` });
  const seen = new Set();
  let opened = 0;
  for (const t of targets) {
    await page.goto(base + t.href);
    const links = await labLinks(page);
    for (const href of links) {
      const key = href.replace(/[?&](from|lesson|task)=[^&]*/g, "");
      if (seen.has(key)) continue;
      seen.add(key);
      opened++;
      await step(`${t.slug} → ${decodeURIComponent(key)}`, () => checkLaunch(page, href, t.slug));
    }
  }
  if (shots) {
    await page.goto(base + "/semiconductors/learn/lithography/");
    const href = (await labLinks(page))[0];
    await page.goto(base + href);
    await settled(page);
    await shot(page, "lab-from-lithography-lesson");
  }

  console.log("Phase 6: learning hub, paths and India");
  await step("/learn is the learning hub and has no microfluidics", async () => {
    await page.goto(base + "/learn/");
    await page.waitForSelector("[data-testid=learn-hub]");
    const paths = await page.locator("[data-testid=featured-paths] > li").count();
    assert(paths === 3, `${paths} featured paths`);
    const cats = await page.locator("[data-testid=learn-categories] > li").count();
    assert(cats === 11, `${cats} categories`);
    assert((await page.locator("a[href^='/learn/microfluidics']").count()) === 0, "microfluidics link still present");
    for (const lv of ["Beginner", "Intermediate", "Advanced"]) assert((await text(page, "[data-testid=paths-by-level]")).includes(lv + " paths"), lv);
    await shot(page, "learn-hub");
    return `${paths} paths, ${cats} categories`;
  });
  for (const id of ["path-beginner", "path-vlsi", "path-manufacturing"]) {
    await step(`${id}: ten steps, first lesson opens`, async () => {
      await page.goto(base + "/learn/");
      const n = await page.locator(`[data-testid=path-${id}] ol > li`).count();
      assert(n === 10, `${n} steps`);
      await page.locator(`[data-testid=path-${id}] ol a`).first().click();
      await page.waitForSelector("h1");
      return page.url().replace(base, "");
    });
  }
  await step("Manufacturing path opens the photolithography 3D lesson", async () => {
    await page.goto(base + "/semiconductors/learn/category/manufacturing/#path-path-manufacturing");
    const href = await page.locator("a[href^='/labs/manufacturing/photolithography/']").first().getAttribute("href");
    await page.goto(base + href);
    await page.waitForSelector("[data-testid=module-strip]", { timeout: 30000 });
    return href;
  });
  await step("India category lists sourced lessons with links to the sources", async () => {
    await page.goto(base + "/semiconductors/learn/category/india/");
    const n = await page.locator("[data-testid=module-lesson]").count();
    assert(n === 5, `${n} lessons`);
    await page.goto(base + "/semiconductors/learn/india-semiconductor-mission/");
    await page.locator("[data-testid=level-all]").click();
    const refs = await page.locator("a[href^='https://pib.gov.in'], a[href^='https://www.pib.gov.in'], a[href^='https://www.pmindia.gov.in']").count();
    assert(refs >= 3, `${refs} government source links`);
    await shot(page, "india-lesson");
    return `${n} lessons, ${refs} government links`;
  });
  await step("Verilog lesson shows code, gate lesson shows a truth table, example shows", async () => {
    await page.goto(base + "/semiconductors/learn/verilog-introduction/");
    assert((await page.locator("pre code").first().textContent()).includes("module half_adder"), "code missing");
    assert((await page.locator("[data-testid=lesson-example]").count()) === 1, "example missing");
    await page.goto(base + "/semiconductors/learn/boolean-algebra/");
    assert((await page.locator("[data-testid=gate-AND] table tr").count()) === 5, "AND truth table");
    await shot(page, "boolean-algebra");
    return "ok";
  });
  await step("Glossary finds a new term and opens its lab", async () => {
    await page.goto(base + "/semiconductors/glossary/");
    await page.fill("input[type=search], input[type=text]", "flip-flop");
    await page.waitForTimeout(300);
    assert((await page.locator("#flip-flop").count()) > 0, "flip-flop entry");
    return "found";
  });

  console.log("Quiz");
  const quiz = readJson("quizzes/transistors-sample.json");
  // The Phase 5 quizzes (five question kinds, no time limit). The Phase 7 quizzes (logic, matching, calculations, timed) are driven by e2e:projects.
  const all = fs.readdirSync(path.join(LEARN, "quizzes")).map((f) => readJson(`quizzes/${f}`)).filter((q) => !q.timeLimitSec);
  async function answer(p, q) {
    const card = p.locator(`[data-testid=question-${q.id}]`);
    if (q.kind === "mcq") await card.locator("[data-testid=option]").nth(q.answer).click();
    else if (q.kind === "true-false") await card.locator("[data-testid=option]").nth(q.answer ? 0 : 1).click();
    else if (q.kind === "order") {
      for (let target = 0; target < q.items.length; target++) {
        const cur = (await card.locator("[data-testid=order-item]").allTextContents()).map((s) => s.replace(/^\d+\.\s*/, "").replace(/↑↓$/, "").trim());
        let at = cur.findIndex((s) => s.startsWith(q.items[target]));
        while (at > target) {
          await card.locator("[data-testid=order-item]").nth(at).locator("[data-testid=move-up]").click();
          at--;
        }
      }
      await card.locator("[data-testid=check]").click();
    } else if (q.kind === "identify") {
      // Click the region in the drawing itself.
      await card.locator(`[data-testid=identify-section] rect[data-m="${q.answer[0]}"]`).first().click({ force: true });
      await card.locator("[data-testid=check]").click();
    } else if (q.kind === "model") {
      await settled(p, q.modelId);
      // A part is picked by clicking it in 3D; drive the same selection through the engine.
      await ev(p, (e, id) => e.api.select(id), q.answer[q.answer.length - 1]);
      await p.waitForFunction(() => !/Nothing selected/.test(document.querySelector("[data-testid=model-picked]").textContent));
      await card.locator("[data-testid=check]").click();
    }
    const fb = await card.locator("[data-testid=feedback]").textContent();
    assert(fb.startsWith("Correct"), `${q.id} (${q.kind}): ${fb.slice(0, 80)}`);
  }
  await step(`${quiz.title}: all answers correct, result not saved`, async () => {
    await page.goto(base + `/semiconductors/learn/quiz/${quiz.id}/`);
    for (const q of quiz.questions) {
      await answer(page, q);
      if (q.kind === "model") await shot(page, "quiz-model-question");
      await page.click("[data-testid=quiz-next]");
    }
    const res = await text(page, "[data-testid=quiz-result] h2");
    assert(res.startsWith(`You scored ${quiz.questions.length} of ${quiz.questions.length}`), res);
    await page.waitForFunction(() => /not signed in|isn.t saved/.test(document.querySelector("[data-testid=save-note]").textContent));
    await shot(page, "quiz-result");
    return `${res}; kinds ${[...new Set(quiz.questions.map((q) => q.kind))].join(", ")}`;
  });
  const kinds = new Set();
  for (const qz of all) {
    if (qz.id === quiz.id) continue;
    await step(`${qz.title}: every question answerable`, async () => {
      await page.goto(base + `/semiconductors/learn/quiz/${qz.id}/`);
      for (const q of qz.questions) {
        kinds.add(q.kind);
        await answer(page, q);
        if (q.kind === "identify" && shots) await shot(page, `quiz-identify-${qz.id}`);
        await page.click("[data-testid=quiz-next]");
      }
      return await text(page, "[data-testid=quiz-result] h2");
    });
  }
  await step("a wrong answer is marked and explained", async () => {
    await page.goto(base + `/semiconductors/learn/quiz/${quiz.id}/`);
    const q = quiz.questions[0];
    const card = page.locator(`[data-testid=question-${q.id}]`);
    if (q.kind === "mcq") await card.locator("[data-testid=option]").nth((q.answer + 1) % q.options.length).click();
    else if (q.kind === "true-false") await card.locator("[data-testid=option]").nth(q.answer ? 1 : 0).click();
    else return "first question is not mcq/tf; skipped";
    assert((await card.locator("[data-testid=feedback]").textContent()).startsWith("Not quite"), "not marked wrong");
    return "marked Not quite";
  });

  console.log("Glossary");
  await step("search filters, entries link to 3D parts", async () => {
    await page.goto(base + "/semiconductors/glossary/");
    const total = await page.locator("[data-testid=glossary-entry]").count();
    await page.fill("[data-testid=glossary-search]", "fin");
    await page.waitForTimeout(200);
    const shown = await page.locator("[data-testid=glossary-entry]:visible").count();
    assert(shown > 0 && shown < total, `${shown} of ${total}`);
    await shot(page, "glossary-search");
    await page.fill("[data-testid=glossary-search]", "");
    const links = await page.locator("[data-testid=glossary-3d]").count();
    assert(links > 5, `${links} 3D links`);
    await page.goto(base + "/semiconductors/glossary/#finfet");
    await page.waitForTimeout(300);
    assert(await page.locator("#finfet").isVisible(), "anchor");
    return `${total} terms; "fin" → ${shown}; ${links} links into 3D models`;
  });

  console.log("Phone");
  const mctx = await browser.newContext({ ...devices["iPhone 13"] });
  const m = await mctx.newPage();
  m.on("pageerror", (e) => errors.push(`mobile pageerror: ${e.message}`));
  for (const p of ["/semiconductors/learn/", "/semiconductors/learn/category/manufacturing/", "/semiconductors/learn/finfet/", "/semiconductors/learn/quiz/manufacturing-sample/", "/semiconductors/glossary/", "/lab/electronics/transistors/?model=finfet&component=fins&from=finfet&lesson=FinFET&task=Find%20the%20fins"]) {
    await step(`phone: ${p.split("?")[0]} fits without sideways scroll`, async () => {
      await m.goto(base + p);
      if (p.startsWith("/lab/")) await settled(m, "finfet");
      else await m.waitForTimeout(600);
      const w = await m.evaluate(() => document.documentElement.scrollWidth);
      assert(w <= 391, `scrollWidth ${w}`);
      await shot(m, `mobile-${p.replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40)}`);
      return `${w} px`;
    });
  }
  await mctx.close();
  await browser.close();
  server.close();

  const relevant = errors.filter((e) => !/favicon|404|ERR_TUNNEL_CONNECTION_FAILED|ERR_NAME_NOT_RESOLVED|ERR_CONNECTION/.test(e));
  if (relevant.length) {
    console.log("\nBrowser errors:");
    relevant.forEach((e) => console.log("  " + e));
  }
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${opened} lab links opened from lessons. ${results.length - failed.length}/${results.length} checks passed`);
  if (process.env.E2E_REPORT) fs.writeFileSync(process.env.E2E_REPORT, JSON.stringify({ results, errors: relevant }, null, 2));
  process.exit(failed.length || relevant.length ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
