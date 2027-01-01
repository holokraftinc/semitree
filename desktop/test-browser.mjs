/**
 * The other device: the built website (out/, from `npm run build:accounts-e2e`) in a real browser, signed in to the same
 * account as the app under test. Used by `node desktop/test-accounts.mjs --browser`.
 */
import { createReadStream, existsSync, statSync } from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import { extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const OUT = resolve(fileURLToPath(new URL("..", import.meta.url)), "out");
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".woff2": "font/woff2", ".webp": "image/webp", ".wasm": "application/wasm" };
/** The address that build:accounts-e2e puts into the website. */
export const SITE_PORT = 54398;

export async function startBrowser(server, shots) {
  if (!existsSync(join(OUT, "chip-lab/design/index.html"))) throw new Error("out/ is missing: npm run build:accounts-e2e");
  const { chromium } = require("playwright");
  const { answerLocation } = require("../scripts/e2e/answer-location.cjs");
  const site = http.createServer((req, res) => {
    let file = join(OUT, decodeURIComponent(new URL(req.url, "http://x").pathname));
    if (existsSync(file) && statSync(file).isDirectory()) file = join(file, "index.html");
    if (!file.startsWith(OUT) || !existsSync(file)) return res.writeHead(404).end();
    res.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream" });
    createReadStream(file).pipe(res);
  });
  await new Promise((r) => site.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${site.address().port}`;
  const browser = await chromium.launch();
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 })).newPage();
  await answerLocation(page);
  page.setDefaultTimeout(20000);
  const id = (name) => `[data-testid=${name}]`;
  const open = async (project) => {
    await page.goto(`${base}/chip-lab/design/?id=${project}`, { waitUntil: "domcontentloaded" });
    await page.waitForSelector(`${id("hdl-workspace")}[data-ready=true]`);
  };
  const file = async (path) => {
    await page.click(`${id("explorer-file")}[data-path="${path}"]`);
    await page.waitForSelector(`${id("ws-editor")}[data-path="${path}"]`);
  };
  const put = (text) =>
    page.evaluate((t) => {
      const v = document.querySelector("[data-testid=ws-editor] .cm-content").cmTile.view;
      v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: t }, userEvent: "input.paste" });
    }, text);
  const save = async () => {
    await page.click(id("ws-save"));
    await page.waitForSelector(`${id("ws-save-status")}[data-kind=saved]`);
  };
  const named = async (path) => {
    await page.fill(id("ws-dialog-name"), path);
    await page.click(id("ws-dialog-ok"));
  };

  const DO = {
    async "sign-in"({ email }) {
      await page.goto(`${base}/chip-lab/`, { waitUntil: "domcontentloaded" });
      await page.click(id("chip-lab-start"));
      await page.fill(id("code-email"), email);
      await page.click(id("email-send-code"));
      await page.waitForSelector(id("email-verify-form"));
      await page.fill(id("code-input"), server.emails.findLast((e) => e.to === email && e.kind === "otp").code);
      // The app made the account a moment ago, so its profile isn't filled in. That form has tests of its own.
      await server.pool.query("update public.profiles set username = 'mac_and_web', onboarding_completed = true where id = (select id from auth.users where email = $1)", [email]);
      await page.click(id("email-verify"));
      await page.waitForSelector(id("new-design-form"));
      await page.evaluate(() => localStorage.setItem("semitree.chip-lab.autosave", "off"));
    },
    async create({ name, files }) {
      await page.goto(`${base}/chip-lab/`, { waitUntil: "domcontentloaded" });
      await page.fill(id("new-design-name"), name);
      await page.click(id("new-design-create"));
      await page.waitForFunction(() => location.pathname.includes("/chip-lab/design") && new URLSearchParams(location.search).get("id"));
      await page.waitForSelector(`${id("hdl-workspace")}[data-ready=true]`);
      for (const [path, text] of Object.entries(files)) {
        await page.click(id("explorer-new-file"));
        await page.selectOption(id("ws-dialog-folder"), "");
        await named(path);
        await page.waitForSelector(`${id("ws-editor")}[data-path="${path}"]`);
        await put(text);
      }
      await save();
      return new URL(page.url()).searchParams.get("id");
    },
    open: async ({ project }) => open(project),
    async edit({ path, text }) {
      await file(path);
      await put(text);
      await save();
    },
    async rename({ from, to }) {
      await file(from);
      await page.click(id("explorer-rename"));
      await named(to);
      await page.waitForSelector(`${id("explorer-file")}[data-path="${to}"]`);
      await save();
    },
    async delete({ path }) {
      await file(path);
      await page.click(id("explorer-delete"));
      await page.click(id("ws-delete-dialog-confirm"));
      await save();
    },
    /** What the person sees there, without a reload. */
    async read({ path }) {
      await file(path);
      return page.evaluate(() => document.querySelector("[data-testid=ws-editor] .cm-content").cmTile.view.state.doc.toString());
    },
    files: async () => page.$$eval(id("explorer-file"), (l) => l.map((e) => e.dataset.path).sort()),
    shot: ({ name }) => page.screenshot({ path: join(shots, `${name}.png`) }).then(() => null),
  };
  return {
    run: ({ do: what, ...args }) => DO[what](args).catch(async (e) => (await DO.shot({ name: "browser-failed" }), Promise.reject(e))),
    stop: async () => (await browser.close(), site.close()),
  };
}
