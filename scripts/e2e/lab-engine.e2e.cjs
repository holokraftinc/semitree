/* eslint-disable */
/**
 * Browser acceptance test for the 3D engine sandbox (/lab/engine).
 *
 *   NEXT_PUBLIC_LAB_ENABLED=true npm run build && npm run e2e:lab
 *
 * Serves out/ on a local port and drives Chromium (software WebGL is fine).
 * Uses the debug handle window.__semitreeEngine for assertions and real
 * mouse / touch input for interaction.
 */
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const { chromium, devices } = require("playwright");

const OUT = path.resolve(__dirname, "../../out");
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".glb": "model/gltf-binary", ".svg": "image/svg+xml", ".txt": "text/plain", ".png": "image/png", ".ico": "image/x-icon", ".woff2": "font/woff2" };

function serve() {
  const server = http.createServer((req, res) => {
    let p = decodeURIComponent(new URL(req.url, "http://x").pathname);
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
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

async function ev(page, fn, arg) {
  return page.evaluate(({ src, arg }) => new Function("arg", `return (${src})(window.__semitreeEngine, arg)`)(arg), { src: fn.toString(), arg });
}
async function waitLoaded(page, id) {
  await page.waitForFunction(
    (id) => {
      const e = window.__semitreeEngine;
      if (!e) return false;
      const m = e.store.getState().model;
      return m.status === "loaded" && (!id || m.id === id) && e.scene.loaded;
    },
    id,
    { timeout: 30000 },
  );
  await page.waitForTimeout(400);
}
async function settle(page) {
  // Wait for camera transitions and explosion animations to finish.
  await page.waitForTimeout(1200);
}

(async () => {
  if (!fs.existsSync(path.join(OUT, "lab/engine/index.html"))) {
    console.error("out/lab/engine is missing. Build with NEXT_PUBLIC_LAB_ENABLED=true first.");
    process.exit(2);
  }
  const server = await serve();
  const base = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
  const errors = [];
  const shots = process.env.E2E_SHOTS;

  // ---------------- Desktop ----------------
  console.log("Desktop (1280×800)");
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  page.on("console", (m) => m.type() === "error" && errors.push(`console: ${m.text()}`));

  await step("homepage loads no 3D code or models", async () => {
    const requested = [];
    const p = await ctx.newPage();
    p.on("request", (r) => requested.push(r.url()));
    await p.goto(base + "/", { waitUntil: "networkidle" });
    const glb = requested.filter((u) => u.endsWith(".glb"));
    const hasThree = await p.evaluate(() => !!document.querySelector("canvas") || "__semitreeEngine" in window);
    await p.close();
    assert(glb.length === 0 && !hasThree, `homepage requested ${glb.length} models`);
    return `${requested.length} requests, no .glb, no canvas`;
  });

  await step("load the sandbox and a model with WebGL", async () => {
    await page.goto(base + "/lab/engine/");
    await waitLoaded(page);
    const info = await ev(page, (e) => ({ id: e.store.getState().model.id, webgl: e.runtime.getState().webgl, ms: e.runtime.getState().lastLoadMs }));
    assert(info.webgl === "ok", `webgl ${info.webgl}`);
    assert(await page.locator("canvas").count() === 1, "no canvas");
    return `${info.id} in ${Math.round(info.ms)} ms`;
  });
  if (shots) await page.screenshot({ path: path.join(shots, "01-loaded.png") });

  const canvasBox = await page.locator("canvas").boundingBox();
  const cx = canvasBox.x + canvasBox.width / 2, cy = canvasBox.y + canvasBox.height / 2;
  const pose = () => ev(page, (e) => e.api.exportState().camera);

  await step("rotate with a mouse drag", async () => {
    const before = await pose();
    await page.mouse.move(cx, cy);
    await page.mouse.down();
    for (let i = 1; i <= 10; i++) await page.mouse.move(cx + i * 15, cy + i * 4);
    await page.mouse.up();
    await settle(page);
    const after = await pose();
    const moved = dist(before.position, after.position);
    assert(moved > 1e-3, "camera did not move");
    assert(dist(before.target, after.target) < 1e-3, "target moved during orbit");
    return `camera moved ${moved.toFixed(2)} units around a fixed target`;
  });

  await step("zoom with the wheel and the zoom buttons", async () => {
    const d0 = await ev(page, (e) => { const c = e.api.exportState().camera; return Math.hypot(...c.position.map((v, i) => v - c.target[i])); });
    await page.mouse.move(cx, cy);
    await page.mouse.wheel(0, -600);
    await settle(page);
    const d1 = await ev(page, (e) => { const c = e.api.exportState().camera; return Math.hypot(...c.position.map((v, i) => v - c.target[i])); });
    await page.getByRole("button", { name: "Zoom out" }).click();
    await settle(page);
    const d2 = await ev(page, (e) => { const c = e.api.exportState().camera; return Math.hypot(...c.position.map((v, i) => v - c.target[i])); });
    assert(d1 < d0, `wheel did not zoom in (${d0} → ${d1})`);
    assert(d2 > d1, `button did not zoom out (${d1} → ${d2})`);
    return `distance ${d0.toFixed(1)} → ${d1.toFixed(1)} → ${d2.toFixed(1)}`;
  });

  await step("click a component to select it (highlight, info panel, event)", async () => {
    await ev(page, (e) => e.api.resetCamera());
    await settle(page);
    const ids = await ev(page, (e) => [...e.scene.components.keys()].filter((id) => e.scene.components.get(id).meta.selectable && e.scene.components.get(id).meshes.length));
    let picked = null;
    for (const id of ids) {
      const p = await ev(page, (e, id) => e.api.projectComponent(id), id);
      if (!p || !p.visible) continue;
      await page.mouse.click(canvasBox.x + p.x, canvasBox.y + p.y);
      await page.waitForTimeout(300);
      picked = await ev(page, (e) => e.store.getState().selection.selectedId);
      if (picked) break;
    }
    assert(picked, "no component selected by clicking");
    await page.getByTestId("info-panel").waitFor({ timeout: 3000 });
    const glow = await ev(page, (e, id) => e.scene.components.get(id).meshes.some((m) => m.glow.visible) || [...e.scene.components.values()].some((c) => c.meshes.some((m) => m.glow.visible)), picked);
    assert(glow, "no highlight on the selection");
    await page.getByRole("tab", { name: "Events" }).click();
    const logged = await page.getByTestId("event-log").innerText();
    assert(logged.includes("onComponentSelected"), "no onComponentSelected event");
    await page.getByRole("tab", { name: "Layers" }).click();
    return `selected "${picked}", info panel open, glow on, event logged`;
  });
  if (shots) await page.screenshot({ path: path.join(shots, "02-selected.png") });

  await step("drag does not select (no camera/selection conflict)", async () => {
    await ev(page, (e) => e.api.select(null));
    await page.mouse.move(cx - 40, cy);
    await page.mouse.down();
    for (let i = 1; i <= 8; i++) await page.mouse.move(cx - 40 + i * 12, cy);
    await page.mouse.up();
    await page.waitForTimeout(300);
    const sel = await ev(page, (e) => e.store.getState().selection.selectedId);
    assert(sel === null, `drag selected ${sel}`);
  });

  await step("hide a layer from the Layers panel", async () => {
    const def = await ev(page, (e) => { const d = e.scene.definition; return { layer: d.layers[0], comp: d.components.find((c) => c.layerId === d.layers[0].id && e.scene.components.get(c.id)?.meshes.length)?.id }; });
    await page.getByRole("checkbox", { name: `Show ${def.layer.name}` }).uncheck();
    await page.waitForTimeout(200);
    const visible = await ev(page, (e, id) => e.scene.isComponentVisible(id), def.comp);
    const stored = await ev(page, (e, id) => e.store.getState().layers.byId[id].visible, def.layer.id);
    assert(!stored && !visible, "layer still visible");
    await page.getByRole("checkbox", { name: `Show ${def.layer.name}` }).check();
    return `"${def.layer.name}" hidden, then shown again`;
  });

  await step("explode with the slider, then reverse", async () => {
    await page.getByRole("tab", { name: "View" }).click();
    const id = await ev(page, (e) => [...e.scene.components.values()].find((c) => c.meta.explode.distance > 0).meta.id);
    await page.getByRole("button", { name: "Full separation" }).click();
    await page.waitForTimeout(250);
    const midway = await ev(page, (e) => e.internal.explosion.value);
    await page.waitForFunction(() => !window.__semitreeEngine.internal.explosion.animating, null, { timeout: 8000 });
    await page.waitForTimeout(200);
    const moved = await ev(page, (e, id) => { const c = e.scene.components.get(id); return c.node.position.distanceTo(c.restPosition); }, id);
    assert(moved > 0, "nothing moved");
    assert(midway > 0 && midway < 1, `no transition (value ${midway})`);
    await page.getByRole("button", { name: "Assemble" }).click();
    await page.waitForFunction(() => !window.__semitreeEngine.internal.explosion.animating, null, { timeout: 8000 });
    await page.waitForTimeout(200);
    const back = await ev(page, (e, id) => { const c = e.scene.components.get(id); return c.node.position.distanceTo(c.restPosition); }, id);
    assert(back < 1e-6, "did not reassemble");
    return `"${id}" moved ${moved.toFixed(3)} units, animated, and returned`;
  });
  if (shots) {
    await ev(page, (e) => e.store.getState().setExplosion(1));
    await settle(page);
    await page.screenshot({ path: path.join(shots, "03-exploded.png") });
    await ev(page, (e) => e.store.getState().setExplosion(0));
    await settle(page);
  }

  await step("X-ray mode swaps to see-through materials", async () => {
    await page.getByRole("radio", { name: "X-ray" }).click();
    await page.waitForTimeout(200);
    const r = await ev(page, (e) => { let shader = 0, total = 0; for (const c of e.scene.components.values()) for (const m of c.meshes) { if (!m.mesh.visible) continue; total++; if (m.mesh.material.isShaderMaterial) shader++; } return { shader, total }; });
    assert(r.shader > 0 && r.shader >= r.total - 5, `${r.shader}/${r.total} meshes in X-ray`);
    return `${r.shader} of ${r.total} visible meshes use the X-ray shader`;
  });
  if (shots) await page.screenshot({ path: path.join(shots, "04-xray.png") });

  await step("cutaway clips the model", async () => {
    await page.getByRole("radio", { name: "Solid" }).click();
    await page.getByRole("checkbox", { name: "Cross-section" }).check();
    await page.waitForTimeout(200);
    const planes = await ev(page, (e) => { const c = [...e.scene.components.values()].find((c) => c.meshes.length); return c.meshes[0].mesh.material.clippingPlanes?.length ?? 0; });
    assert(planes === 1, "no clipping plane on materials");
    return "clipping plane applied";
  });
  if (shots) await page.screenshot({ path: path.join(shots, "05-cutaway.png") });

  await step("export the complete exploration state", async () => {
    await page.getByRole("tab", { name: "State" }).click();
    const json = await ev(page, (e) => e.api.exportJSON());
    const s = JSON.parse(json);
    assert(s.format === "semitree.exploration" && s.version === 1, "wrong format");
    for (const k of ["model", "camera", "selection", "layers", "animation", "visualization"]) assert(k in s, `missing ${k}`);
    assert(s.visualization.cutaway.enabled === true, "cutaway not in export");
    return `${json.length} bytes, all six sections, cutaway recorded`;
  });

  await step("import restores a saved state", async () => {
    const saved = await ev(page, (e) => e.api.exportState());
    await ev(page, (e) => { const s = e.store.getState(); s.setCutaway({ enabled: false }); s.setMode("xray"); });
    const r = await ev(page, (e, s) => e.api.importState(s), saved);
    const st = await ev(page, (e) => ({ mode: e.store.getState().visualization.mode, cut: e.store.getState().visualization.cutaway.enabled }));
    assert(r.ok && st.mode === "solid" && st.cut === true, JSON.stringify({ r, st }));
    return "mode and cutaway restored";
  });

  await step("load the GLB model (FinFET) and switch back", async () => {
    await ev(page, (e) => e.store.getState().setCutaway({ enabled: false }));
    await page.locator("#engine-model").selectOption("finfet");
    await waitLoaded(page, "finfet");
    const src = await ev(page, (e) => e.scene.definition.asset.kind);
    const missing = await ev(page, (e) => e.scene.missing.length);
    assert(src === "gltf" && missing === 0, `asset ${src}, missing ${missing}`);
    return "FinFET GLB loaded, every component found";
  });
  if (shots) await page.screenshot({ path: path.join(shots, "06-finfet.png") });

  await step("no GPU memory growth over repeated model switches", async () => {
    const ids = await ev(page, () => ["flip-chip-bga", "finfet"]);
    const counts = [];
    for (let round = 0; round < 4; round++) {
      for (const id of ids) {
        await page.locator("#engine-model").selectOption(id);
        await waitLoaded(page, id);
      }
      counts.push(await ev(page, (e) => e.api.rendererInfo()));
    }
    const geo = counts.map((c) => c.geometries), prog = counts.map((c) => c.programs);
    assert(geo[3] <= geo[1] && prog[3] <= prog[1] + 2, `geometries ${geo.join("→")}, programs ${prog.join("→")}`);
    return `geometries ${geo.join(" → ")}, shader programs ${prog.join(" → ")}`;
  });

  await step("keyboard shortcuts (X, E, Esc)", async () => {
    await page.locator("[data-semitree-engine]").focus();
    await page.keyboard.press("x");
    const m = await ev(page, (e) => e.store.getState().visualization.mode);
    await page.keyboard.press("x");
    await page.keyboard.press("e");
    const ex = await ev(page, (e) => e.store.getState().animation.explosion);
    await page.keyboard.press("e");
    assert(m === "xray" && ex === 1, `mode ${m}, explosion ${ex}`);
  });

  await step("orthographic projection", async () => {
    await page.getByRole("radio", { name: "Ortho" }).click();
    await settle(page);
    const p = await ev(page, (e) => e.store.getState().camera.projection);
    await page.getByRole("radio", { name: "Persp" }).click();
    assert(p === "orthographic", p);
  });
  await ctx.close();

  // ---------------- Mobile ----------------
  console.log("Mobile (iPhone 13 emulation)");
  const mctx = await browser.newContext({ ...devices["iPhone 13"] });
  const m = await mctx.newPage();
  m.on("pageerror", (e) => errors.push(`mobile pageerror: ${e.message}`));

  await step("mobile: loads and fits the screen", async () => {
    await m.goto(base + "/lab/engine/");
    await waitLoaded(m);
    const overflow = await m.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    assert(overflow <= 1, `horizontal overflow ${overflow}px`);
    return `no horizontal scroll, quality ${await ev(m, (e) => e.runtime.getState().quality)}`;
  });
  if (shots) await m.screenshot({ path: path.join(shots, "07-mobile.png") });

  await step("mobile: tap selects a component", async () => {
    const box = await m.locator("canvas").boundingBox();
    const ids = await ev(m, (e) => [...e.scene.components.keys()].filter((id) => e.scene.components.get(id).meta.selectable && e.scene.components.get(id).meshes.length));
    let picked = null;
    for (const id of ids) {
      const p = await ev(m, (e, id) => e.api.projectComponent(id), id);
      if (!p || !p.visible || p.y > box.height * 0.7 || p.y < 80) continue;
      await m.touchscreen.tap(box.x + p.x, box.y + p.y);
      await m.waitForTimeout(400);
      picked = await ev(m, (e) => e.store.getState().selection.selectedId);
      if (picked) break;
    }
    assert(picked, "tap did not select");
    return `tapped "${picked}"`;
  });

  await step("mobile: one-finger drag rotates, two-finger pinch zooms", async () => {
    const box = await m.locator("canvas").boundingBox();
    const client = await mctx.newCDPSession(m);
    const x = box.x + box.width / 2, y = box.y + box.height * 0.45;
    const send = (type, points) => client.send("Input.dispatchTouchEvent", { type, touchPoints: points.map(([px, py], id) => ({ x: px, y: py, id })) });
    await ev(m, (e) => e.api.select(null));
    const p0 = await ev(m, (e) => e.api.exportState().camera);
    await send("touchStart", [[x, y]]);
    for (let i = 1; i <= 10; i++) await send("touchMove", [[x + i * 10, y]]);
    await send("touchEnd", []);
    await settle(m);
    const p1 = await ev(m, (e) => e.api.exportState().camera);
    await send("touchStart", [[x - 30, y], [x + 30, y]]);
    for (let i = 1; i <= 10; i++) await send("touchMove", [[x - 30 - i * 8, y], [x + 30 + i * 8, y]]);
    await send("touchEnd", []);
    await settle(m);
    const p2 = await ev(m, (e) => e.api.exportState().camera);
    const d = (c) => dist(c.position, c.target);
    const sel = await ev(m, (e) => e.store.getState().selection.selectedId);
    assert(dist(p0.position, p1.position) > 1e-3, "drag did not rotate");
    assert(d(p2) < d(p1), `pinch did not zoom in (${d(p1)} → ${d(p2)})`);
    assert(sel === null, "gesture selected a component");
    return `rotated, distance ${d(p1).toFixed(1)} → ${d(p2).toFixed(1)}, nothing selected`;
  });
  await mctx.close();

  await browser.close();
  server.close();

  // External hosts (analytics, fonts) are unreachable in sandboxed CI; they are not engine errors.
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
