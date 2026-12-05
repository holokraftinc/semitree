/* eslint-disable */
/**
 * Browser acceptance test for the chip depth explorer (/lab/chip).
 *
 *   NEXT_PUBLIC_LAB_ENABLED=true npm run build && npm run e2e:chip
 *
 * Drives the explorer through real clicks and drags as a guest visitor:
 * all six levels, inspection, layers, visualization modes, architecture and
 * gate switches, the guided tour, Save / Share and a phone layout.
 * Assertions read the debug handle window.__semitreeEngine.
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

async function ev(page, fn, arg) {
  return page.evaluate(({ src, arg }) => new Function("arg", `return (${src})(window.__semitreeEngine, arg)`)(arg), { src: fn.toString(), arg });
}
const state = (page) =>
  ev(page, (e) => {
    const s = e.store.getState();
    return {
      model: s.model.id,
      level: s.model.levelId,
      selected: s.selection.selectedId,
      explosion: s.animation.explosion,
      mode: s.visualization.mode,
      cut: s.visualization.cutaway.enabled,
      hidden: s.visualization.hiddenComponentIds,
      layers: s.layers.byId,
      flow: s.animation.electronFlow,
    };
  });

/** Wait until no transition is running and the current model is loaded (optionally a given id). */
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
  await page.waitForTimeout(900);
}
const text = (page, sel) => page.locator(sel).first().textContent();

