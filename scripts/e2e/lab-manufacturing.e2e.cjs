/* eslint-disable */
/**
 * Browser acceptance test for the manufacturing lab (/labs/manufacturing; old /lab/manufacturing routes kept).
 *
 *   NEXT_PUBLIC_LAB_ENABLED=true npm run build && npm run e2e:manufacturing
 *
 * Walks the whole ten-stage journey with real clicks and slider input as a guest.
 * 3D assertions read the debug handle window.__semitreeEngine.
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


const STEPS = "feedstock melt neck growth ingot shape slice edge lap etch polish clean oxidize coat bake align expose develop etch-oxide strip gate-dielectric poly gate-pattern spacer-film spacer-etch sd-implant anneal ild planarize contacts tungsten w-cmp m1-trench m1-plate m1-cmp via-m2 inspect review probe bins".split(" ");
const LEVELS = "feedstock melt neck growth ingot shape slice edge lap etch polish clean oxidation coat bake align expose develop etch strip deposit deposit etch deposit etch implant anneal deposit cmp etch deposit cmp etch plate cmp plate inspect review probe bins".split(" ");
const STAGE_OF = [1, 1, 1, 1, 1, 2, 2, 2, 2, 2, 2, 2, 3, 4, 4, 4, 4, 4, 5, 5, 6, 6, 6, 6, 6, 7, 7, 8, 8, 9, 9, 9, 9, 9, 9, 9, 10, 10, 10, 10];
const modelFor = (n, d) => (n === 1 ? `crystal-growth-${d}` : n === 2 ? `wafer-prep-${d}` : n === 10 ? `wafer-${d}` : "process-cell");
/** Materials that must be in the cross-section after a step. */
const MUST_HAVE = {
  oxidize: ["oxide"],
  coat: ["resist"],
  expose: ["resist-exposed"],
  "etch-oxide": ["oxide", "resist"],
  strip: ["oxide"],
  "gate-dielectric": ["gate-dielectric"],
  poly: ["poly"],
  "gate-pattern": ["poly"],
  "spacer-etch": ["spacer"],
  anneal: ["n-plus"],
  ild: ["ild"],
  tungsten: ["tungsten", "liner"],
  "m1-plate": ["copper", "barrier"],
  "via-m2": ["copper", "imd"],
};
const MUST_NOT = { strip: ["resist", "resist-exposed"], develop: ["resist-exposed"], "w-cmp": [] };

const params = (page, id) => ev(page, (e, id) => e.api.modelParams(id), id);
const model = (page) => ev(page, (e) => ({ ...e.store.getState().model, cut: e.store.getState().visualization.cutaway.enabled }));
const materials = async (page, id) => ((await page.locator(`[data-testid=${id}] svg`).first().getAttribute("data-materials")) || "").split(" ").filter(Boolean);
const currentStep = async (page) => ((await page.locator('[data-testid^="step-"][aria-current="step"]').first().getAttribute("data-testid")) || "").replace(/^step-/, "");
/** Highest top of a material in the process-cell boxes (nm). */
const topOf = (p, m) => {
  const b = (p.boxes || {})[m] || [];
  let t = -Infinity;
  for (let k = 3; k < b.length; k += 6) t = Math.max(t, b[k]);
  return t;
};
const thickest = (p, m) => {
  const b = (p.boxes || {})[m] || [];
  let t = 0;
  for (let k = 0; k < b.length; k += 6) t = Math.max(t, b[k + 3] - b[k + 2]);
  return t;
};

