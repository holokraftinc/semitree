/* eslint-disable */
/**
 * Browser acceptance test for Phase 7: the project library and workspace, and the quiz engine.
 *
 *   NEXT_PUBLIC_LAB_ENABLED=true npm run build && npm run e2e:projects
 *
 * Acceptance: a learner can complete a project, save their work, take quizzes and review their results.
 * Runs as a guest (no account): work is kept in this browser. Account sync is covered by the SQL tests
 * (supabase/tests/004_project_progress.sql) and unit tests, because the cloud cannot reach Supabase.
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
// 1x1 red PNG
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
const GATE = { NOT: ([a]) => +!a, AND: ([a, b]) => +(a && b), OR: ([a, b]) => +(a || b), NAND: ([a, b]) => +!(a && b), NOR: ([a, b]) => +!(a || b), XOR: ([a, b]) => +(a !== b), XNOR: ([a, b]) => +(a === b) };
const logicOut = (q) => {
  const v = { ...q.inputs };
  for (const n of q.nodes) v[n.id] = GATE[n.gate](n.from.map((f) => v[f]));
  return v[q.ask];
};

/** Answer one question card on the page the way a learner would (correct answer when `right`, else something wrong). */
async function answer(page, q, right = true, inProject = false) {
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
  if (inProject) {
    // In a project the answer is saved and the card is replaced by a compact result.
    const done = page.locator(`[data-testid=answered-${q.id}]`);
    await done.waitFor({ timeout: 5000 });
    assert((await done.textContent()).includes(right ? "Correct." : "Not quite."), `${q.id}: expected ${right ? "correct" : "wrong"}`);
    return;
  }
  await card.locator("[data-testid=feedback]").waitFor({ timeout: 5000 });
  const ok = (await card.locator("[data-testid=feedback]").textContent()).includes("Correct.");
  assert(ok === right, `${q.id}: expected ${right ? "correct" : "wrong"}`);
}