(async () => {
  if (!fs.existsSync(path.join(OUT, "labs/inside-a-chip/index.html"))) {
    console.error("out/lab/chip is missing. Build with NEXT_PUBLIC_LAB_ENABLED=true first.");
    process.exit(2);
  }
  const server = await serve();
  const base = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
  const errors = [];
  const shots = process.env.E2E_SHOTS;
  const shot = async (p, name) => shots && (await p.screenshot({ path: path.join(shots, `${name}.png`) }));

  // ---------------- Desktop ----------------
  console.log("Desktop (1440×900), guest visitor");
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  page.on("console", (m) => m.type() === "error" && errors.push(`console: ${m.text()}`));
  const guideDone = () => page.locator('[data-testid=guide] [role=status]').count();
  const guideNext = () => page.click("[data-testid=guide-next]");

  await step("the original /lab/chip/ route still opens the explorer", async () => {
    const p0 = await ctx.newPage();
    await p0.goto(base + "/lab/chip/");
    await settled(p0, "processor-package");
    const t = await text(p0, "[data-testid=current-model]");
    const guide = await p0.locator("[data-testid=guide]").count();
    await p0.close();
    assert(t && guide === 0, `model ${t}, guide ${guide}`);
    return `${t} opens; the tour stays closed there`;
  });

  await step("enter Inside a Chip at /labs/inside-a-chip/ without login", async () => {
    await page.goto(base + "/labs/inside-a-chip/");
    await settled(page, "processor-package");
    const s = await state(page);
    const model = await text(page, "[data-testid=current-model]");
    const level = await text(page, "[data-testid=current-level]");
    assert(s.level === "package", `level ${s.level}`);
    assert(/Level 1 of 6/.test(level), level);
    return `${model} · ${level}`;
  });

  await step("viewport takes most of the workspace", async () => {
    const vp = await page.locator("[data-guide=viewport]").boundingBox();
    const ratio = vp.width / 1440;
    assert(ratio > 0.6, `viewport is ${(ratio * 100).toFixed(0)}% wide`);
    for (const label of ["Levels, components and layers", "Component information"]) assert(await page.getByLabel(label).isVisible(), `${label} panel missing`);
    for (const b of ["Rotate", "Reset", "Explode", "X-ray", "Cutaway", "Labels", "Toggle fullscreen"]) assert(await page.getByRole("button", { name: b, exact: true }).first().isVisible(), `${b} button missing`);
    return `${(ratio * 100).toFixed(0)}% of the width at 1440 px, both panels and the toolbar visible`;
  });

  await step("guide opens on arrival with ten steps and highlights the first action", async () => {
    await page.locator("[data-testid=guide]").waitFor({ timeout: 5000 });
    const g = await page.locator("[data-testid=guide]").innerText();
    assert(/step 1 of 10/i.test(g), g.slice(0, 80));
    assert((await page.locator(".guide-pulse").count()) > 0, "next action not highlighted");
    await page.evaluate(() => {
      window.__labCompleted = null;
      window.addEventListener("semitree:lab-completed", (e) => (window.__labCompleted = e.detail));
    });
    return "Step 1 of 10 shown without pressing anything";
  });

  await step("step 1: identify the package (rotate it)", async () => {
    const before = await ev(page, (e) => e.api.exportState().camera.position);
    const vp = await page.locator("[data-guide=viewport]").boundingBox();
    const x = vp.x + vp.width / 2, y = vp.y + vp.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    for (let i = 1; i <= 10; i++) await page.mouse.move(x + i * 14, y + i * 3);
    await page.mouse.up();
    await page.waitForTimeout(800);
    const after = await ev(page, (e) => e.api.exportState().camera.position);
    assert(Math.hypot(...after.map((v, i) => v - before[i])) > 1e-3, "drag did not rotate");
    assert((await guideDone()) === 1, "step 1 not marked done");
    await guideNext();
    return "drag rotated the view and completed the step";
  });

  await step("select a part by clicking the 3D view", async () => {
    const vp = await page.locator("[data-guide=viewport]").boundingBox();
    await page.mouse.click(vp.x + vp.width / 2, vp.y + vp.height / 2);
    await page.waitForTimeout(500);
    const s = await state(page);
    assert(s.selected, "nothing selected");
    assert(await page.locator("[data-testid=info-panel]").isVisible(), "info panel not shown");
    await ev(page, (e) => e.api.select(null));
    return `clicked ${s.selected}`;
  });

  await step("step 2: level 2 thermal structure; the TIM is pointed at in 3D, then selected", async () => {
    assert((await page.locator(".guide-pulse[data-guide=next-level]").count()) === 1, "next level not highlighted");
    await page.click("[data-guide=next-level]");
    await settled(page);
    let s = await state(page);
    assert(s.level === "thermal" && s.cut && s.flow, JSON.stringify({ level: s.level, cut: s.cut, flow: s.flow }));
    await page.waitForTimeout(400);
    const hint = await ev(page, (e) => e.store.getState().selection.hintId);
    const label = await page.locator('[data-component-label="tim"]').count();
    assert(hint === "tim" && label === 1, `hint ${hint}, label ${label}`);
    await shot(page, "03-thermal-hint");
    await page.locator("[data-guide=part-tim]").click();
    await page.waitForTimeout(300);
    assert((await guideDone()) === 1, "step 2 not marked done");
    const cleared = await ev(page, (e) => e.store.getState().selection.hintId ?? null);
    assert(cleared === null, `hint still ${cleared}`);
    await guideNext();
    return `TIM highlighted and labelled in 3D, selected; scale ${await text(page, "[data-testid=scale-label]")}`;
  });

  await step("step 3: remove the heat spreader (layer hide)", async () => {
    await page.locator("[data-guide=layer-heat-spreader]").uncheck();
    await page.waitForTimeout(300);
    const s = await state(page);
    assert(s.layers["heat-spreader"].visible === false, "layer still visible");
    assert((await guideDone()) === 1, "step 3 not marked done");
    await shot(page, "01-lid-removed");
    await guideNext();
    return "Heat spreader layer hidden";
  });

  await step("step 4: identify the die; six information tabs incl. verified India links", async () => {
    await page.locator("[data-guide=part-compute-die]").click();
    await page.waitForTimeout(300);
    const s = await state(page);
    assert(s.selected === "compute-die", `selected ${s.selected}`);
    const panel = page.locator("[data-testid=info-panel]");
    const tabs = await panel.getByRole("tab").allInnerTexts();
    assert(["Overview", "Function", "Material", "Manufacturing", "Engineering", "India"].every((t) => tabs.includes(t)), tabs.join(","));
    const beginner = await text(page, "[data-testid=explanation]");
    await panel.getByRole("radio", { name: "Engineering" }).click();
    const engineering = await text(page, "[data-testid=explanation]");
    assert(beginner && engineering && beginner !== engineering, "explanation did not change");
    await panel.getByRole("tab", { name: "Function" }).click();
    assert(/Why it exists/.test(await panel.innerText()), "no function");
    await panel.getByRole("tab", { name: "Material" }).click();
    assert(/Made of/.test(await panel.innerText()), "no material");
    await panel.getByRole("tab", { name: "Manufacturing" }).click();
    assert((await text(page, "[data-testid=manufacturing]")).length > 30, "no manufacturing text");
    await panel.getByRole("tab", { name: "Engineering" }).click();
    assert(/Size/.test(await panel.innerText()) && /Accuracy/.test(await panel.innerText()), "no engineering facts");
    await panel.getByRole("tab", { name: "India" }).click();
    const india = await panel.locator("[data-testid=india]").innerText();
    const sources = await panel.locator("[data-testid=india] a[target=_blank]").evaluateAll((as) => as.map((a) => a.href));
    assert(/wafer fabrication/i.test(india) && sources.length >= 2 && sources.every((h) => h.startsWith("https://")), india.slice(0, 120));
    await shot(page, "02-die-india");
    await panel.getByRole("tab", { name: "Overview" }).click();
    await panel.getByRole("radio", { name: "Beginner" }).click();
    assert((await guideDone()) === 1, "step 4 not marked done");
    await guideNext();
    return `6 tabs, mode switch works, India tab with ${sources.length} sourced entries`;
  });

  await step("step 5: level 3 interconnects; inspect the package routing", async () => {
    await page.click("[data-guide=next-level]");
    await settled(page);
    const s = await state(page);
    assert(s.level === "interconnect" && s.layers["heat-spreader"].visible === false && s.flow, s.level);
    await page.waitForTimeout(300);
    assert((await ev(page, (e) => e.store.getState().selection.hintId)) === "substrate-routing", "routing not pointed at");
    await shot(page, "04-interconnect");
    await page.locator("[data-guide=part-substrate-routing]").click();
    await page.waitForTimeout(300);
    assert((await guideDone()) === 1, "step 5 not marked done");
    await guideNext();
    return `explosion ${s.explosion}, scale ${await text(page, "[data-testid=scale-label]")}`;
  });

  await step("step 6: zoom transition into the die and find the transistor layer", async () => {
    const before = await text(page, "[data-testid=scale-label]");
    await page.click("[data-guide=next-level]");
    await settled(page, "die-stack");
    const after = await text(page, "[data-testid=scale-label]");
    assert(/nm|µm/.test(after), `scale ${after}`);
    await page.locator("[data-guide=part-devices]").click();
    await page.waitForTimeout(300);
    assert((await guideDone()) === 1, "step 6 not marked done");
    await guideNext();
    return `scale bar ${before} → ${after}; device layer selected`;
  });

  await step("step 7: separate the metal layers", async () => {
    await page.click("[data-guide=explode]");
    await page.waitForTimeout(1500);
    const s = await state(page);
    assert(s.explosion >= 0.5, `explosion ${s.explosion}`);
    assert((await guideDone()) === 1, "step 7 not marked done");
    await shot(page, "05-metal-separated");
    await guideNext();
    return `explosion ${s.explosion}`;
  });

  await step("hide one metal level and solo another", async () => {
    await page.locator("[data-guide=layer-m3]").uncheck();
    await page.waitForTimeout(200);
    let s = await state(page);
    assert(s.layers.m3.visible === false, "M3 still visible");
    await page.locator("[data-guide=layer-m3]").check();
    await page.locator("li", { has: page.locator("[data-guide=layer-m1]") }).getByRole("button", { name: "Solo" }).click();
    await page.waitForTimeout(200);
    const iso = await ev(page, (e) => e.store.getState().layers.isolatedLayerId);
    assert(iso === "m1", `isolated ${iso}`);
    await page.getByRole("button", { name: "Restore all layers" }).click();
    return "M3 hidden then shown, M1 soloed, layers restored";
  });

  await step("visualization modes: X-ray and cutaway", async () => {
    await page.getByRole("button", { name: "X-ray", exact: true }).click();
    let s = await state(page);
    assert(s.mode === "xray", `mode ${s.mode}`);
    await page.getByRole("button", { name: "X-ray", exact: true }).click();
    await page.getByRole("button", { name: "Cutaway", exact: true }).click();
    s = await state(page);
    assert(s.cut, "cutaway off");
    await page.getByRole("button", { name: "Cutaway", exact: true }).click();
    s = await state(page);
    assert(!s.cut && s.mode === "solid", "modes not restored");
    return "X-ray on and off, cutaway on and off";
  });

  await step("step 8: level 5, switch transistor architectures", async () => {
    await page.click("[data-guide=next-level]");
    await settled(page);
    const first = (await state(page)).model;
    await page.locator("[data-guide=architecture]").getByRole("radio", { name: "Planar" }).click();
    await settled(page, "planar-mosfet");
    await shot(page, "06-planar");
    await page.locator("[data-guide=architecture]").getByRole("radio", { name: "GAA" }).click();
    await settled(page, "gaa-nanosheet");
    await shot(page, "07-gaa");
    assert((await guideDone()) === 1, "step 8 not marked done");
    await guideNext();
    return `${first} → planar-mosfet → gaa-nanosheet`;
  });

  await step("step 9: identify the gate; India tab is honest about GAA", async () => {
    await page.waitForTimeout(300);
    assert((await ev(page, (e) => e.store.getState().selection.hintId)) === "gate", "gate not pointed at");
    await page.locator("[data-guide=part-gate]").click();
    await page.waitForTimeout(300);
    assert((await guideDone()) === 1, "step 9 not marked done");
    const panel = page.locator("[data-testid=info-panel]");
    await panel.getByRole("tab", { name: "India" }).click();
    const india = await panel.locator("[data-testid=india]").innerText();
    assert(/FinFET or gate-all-around/.test(india), india.slice(0, 160));
    await panel.getByRole("tab", { name: "Overview" }).click();
    await guideNext();
    return "gate selected; India tab says no announced Indian fab plans GAA nodes";
  });

  await step("step 10: level 6, switch the gate off and on; completion event", async () => {
    await page.click("[data-guide=next-level]");
    await settled(page, "nano-channel");
    let s = await state(page);
    assert(s.level === "on" && !s.hidden.includes("inversion-layer"), s.level);
    await page.locator("[data-guide=gate-toggle]").getByRole("radio", { name: "Gate off" }).click();
    await page.waitForTimeout(500);
    s = await state(page);
    assert(s.level === "off", `level ${s.level}`);
    await shot(page, "08-gate-off");
    await page.locator("[data-guide=gate-toggle]").getByRole("radio", { name: "Gate on" }).click();
    await page.waitForTimeout(500);
    assert((await guideDone()) === 1, "step 10 not marked done");
    await guideNext();
    await page.locator("[data-testid=completion]").waitFor({ timeout: 5000 });
    const done = await page.locator("[data-testid=guide]").innerText();
    assert(/Inside a Chip complete/i.test(done) && /10 of 10 steps done/.test(done) && /6 of 6 levels/.test(done), done.slice(0, 200).replace(/\s+/g, " "));
    const ev1 = await page.evaluate(() => window.__labCompleted);
    const stored = await page.evaluate(() => JSON.parse(localStorage.getItem("semitree.lab-completions") || "[]"));
    assert(ev1 && ev1.labId === "inside-a-chip" && ev1.steps.length === 10 && ev1.steps.every((x) => x.done), JSON.stringify(ev1));
    assert(stored.length >= 1 && stored[0].format === "semitree.lab-completion", "not stored");
    const lesson = await ev(page, (e) => e.api.exportState().lesson);
    assert(lesson.lessonId === "lab:inside-a-chip" && lesson.step === 10, JSON.stringify(lesson));
    await shot(page, "09-tour-complete");
    return `completion event: 10/10 steps, levels ${ev1.levelsVisited.join(",")}, ${ev1.durationSeconds} s; stored; lesson step in exports`;
  });

  await step("breadcrumbs jump back out to the package", async () => {
    await page.getByRole("navigation", { name: "Exploration depth" }).getByRole("button", { name: "Package" }).click();
    await settled(page, "processor-package");
    const s = await state(page);
    assert(s.level === "package", s.level);
    return "Nanoscale → Package in one step";
  });

  await step("Save stores the view in this browser (guest)", async () => {
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await page.waitForTimeout(300);
    const saves = await page.evaluate(() => JSON.parse(localStorage.getItem("semitree.chip-explorer.saves") || "[]"));
    assert(saves.length >= 1 && saves[0].format === "semitree.chip-explorer", "nothing saved");
    return `${saves.length} save(s) in localStorage`;
  });

  let link;
  await step("Share link restores level and architecture", async () => {
    await page.locator('[data-guide="level-5"]').click();
    await settled(page);
    await page.locator("[data-guide=architecture]").getByRole("radio", { name: "Planar" }).click();
    await settled(page, "planar-mosfet");
    await page.getByRole("button", { name: "Share", exact: true }).click();
    await page.waitForTimeout(300);
    link = await page.getByLabel("Share link").inputValue();
    assert(/#s=/.test(link), `link ${link}`);
    const p2 = await ctx.newPage();
    p2.on("pageerror", (e) => errors.push(`pageerror (shared): ${e.message}`));
    await p2.goto(link.replace(/^https?:\/\/[^/]+/, base));
    await settled(p2, "planar-mosfet");
    const lvl = await text(p2, "[data-testid=current-level]");
    await p2.close();
    assert(/Level 5 of 6/.test(lvl), lvl);
    return `${link.length} character link opens planar MOSFET at level 5`;
  });

  await step("← Out goes up one level", async () => {
    await page.click("[data-guide=prev-level]");
    await settled(page, "die-stack");
    return "Transistor → Die";
  });
  await ctx.close();

  // ---------------- Mobile ----------------
  console.log("Mobile (iPhone 13 emulation)");
  const mctx = await browser.newContext({ ...devices["iPhone 13"] });
  const m = await mctx.newPage();
  m.on("pageerror", (e) => errors.push(`mobile pageerror: ${e.message}`));
  await step("phone layout: viewport, tabs and level navigation", async () => {
    await m.goto(base + "/lab/chip/");
    await settled(m, "processor-package");
    const vp = await m.locator("[data-guide=viewport]").boundingBox();
    const width = await m.evaluate(() => document.documentElement.scrollWidth);
    assert(width <= 390 + 1, `page scrolls sideways (${width}px)`);
    assert(vp.height > 300, `viewport only ${vp.height}px tall`);
    await m.getByRole("tab", { name: "levels" }).tap();
    assert(await m.locator('[data-guide="level-3"]').isVisible(), "levels tab empty");
    await m.locator("[data-guide=next-level]").tap();
    await settled(m);
    const s = await state(m);
    assert(s.level === "thermal", s.level);
    await shot(m, "10-mobile");
    return `viewport ${Math.round(vp.width)}×${Math.round(vp.height)}, no sideways scroll, In → reached level 2`;
  });
  await step("phone: Inside a Chip opens with the tour, no sideways scroll", async () => {
    await m.goto(base + "/labs/inside-a-chip/");
    await settled(m, "processor-package");
    await m.locator("[data-testid=guide]").waitFor({ timeout: 5000 });
    const width = await m.evaluate(() => document.documentElement.scrollWidth);
    const g = await m.locator("[data-testid=guide]").boundingBox();
    const vp = await m.locator("[data-guide=viewport]").boundingBox();
    assert(width <= 391, `page scrolls sideways (${width}px)`);
    assert(g.height < vp.height * 0.6, `tour card covers ${Math.round((g.height / vp.height) * 100)}% of the view`);
    await shot(m, "11-mobile-tour");
    return `tour card ${Math.round(g.height)} px of a ${Math.round(vp.height)} px view`;
  });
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
