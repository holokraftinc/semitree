/* eslint-disable */
/**
 * Browser acceptance test for the electronics labs (Phase 3 hub /lab/electronics, Phase 4 routes under /labs/).
 *
 *   NEXT_PUBLIC_LAB_ENABLED=true npm run build && npm run e2e:electronics
 *
 * Drives every lab with real clicks, drags and slider input as a guest.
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

const GATE_EXPECT = { NOT: [1, 0], AND: [0, 0, 0, 1], OR: [0, 1, 1, 1], NAND: [1, 1, 1, 0], NOR: [1, 0, 0, 0], XOR: [0, 1, 1, 0], XNOR: [1, 0, 0, 1] };

(async () => {
  if (!fs.existsSync(path.join(OUT, "lab/electronics/index.html"))) {
    console.error("out/lab/electronics is missing. Build with NEXT_PUBLIC_LAB_ENABLED=true first.");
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

  console.log("Hub");
  await step("hub lists the five labs", async () => {
    await page.goto(base + "/lab/electronics/");
    const links = await page.locator("main a[href^='/labs/']").allTextContents();
    assert(links.length === 5, `found ${links.length} labs`);
    return links.join(" · ");
  });

  console.log("Lab 1: transistor explorer");
  await step("loads a 3D transistor and rotates", async () => {
    await page.goto(base + "/labs/transistor/");
    await settled(page, "finfet");
    const before = await ev(page, (e) => e.api.exportState().camera.position);
    const vp = await page.locator("[data-testid=viewport]").boundingBox();
    const x = vp.x + vp.width / 2, y = vp.y + vp.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    for (let i = 1; i <= 8; i++) await page.mouse.move(x + i * 15, y);
    await page.mouse.up();
    await page.waitForTimeout(600);
    const after = await ev(page, (e) => e.api.exportState().camera.position);
    assert(Math.hypot(...after.map((v, i) => v - before[i])) > 1e-3, "did not rotate");
    return "FinFET loaded, drag rotates";
  });
  for (const [label, id] of [["Planar", "planar-mosfet"], ["GAA nanowire", "gaa-nanowire"], ["Nanosheet", "gaa-nanosheet"], ["FinFET", "finfet"]]) {
    await step(`${label}: every required part is selectable and explained`, async () => {
      await page.getByRole("radiogroup", { name: "Transistor architecture" }).getByRole("radio", { name: label, exact: true }).click();
      await settled(page, id);
      const found = [];
      for (const part of ["source", "drain", "gate", "channel", "gate-dielectric", "substrate", "contacts"]) {
        await page.click(`[data-testid=find-${part}]`);
        await page.waitForTimeout(150);
        const sel = await ev(page, (e) => e.store.getState().selection.selectedId);
        assert(sel, `${part}: nothing selected`);
        const panel = await page.locator("[data-testid=info-panel]").innerText();
        assert(/Purpose/.test(panel) && /Material/.test(panel), `${part}: no explanation`);
        found.push(sel);
      }
      await shot(page, `lab1-${id}`);
      return found.join(", ");
    });
  }
  await step("cutaway, X-ray and exploded structure", async () => {
    await page.getByRole("button", { name: "X-ray", exact: true }).click();
    let s = await ev(page, (e) => e.store.getState().visualization);
    assert(s.mode === "xray", "no xray");
    await page.getByRole("button", { name: "X-ray", exact: true }).click();
    await page.getByRole("button", { name: "Cutaway", exact: true }).click();
    s = await ev(page, (e) => e.store.getState().visualization);
    assert(s.cutaway.enabled, "no cutaway");
    await page.getByRole("button", { name: "Cutaway", exact: true }).click();
    await page.getByRole("button", { name: "Explode", exact: true }).click();
    await page.waitForTimeout(1200);
    const x = await ev(page, (e) => e.store.getState().animation.explosion);
    assert(x >= 0.99, `explosion ${x}`);
    await shot(page, "lab1-exploded");
    return "all three modes switch on and off";
  });

  await step("lesson: nine steps walk all four architectures, explode and isolate", async () => {
    await ev(page, (e) => e.api.collapse());
    await page.click("[data-testid=companion-tab-lesson]");
    await page.click("[data-testid=lesson-show]");
    await settled(page, "planar-mosfet");
    const seen = ["planar-mosfet"];
    let exploded = 0, isolated = null;
    for (let i = 2; i <= 9; i++) {
      await page.click("[data-testid=lesson-next]");
      await page.waitForTimeout(400);
      await settled(page);
      const st = await ev(page, (e) => ({ id: e.store.getState().model.id, x: e.store.getState().animation.explosion, iso: e.store.getState().layers.isolatedLayerId, sel: e.store.getState().selection.selectedId }));
      if (!seen.includes(st.id)) seen.push(st.id);
      if (i === 5) exploded = st.x;
      if (i === 7) isolated = st.iso;
    }
    const count = await text(page, "[data-testid=lesson-count]");
    assert(/9 of 9/.test(count), count);
    assert(exploded > 0.5, `explosion at step 5: ${exploded}`);
    assert(isolated === "channel", `isolated ${isolated}`);
    assert(seen.join(",") === "planar-mosfet,finfet,gaa-nanosheet,gaa-nanowire", seen.join(","));
    await shot(page, "lab1-lesson");
    return `${seen.join(" → ")}; explode ${exploded.toFixed(2)}; isolated ${isolated}`;
  });
  await step("examples and specifications panels", async () => {
    await page.click("[data-testid=companion-tab-examples]");
    const ex = await page.locator("[data-testid=examples] li").count();
    await page.click("[data-testid=companion-tab-specs]");
    const specs = await page.locator("[data-testid=specs]").innerText();
    assert(ex >= 3, `examples ${ex}`);
    assert(/Accuracy/.test(specs) && /nm/.test(specs), specs.slice(0, 120));
    await page.click("[data-testid=companion-tab-lesson]");
    return `${ex} examples; specs read from the model`;
  });
  await step("old route /lab/electronics/transistors/ still works and points to the new one", async () => {
    await page.goto(base + "/lab/electronics/transistors/");
    await settled(page, "finfet");
    const canon = await page.locator("link[rel=canonical]").getAttribute("href");
    assert(/\/labs\/transistor\/$/.test(canon), canon);
    const tab = await page.locator("nav[aria-label='Electronics lab'] a").first().getAttribute("href");
    assert(tab === "/labs/transistor/", tab);
    return `canonical ${canon}`;
  });

  console.log("Lab 2: switching simulator");
  const sim = () =>
    ev(page, (e) => ({
      p: e.runtime.getState().effectParams,
      inv: e.store.getState().layers.byId.inversion,
      level: e.store.getState().model.levelId,
    }));
  await step("starts ON with a formed channel and moving carriers", async () => {
    await page.goto(base + "/labs/transistor-simulator/");
    await settled(page, "nano-channel");
    await page.waitForTimeout(500);
    const s = await sim();
    const badge = await text(page, "[data-testid=state-badge]");
    assert(s.level === "live", s.level);
    assert(/ON/.test(badge) && s.p.electrons.intensity > 0.9 && s.p.electrons.rate > 0 && s.inv.visible, JSON.stringify({ badge, s }));
    return badge;
  });
  await step("gate voltage to 0: transistor turns OFF, channel and current vanish", async () => {
    const idOn = await text(page, "[data-testid=id-value]");
    await page.locator("#vg").fill("0");
    await page.waitForTimeout(400);
    const s = await sim();
    const badge = await text(page, "[data-testid=state-badge]");
    const region = await text(page, "[data-testid=region-title]");
    const idOff = await text(page, "[data-testid=id-value]");
    assert(/OFF/.test(badge) && /OFF/.test(region), `${badge} / ${region}`);
    assert(s.p.electrons.intensity === 0 && !s.inv.visible && s.p["gate-field"].intensity < 0.05, JSON.stringify(s));
    assert(/[pfn]A/.test(idOff), `off current ${idOff}`);
    await shot(page, "lab2-off");
    return `Id ${idOn} → ${idOff}; ${region}`;
  });
  await step("small drain voltage: linear region; I–V point follows", async () => {
    const before = await page.locator("[data-testid=iv-point]").getAttribute("cx");
    await page.locator("#vg").fill("1.2");
    await page.locator("#vd").fill("0.15");
    await page.waitForTimeout(400);
    const region = await text(page, "[data-testid=region-title]");
    const after = await page.locator("[data-testid=iv-point]").getAttribute("cx");
    assert(/linear/.test(region), region);
    assert(before !== after, "I–V marker did not move");
    const s = await sim();
    assert(s.p["drain-field"].intensity < 0.2, "drain field not weak");
    return `${region}, marker x ${before} → ${after}`;
  });
  await step("source voltage raises the source: Vgs drops and it switches off", async () => {
    await page.locator("#vd").fill("1.2");
    await page.locator("#vs").fill("0.9");
    await page.waitForTimeout(300);
    const badge = await text(page, "[data-testid=state-badge]");
    assert(/OFF/.test(badge), badge);
    return badge;
  });
  await step("drain below source: current and carriers reverse", async () => {
    await page.locator("#vs").fill("0.8");
    await page.locator("#vd").fill("0");
    await page.locator("#vg").fill("1.2");
    await page.waitForTimeout(300);
    const s = await sim();
    const id = await text(page, "[data-testid=id-value]");
    assert(s.p.electrons.rate < 0 && id.startsWith("-"), `${id} rate ${s.p.electrons.rate}`);
    return `Id ${id}, carrier rate ${s.p.electrons.rate.toFixed(2)}`;
  });
  await step("animation speed control and the educational disclaimer", async () => {
    await page.locator("#vs").fill("0");
    await page.locator("#vd").fill("1.2");
    await page.locator("#speed").fill("2");
    await page.waitForTimeout(300);
    const fast = (await sim()).p.electrons.rate;
    await page.locator("#speed").fill("0");
    await page.waitForTimeout(300);
    const stop = (await sim()).p.electrons.rate;
    assert(fast > 1.5 && stop === 0, `rates ${fast}, ${stop}`);
    const d = await text(page, "[data-testid=disclaimer]");
    assert(/not a SPICE-grade/.test(d), "disclaimer missing");
    await page.locator("#speed").fill("1");
    await page.getByRole("button", { name: "Id–Vgs" }).click();
    await page.getByRole("button", { name: "Log" }).click();
    await shot(page, "lab2-transfer-log");
    return `rate ${fast.toFixed(2)} at 2×, 0 at 0×; disclaimer shown`;
  });

  await step("lesson steps set the voltages: OFF, then linear, then saturated", async () => {
    await page.click("[data-testid=lesson-show]");
    await page.waitForTimeout(300);
    const off = await text(page, "[data-testid=state-badge]");
    await page.click("[data-testid=lesson-next]");
    await page.click("[data-testid=lesson-next]");
    await page.waitForTimeout(300);
    const lin = await text(page, "[data-testid=region-title]");
    await page.click("[data-testid=lesson-next]");
    await page.waitForTimeout(300);
    const sat = await text(page, "[data-testid=region-title]");
    const vg = await text(page, "[data-testid=vg-value]");
    assert(/OFF/.test(off) && /linear/.test(lin) && /saturation/.test(sat) && vg === "1.20 V", `${off} / ${lin} / ${sat} / ${vg}`);
    await page.click("[data-testid=companion-tab-specs]");
    const specs = await page.locator("[data-testid=specs]").innerText();
    assert(/Threshold voltage/.test(specs) && /0.35 V/.test(specs) && /not a SPICE-grade/.test(specs), "specs");
    await page.click("[data-testid=companion-tab-lesson]");
    return `${off.split(" ")[0]} → ${lin} → ${sat}`;
  });

  console.log("Lab 3: logic gates");
  await page.goto(base + "/labs/logic-gates/");
  await page.waitForSelector("[data-testid=truth-table]");
  for (const [gate, expect] of Object.entries(GATE_EXPECT)) {
    await step(`${gate}: truth table, live output and CMOS view agree`, async () => {
      await page.getByRole("radiogroup", { name: "Logic gate" }).getByRole("radio", { name: gate, exact: true }).click();
      const rows = page.locator("[data-testid=truth-table] tbody tr");
      assert((await rows.count()) === expect.length, "row count");
      for (let r = 0; r < expect.length; r++) {
        const cells = await rows.nth(r).locator("td").allTextContents();
        assert(Number(cells[cells.length - 1]) === expect[r], `row ${r} table says ${cells.join("")}`);
        await rows.nth(r).click();
        const out = await text(page, "[data-testid=gate-output]");
        assert(Number(out) === expect[r], `row ${r}: output ${out}`);
        const yStage = await page.locator("[data-testid=stage-Y] svg").getAttribute("aria-label");
        assert(yStage.includes(`output Y = ${expect[r]}`), `CMOS: ${yStage}`);
        assert((await page.locator("[data-state=path]").count()) > 0, "no highlighted path");
      }
      if (gate === "XOR") await shot(page, "lab3-xor");
      return `${expect.join("")} over ${expect.length} rows`;
    });
  }
  await step("input switches flip the output", async () => {
    await page.getByRole("radiogroup", { name: "Logic gate" }).getByRole("radio", { name: "AND", exact: true }).click();
    await page.locator("[data-testid=truth-table] tbody tr").nth(0).click();
    await page.click("[data-testid=input-A]");
    assert((await text(page, "[data-testid=gate-output]")) === "0", "A only");
    await page.click("[data-testid=input-B]");
    assert((await text(page, "[data-testid=gate-output]")) === "1", "A and B");
    return "AND: 0 → 1 after switching both inputs on";
  });

  await step("logic lesson: each step picks a gate and its inputs", async () => {
    await page.click("[data-testid=lesson-show]");
    const notOut = await text(page, "[data-testid=gate-output]");
    const h1 = await text(page, "[data-testid=gate-name]");
    await page.click("[data-testid=lesson-next]");
    const andOut = await text(page, "[data-testid=gate-output]");
    const h2 = await text(page, "[data-testid=gate-name]");
    assert(/NOT/.test(h1) && notOut === "1" && h2 === "AND" && andOut === "1", `${h1}=${notOut}, ${h2}=${andOut}`);
    await page.click("[data-testid=companion-tab-specs]");
    const rows = await page.locator("[data-testid=specs] dt").count();
    assert(rows === 7, `spec rows ${rows}`);
    const expr = await text(page, "main[aria-label='Gate views'] p");
    assert(/Y = A · B/.test(expr), expr);
    await page.click("[data-testid=companion-tab-lesson]");
    return `NOT(0) = ${notOut}, AND(1,1) = ${andOut}; ${expr.split("·")[0].trim()}…; 7 gates in specs`;
  });

  console.log("Lab 4: circuit builder");
  await step("half adder responds to its switches", async () => {
    await page.goto(base + "/labs/circuit-builder/");
    await page.evaluate(() => localStorage.removeItem("semitree.circuit-builder.v1"));
    await page.reload();
    await page.waitForSelector("[data-testid=canvas]");
    await page.locator("[data-testid=preset-select]").selectOption("half-adder");
    await page.getByRole("button", { name: /^Switch A/ }).click();
    let sum = await page.locator("[data-testid=part-s]").getAttribute("data-value");
    let carry = await page.locator("[data-testid=part-c]").getAttribute("data-value");
    assert(sum === "1" && carry === "0", `A: ${sum}${carry}`);
    await page.getByRole("button", { name: /^Switch B/ }).click();
    sum = await page.locator("[data-testid=part-s]").getAttribute("data-value");
    carry = await page.locator("[data-testid=part-c]").getAttribute("data-value");
    assert(sum === "0" && carry === "1", `A+B: ${sum}${carry}`);
    return "1+0 = 01, 1+1 = 10";
  });
  await step("build a circuit from scratch: add parts and wire them", async () => {
    await page.locator("[data-testid=preset-select]").selectOption("empty");
    await page.click("[data-testid=add-input]");
    await page.click("[data-testid=add-NOT]");
    await page.click("[data-testid=add-output]");
    await page.locator('[data-testid^="out-in"]').first().click();
    await page.locator('[data-testid^="in-g"]').first().click();
    await page.locator('[data-testid^="out-g"]').first().click();
    await page.locator('[data-testid^="in-out"]').first().click();
    const lamp = page.locator('[data-testid^="part-out"]').first();
    const v0 = await lamp.getAttribute("data-value");
    await page.getByRole("button", { name: /^Switch A/ }).click();
    const v1 = await lamp.getAttribute("data-value");
    assert(v0 === "1" && v1 === "0", `lamp ${v0} → ${v1}`);
    const rows = await page.locator("[data-testid=circuit-truth-table] tbody tr").count();
    assert(rows === 2, `truth table rows ${rows}`);
    await shot(page, "lab4-built");
    return "switch → NOT → lamp: lamp 1, then 0 when the switch is on; truth table generated";
  });
  await step("drag a part and delete a wire", async () => {
    const part = page.locator('[data-testid^="part-g"] rect').first();
    const b0 = await part.boundingBox();
    await page.mouse.move(b0.x + b0.width / 2, b0.y + b0.height / 2);
    await page.mouse.down();
    for (let i = 1; i <= 6; i++) await page.mouse.move(b0.x + b0.width / 2 + i * 12, b0.y + b0.height / 2 + i * 10);
    await page.mouse.up();
    const b1 = await part.boundingBox();
    assert(Math.abs(b1.x - b0.x) > 20, "part did not move");
    const wires = page.locator('[data-testid^="wire-"]');
    const n0 = await wires.count();
    await wires.last().locator("path").first().dispatchEvent("pointerdown");
    await page.click("[data-testid=delete]");
    const n1 = await wires.count();
    assert(n1 === n0 - 1, `wires ${n0} → ${n1}`);
    const lamp = await page.locator('[data-testid^="part-out"]').first().getAttribute("data-value");
    assert(lamp === "Z", `lamp ${lamp}`);
    return `moved ${Math.round(b1.x - b0.x)} px; wires ${n0} → ${n1}; lamp now unconnected`;
  });
  await step("SR latch remembers", async () => {
    await page.locator("[data-testid=preset-select]").selectOption("sr-latch");
    const q = () => page.locator("[data-testid=part-q]").getAttribute("data-value");
    await page.getByRole("button", { name: /^Switch Set/ }).click();
    const set = await q();
    await page.getByRole("button", { name: /^Switch Set/ }).click();
    const held = await q();
    await page.getByRole("button", { name: /^Switch Reset/ }).click();
    const reset = await q();
    await page.getByRole("button", { name: /^Switch Reset/ }).click();
    const held0 = await q();
    assert(set === "1" && held === "1" && reset === "0" && held0 === "0", `${set}${held}${reset}${held0}`);
    return "Q: set 1, hold 1, reset 0, hold 0";
  });

  await step("connection check: ready-made circuit is valid, unwired parts are flagged", async () => {
    await page.locator("[data-testid=preset-select]").selectOption("half-adder");
    const ok = await page.locator("[data-testid=circuit-check]").getAttribute("data-errors");
    await page.locator("[data-testid=preset-select]").selectOption("empty");
    await page.click("[data-testid=add-AND]");
    await page.click("[data-testid=add-output]");
    const errs = Number(await page.locator("[data-testid=circuit-check]").getAttribute("data-errors"));
    const msg = await page.locator("[data-testid=circuit-check]").innerText();
    assert(ok === "0" && errs === 2 && /no inputs connected/.test(msg) && /not connected, so it cannot light/.test(msg), `${ok} / ${errs} / ${msg}`);
    await page.click("[data-testid=lesson-next]");
    await page.click("[data-testid=lesson-next]");
    const preset = await page.locator("[data-testid=preset-select]").inputValue();
    assert(preset === "mux", preset);
    await shot(page, "lab4-check");
    return `half adder 0 errors; empty + AND + LED: ${errs} errors; lesson step 3 opens ${preset}`;
  });

  console.log("Lab 5: CPU architecture");
  await step("3D processor with every required block", async () => {
    await page.goto(base + "/labs/cpu/");
    await settled(page, "cpu-architecture");
    const ids = await ev(page, (e) => [...e.scene.components.keys()]);
    for (const need of ["c0-alu", "c0-registers", "c0-l1d", "l3-cache", "c0-control", "memory-controller", "core-0", "core-3", "ring-bus", "memory-bus"]) assert(ids.includes(need), `missing ${need}`);
    return `${ids.length} components`;
  });
  await step("step through the instruction cycle", async () => {
    const levels = [];
    for (let i = 0; i < 5; i++) {
      await page.click("[data-testid=cpu-step]");
      await page.waitForTimeout(250);
      levels.push(await ev(page, (e) => e.store.getState().model.levelId));
    }
    assert(levels.join(",") === "fetch,decode,execute,mem-miss,wb-load", levels.join(","));
    assert((await text(page, "[data-testid=reg-1]")) === "7", "R1");
    const sel = await ev(page, (e) => e.store.getState().selection.selectedId);
    assert(sel === "c0-registers", `focus ${sel}`);
    await shot(page, "lab5-writeback");
    return `${levels.join(" → ")}; R1 = 7`;
  });
  await step("program runs to the right result", async () => {
    for (let i = 0; i < 30 && (await page.locator("[data-testid=cpu-step]").isEnabled()); i++) {
      await page.click("[data-testid=cpu-step]");
      await page.waitForTimeout(60);
    }
    const regs = await Promise.all([0, 1, 2, 3].map((k) => text(page, `[data-testid=reg-${k}]`)));
    const m10 = await text(page, "[data-testid=mem-10]");
    assert(regs.join(",") === "2,7,5,12" && m10 === "12", `${regs} mem ${m10}`);
    return `R0–R3 = ${regs.join(", ")}; memory[0x0A] = ${m10}`;
  });
  await step("how it connects: links light up with each stage and show both ends", async () => {
    await page.click("[data-testid=cpu-reset]");
    await page.click("[data-testid=companion-tab-links]");
    await page.click("[data-testid=cpu-step]");
    await page.waitForTimeout(250);
    const fetchLive = await page.locator("[data-testid=cpu-link-ctl-l1i]").getAttribute("data-live");
    for (let i = 0; i < 3; i++) await page.click("[data-testid=cpu-step]");
    await page.waitForTimeout(250);
    const missLive = await page.locator("[data-testid^=cpu-link][data-live=true]").count();
    await page.click("[data-testid=cpu-link-regs-alu]");
    await page.waitForTimeout(250);
    const s = await ev(page, (e) => e.store.getState().selection);
    assert(fetchLive === "true" && missLive >= 4 && s.selectedId === "c0-registers" && s.hintId === "c0-alu", JSON.stringify({ fetchLive, missLive, s }));
    await shot(page, "lab5-links");
    return `fetch lights control → L1i; cache miss lights ${missLive} links; click selects registers and hints the ALU`;
  });
  await step("CPU lesson focuses the control unit, registers and ALU", async () => {
    await page.click("[data-testid=companion-tab-lesson]");
    const got = [];
    await page.click("[data-testid=lesson-show]");
    for (let i = 0; i < 3; i++) {
      await page.click("[data-testid=lesson-next]");
      await page.waitForTimeout(200);
      got.push(await ev(page, (e) => e.store.getState().selection.selectedId));
    }
    assert(got.join(",") === "c0-control,c0-registers,c0-alu", got.join(","));
    await page.click("[data-testid=companion-tab-specs]");
    const specs = await page.locator("[data-testid=specs]").first().innerText();
    assert(/Registers per core/.test(specs), "specs");
    await page.click("[data-testid=companion-tab-lesson]");
    return got.join(" → ");
  });
  await step("click a block in 3D to inspect it", async () => {
    await page.click("[data-testid=cpu-reset]");
    await ev(page, (e) => e.api.setLevel("overview"));
    await page.waitForTimeout(1500);
    const pt = await ev(page, (e) => e.api.projectComponent("l3-cache"));
    const vp = await page.locator("[data-testid=viewport]").boundingBox();
    await page.mouse.click(vp.x + pt.x, vp.y + pt.y);
    await page.waitForTimeout(400);
    const sel = await ev(page, (e) => e.store.getState().selection.selectedId);
    assert(sel, "nothing selected");
    const panel = await page.locator("[data-testid=info-panel]").innerText();
    assert(/Purpose/.test(panel), "no info");
    return `clicked ${sel}`;
  });
  await ctx.close();

  console.log("Mobile (iPhone 13)");
  const mctx = await browser.newContext({ ...devices["iPhone 13"] });
  const m = await mctx.newPage();
  m.on("pageerror", (e) => errors.push(`mobile pageerror: ${e.message}`));
  for (const lab of ["transistor-simulator", "logic-gates", "circuit-builder"]) {
    await step(`phone: ${lab} fits without sideways scroll`, async () => {
      await m.goto(base + `/labs/${lab}/`);
      if (lab === "transistor-simulator") await settled(m, "nano-channel");
      else await m.waitForTimeout(1500);
      const w = await m.evaluate(() => document.documentElement.scrollWidth);
      assert(w <= 391, `scrollWidth ${w}`);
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