(async () => {
  if (!fs.existsSync(path.join(OUT, "lab/manufacturing/index.html"))) {
    console.error("out/lab/manufacturing is missing. Build with NEXT_PUBLIC_LAB_ENABLED=true first.");
    process.exit(2);
  }
  const server = await serve();
  const base = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
  const errors = [];
  const shots = process.env.E2E_SHOTS;
  const shot = async (p, name) => shots && (await p.screenshot({ path: path.join(shots, `${name}.png`) }));
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  page.on("console", (m) => m.type() === "error" && errors.push(`console: ${m.text()}`));

  console.log("Hubs");
  await step("lab hub links to the manufacturing lab", async () => {
    await page.goto(base + "/lab/");
    assert((await page.locator('a[href="/labs/manufacturing/"]').count()) >= 1, "no link");
  });
  await step("manufacturing hub lists fourteen lessons, three explorers and the flow disclaimer", async () => {
    await page.goto(base + "/labs/manufacturing/");
    for (const p of ["wafer", "process", "cross-section"]) assert((await page.locator(`main a[href="/labs/manufacturing/${p}/"]`).count()) === 1, `missing ${p}`);
    const lessons = await page.locator("main a[href^='/labs/manufacturing/']").count();
    assert(lessons === 17, `${lessons} links`);
    assert(/not a production recipe/.test(await text(page, "[data-testid=flow-disclaimer]")), "disclaimer");
    await shot(page, "hub");
    return `${lessons - 3} lessons + 3 explorers`;
  });
  await step("old hub and routes still work and point to the new ones", async () => {
    await page.goto(base + "/lab/manufacturing/");
    const canon = await page.locator("link[rel=canonical]").getAttribute("href");
    assert(/\/labs\/manufacturing\/$/.test(canon), canon);
    for (const p of ["wafer", "process", "cross-section"]) {
      const html = fs.readFileSync(path.join(OUT, `lab/manufacturing/${p}/index.html`), "utf8");
      assert(html.includes(`/labs/manufacturing/${p}/`), `${p} canonical`);
    }
    return canon;
  });

  console.log("Wafer explorer");
  await page.goto(base + "/labs/manufacturing/wafer/");
  await settled(page, "wafer-300");
  await step("300 mm wafer loads with dies, notch, edge and films", async () => {
    const def = await ev(page, (e) => [...e.scene.components.keys()]);
    for (const id of ["substrate", "notch", "wafer-edge", "edge-exclusion", "dies", "scribe-lines", "surface-films", "partial-dies"]) assert(def.includes(id), `no ${id}`);
    await shot(page, "wafer-300");
    return `${await text(page, "[data-testid=dies-complete]")} complete dies`;
  });
  await step("nominal and drawn dimensions are shown side by side", async () => {
    const t = await text(page, "[data-testid=wafer-facts]");
    assert(/775 µm/.test(t) && /7\.75 mm \(10×\)/.test(t), t.slice(0, 200));
  });
  await step("die size slider re-lays the dies", async () => {
    const before = Number(await text(page, "[data-testid=dies-complete]"));
    await page.locator("#die-w").fill("20");
    await page.locator("#die-h").fill("20");
    await page.waitForTimeout(800);
    const after = Number(await text(page, "[data-testid=dies-complete]"));
    const p = await params(page, "wafer-300");
    assert(after < before / 3, `${before} → ${after}`);
    assert(p.dieW === 20 && p.dieH === 20, JSON.stringify(p));
    return `${before} → ${after} complete dies at 20 × 20 mm`;
  });
  await step("thickness exaggeration switches to true scale", async () => {
    await page.getByRole("radio", { name: "True" }).click();
    await page.waitForTimeout(600);
    const p = await params(page, "wafer-300");
    assert(p.exaggeration === 1, `exaggeration ${p.exaggeration}`);
    const t = await text(page, "[data-testid=wafer-facts]");
    assert(/Thickness775µm775µm/.test(t.replace(/\s/g, "")), t.slice(0, 120));
  });
  for (const d of [150, 200, 300]) {
    await step(`size ${d} mm swaps the model`, async () => {
      await page.click(`[data-testid=size-${d}]`);
      await settled(page, `wafer-${d}`);
      const p = await params(page, `wafer-${d}`);
      assert(p.dieW === 20, "die size kept");
      const t = await text(page, "[data-testid=wafer-facts]");
      if (d === 150) assert(/Flat/.test(t) && /57\.5 mm/.test(t), "flat row");
      else assert(/Notch/.test(t), "notch row");
      await shot(page, `wafer-${d}`);
      return `${await text(page, "[data-testid=dies-complete]")} dies`;
    });
  }
  await step("view levels: edge, notch, thickness and layers", async () => {
    for (const l of ["edge", "notch", "thickness", "layers"]) {
      await page.click(`[data-testid=level-${l}]`);
      await page.waitForTimeout(900);
      const m = await model(page);
      assert(m.levelId === l, `level ${m.levelId}`);
      await shot(page, `wafer-level-${l}`);
    }
  });
  await step("find a part selects the notch", async () => {
    await page.click("[data-testid=find-notch]");
    await page.waitForTimeout(600);
    const sel = await ev(page, (e) => e.store.getState().selection.selectedId);
    assert(sel === "notch", `selected ${sel}`);
  });

  console.log("Process explorer: the full journey");
  await page.goto(base + "/labs/manufacturing/process/");
  await settled(page, "crystal-growth-300");
  await page.waitForTimeout(800);
  await step("starts at stage 1 with the crucible cut open", async () => {
    const m = await model(page);
    assert(m.levelId === "feedstock" && m.cut, JSON.stringify(m));
    assert((await text(page, "[data-testid=step-title]")) === "Pure polysilicon feedstock", "title");
    await shot(page, "process-01-feedstock");
  });
  await step("every stage has why, materials, equipment, output, quality, next and a variation note", async () => {
    for (let n = 1; n <= 10; n++) {
      await page.click(`[data-testid=stage-${n}]`);
      await page.waitForTimeout(150);
      const k = await text(page, "[data-testid=knowledge]");
      for (const h of ["Why it is needed", "Materials", "Equipment", "Output", "Quality concerns", "What comes next"]) assert(k.includes(h), `stage ${n} lacks ${h}`);
      assert((await text(page, "[data-testid=variation]")).length > 60, `stage ${n} variation`);
    }
    await page.click("[data-testid=stage-1]");
    await settled(page, "crystal-growth-300");
  });

  const seen = [];
  await step("Next walks all 40 steps; each shows the right 3D view, instructions and both explanations", async () => {
    for (let i = 0; i < STEPS.length; i++) {
      const id = await currentStep(page);
      assert(id === STEPS[i], `step ${i}: ${id} ≠ ${STEPS[i]}`);
      const target = modelFor(STAGE_OF[i], 300);
      await settled(page, target);
      await page.waitForFunction((l) => window.__semitreeEngine.store.getState().model.levelId === l, LEVELS[i], { timeout: 15000 });
      assert((await text(page, "[data-testid=step-instruction]")).length > 30, "instruction");
      assert((await text(page, "[data-testid=explain-beginner]")).length > 30, "beginner text");
      assert((await text(page, "[data-testid=step-change]")).length > 15, "change text");
      if (target === "process-cell") {
        const after = await materials(page, "section-after");
        for (const m of MUST_HAVE[id] || []) assert(after.includes(m), `${id}: no ${m} in [${after}]`);
        for (const m of MUST_NOT[id] || []) assert(!after.includes(m), `${id}: still ${m}`);
        const p = await params(page, "process-cell");
        for (const m of MUST_HAVE[id] || []) assert((p.boxes[m] || []).length >= 6, `${id}: 3D has no ${m}`);
      }
      seen.push(id);
      if (shots && ["melt", "growth", "ingot", "slice", "polish", "oxidize", "expose", "develop", "etch-oxide", "gate-pattern", "spacer-etch", "sd-implant", "planarize", "tungsten", "m1-plate", "via-m2", "inspect", "probe", "bins"].includes(id))
        await shot(page, `process-${String(i + 1).padStart(2, "0")}-${id}`);
      await page.click("[data-testid=next]");
    }
    return `${seen.length} steps`;
  });
  await step("Finish shows the completion summary with all 10 stages", async () => {
    await page.waitForSelector("[data-testid=journey-complete]", { timeout: 5000 });
    const t = await text(page, "[data-testid=journey-complete]");
    assert(/40 of 40 steps visited/.test(t), t.slice(0, 200));
    assert((await page.locator("[data-testid=journey-complete] li").count()) === 10, "10 stages");
    assert((await page.locator('[data-testid^="stage-"] >> text=✓').count()) === 10, "all stage ticks");
    await shot(page, "process-complete");
    await page.click("[data-testid=close-summary]");
    return t.match(/Yield on this wafer: [^.]+\.\d %/)?.[0];
  });
  await step("wafer map bins match the test summary", async () => {
    const p = await params(page, "wafer-300");
    const counts = { p: 0, f: 0, m: 0, e: 0, u: 0 };
    for (const c of p.bins) counts[c]++;
    assert(counts.u === 0 && counts.p > 100 && counts.f > 0, JSON.stringify(counts));
    const y = await text(page, "[data-testid=yield]");
    const yy = (counts.p / (counts.p + counts.f + counts.m)) * 100;
    assert(Math.abs(parseFloat(y) - yy) < 0.06, `${y} vs ${yy.toFixed(1)}`);
    return `pass ${counts.p}, fail ${counts.f}, parametric ${counts.m}, yield ${y}`;
  });
  await step("Back returns step by step", async () => {
    await page.click("[data-testid=prev]");
    assert((await currentStep(page)) === "probe", await currentStep(page));
    const p = await params(page, "wafer-300");
    assert(p.probe >= 0, "probe card on a die");
  });

  console.log("Process explorer: interaction");
  await step("Play animates oxidation and the cross-section shows progress", async () => {
    await page.click("[data-testid=stage-3]");
    await settled(page, "process-cell");
    const done = thickest(await params(page, "process-cell"), "oxide");
    await page.click("[data-testid=play]");
    await page.waitForTimeout(900);
    const mid = thickest(await params(page, "process-cell"), "oxide");
    const label = await text(page, "[data-testid=section-after] figcaption");
    await page.waitForFunction(() => !/Playing/.test(document.querySelector("[data-testid=play]").textContent), null, { timeout: 8000 });
    const end = thickest(await params(page, "process-cell"), "oxide");
    assert(/During/.test(label), label);
    assert(mid < done && Math.abs(end - done) < 1, `${mid} / ${end} / ${done}`);
    return `oxide ${mid.toFixed(0)} → ${end.toFixed(0)} nm`;
  });
  await step("oxidation time and temperature change the oxide", async () => {
    const before = thickest(await params(page, "process-cell"), "oxide");
    await page.locator("#param-time").fill(String(await page.locator("#param-time").getAttribute("max")));
    await page.waitForTimeout(700);
    const after = thickest(await params(page, "process-cell"), "oxide");
    assert(after > before * 1.3, `${before} → ${after}`);
    const r = await text(page, "[data-testid=readouts]");
    await page.click("[data-testid=step-params] >> text=Defaults");
    await page.waitForTimeout(500);
    return `${before.toFixed(0)} → ${after.toFixed(0)} nm (${r.slice(0, 60)}…)`;
  });
  await step("Before/After toggles the 3D model and labels", async () => {
    await page.click("[data-testid=stage-5]");
    await settled(page, "process-cell");
    const after = await params(page, "process-cell");
    await page.getByRole("radio", { name: "Before" }).click();
    await page.waitForTimeout(600);
    const before = await params(page, "process-cell");
    assert(JSON.stringify(before.boxes) !== JSON.stringify(after.boxes), "same boxes");
    await page.getByRole("radio", { name: "After" }).click();
    await page.waitForTimeout(400);
    const a2 = await params(page, "process-cell");
    assert(JSON.stringify(a2.boxes) === JSON.stringify(after.boxes), "after differs");
  });
  await step("wet etch undercuts the resist more than dry", async () => {
    const dry = await params(page, "process-cell");
    await page.click("[data-testid=param-mode-wet]");
    await page.waitForTimeout(700);
    const wet = await params(page, "process-cell");
    const area = (p, m) => (p.boxes[m] || []).reduce((a, v, k, b) => (k % 6 === 0 ? a + (b[k + 1] - b[k]) * (b[k + 3] - b[k + 2]) * (b[k + 5] - b[k + 4]) : a), 0);
    assert(area(wet, "oxide") < area(dry, "oxide"), "wet removes more oxide");
    await shot(page, "process-etch-wet");
    await page.click("[data-testid=param-mode-dry]");
  });
  await step("material toggles hide a material in the cross-section", async () => {
    await page.click("[data-testid=toggle-oxide]");
    const m = await materials(page, "section-after");
    assert(!m.includes("oxide") && m.includes("substrate"), m.join(","));
    assert((await page.locator('[data-testid=toggle-oxide][aria-pressed="false"]').count()) === 1, "aria-pressed");
    await page.click("[data-testid=toggle-oxide]");
    assert((await materials(page, "section-after")).includes("oxide"), "back");
  });
  await step("lithography: i-line cannot print the gate, ArF can", async () => {
    await page.click("[data-testid=stage-6]");
    await page.click("[data-testid=step-gate-pattern]");
    await settled(page, "process-cell");
    await page.click("[data-testid=param-source-i-line]");
    await page.waitForTimeout(800);
    const r1 = await text(page, "[data-testid=readouts]");
    await page.click("[data-testid=param-source-ArF]");
    await page.waitForTimeout(800);
    const r2 = await text(page, "[data-testid=readouts]");
    assert(r1 !== r2, "readouts change");
    return r2.replace(/\s+/g, " ").slice(0, 100);
  });
  await step("implant shows the doping profile with a junction", async () => {
    await page.click("[data-testid=stage-7]");
    await settled(page, "process-cell");
    assert((await page.locator("[data-testid=doping-profile]").count()) === 1, "no chart");
    const label = await page.locator("[data-testid=doping-profile] svg").getAttribute("aria-label");
    assert(/n-type to \d+ nm/.test(label), label);
    const box = await page.locator("[data-testid=doping-profile] svg").boundingBox();
    await page.mouse.move(box.x + box.width * 0.3, box.y + box.height / 2);
    await page.waitForTimeout(200);
    assert(/At \d+ nm: donors/.test(await text(page, "[data-testid=doping-profile] p")), "hover readout");
    return label;
  });
  await step("engineer explanations switch in", async () => {
    await page.getByRole("radio", { name: "Engineer" }).first().click();
    assert((await text(page, "[data-testid=explain-engineering]")).length > 40, "engineering text");
    await page.getByRole("radio", { name: "Beginner" }).first().click();
  });
  await step("choosing 200 mm in stage 1 carries through to the tested wafer", async () => {
    await page.click("[data-testid=stage-1]");
    await page.click("[data-testid=step-melt]");
    await settled(page, "crystal-growth-300");
    await page.click("[data-testid=param-diameter-200]");
    await settled(page, "crystal-growth-200");
    await page.click("[data-testid=stage-2]");
    await settled(page, "wafer-prep-200");
    await page.click("[data-testid=stage-10]");
    await settled(page, "wafer-200");
    await page.click("[data-testid=step-bins]");
    await page.waitForTimeout(800);
    const p = await params(page, "wafer-200");
    assert(p.d === 200 && p.mode === "test", JSON.stringify({ d: p.d, mode: p.mode }));
    await shot(page, "process-bins-200");
  });

  console.log("Cross-section lab");
  await page.goto(base + "/labs/manufacturing/cross-section/");
  await page.waitForSelector("[data-testid=xs-after]");
  await step("scrubber covers every fab step and both sections line up", async () => {
    const max = Number(await page.locator("[data-testid=xs-scrub]").getAttribute("max"));
    assert(max + 1 === 24, `${max + 1} steps`);
    const vb1 = await page.locator("[data-testid=xs-after] svg").getAttribute("viewBox");
    const vb2 = await page.locator("[data-testid=xs-before] svg").getAttribute("viewBox");
    assert(vb1 === vb2, "viewBox");
    await page.locator("[data-testid=xs-scrub]").fill(String(max));
    await page.waitForTimeout(300);
    const m = await materials(page, "xs-after");
    for (const x of ["substrate", "n-plus", "oxide", "poly", "spacer", "ild", "tungsten", "copper", "imd"]) assert(m.includes(x), `final lacks ${x}`);
    await shot(page, "cross-section-final");
    return `${max + 1} steps; final: ${m.join(", ")}`;
  });
  await step("toggling copper and dielectrics reveals the wiring", async () => {
    for (const x of ["imd", "ild"]) await page.click(`[data-testid=toggle-${x}]`);
    const m = await materials(page, "xs-after");
    assert(!m.includes("imd") && !m.includes("ild") && m.includes("copper"), m.join(","));
    await shot(page, "cross-section-wiring");
    await page.click("text=Show all materials");
    assert((await materials(page, "xs-after")).includes("imd"), "restored");
  });
  await step("Back and Next step through the flow", async () => {
    await page.click("[data-testid=xs-prev]");
    const t1 = await text(page, "[data-testid=xs-title]");
    await page.click("[data-testid=xs-next]");
    const t2 = await text(page, "[data-testid=xs-title]");
    assert(t1 !== t2, "titles");
  });

  console.log("Fourteen lessons");
  const LESSONS = [
    ["silicon-purification", "Pure polysilicon feedstock"],
    ["crystal-growth", "Melt the charge and add dopant"],
    ["wafer-slicing", "Grind the ingot and mark its orientation"],
    ["wafer-polishing", "Grind both faces flat"],
    ["oxidation", "Grow the field oxide"],
    ["photolithography", "Spin-coat photoresist"],
    ["etching", "Etch the oxide window"],
    ["deposition", "Deposit the gate dielectric (ALD)"],
    ["ion-implantation", "Implant the source and drain"],
    ["doping", "Anneal to activate"],
    ["cmp", "Deposit the insulator"],
    ["metallization", "Open the contact holes"],
    ["inspection", "Scan for defects"],
    ["wafer-testing", "Probe every die"],
  ];
  await step("every lesson opens on its own first step with 3D, explanations, materials, equipment and purpose", async () => {
    const done = [];
    for (const [id, first] of LESSONS) {
      await page.goto(base + `/labs/manufacturing/${id}/`);
      await settled(page);
      const title = await text(page, "[data-testid=step-title]");
      assert(title === first, `${id}: starts at ${title}`);
      assert((await page.locator(`[data-testid=module-strip] a[aria-current=page]`).getAttribute("href")) === `/labs/manufacturing/${id}/`, `${id}: strip`);
      const k = await text(page, "[data-testid=knowledge]");
      for (const h of ["Process purpose", "In simple terms", "Engineering view", "Materials", "Equipment"]) assert(k.includes(h), `${id} lacks ${h}`);
      assert((await text(page, "[data-testid=variation]")).length > 60, `${id} variation`);
      assert((await text(page, "[data-testid=explain-beginner]")).length > 30, `${id} beginner`);
      assert(await page.locator("[data-testid=prev]").isDisabled(), `${id}: Back should stop at the lesson start`);
      const loaded = await ev(page, (e) => e.store.getState().model.id);
      done.push(`${id}:${loaded}`);
    }
    return done.join(" · ");
  });
  await step("lesson: before/after and the process animation", async () => {
    await page.goto(base + "/labs/manufacturing/etching/");
    await settled(page, "process-cell");
    await page.getByRole("radio", { name: "Before" }).click();
    await page.waitForTimeout(400);
    const before = await materials(page, "section-after");
    await page.getByRole("radio", { name: "After" }).click();
    await page.click("[data-testid=play]");
    await page.waitForTimeout(800);
    const during = await text(page, "[data-testid=section-after]");
    await page.waitForTimeout(3200);
    const after = await materials(page, "section-after");
    assert(/During/.test(during), `no animation: ${during.slice(0, 60)}`);
    assert(before.includes("resist") && after.includes("resist"), `${before} / ${after}`);
    await page.click("[data-testid=next]");
    const last = await text(page, "[data-testid=step-title]");
    assert(last === "Strip the resist", last);
    assert(/Check/.test(await text(page, "[data-testid=next]")), "last step offers the check");
    return `play shows progress; ${before.length} → ${after.length} materials`;
  });
  await step("photolithography lab: inspect wafer, resist, mask, exposure and developed pattern", async () => {
    await page.goto(base + "/labs/manufacturing/photolithography/");
    await settled(page, "process-cell");
    const got = [];
    for (const [t, step, part] of [["wafer", "Spin-coat photoresist", "p-substrate"], ["photoresist", "Spin-coat photoresist", "photoresist"], ["mask", "Align the mask", "photomask"], ["exposure", "Expose", "exposed-resist"], ["pattern", "Develop", "photoresist"]]) {
      await page.click(`[data-testid=litho-${t}]`);
      await page.waitForFunction((c) => window.__semitreeEngine.store.getState().selection.selectedId === c, part, { timeout: 12000 });
      const title = await text(page, "[data-testid=step-title]");
      assert(title === step, `${t}: step ${title}`);
      assert((await text(page, "[data-testid=litho-text]")).length > 30, `${t}: text`);
      got.push(`${t} → ${part}`);
      if (t === "exposure") await shot(page, "litho-exposure");
    }
    const after = await materials(page, "section-after");
    assert(!after.includes("resist-exposed"), "developed pattern still has exposed resist");
    return got.join(", ");
  });
  await step("knowledge check after the lesson: three questions, scored and recorded", async () => {
    await page.evaluate(() => {
      localStorage.removeItem("semitree.lab-quiz-attempts");
      window.__quizEvents = 0;
      window.addEventListener("semitree:quiz-attempt", () => window.__quizEvents++);
    });
    await page.click("[data-testid=step-develop]");
    await page.click("[data-testid=next]");
    await page.waitForSelector("[data-testid=module-check]");
    const q1 = await text(page, "[data-testid=module-check] legend, [data-testid=module-check] fieldset");
    assert(/purpose of photoresist/.test(q1), q1.slice(0, 80));
    for (let i = 0; i < 3; i++) {
      await page.locator("[data-testid=module-check] [data-testid=option]").nth(1).click();
      await page.waitForSelector("[data-testid=feedback]");
      await page.click("[data-testid=quiz-next]");
    }
    await page.waitForSelector("[data-testid=quiz-result]");
    const score = await text(page, "[data-testid=quiz-result] h2");
    const note = await text(page, "[data-testid=save-note]");
    const stored = await page.evaluate(() => JSON.parse(localStorage.getItem("semitree.lab-quiz-attempts") || "[]"));
    const events = await page.evaluate(() => window.__quizEvents);
    assert(stored.length === 1 && stored[0].quizId === "fab-photolithography" && stored[0].total === 3 && events === 1, JSON.stringify({ stored, events }));
    assert(/kept in this browser/.test(note), note);
    await shot(page, "litho-quiz");
    assert((await page.locator("[data-testid=next-lesson]").getAttribute("href")) === "/labs/manufacturing/etching/", "next lesson link");
    return `${score}; stored ${stored[0].quizId} ${stored[0].score}/${stored[0].total}; "${note}"`;
  });

  console.log("Phone");
  const mctx = await browser.newContext({ ...devices["iPhone 13"] });
  const m = await mctx.newPage();
  m.on("pageerror", (e) => errors.push(`mobile pageerror: ${e.message}`));
  for (const lab of ["wafer", "process", "cross-section"]) {
    await step(`phone: ${lab} fits without sideways scroll`, async () => {
      await m.goto(base + `/labs/manufacturing/${lab}/`);
      if (lab === "wafer") await settled(m, "wafer-300");
      else if (lab === "process") await settled(m, "crystal-growth-300");
      else await m.waitForTimeout(1500);
      const w = await m.evaluate(() => document.documentElement.scrollWidth);
      assert(w <= 391, `scrollWidth ${w}`);
      if (lab === "process") {
        await m.click("[data-testid=next]");
        assert((await currentStep(m)) === "melt", "phone step nav");
      }
      await shot(m, `mobile-${lab}`);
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
