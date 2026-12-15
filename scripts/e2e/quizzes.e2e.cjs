/* eslint-disable */
/**
 * Browser acceptance test for the quiz engine (the quiz half of the old Phase 7 projects-and-quizzes test;
 * the Projects section was removed on 2026-12-15, see docs/LABS_AND_PROJECTS_REMOVAL.md).
 *
 *   npm run build && npm run e2e:quizzes
 *
 * Acceptance: a learner can take quizzes and review their results. Runs as a guest (no account).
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
const assert = (c, m) => {
  if (!c) throw new Error(m);
};
const read = (f) => JSON.parse(fs.readFileSync(path.resolve(__dirname, "../../src/content", f), "utf8"));
const GATE = { NOT: ([a]) => +!a, AND: ([a, b]) => +(a && b), OR: ([a, b]) => +(a || b), NAND: ([a, b]) => +!(a && b), NOR: ([a, b]) => +!(a || b), XOR: ([a, b]) => +(a !== b), XNOR: ([a, b]) => +(a === b) };
const logicOut = (q) => {
  const v = { ...q.inputs };
  for (const n of q.nodes) v[n.id] = GATE[n.gate](n.from.map((f) => v[f]));
  return v[q.ask];
};

/** Answer one question card on the page the way a learner would (correct answer when `right`, else something wrong). */
async function answer(page, q, right = true) {
  const card = page.locator(`[data-testid=question-${q.id}]`);
  await card.waitFor({ timeout: 10000 });
  if (q.kind === "mcq") await card.locator("[data-testid=option]").nth(right ? q.answer : (q.answer + 1) % q.options.length).click();
  else if (q.kind === "true-false") await card.locator("[data-testid=option]").nth(right === q.answer ? 0 : 1).click();
  else if (q.kind === "logic") await card.locator(`[data-testid=logic-${right ? logicOut(q) : 1 - logicOut(q)}]`).click();
  else if (q.kind === "calculation") {
    await card.locator("[data-testid=calc-input]").fill(String(right ? q.answer : q.answer + 1000));
    await card.locator("[data-testid=check]").click();
  } else if (q.kind === "match") {
    for (const p of q.pairs) await card.locator(`[data-testid="match-${p.left}"]`).selectOption(right ? p.right : { index: 1 });
    await card.locator("[data-testid=check]").click();
  } else if (q.kind === "order") {
    if (right) {
      // The player shuffles; bubble the list into the right order with the move-up buttons.
      for (let target = 0; target < q.items.length; target++) {
        for (let guard = 0; guard < 20; guard++) {
          const texts = await card.locator("[data-testid=order-item] span.flex-1").allTextContents();
          const at = texts.indexOf(q.items[target]);
          if (at <= target) break;
          await card.locator("[data-testid=order-item]").nth(at).locator("[data-testid=move-up]").click();
        }
      }
    }
    await card.locator("[data-testid=check]").click();
  } else throw new Error(`no driver for ${q.kind}`);
  await card.locator("[data-testid=feedback]").waitFor({ timeout: 5000 });
  const ok = (await card.locator("[data-testid=feedback]").textContent()).includes("Correct.");
  assert(ok === right, `${q.id}: expected ${right ? "correct" : "wrong"}`);
}

