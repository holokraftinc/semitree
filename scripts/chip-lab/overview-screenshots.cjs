/* eslint-disable */
/**
 * Takes the pictures of Chip Lab on its public introduction and on the homepage (public/chip-lab/overview/), from the
 * real site with the real compiler and simulator:
 *
 *   npm run build:accounts-e2e && node scripts/chip-lab/overview-screenshots.cjs [out]
 *
 * Build with NEXT_PUBLIC_CHIP_LAB_GIT_ENABLED unset, as the live site is, so that no switched-off button is shown.
 * Nothing is drawn or edited: each picture is cropped and made smaller, and phones get a closer crop of the same screen.
 */
require("tsx/cjs");
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const sharp = require("sharp");
const { chromium } = require("playwright");
const { startMockSupabase } = require("../e2e/mock-supabase.cjs");
const { answerLocation } = require("../e2e/answer-location.cjs");
const { SIM_FIXTURES } = require("../../src/features/chip-lab/sim-studio/fixtures/projects.ts");

const OUT = path.resolve(process.argv[2] ?? "out");
const TO = path.resolve(__dirname, "../../public/chip-lab/overview");
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml", ".wasm": "application/wasm", ".webp": "image/webp", ".png": "image/png", ".woff2": "font/woff2" };
const T = (id) => `[data-testid=${id}]`;

(async () => {
  const mock = await startMockSupabase(54398);
  const server = http.createServer((req, res) => {
    let file = path.join(OUT, decodeURIComponent(new URL(req.url, "http://x").pathname));
    if (!file.startsWith(OUT)) return res.writeHead(403).end();
    if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, "index.html");
    if (!fs.existsSync(file)) return res.writeHead(404).end();
    res.writeHead(200, { "content-type": TYPES[path.extname(file)] ?? "application/octet-stream" });
    fs.createReadStream(file).pipe(res);
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch();
  try {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 1000 }, deviceScaleFactor: 2 });
    ctx.on("page", answerLocation);
    const page = await ctx.newPage();
    page.setDefaultTimeout(30000);
    const email = "maya@example.test";
    await page.goto(`${base}/chip-lab/sign-in/?next=%2Fchip-lab%2F`);
    await page.fill(T("code-email"), email);
    await page.click(T("email-send-code"));
    await page.waitForSelector(T("email-verify-form"));
    await page.fill(T("code-input"), mock.emails.filter((e) => e.to === email).pop().code);
    await page.click(T("email-verify"));
    await page.waitForURL(/\/account\/onboarding/);
    await mock.pool.query("update public.profiles set username = 'maya', onboarding_completed = true");
    await page.goto(`${base}/chip-lab/`);
    await page.fill(T("new-design-name"), "Counter");
    await page.click(T("new-design-create"));
    await page.waitForURL(/\/chip-lab\/design\/?\?id=/);
    const id = new URL(page.url()).searchParams.get("id");
    const ready = () => page.waitForSelector(`${T("hdl-workspace")}[data-ready=true]`);
    await ready();
    await page.goto(`${base}/chip-lab/`);
    await mock.pool.query("update public.chip_lab_designs set files = $2::jsonb, top_module = null where id = $1", [id, JSON.stringify(SIM_FIXTURES.find((f) => f.id === "E").files)]);
    await page.goto(`${base}/chip-lab/design/?id=${id}`);
    await ready();

    const take = async (name, selector, phone) => {
      await page.evaluate((s) => window.scrollTo(0, document.querySelector(s).getBoundingClientRect().top + window.scrollY - 76), selector);
      await page.mouse.move(0, 0);
      await page.waitForTimeout(400);
      const full = await page.screenshot({ clip: { x: 0, y: 68, width: 1280, height: 800 } });
      fs.mkdirSync(TO, { recursive: true });
      await sharp(full).resize(1600, 1000).webp({ quality: 82 }).toFile(path.join(TO, `${name}.webp`));
      const box = await page.locator(phone).first().boundingBox();
      const width = Math.min(box.width + 12, 690);
      const crop = await page.screenshot({ clip: { x: box.x - 6, y: box.y - 6, width, height: width * 0.8 } });
      await sharp(crop).resize(900, 720).webp({ quality: 82 }).toFile(path.join(TO, `${name}-phone.webp`));
    };

    await page.click(`${T("explorer-file")}[data-path="rtl/counter.v"]`);
    await page.waitForSelector(`${T("ws-editor")}[data-path="rtl/counter.v"]`);
    await page.click(T("ws-compile"));
    await page.waitForSelector(`${T("ws-compile-class")}[data-class=success]`);
    // A lower window, so that the compile results are in the picture.
    await page.setViewportSize({ width: 1280, height: 870 });
    await take("rtl-studio", T("hdl-workspace"), T("ws-editor"));

    await page.setViewportSize({ width: 1280, height: 1000 });
    await page.click(T("studio-switch-sim"));
    await page.click(T("sim-run-button"));
    await page.waitForSelector(`${T("sim-result")}[data-functional=passed]`);
    await page.waitForSelector(`${T("sim-saved")}[data-saved=true]`);
    await take("simulation-studio", T("sim-studio"), T("sim-result"));
    for (const f of fs.readdirSync(TO)) console.log(f, Math.round(fs.statSync(path.join(TO, f)).size / 1024), "KB");
  } finally {
    await browser.close();
    server.close();
    await mock.stop();
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