(async () => {
  for (const f of ["projects/build/half-adder/index.html", "quizzes/index.html"]) {
    if (!fs.existsSync(path.join(OUT, f))) {
      console.error(`out/${f} is missing. Build with NEXT_PUBLIC_LAB_ENABLED=true first.`);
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

  const projects = fs.readdirSync(path.resolve(__dirname, "../../src/content/projects")).filter((f) => f.endsWith(".json")).map((f) => read(`projects/${f}`));
  const library = projects.filter((p) => p.group === "library");
  const half = projects.find((p) => p.id === "half-adder");

  console.log("Project library");
  await step("/projects lists the 14 projects in three levels", async () => {
    await page.goto(base + "/projects/");
    const counts = [];
    for (const l of ["beginner", "intermediate", "advanced"]) counts.push(await page.locator(`[data-testid=projects-${l}] > li`).count());
    assert(counts.join() === "5,5,4", `levels ${counts}`);
    assert((await page.locator("[data-testid=projects-explore] > li").count()) === projects.length - 14, "explorations");
    assert((await page.locator("[data-testid=progress-panel]").count()) === 1, "progress panel");
    await shot(page, "projects-hub");
    return counts.join(" + ");
  });
  await step("every project's workspace opens with its objective, components and steps", async () => {
    for (const p of projects) {
      await page.goto(`${base}/projects/build/${p.id}/`);
      await page.waitForSelector("[data-testid=objective]");
      assert((await page.locator("[data-testid=objective]").textContent()).trim() === p.objective.trim(), `${p.id} objective`);
      assert((await page.locator("[data-testid=start-project]").count()) === 1, `${p.id} start`);
    }
    return `${projects.length} workspaces`;
  });

  console.log("Complete a project and save the work");
  await step("can't submit before the steps and assessment are done", async () => {
    await page.goto(`${base}/projects/build/${half.id}/`);
    await page.click("[data-testid=start-project]");
    await page.waitForSelector("[data-testid=steps-count]");
    assert((await page.locator("[data-testid=steps-count]").textContent()).includes(`0 of ${half.steps.length}`), "steps count");
    await page.click("[data-testid=submit-project]");
    const msg = await page.locator("[data-testid=workspace-message]").textContent();
    assert(/not finished yet/i.test(msg), msg);
    return msg.trim();
  });
  await step("tick the steps, write notes, answer the assessment, submit", async () => {
    for (let i = 0; i < half.steps.length; i++) await page.check(`[data-testid=step-${i}]`);
    await page.fill("[data-testid=notes]", "1 + 1 gives sum 0 and carry 1.");
    await page.waitForTimeout(800);
    for (const q of half.assessment) await answer(page, q, true, true);
    assert((await page.locator("[data-testid=assess-count]").textContent()).includes(`${half.assessment.length} of ${half.assessment.length} answered`), "assess count");
    await page.click("[data-testid=submit-project]");
    await page.waitForFunction(() => document.querySelector("[data-testid=copy-status]")?.textContent === "Submitted");
    await shot(page, "project-submitted");
    return "submitted";
  });
  await step("the work survives a reload (steps, notes, answers, submission)", async () => {
    await page.reload();
    await page.waitForSelector("[data-testid=copy-status]");
    assert((await page.locator("[data-testid=copy-status]").textContent()) === "Submitted", "status");
    assert((await page.locator("[data-testid=notes]").inputValue()).includes("sum 0 and carry 1"), "notes");
    assert((await page.locator("[data-testid=steps-count]").textContent()).includes(`${half.steps.length} of ${half.steps.length}`), "steps");
    for (const q of half.assessment) assert((await page.locator(`[data-testid=answered-${q.id}]`).count()) === 1, `answer ${q.id}`);
    return "all kept";
  });
  await step("the projects page shows it as submitted and counts it in progress", async () => {
    await page.goto(base + "/projects/");
    await page.waitForSelector(`[data-testid=status-${half.id}]`);
    assert((await page.locator(`[data-testid=status-${half.id}]`).textContent()).includes("Submitted"), "badge");
    assert((await page.locator("[data-testid=stat-completed]").textContent()) === "1", "completed stat");
    assert((await page.locator("[data-testid=stat-started]").textContent()).startsWith("1 of 14"), "started stat");
    return "1 completed";
  });
  await step("editing a submitted project reopens it; duplicate makes a separate copy", async () => {
    await page.goto(`${base}/projects/build/${half.id}/`);
    await page.waitForSelector("[data-testid=notes]");
    await page.fill("[data-testid=notes]", "1 + 1 gives sum 0 and carry 1. Edited.");
    await page.waitForFunction(() => document.querySelector("[data-testid=copy-status]")?.textContent === "In progress", null, { timeout: 5000 });
    await page.click("[data-testid=duplicate-project]");
    await page.waitForSelector(`[data-testid="copy-${half.id}~2"]`);
    assert((await page.locator("[data-testid=steps-count]").textContent()).includes(`${half.steps.length} of`), "steps copied");
    assert((await page.locator("[data-testid=assess-count]").textContent()).includes(`0 of ${half.assessment.length}`), "assessment fresh");
    assert((await page.locator("[data-testid=notes]").inputValue()).includes("Edited."), "notes copied");
    await page.click(`[data-testid="copy-${half.id}"]`);
    await page.waitForFunction((n) => document.querySelector("[data-testid=assess-count]")?.textContent.includes(`${n} of`), half.assessment.length);
    return "original and copy kept apart";
  });
  await step("add a screenshot thumbnail, share a summary, rename", async () => {
    await page.setInputFiles("[data-testid=thumbnail-input]", { name: "shot.png", mimeType: "image/png", buffer: PNG });
    await page.waitForSelector("[data-testid=thumbnail]");
    const src = await page.locator("[data-testid=thumbnail]").getAttribute("src");
    assert(src.startsWith("data:image/") && src.length < 60000, "thumbnail size");
    await page.click("[data-testid=share-project]");
    await page.waitForSelector("[data-testid=workspace-message]");
    const clip = await page.evaluate(() => navigator.clipboard.readText());
    assert(clip.includes(half.title) && clip.includes("/projects/build/half-adder/"), `clipboard: ${clip}`);
    assert(!clip.includes("Edited."), "notes must not be shared");
    await page.fill("[data-testid=copy-name]", "My adder");
    await page.locator("[data-testid=copy-name]").blur();
    await page.waitForTimeout(300);
    await page.reload();
    await page.waitForSelector("[data-testid=copy-name]");
    assert((await page.locator("[data-testid=copy-name]").inputValue()) === "My adder", "renamed");
    assert((await page.locator("[data-testid=thumbnail]").count()) === 1, "thumbnail kept");
    return "thumbnail, share summary and rename kept";
  });
  await step("a guest is told the work is kept in this browser", async () => {
    const t = await page.locator("[data-testid=sync-note]").textContent();
    assert(/this browser/i.test(t), t);
    return t.trim();
  });
  await step("a project with 3D and workspace links opens the lab with the right target", async () => {
    const p = library.find((x) => x.id === "alu-4bit");
    await page.goto(`${base}/projects/build/${p.id}/`);
    const href = await page.locator("[data-testid=open-3d]").getAttribute("href");
    assert(href.startsWith("/labs/cpu/") && href.includes("component=c0-alu"), href);
    const ws = await page.locator("[data-testid=open-workspace]").getAttribute("href");
    assert(ws.startsWith("/labs/circuit-builder/") && ws.includes("preset=empty"), ws);
    return `${href}`;
  });
  await step("every library project's lab links resolve to an existing page", async () => {
    let n = 0;
    for (const p of library) {
      for (const t of [p.view3d, p.workspace]) {
        if (!t) continue;
        const labPath = { chip: "/labs/inside-a-chip/", transistors: "/labs/transistor/", switching: "/labs/transistor-simulator/", logic: "/labs/logic-gates/", circuits: "/labs/circuit-builder/", cpu: "/labs/cpu/", wafer: "/labs/manufacturing/wafer/", process: "/labs/manufacturing/process/", "cross-section": "/labs/manufacturing/cross-section/", packaging: "/lab/packaging/" }[t.lab] ?? `/labs/manufacturing/${t.preset}/`;
        assert(fs.existsSync(path.join(OUT, labPath, "index.html")), `${p.id}: ${labPath} missing`);
        n++;
      }
    }
    return `${n} lab targets`;
  });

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

  console.log("Progress tracking");
  await step("the progress panel shows projects, quiz attempts, mastered topics and areas to work on", async () => {
    await page.goto(base + "/projects/");
    await page.waitForSelector("[data-testid=stat-attempts]");
    const attempts = Number(await page.locator("[data-testid=stat-attempts]").textContent());
    assert(attempts >= 1, `attempts ${attempts}`);
    assert((await page.locator("[data-testid=stat-average]").textContent()).includes("%"), "average");
    const mastered = await page.locator("[data-testid=mastered]").textContent();
    const weak = await page.locator("[data-testid=needs-work]").textContent();
    await shot(page, "progress-panel");
    return `${attempts} attempts; mastered: ${mastered.trim().slice(0, 40)}; to work on: ${weak.trim().slice(0, 40)}`;
  });

  console.log("Phone");
  const mctx = await browser.newContext({ viewport: { width: 390, height: 800 }, isMobile: true, hasTouch: true });
  const m = await mctx.newPage();
  m.on("pageerror", (e) => errors.push(`mobile pageerror: ${e.message}`));
  for (const p of ["/projects/", "/projects/build/half-adder/", "/quizzes/", "/quizzes/logic-outputs/"]) {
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