(async () => {
  for (const f of ["quizzes/index.html"]) {
    if (!fs.existsSync(path.join(OUT, f))) {
      console.error(`out/${f} is missing. Run npm run build first.`);
      process.exit(2);
    }
  }
  const server = await serve();
  const base = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
  const errors = [];
  const shots = process.env.E2E_SHOTS;
  const shot = async (p, name, full = true) => shots && (await p.screenshot({ path: path.join(shots, `${name}.png`), fullPage: full }));
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, permissions: ["clipboard-read", "clipboard-write"] });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => errors.push(`pageerror on ${page.url().replace(base, "")}: ${e.message}`));
  page.on("console", (m) => m.type() === "error" && errors.push(`console: ${m.text()}`));

  console.log("Quizzes");
  await step("/quizzes lists the quizzes and filters by difficulty and type", async () => {
    await page.goto(base + "/quizzes/");
    await page.waitForSelector("[data-testid=quiz-list]");
    const all = await page.locator("[data-testid=quiz-list] > li").count();
    assert(all >= 20, `${all} quizzes`);
    await page.click("[data-testid=diff-hard]");
    const hard = await page.locator("[data-testid=quiz-list] > li").count();
    assert(hard >= 1 && hard < all, `hard ${hard}`);
    await page.click("[data-testid=diff-all]");
    await page.click("[data-testid=type-module-end]");
    const mod = await page.locator("[data-testid=quiz-list] > li").count();
    assert(mod >= 15, `module-end ${mod}`);
    await page.click("[data-testid=type-all]");
    await shot(page, "quizzes-hub");
    return `${all} quizzes, ${hard} hard, ${mod} module-end`;
  });
  const logicQuiz = read("learn/quizzes/logic-outputs.json");
  await step("logic quiz untimed: answer all, see score, accuracy and explanations", async () => {
    await page.goto(base + "/quizzes/logic-outputs/");
    await page.click("[data-testid=quiz-begin]");
    for (let i = 0; i < logicQuiz.questions.length; i++) {
      await answer(page, logicQuiz.questions[i], i !== 1);
      await page.click("[data-testid=quiz-next]");
    }
    const res = await page.locator("[data-testid=quiz-result]").textContent();
    assert(res.includes(`${logicQuiz.questions.length - 1} of ${logicQuiz.questions.length}`), res.slice(0, 80));
    assert(/\d+ % accuracy/.test(res), "accuracy");
    assert(res.includes(logicQuiz.questions[0].explanation.slice(0, 20)), "explanations listed");
    await shot(page, "quiz-result");
    return res.slice(0, 60);
  });
  await step("the attempt is in the history and the best score shows on the list", async () => {
    await page.waitForSelector("[data-testid=attempt-row]");
    assert((await page.locator("[data-testid=attempt-row]").count()) === 1, "one attempt");
    await page.goto(base + "/quizzes/");
    await page.waitForSelector("[data-testid=quiz-logic-outputs]");
    const card = await page.locator("[data-testid=quiz-logic-outputs]").textContent();
    assert(/Best 83 % · 1 attempt/.test(card), card);
    return "Best 83 %";
  });
  await step("timed mode shows a clock that counts down", async () => {
    await page.goto(base + "/quizzes/logic-outputs/");
    await page.check("[data-testid=quiz-timed]");
    await page.click("[data-testid=quiz-begin]");
    const a = await page.locator("[data-testid=quiz-clock]").textContent();
    await page.waitForTimeout(2200);
    const b = await page.locator("[data-testid=quiz-clock]").textContent();
    const sec = (t) => Number(t.split(":")[0]) * 60 + Number(t.split(":")[1]);
    assert(sec(b) < sec(a), `${a} → ${b}`);
    return `${a} → ${b}`;
  });
  await step("a calculation question takes a number and shows the working", async () => {
    const calcQ = read("learn/quizzes/chip-calculations.json");
    await page.goto(base + "/quizzes/chip-calculations/");
    await page.click("[data-testid=quiz-begin]");
    await answer(page, calcQ.questions[0], true);
    const fb = await page.locator("[data-testid=feedback]").textContent();
    assert(fb.includes("1×8"), fb);
    return "binary 1011 → 11";
  });
  await step("a matching quiz grades pairs, and wrong pairs are marked wrong", async () => {
    const q = read("learn/quizzes/match-parts.json");
    await page.goto(base + "/quizzes/match-parts/");
    await page.click("[data-testid=quiz-begin]");
    await answer(page, q.questions[0], true);
    await page.click("[data-testid=quiz-next]");
    await answer(page, q.questions[1], false);
    return "right and wrong";
  });
  await step("an ordering question accepts the right order", async () => {
    const q = read("learn/quizzes/vlsi-module-end.json");
    await page.goto(base + "/quizzes/vlsi-module-end/");
    await page.click("[data-testid=quiz-begin]");
    for (let i = 0; i < 4; i++) {
      await answer(page, q.questions[i], true);
      await page.click("[data-testid=quiz-next]");
    }
    await answer(page, q.questions[4], true);
    return "design flow ordered";
  });
  await step("a 3D question loads its model and asks to select a part", async () => {
    await page.goto(base + "/quizzes/transistor-3d/");
    await page.click("[data-testid=quiz-begin]");
    await page.waitForSelector("[data-testid=model-picked]", { timeout: 30000 });
    assert((await page.locator("[data-testid=model-picked]").textContent()).includes("Nothing selected"), "starts unselected");
    assert((await page.locator("[data-testid=check]").isDisabled()), "check disabled until a part is selected");
    await shot(page, "quiz-3d");
    return "planar MOSFET";
  });
  await step("module-end quiz of a manufacturing lesson is listed and playable", async () => {
    await page.goto(base + "/quizzes/fab-photolithography/");
    const q = (await page.locator("[data-testid=quiz-player]").count()) + (await page.locator("[data-testid=quiz-start]").count());
    assert(q === 1, "player");
    return "fab-photolithography";
  });
  await step("the old quiz address still works", async () => {
    await page.goto(base + "/semiconductors/learn/quiz/manufacturing-sample/");
    assert((await page.locator("[data-testid=quiz-player]").count()) === 1, "old route");
    return "alias";
  });

  console.log("Phone");
  const mctx = await browser.newContext({ viewport: { width: 390, height: 800 }, isMobile: true, hasTouch: true });
  const m = await mctx.newPage();
  m.on("pageerror", (e) => errors.push(`mobile pageerror: ${e.message}`));
  for (const p of ["/quizzes/", "/quizzes/logic-outputs/"]) {
    await step(`phone: ${p} fits without sideways scroll`, async () => {
      await m.goto(base + p);
      await m.waitForTimeout(500);
      const w = await m.evaluate(() => document.documentElement.scrollWidth);
      assert(w <= 391, `scrollWidth ${w}`);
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
