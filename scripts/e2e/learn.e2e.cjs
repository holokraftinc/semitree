/* eslint-disable */
/**
 * Browser acceptance test for the Phase 5 learning platform.
 *
 *   npm run build && npm run e2e:learn
 *
 * Acceptance: a guest can navigate categories → paths → modules → lessons,
 * switch explanation levels, play a quiz with all five question kinds and
 * search the glossary. The 3D Labs were removed on 2026-12-15
 * (docs/LABS_AND_PROJECTS_REMOVAL.md): lessons, categories and the glossary
 * must no longer link into them, and the checks that opened every lab link
 * from a lesson were removed with the labs.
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
const REMOVED = /^\/(lab|labs|projects)([/#?]|$)/;
/** Links on the page into the removed 3D Labs or Projects. */
const removedLinks = (page) => page.$$eval("main a[href]", (as) => as.map((a) => a.getAttribute("href"))).then((hs) => hs.filter((h) => REMOVED.test(h)));

let base;
(async () => {
  if (!fs.existsSync(path.join(OUT, "semiconductors/learn/category/fundamentals/index.html"))) {
    console.error("out/ is missing the learning pages. Run npm run build first.");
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
      const bad = await removedLinks(page);
      assert(bad.length === 0, `links into removed sections: ${bad.join(", ")}`);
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
    // Lab activities opened the 3D labs (removed 2026-12-15): none are shown.
    assert((await page.locator("[data-testid=open-lab], #labs-h, [data-testid^=activity-]").count()) === 0, "lab activities still shown");
    assert((await page.locator("[data-testid=lesson-quiz]").count()) === 1, "quiz link missing");
    await shot(page, "lesson-lithography");
    return hasDeep ? "deep dives toggle" : "no deep dives in this lesson";
  });

  console.log("Lessons no longer open the removed 3D labs");
  {
    const targets = [];
    for (const l of lessons) targets.push(`/semiconductors/learn/${l.slug}/`);
    for (const slug of Object.keys(extras)) if ((extras[slug].activities || []).length) targets.push(`/semiconductors/learn/${slug}/`);
    await step(`${targets.length} lessons that had lab activities: no lab buttons or links, no empty sections`, async () => {
      const bad = [];
      for (const href of targets) {
        await page.goto(base + href);
        if ((await page.locator("[data-testid=open-lab]").count()) > 0) bad.push(`${href}: lab button`);
        for (const h of await removedLinks(page)) bad.push(`${href} → ${h}`);
        if (/Try it in the lab|The interactive lab is not available/.test(await page.locator("main").innerText())) bad.push(`${href}: lab text`);
      }
      assert(bad.length === 0, bad.slice(0, 6).join("; "));
      return `${targets.length} lessons`;
    });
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
  await step("Manufacturing path lists its lessons and quizzes, without the removed lab lessons", async () => {
    await page.goto(base + "/semiconductors/learn/category/manufacturing/#path-path-manufacturing");
    assert((await page.locator("[data-testid=module-lesson]").count()) > 3, "lessons missing");
    const bad = await removedLinks(page);
    assert(bad.length === 0, bad.join(", "));
    const empty = await page.$$eval("[data-testid^=module-] ol", (ols) => ols.filter((ol) => ol.children.length === 0).length);
    assert(empty === 0, `${empty} empty modules`);
    return "no lab links";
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
  await step("Glossary finds a new term", async () => {
    await page.goto(base + "/semiconductors/glossary/");
    await page.fill("input[type=search], input[type=text]", "flip-flop");
    await page.waitForTimeout(300);
    assert((await page.locator("#flip-flop").count()) > 0, "flip-flop entry");
    return "found";
  });

  console.log("Quiz");
  const quiz = readJson("quizzes/transistors-sample.json");
  // The Phase 5 quizzes (five question kinds, no time limit). The Phase 7 quizzes (logic, matching, calculations, timed) are driven by e2e:quizzes.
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
  await step("search filters; entries no longer link to the removed 3D labs", async () => {
    await page.goto(base + "/semiconductors/glossary/");
    const total = await page.locator("[data-testid=glossary-entry]").count();
    await page.fill("[data-testid=glossary-search]", "fin");
    await page.waitForTimeout(200);
    const shown = await page.locator("[data-testid=glossary-entry]:visible").count();
    assert(shown > 0 && shown < total, `${shown} of ${total}`);
    await shot(page, "glossary-search");
    await page.fill("[data-testid=glossary-search]", "");
    const links = await page.locator("[data-testid=glossary-3d]").count();
    assert(links === 0, `${links} 3D links`);
    assert((await removedLinks(page)).length === 0, "links into removed sections");
    await page.goto(base + "/semiconductors/glossary/#finfet");
    await page.waitForTimeout(300);
    assert(await page.locator("#finfet").isVisible(), "anchor");
    return `${total} terms; "fin" → ${shown}`;
  });

  console.log("Phone");
  const mctx = await browser.newContext({ ...devices["iPhone 13"] });
  const m = await mctx.newPage();
  m.on("pageerror", (e) => errors.push(`mobile pageerror: ${e.message}`));
  for (const p of ["/semiconductors/learn/", "/semiconductors/learn/category/manufacturing/", "/semiconductors/learn/finfet/", "/semiconductors/learn/quiz/manufacturing-sample/", "/semiconductors/glossary/"]) {
    await step(`phone: ${p.split("?")[0]} fits without sideways scroll`, async () => {
      await m.goto(base + p);
      await m.waitForTimeout(600);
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
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  if (process.env.E2E_REPORT) fs.writeFileSync(process.env.E2E_REPORT, JSON.stringify({ results, errors: relevant }, null, 2));
  process.exit(failed.length || relevant.length ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
