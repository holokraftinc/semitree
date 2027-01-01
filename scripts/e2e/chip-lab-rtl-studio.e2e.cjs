/* eslint-disable */
/**
 * Browser test for RTL Studio (Chip Lab's workspace): the 18 scenarios of its brief, plus navigation, panels, a second
 * session, tablets and speed.
 *
 *   npm run build:accounts-e2e && npm run e2e:chip-lab-rtl-studio      (ONLY=<regex>, SHOTS_DIR=<dir>, PERF_JSON=<file>)
 *
 * Same set-up as chip-lab-multi-file.e2e.cjs: the static site, the real migrations and RLS on a throwaway PostgreSQL,
 * and the real compiler in the page's Web Workers.
 */
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const { chromium, devices } = require("playwright");
const { answerLocation } = require("./answer-location.cjs");
const { startMockSupabase } = require("./mock-supabase.cjs");

const OUT = path.resolve(__dirname, "../../out");
const MOCK_PORT = 54398;
const ANON_KEY = "e2e-anon-key";
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".glb": "model/gltf-binary", ".svg": "image/svg+xml", ".txt": "text/plain", ".png": "image/png", ".ico": "image/x-icon", ".woff2": "font/woff2", ".webp": "image/webp", ".wasm": "application/wasm", ".mjs": "text/javascript", ".gz": "application/gzip" };

function serve() {
  const server = http.createServer((req, res) => {
    const p = decodeURIComponent(new URL(req.url, "http://x").pathname);
    let file = path.join(OUT, p);
    if (!file.startsWith(OUT)) return res.writeHead(403).end();
    if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, "index.html");
    if (!fs.existsSync(file)) {
      const nf = path.join(OUT, "404.html");
      res.writeHead(404, { "content-type": "text/html" });
      return fs.existsSync(nf) ? fs.createReadStream(nf).pipe(res) : res.end("not found");
    }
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
const SHOTS = process.env.SHOTS_DIR;
async function shot(page, name) {
  if (!SHOTS) return;
  fs.mkdirSync(SHOTS, { recursive: true });
  // The studio's toolbar just under the site's header.
  await page.evaluate(() => {
    const t = document.querySelector("[data-testid=studio-toolbar]");
    if (t) window.scrollTo({ top: t.getBoundingClientRect().top + window.scrollY - 76, behavior: "instant" });
  });
  await page.waitForTimeout(250); // for the scrolled page to be drawn
  await page.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage: false });
}



(async () => {
  if (!fs.existsSync(path.join(OUT, "chip-lab/design/index.html"))) {
    console.error("out/chip-lab/design/ is missing: build with accounts and Chip Lab on first (npm run build:accounts-e2e).");
    process.exit(2);
  }
  const mock = await startMockSupabase(MOCK_PORT);
  const server = await serve();
  const BASE = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch();
  const errors = [];
  const watch = (p) => {
    if (process.env.DEBUG_E2E) {
      p.on("console", (m) => console.log(`    [console ${m.type()}] ${m.text().slice(0, 300)}`));
      p.on("response", (r) => r.status() >= 400 && console.log(`    [${r.status()}] ${r.url()}`));
    }
    p.on("pageerror", (e) => errors.push(`${p.url()}: ${e.message}`));
    p.on("console", (m) => m.type() === "error" && !/Failed to load resource|status of 40[0-9]/.test(m.text()) && errors.push(`${p.url()}: ${m.text()}`));
  };
  const newContext = async (opts = {}) => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: SHOTS ? 2 : 1, acceptDownloads: true, ...opts });
    await ctx.addInitScript(() => {
      try {
        if (!localStorage.getItem("semitree.chip-lab.autosave")) localStorage.setItem("semitree.chip-lab.autosave", "off");
      } catch {}
    });
    ctx.on("page", watch);
    ctx.on("page", answerLocation);
    return ctx;
  };
  const sql = async (q, args) => (await mock.pool.query(q, args)).rows;
  const go = (page, p) => page.goto(BASE + p, { waitUntil: "domcontentloaded" });
  const lastEmail = (to) => [...mock.emails].reverse().find((e) => e.to === to && e.kind === "otp");
  const mod = process.platform === "darwin" ? "Meta" : "Control";
  const ONLY = process.env.ONLY ? new RegExp(process.env.ONLY) : null;
  const run = (name, fn) => (ONLY && !ONLY.test(name) ? Promise.resolve() : step(name, fn));

  async function signIn(page, email, username) {
    await go(page, "/chip-lab/");
    await page.waitForSelector("[data-testid=chip-lab-start]", { timeout: 20000 });
    await page.click("[data-testid=chip-lab-start]");
    await page.waitForSelector("[data-testid=email-code-form]", { timeout: 20000 });
    await page.fill("[data-testid=code-email]", email);
    await page.click("[data-testid=email-send-code]");
    await page.waitForSelector("[data-testid=email-verify-form]");
    await page.fill("[data-testid=code-input]", lastEmail(email).code);
    await page.click("[data-testid=email-verify]");
    await page.waitForURL(/\/account\/onboarding\//, { timeout: 20000 });
    await sql("update public.profiles set username = $2, onboarding_completed = true where id = (select id from auth.users where email = $1)", [email, username]);
    await go(page, "/chip-lab/");
    await page.waitForSelector("[data-testid=new-design-form]", { timeout: 20000 });
    // The location question (asked once after sign-up) would cover the screenshots: decline it.
    const decline = page.locator("[data-testid=location-decline]");
    if (await decline.isVisible().catch(() => false)) await decline.click({ timeout: 2000 }).catch(() => {}); // answerLocation may have been faster
  }
  const ready = (page) => page.waitForSelector("[data-testid=hdl-workspace][data-ready=true]", { timeout: 30000 });
  async function createDesign(page, name, template = "") {
    await go(page, "/chip-lab/");
    await page.waitForSelector("[data-testid=new-design-form]", { timeout: 20000 });
    await page.fill("[data-testid=new-design-name]", name);
    if (template) await page.selectOption("[data-testid=new-design-template]", template);
    await page.click("[data-testid=new-design-create]");
    await page.waitForURL(/\/chip-lab\/design\/\?id=/, { timeout: 15000 });
    await ready(page);
    return new URL(page.url()).searchParams.get("id");
  }
  const openDesign = async (page, id) => {
    await go(page, `/chip-lab/design/?id=${id}`);
    await ready(page);
  };
  const designRow = async (id) => (await sql("select * from public.chip_lab_designs where id = $1", [id]))[0];
  const runsOf = (id) => sql("select * from public.chip_lab_runs where design_id = $1 order by created_at", [id]);
  const activePath = (page) => page.getAttribute("[data-testid=ws-editor]", "data-path");
  const editorText = (page) => page.evaluate(() => document.querySelector("[data-testid=ws-editor] .cm-content").cmTile.view.state.doc.toString());
  /** Replaces the active file's text as one edit, as typing or a paste would. */
  const setText = (page, text) =>
    page.evaluate((t) => {
      const v = document.querySelector("[data-testid=ws-editor] .cm-content").cmTile.view;
      v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: t }, userEvent: "input.paste" });
    }, text);
  const openFile = async (page, p) => {
    if (!(await page.isVisible("[data-testid=project-explorer]"))) await page.click("[data-testid=studio-left-files]");
    await page.click(`[data-testid=explorer-file][data-path="${p}"]`);
    await page.waitForSelector(`[data-testid=ws-editor][data-path="${p}"]`);
  };
  async function newFile(page, p, text) {
    await page.click("[data-testid=explorer-new-file]");
    await page.waitForSelector("[data-testid=ws-file-dialog] [data-testid=ws-dialog-name]");
    await page.selectOption("[data-testid=ws-dialog-folder]", "");
    await page.fill("[data-testid=ws-dialog-name]", p);
    await page.click("[data-testid=ws-dialog-ok]");
    await page.waitForSelector(`[data-testid=ws-editor][data-path="${p}"]`);
    if (text !== undefined) await setText(page, text);
  }
  const save = async (page) => {
    // Save is off when there is nothing to save, but also while autosave is busy with an older copy: wait that out first.
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 50))));
    await page.waitForSelector("[data-testid=ws-save-status]:not([data-kind=saving])", { timeout: 15000 });
    if (await page.isDisabled("[data-testid=ws-save]")) return;
    await page.click("[data-testid=ws-save]");
    await page.waitForSelector("[data-testid=ws-save-status][data-kind=saved]", { timeout: 15000 });
  };
  const idle = (page, timeout = 60000) => page.waitForFunction(() => !document.querySelector("[data-testid=ws-stop]"), null, { timeout });
  /** Signs in a user who already has an account. */
  async function returnTo(page, email) {
    await go(page, "/chip-lab/");
    await page.waitForSelector("[data-testid=chip-lab-start]", { timeout: 20000 });
    await page.click("[data-testid=chip-lab-start]");
    await page.waitForSelector("[data-testid=email-code-form]", { timeout: 20000 });
    await page.fill("[data-testid=code-email]", email);
    await page.click("[data-testid=email-send-code]");
    await page.waitForSelector("[data-testid=email-verify-form]");
    await page.fill("[data-testid=code-input]", lastEmail(email).code);
    await page.click("[data-testid=email-verify]");
    await page.waitForSelector("[data-testid=new-design-form]", { timeout: 20000 });
  }
  async function compile(page) {
    await page.click("[data-testid=ws-compile]");
    await page.waitForSelector("[data-testid=ws-stop]", { timeout: 5000 }).catch(() => {});
    await page.waitForFunction(() => !document.querySelector("[data-testid=ws-stop]"), null, { timeout: 60000 });
    await page.click("[data-testid=output-tab-compile]");
    await page.waitForSelector("[data-testid=ws-compile-class]");
    return page.getAttribute("[data-testid=ws-compile-class]", "data-class");
  }
  const explorer = (page) => page.$$eval("[data-testid=explorer-file]", (els) => els.map((e) => e.getAttribute("data-path")).sort());
  const select = (page, p, kind = "file") => page.click(`[data-testid=explorer-${kind}][data-path="${p}"]`);
  console.log(`Chip Lab RTL Studio e2e against ${BASE}`);
  const email = "ravi.studio@example.test";
  const ctx = await newContext();
  const page = await ctx.newPage();
  const type = (text) => page.keyboard.type(text);
  const tabs = () => page.$$eval("[data-testid=ws-tab]", (els) => els.map((e) => e.dataset.path));
  const has = (sel) => page.locator(sel).count().then((n) => n > 0);
  const T = (id) => `[data-testid=${id}]`;
  /** Puts the cursor just after the nth `needle` in the active file. */
  const cursorAt = (needle, after = true, nth = 0) =>
    page.evaluate(
      ([n, a, k]) => {
        const v = document.querySelector("[data-testid=ws-editor] .cm-content").cmTile.view;
        const text = v.state.doc.toString();
        let at = -1;
        for (let i = 0; i <= k; i++) at = text.indexOf(n, at + 1);
        if (at < 0) throw new Error(`no ${n}`);
        v.dispatch({ selection: { anchor: at + (a ? n.length : 1) }, scrollIntoView: true });
        v.focus();
      },
      [needle, after, nth],
    );
  const box = (sel) => page.locator(sel).first().boundingBox();
  const overflow = (p) => p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

  const COUNTER = "module counter #(\n    parameter WIDTH = 8\n) (\n    input  wire             clk,\n    input  wire             rst_n,\n    input  wire             enable,\n    output reg  [WIDTH-1:0] count\n);\n    wire [WIDTH-1:0] next_count = count + 1'b1; // counter step\n    always @(posedge clk or negedge rst_n) begin\n        if (!rst_n) count <= {WIDTH{1'b0}};\n        else if (enable) count <= next_count;\n    end\nendmodule\n";
  const TOP = "`include \"defs.vh\"\nmodule top (\n    input  wire       clk,\n    input  wire       rst_n,\n    output wire [7:0] led\n);\n    counter #(.WIDTH(8)) u_counter (\n        .clk(clk),\n        .rst_n(rst_n),\n        .enable(1'b1),\n        .count(led)\n    );\nendmodule\n";
  const FSM = "package fsm_pkg;\n    typedef enum logic [1:0] {IDLE, RUN, DONE} state_t;\nendpackage\n\nmodule fsm import fsm_pkg::*; (\n    input  logic   clk,\n    input  logic   go,\n    output state_t state\n);\n    always_ff @(posedge clk) begin\n        unique case (state)\n            IDLE: if (go) state <= RUN;\n            RUN: state <= DONE;\n            default: state <= IDLE;\n        endcase\n    end\nendmodule\n";
  let id;

  await run("1. open a Verilog project: toolbar, explorer, editor, console and details", async () => {
    await signIn(page, email, "ravi_s");
    id = await createDesign(page, "Blinky");
    await page.setChecked(T("design-autosave"), false);
    const bar = await page.innerText(T("studio-toolbar"));
    for (const t of ["Semitree Chip Lab", "RTL Studio", "Blinky", "Language mode", "Top module"]) assert(bar.includes(t), `toolbar lacks "${t}": ${bar}`);
    for (const t of ["studio-toolbar", "studio-left", "workspace-output", "studio-right", "ws-compile", "ws-simulate", "studio-project-settings", "studio-preferences"]) assert(await page.isVisible(T(t)), `${t} isn't shown`);
    const unnamed = await page.$$eval("[data-testid=hdl-workspace] button", (els) => els.filter((e) => !e.getAttribute("aria-label") && !/[A-Za-z]{2}/.test(e.textContent)).map((e) => e.outerHTML.slice(0, 120)));
    assert(!unnamed.length, `buttons without a name: ${unnamed.join(" | ")}`);
    const top = await page.innerText(T("studio-top"));
    return top.replace(/\s+/g, " ");
  });

  await run("2. create a Verilog file: language mode, unsaved marks, save", async () => {
    await newFile(page, "rtl/counter.v", COUNTER);
    assert((await page.innerText(T("studio-mode"))) === "Verilog-2005", "mode");
    assert((await page.innerText(T("studio-file"))) === "rtl/counter.v", "file");
    assert(await has(`${T("ws-tab")}[data-path="rtl/counter.v"] ${T("ws-tab-dirty")}`), "no unsaved mark");
    await newFile(page, "include/defs.vh", "`define LED_COUNT 8\n");
    await newFile(page, "rtl/top.v", TOP);
    await page.fill(T("ws-include-dirs"), "include");
    await page.press(T("ws-include-dirs"), "Tab");
    await save(page);
    assert((await designRow(id)).files["rtl/counter.v"] === COUNTER, "saved text differs");
  });

  await run("3. create a SystemVerilog file: its own mode, not Verilog's", async () => {
    await newFile(page, "rtl/fsm.sv", FSM);
    assert((await page.innerText(T("studio-mode"))) === "SystemVerilog", "mode");
    const kw = await page.$$eval("[data-testid=ws-editor] .cm-line span", (els) => els.filter((e) => ["always_ff", "logic", "unique"].includes(e.textContent)).map((e) => getComputedStyle(e).fontWeight));
    assert(kw.length >= 3 && kw.every((w) => w === "600"), `SystemVerilog keywords: ${kw}`);
    await newFile(page, "rtl/plain.v", "module plain;\n    wire logic_x;\n    always_ff y;\nendmodule\n");
    const plain = await page.$$eval("[data-testid=ws-editor] .cm-line", (els) => els[2].innerHTML);
    assert(!/<span[^>]*>always_ff<\/span>/.test(plain) || (await page.$$eval("[data-testid=ws-editor] .cm-line span", (els) => els.filter((e) => e.textContent.trim() === "always_ff").every((e) => getComputedStyle(e).fontWeight !== "600"))), "a .v file colours always_ff as a keyword");
    await save(page);
  });

  await run("4. open multiple files: one tab and one editor each", async () => {
    for (const p of ["rtl/counter.v", "rtl/top.v", "rtl/fsm.sv", "rtl/counter.v"]) await openFile(page, p);
    const t = await tabs();
    assert(new Set(t).size === t.length && ["rtl/counter.v", "rtl/top.v", "rtl/fsm.sv"].every((p) => t.includes(p)), t.join());
    assert((await page.locator("[data-testid=ws-editor] .cm-editor").count()) === 1, "more than one editor");
    return `${t.length} tabs`;
  });

  await run("5. switch tabs: text, cursor, scroll and undo are each file's own", async () => {
    await openFile(page, "rtl/counter.v");
    await setText(page, COUNTER + "// filler\n".repeat(300));
    await cursorAt("// filler", true, 250);
    await page.waitForFunction(() => document.querySelector("[data-testid=ws-editor] .cm-scroller").scrollTop > 500, null, { timeout: 5000 });
    const before = await page.evaluate(() => document.querySelector("[data-testid=ws-editor] .cm-scroller").scrollTop);
    assert(before > 500, `not scrolled (${before})`);
    await page.click(`${T("ws-tab")}[data-path="rtl/top.v"]`);
    await page.click(`${T("ws-tab")}[data-path="rtl/counter.v"]`);
    await page.waitForFunction((b) => Math.abs(document.querySelector("[data-testid=ws-editor] .cm-scroller").scrollTop - b) < 60, before, { timeout: 3000 });
    await page.keyboard.press(`${mod}+z`);
    assert((await editorText(page)) === COUNTER, "undo didn't bring the text back after switching");
    await page.keyboard.press("Alt+PageDown");
    assert((await activePath(page)) !== "rtl/counter.v", "Alt+PageDown didn't change file");
  });

  await run("6. close an unsaved tab: asks, and each answer does what it says", async () => {
    await openFile(page, "rtl/plain.v");
    const saved = await editorText(page);
    const close = () => page.click(`${T("ws-tab-close")}[aria-label="Close rtl/plain.v"]`);
    await setText(page, "module plain; // edited\nendmodule\n");
    await close();
    await page.waitForSelector(T("ws-close-dialog"));
    await shot(page, "05-close-unsaved");
    await page.click(T("ws-close-cancel"));
    assert((await tabs()).includes("rtl/plain.v"), "Cancel closed it");
    await close();
    await page.click(T("ws-close-keep"));
    assert(!(await tabs()).includes("rtl/plain.v"), "still open");
    await openFile(page, "rtl/plain.v");
    assert(/edited/.test(await editorText(page)), "changes were lost");
    await close();
    await page.click(T("ws-close-discard"));
    await openFile(page, "rtl/plain.v");
    assert((await editorText(page)) === saved, "Discard didn't bring the saved text back");
    await setText(page, "module plain; // kept\nendmodule\n");
    await close();
    await page.click(T("ws-close-save"));
    await page.waitForFunction(() => ![...document.querySelectorAll("[data-testid=ws-tab]")].some((e) => e.dataset.path === "rtl/plain.v"));
    assert(/kept/.test((await designRow(id)).files["rtl/plain.v"]), "Save and close didn't save");
    await openFile(page, "rtl/top.v");
    await page.click(`${T("ws-tab-close")}[aria-label="Close rtl/top.v"]`);
    assert(!(await page.isVisible(T("ws-close-dialog"))), "a saved file asked");
  });

  await run("7. syntax highlighting: keywords, comments, strings, numbers, operators; brackets", async () => {
    await openFile(page, "rtl/counter.v");
    await page.waitForSelector("[data-testid=ws-editor] .cm-line span >> text=module");
    const colours = await page.evaluate(() => {
      const c = {};
      for (const e of document.querySelectorAll("[data-testid=ws-editor] .cm-line span")) c[e.textContent.trim()] ??= getComputedStyle(e).color;
      return { keyword: c.module, comment: c["// counter step"], number: c["1'b1"], operator: c["<="], text: getComputedStyle(document.querySelector("[data-testid=ws-editor] .cm-editor")).color };
    });
    assert(Object.values(colours).every(Boolean), JSON.stringify(colours));
    assert(new Set([colours.keyword, colours.comment, colours.number, colours.text]).size === 4, JSON.stringify(colours));
    assert(colours.operator !== colours.text, "operators look like names");
    await cursorAt("counter #(");
    await page.waitForSelector("[data-testid=ws-editor] .cm-matchingBracket", { timeout: 3000 });
    // Typing an opening bracket adds its partner; a quote mark for a sized number stays single.
    await cursorAt("endmodule\n");
    await type("wire [3:0] w = f(8'hff");
    assert((await editorText(page)).endsWith("wire [3:0] w = f(8'hff)"), JSON.stringify((await editorText(page)).slice(-40)));
    await setText(page, COUNTER);
    await page.click("[data-testid=ws-editor] .cm-foldGutter .cm-gutterElement >> text=▾ >> nth=0");
    await page.waitForSelector("[data-testid=ws-editor] .cm-foldPlaceholder");
    await page.click("[data-testid=ws-editor] .cm-foldPlaceholder");
  });

  await run("8. indentation: automatic, by Tab, by Format, and with another tab size", async () => {
    await openFile(page, "rtl/plain.v");
    await setText(page, "");
    await page.click("[data-testid=ws-editor] .cm-content");
    await type("module plain (input a, output reg y);\nalways @(*) begin\nif (a) begin\ny = 1;\nend\nend\nendmodule");
    const typed = await editorText(page);
    assert(typed === "module plain (input a, output reg y);\n    always @(*) begin\n        if (a) begin\n            y = 1;\n        end\n    end\nendmodule", JSON.stringify(typed));
    await cursorAt("y = 1");
    await page.keyboard.press("Tab");
    assert(/\n {16}y = 1;/.test(await editorText(page)), "Tab didn't indent");
    await page.keyboard.press("Shift+Tab");
    await page.click(T("studio-preferences"));
    await page.selectOption(T("pref-tab"), "2");
    await page.click(T("ws-format"));
    await page.click(T("ws-format-apply"));
    assert(/\n {2}always[^\n]*\n {4}if[^\n]*\n {6}y = 1;/.test(await editorText(page)), await editorText(page));
    await page.selectOption(T("pref-tab"), "4");
    await setText(page, "module plain;\nendmodule\n");
    await save(page);
  });

  await run("9. search and replace, next, previous, selection matches, several cursors", async () => {
    await openFile(page, "rtl/counter.v");
    await cursorAt("module", false);
    await page.keyboard.press(`${mod}+f`);
    await page.type("[data-testid=ws-editor] .cm-search [name=search]", "enable");
    await page.keyboard.press("Enter");
    const sel = () => page.evaluate(() => { const v = document.querySelector("[data-testid=ws-editor] .cm-content").cmTile.view; const m = v.state.selection.main; return [v.state.sliceDoc(m.from, m.to), m.from]; });
    const [t1, a1] = await sel();
    await page.click("[data-testid=ws-editor] .cm-search [name=next]");
    const [, a2] = await sel();
    await page.click("[data-testid=ws-editor] .cm-search [name=prev]");
    const [, a3] = await sel();
    assert(t1 === "enable" && a2 !== a1 && a3 === a1, `${t1} ${a1} ${a2} ${a3}`);
    await page.fill("[data-testid=ws-editor] .cm-search [name=replace]", "en");
    await page.click("[data-testid=ws-editor] .cm-search [name=replaceAll]");
    assert(!/enable/.test(await editorText(page)), "not replaced");
    await page.keyboard.press("Escape");
    await setText(page, COUNTER);
    await cursorAt("next_count", false);
    await page.keyboard.press(`${mod}+d`);
    await page.keyboard.press(`${mod}+d`);
    assert(/2 cursors/.test(await page.innerText(T("ws-cursor"))), await page.innerText(T("ws-cursor")));
    await type("nxt");
    assert((await editorText(page)).split("nxt").length === 3, "both places should change");
    await page.keyboard.press("Escape");
    await setText(page, COUNTER);
    await save(page);
  });

  await run("10. snippets and suggestions", async () => {
    await openFile(page, "rtl/plain.v");
    await setText(page, "module plain;\n    \nendmodule\n");
    await cursorAt("module plain;\n    ");
    await page.click(T("ws-snippets"));
    await page.waitForSelector(T("ws-snippet-list"));
    const v = await page.$$eval(T("ws-snippet"), (els) => els.map((e) => e.dataset.id));
    await shot(page, "06-snippets");
    await page.click(`${T("ws-snippet")}[data-id=seq]`);
    await page.waitForFunction(() => /posedge clk/.test(document.querySelector("[data-testid=ws-editor] .cm-content").cmTile.view.state.doc.toString()));
    // The first field is selected in every place it is used; Tab goes to the next one.
    await type("clock");
    await page.keyboard.press("Escape");
    assert(/^module plain;\n {4}always @\(posedge clock\) begin\n {8}q <= d;\n {4}end\nendmodule/.test(await editorText(page)), await editorText(page));
    await openFile(page, "rtl/fsm.sv");
    await page.click(T("ws-snippets"));
    const sv = await page.$$eval(T("ws-snippet"), (els) => els.map((e) => e.dataset.id));
    await page.keyboard.press("Escape");
    assert(v.length === 10 && sv.length === 12 && sv.includes("interface"), `${v} / ${sv}`);
    // Names from the project, and the ports of a module in its instance.
    await openFile(page, "rtl/plain.v");
    await setText(page, "module plain;\n    \nendmodule\n");
    await cursorAt("module plain;\n    ");
    await type("count");
    await page.waitForSelector(".cm-tooltip-autocomplete >> text=counter");
    await page.waitForTimeout(120);
    await page.keyboard.press("Enter");
    await type(" u1 (.");
    await page.waitForSelector(".cm-tooltip-autocomplete >> text=rst_n");
    await page.waitForTimeout(120);
    await shot(page, "07-suggestions");
    await page.keyboard.press("Enter");
    const text = await editorText(page);
    assert(/counter u1 \(\.clk\(clk\)\)/.test(text), text);
    // Enter after a finished word is a new line, not a suggestion.
    await setText(page, "module plain;\n    initial begin\n        ");
    await cursorAt("        ", true);
    await page.keyboard.press(`${mod}+End`);
    await type("end");
    await page.waitForTimeout(250);
    await page.keyboard.press("Enter");
    assert(/\n {4}end\n\s*$/.test(await editorText(page)), JSON.stringify(await editorText(page)));
    await setText(page, "module plain;\nendmodule\n");
    await save(page);
  });

  await run("11. search across the project, and jump to a result", async () => {
    await page.keyboard.press("Escape");
    await page.keyboard.press(`${mod}+Shift+F`);
    await page.fill(T("studio-search-input"), "rst_n");
    await page.waitForFunction(() => /in 2 files/.test(document.querySelector("[data-testid=studio-search-count]").textContent));
    await shot(page, "03-project-search");
    await page.click(`${T("studio-hit")}[data-path="rtl/top.v"][data-line="9"]`);
    await page.waitForFunction(() => /^Ln 9,/.test(document.querySelector("[data-testid=ws-cursor]")?.textContent ?? ""));
    assert((await activePath(page)) === "rtl/top.v", "wrong file");
    await page.check(T("studio-search-case"));
    await page.fill(T("studio-search-input"), "RST_N");
    await page.waitForFunction(() => /Nothing found/.test(document.querySelector("[data-testid=studio-search-count]").textContent));
    await page.uncheck(T("studio-search-case"));
  });

  await run("navigation: declarations, uses, include files, outline, and an honest answer when it can't tell", async () => {
    await openFile(page, "rtl/top.v");
    await cursorAt("    counter", false, 0);
    await cursorAt("counter #", false);
    await page.keyboard.press("F12");
    await page.waitForSelector(`${T("ws-editor")}[data-path="rtl/counter.v"]`);
    await page.waitForFunction(() => /^Ln 1,/.test(document.querySelector("[data-testid=ws-cursor]")?.textContent ?? ""));
    await page.click(T("studio-nav-back"));
    await page.waitForSelector(`${T("ws-editor")}[data-path="rtl/top.v"]`);
    await cursorAt(".enable", false);
    await page.keyboard.press("F12");
    await page.waitForSelector(`${T("ws-editor")}[data-path="rtl/counter.v"]`);
    await page.waitForFunction(() => /^Ln 6,/.test(document.querySelector("[data-testid=ws-cursor]")?.textContent ?? ""));
    await page.keyboard.press("Shift+F12");
    await page.waitForSelector(T("studio-found"));
    const uses = await page.$$eval(T("studio-hit"), (els) => els.map((e) => `${e.dataset.path}:${e.dataset.line}`));
    assert(uses.join() === "rtl/counter.v:6,rtl/counter.v:12,rtl/top.v:10", uses.join());
    // Ctrl+click on the include line.
    await openFile(page, "rtl/top.v");
    await page.click("[data-testid=ws-editor] .cm-line span >> text=defs.vh", { modifiers: [mod] });
    await page.waitForSelector(`${T("ws-editor")}[data-path="include/defs.vh"]`);
    await openFile(page, "rtl/counter.v");
    await cursorAt("counter step", false);
    await page.keyboard.press("F12");
    await page.waitForSelector(`${T("studio-nav-note")} >> text=comment`);
    await page.click(T("studio-right-outline"));
    const outline = await page.$$eval(T("outline-symbol"), (els) => els.map((e) => `${e.dataset.kind} ${e.dataset.name}`));
    assert(outline.join() === "parameter WIDTH,port clk,port rst_n,port enable,port count,signal next_count", outline.join());
    await page.click(`${T("outline-project-unit")}[data-name=fsm_pkg]`);
    await page.waitForSelector(`${T("ws-editor")}[data-path="rtl/fsm.sv"]`);
    await shot(page, "02-outline");
    await page.click(T("studio-right-project"));
    await page.click(T("studio-left-files"));
  });

  await run("12. rename a file, with unsaved text in it and in another file", async () => {
    await openFile(page, "rtl/counter.v");
    await page.keyboard.press(`${mod}+End`);
    await type("// typed in counter");
    await select(page, "rtl/plain.v");
    await page.waitForSelector(`${T("ws-editor")}[data-path="rtl/plain.v"]`);
    await page.keyboard.press(`${mod}+End`);
    await type("// typed in plain");
    await page.click(T("explorer-rename"));
    await page.fill(T("ws-dialog-name"), "rtl/blank.v");
    await page.click(T("ws-dialog-ok"));
    await page.waitForSelector(`${T("ws-editor")}[data-path="rtl/blank.v"]`);
    assert(/typed in plain/.test(await editorText(page)), "the open file lost what was just typed");
    // Renaming one file while another is in front, edited since it was opened.
    await select(page, "rtl/fsm.sv");
    await page.waitForSelector(`${T("ws-editor")}[data-path="rtl/fsm.sv"]`);
    await openFile(page, "rtl/counter.v");
    assert(/typed in counter/.test(await editorText(page)), "the other file lost its text");
    assert((await tabs()).includes("rtl/blank.v"), "the tab didn't follow");
    await setText(page, COUNTER);
    await save(page);
    assert("rtl/blank.v" in (await designRow(id)).files && !("rtl/plain.v" in (await designRow(id)).files), "rename not saved");
  });

  await run("13. move a folder: tabs, typed text and `include follow", async () => {
    await openFile(page, "rtl/counter.v");
    await page.keyboard.press(`${mod}+End`);
    await type("// before the move");
    await select(page, "include", "folder");
    await page.click(T("explorer-rename"));
    await page.fill(T("ws-dialog-name"), "headers/common");
    await page.click(T("ws-dialog-ok"));
    await page.waitForSelector(`${T("explorer-file")}[data-path="headers/common/defs.vh"]`);
    assert((await activePath(page)) === "rtl/counter.v" && /before the move/.test(await editorText(page)), "moving another folder reverted the open file");
    await setText(page, COUNTER);
    await save(page);
    const row = await designRow(id);
    assert("headers/common/defs.vh" in row.files && !("include/defs.vh" in row.files), Object.keys(row.files).join());
    await compile(page);
    const cls = await page.getAttribute(T("ws-compile-class"), "data-class");
    assert(cls === "success", `compile after the move: ${cls}`);
    assert((await page.getAttribute(T("studio-top"), "data-state")) === "compiled", "the toolbar doesn't say the top compiled");
    await shot(page, "01-studio");
  });

  await run("14. autosave after the chosen pause, with saving and saved shown", async () => {
    await page.click(T("studio-preferences"));
    await page.selectOption(T("pref-autosave"), "2");
    await page.setChecked(T("design-autosave"), true);
    const kinds = [];
    await page.exposeFunction("sawKind", (k) => void kinds.push(k));
    await page.evaluate(() => new MutationObserver(() => window.sawKind(document.querySelector("[data-testid=ws-save-status]").dataset.kind)).observe(document.querySelector("[data-testid=ws-save-status]"), { attributes: true }));
    await openFile(page, "rtl/blank.v");
    await page.keyboard.press(`${mod}+End`);
    const t0 = Date.now();
    await type("\n// autosaved");
    await page.waitForSelector(`${T("ws-save-status")}[data-kind=saved]`, { timeout: 8000 });
    const took = Date.now() - t0;
    assert(took >= 1900 && took < 6000, `saved after ${took} ms`);
    assert(/autosaved/.test((await designRow(id)).files["rtl/blank.v"]), "not in the account");
    assert(kinds.includes("saving") && kinds.includes("saved"), kinds.join());
    return `saved ${took} ms after the first key`;
  });

  await run("15. refresh: the same files, tabs, active file, panel sizes and preferences", async () => {
    await page.selectOption(T("pref-font"), "16");
    const left = await box(T("studio-left"));
    const d = await box(T("studio-divider-left"));
    await page.mouse.move(d.x + d.width / 2, d.y + 200);
    await page.mouse.down();
    await page.mouse.move(d.x + d.width / 2 + 60, d.y + 200, { steps: 4 });
    await page.mouse.up();
    const wide = (await box(T("studio-left"))).width;
    assert(Math.abs(wide - left.width - 60) < 4, `dragging gave ${left.width} -> ${wide}`);
    await page.focus(T("studio-divider-console"));
    const c0 = (await box(T("workspace-output"))).height;
    await page.keyboard.press("ArrowUp");
    assert(Math.abs((await box(T("workspace-output"))).height - c0 - 16) < 2, "arrow keys don't resize the console");
    await openFile(page, "rtl/fsm.sv");
    const before = [await tabs(), await activePath(page)];
    await page.reload({ waitUntil: "domcontentloaded" });
    await ready(page);
    assert(JSON.stringify([await tabs(), await activePath(page)]) === JSON.stringify(before), `${JSON.stringify(before)} -> ${await tabs()}`);
    assert(Math.abs((await box(T("studio-left"))).width - wide) < 3, "width forgotten");
    assert((await page.evaluate(() => getComputedStyle(document.querySelector("[data-testid=ws-editor] .cm-editor")).fontSize)) === "16px", "font size forgotten");
    await page.click(T("studio-preferences"));
    await page.click(T("pref-reset"));
    await page.dblclick(T("studio-divider-left"));
  });

  await run("panels close and open without touching the editor; full window; editor colours", async () => {
    await openFile(page, "rtl/counter.v");
    await page.keyboard.press(`${mod}+End`);
    await type("// still here");
    const w0 = (await box(T("ws-editor"))).width;
    for (const t of ["studio-toggle-left", "studio-toggle-right", "studio-toggle-console"]) await page.click(T(t));
    const w1 = (await box(T("ws-editor"))).width;
    assert(w1 > w0 + 400, `editor ${w0} -> ${w1}`);
    await page.click(T("studio-full"));
    await shot(page, "09-full-window");
    assert(/still here/.test(await editorText(page)), "text lost");
    await page.click(T("studio-preferences"));
    await page.selectOption(T("pref-theme"), "dark");
    const bg = await page.evaluate(() => getComputedStyle(document.querySelector("[data-testid=ws-editor] .cm-editor")).backgroundColor);
    assert(bg === "rgb(15, 23, 42)", bg);
    await shot(page, "08-dark-editor");
    await page.selectOption(T("pref-theme"), "auto");
    await page.check(T("pref-wrap"));
    assert(await has("[data-testid=ws-editor] .cm-lineWrapping"), "wrap");
    await page.uncheck(T("pref-wrap"));
    await page.click(T("studio-full"));
    // A run opens the console again.
    await page.click(T("studio-toggle-left"));
    assert(!(await page.isVisible(`${T("workspace-output")} [role=tabpanel]`)), "console should be closed");
    await compile(page);
    assert(await page.isVisible(`${T("workspace-output")} [role=tabpanel]`), "a run didn't open the console");
    assert((await overflow(page)) <= 1, "page scrolls sideways");
    await page.waitForSelector(`${T("ws-save-status")}[data-kind=saved]`, { timeout: 8000 });
  });

  await run("16. network interruption during a save: said, kept, and saved once the connection is back", async () => {
    await openFile(page, "rtl/blank.v");
    await page.route("**/rpc/chip_lab_save_design", (r) => r.abort("internetdisconnected"));
    await page.keyboard.press(`${mod}+End`);
    await type("\n// typed while offline");
    await page.waitForSelector(`${T("ws-save-status")}[data-failed=true]`, { timeout: 15000 });
    await shot(page, "10-save-failed");
    const said = await page.innerText(T("ws-save-status"));
    page.once("dialog", (d) => void d.accept());
    await page.reload({ waitUntil: "domcontentloaded" });
    await ready(page);
    await openFile(page, "rtl/blank.v");
    assert(/typed while offline/.test(await editorText(page)), "lost after a reload");
    await page.unroute("**/rpc/chip_lab_save_design");
    await page.evaluate(() => window.dispatchEvent(new Event("online")));
    await page.waitForSelector(`${T("ws-save-status")}[data-kind=saved]`, { timeout: 15000 });
    assert(/typed while offline/.test((await designRow(id)).files["rtl/blank.v"]), "not saved");
    return said;
  });

  await run("another session: a newer copy is loaded on return when nothing is unsaved, and never overwritten when something is", async () => {
    const other = await ctx.newPage();
    await openDesign(other, id);
    await other.click(`${T("explorer-file")}[data-path="rtl/blank.v"]`);
    const put = (p, t) => p.evaluate((x) => { const v = document.querySelector("[data-testid=ws-editor] .cm-content").cmTile.view; v.dispatch({ changes: { from: v.state.doc.length, insert: x } }); }, t);
    await put(other, "\n// from the other tab");
    await other.click(T("ws-save"));
    await other.waitForSelector(`${T("ws-save-status")}[data-kind=saved]`);
    // The check runs at most every 30 seconds: move the clock on, then look at the first window again.
    const back = () => page.evaluate(() => { const real = Date.now; Date.now = () => real() + 3600e3; window.dispatchEvent(new Event("focus")); Date.now = real; });
    await page.bringToFront();
    await back();
    await page.waitForFunction(() => /from the other tab/.test(document.querySelector("[data-testid=ws-editor] .cm-content").cmTile.view.state.doc.toString()), null, { timeout: 8000 });
    await page.setChecked(T("design-autosave"), false);
    await put(other, "\n// second");
    await other.click(T("ws-save"));
    await other.waitForSelector(`${T("ws-save-status")}[data-kind=saved]`);
    await put(page, "\n// mine");
    await page.click(T("ws-save"));
    await page.waitForSelector(T("design-conflict"));
    const row = (await designRow(id)).files["rtl/blank.v"];
    assert(/second/.test(row) && !/mine/.test(row), "the newer copy was overwritten");
    assert(/mine/.test(await editorText(page)), "the text here was lost");
    await page.click(T("conflict-keep-mine"));
    await page.waitForSelector(`${T("ws-save-status")}[data-kind=saved]`, { timeout: 8000 });
    await other.close();
  });

  await run("17. all ten templates: open unchanged, make new files, and a saved design leaves the template alone", async () => {
    const dir = path.resolve(__dirname, "../../content/chip-lab/templates");
    const list = fs.readdirSync(dir).filter((d) => fs.existsSync(path.join(dir, d, "design.v")));
    assert(list.length === 10, `${list.length} templates`);
    const text = (t, f) => fs.readFileSync(path.join(dir, t, f), "utf8");
    for (const t of list) {
      const did = await createDesign(page, `T ${t}`, t);
      const files = (await designRow(did)).files;
      const got = Object.keys(files).filter((p) => p !== "chiplab.project.json").sort();
      assert(got.length === 2, `${t}: ${got}`);
      const design = got.find((p) => !/_tb\./.test(p));
      assert(files[design] === text(t, "design.v") && files[got.find((p) => p !== design)] === text(t, "testbench.v"), `${t}: contents differ`);
      await openFile(page, design);
      assert((await editorText(page)) === text(t, "design.v"), `${t}: the editor shows something else`);
      if (t === list[0]) {
        await setText(page, "module changed; endmodule\n");
        await save(page);
        const again = await createDesign(page, `T ${t} again`, t);
        assert(Object.values((await designRow(again)).files).includes(text(t, "design.v")), "saving a derived design changed the template");
      }
    }
    // Every template as a new file in one existing project.
    await openDesign(page, id);
    for (const t of list) {
      await page.click(T("explorer-new-file"));
      await page.selectOption(T("ws-dialog-folder"), "");
      await page.selectOption(T("ws-dialog-start"), `${t}/design`);
      const name = await page.inputValue(T("ws-dialog-name"));
      await page.fill(T("ws-dialog-name"), `lib/${name}`);
      if (t === list[3]) await shot(page, "11-new-file-from-template");
      await page.click(T("ws-dialog-ok"));
      await page.waitForSelector(`${T("ws-editor")}[data-path="lib/${name}"]`);
      assert((await editorText(page)) === text(t, "design.v"), `${t}: new file differs`);
    }
    await save(page);
    return `${list.length} templates`;
  });

  await run("18. a design saved before RTL Studio opens as it was and saves", async () => {
    const uid = (await designRow(id)).user_id;
    const oldFiles = { "adder.v": "module adder (input a, b, output s);\n  assign s = a ^ b;\nendmodule\n", "adder_tb.v": "module adder_tb;\n  reg a = 0, b = 1; wire s;\n  adder dut (a, b, s);\n  initial begin #1 if (s) $display(\"PASS\"); $finish; end\nendmodule\n" };
    const [{ id: old }] = await sql("insert into public.chip_lab_designs (user_id, client_id, name, kind, language, files, top_module, client_updated_at) values ($1, 'legacy-1', 'Old adder', 'hdl', 'verilog', $2, 'adder', now()) returning id", [uid, oldFiles]);
    await openDesign(page, old);
    assert((await page.getAttribute(T("ws-save-status"), "data-kind")) === "saved", "opening changed it");
    assert(JSON.stringify(Object.entries((await designRow(old)).files).sort()) === JSON.stringify(Object.entries(oldFiles)), "opening rewrote it");
    await openFile(page, "adder.v");
    await setText(page, oldFiles["adder.v"].replace("a ^ b", "b ^ a"));
    await save(page);
    const row = await designRow(old);
    assert(row.user_id === uid && row.files["adder.v"].includes("b ^ a") && row.files["adder_tb.v"] === oldFiles["adder_tb.v"] && Object.keys(row.files).length === 2, JSON.stringify(row.files));
  });

  await run("speed: large files, many files and tabs, typing with autosave on", async () => {
    const uid = (await designRow(id)).user_id;
    const block = (i) => `module big_${i} (input wire clk, input wire [7:0] a, output reg [7:0] y);\n    wire [7:0] sum_${i} = a + 8'd${i % 200};\n    always @(posedge clk) begin\n        y <= sum_${i};\n    end\nendmodule\n\n`;
    let big = "";
    for (let i = 0; big.length < 440000; i++) big += block(i);
    const files = { "big.v": big };
    for (let i = 0; i < 60; i++) files[`rtl/unit_${i % 12}/part_${i}.v`] = `module part_${i} (input a, output y);\n    assign y = ~a;\nendmodule\n${"// note\n".repeat(200)}`;
    const [{ id: large }] = await sql("insert into public.chip_lab_designs (user_id, client_id, name, kind, language, files, top_module, client_updated_at) values ($1, 'large-1', 'Large', 'hdl', 'verilog', $2, 'part_0', now()) returning id", [uid, files]);
    const out = {};
    let t0 = Date.now();
    await openDesign(page, large);
    out.open = Date.now() - t0;
    await page.setChecked(T("design-autosave"), true);
    // Time from a key press until the browser has drawn the next frame.
    const typing = (n) =>
      page.evaluate(async (count) => {
        const v = document.querySelector("[data-testid=ws-editor] .cm-content").cmTile.view;
        const times = [];
        for (let i = 0; i < count; i++) {
          const t = performance.now();
          const at = v.state.selection.main.head;
          v.dispatch({ changes: { from: at, insert: "x" }, selection: { anchor: at + 1 }, userEvent: "input.type" });
          await new Promise((r) => requestAnimationFrame(() => setTimeout(r)));
          times.push(performance.now() - t);
        }
        times.sort((a, b) => a - b);
        return { median: Math.round(times[count >> 1]), p95: Math.round(times[Math.floor(count * 0.95)]) };
      }, n);
    await page.click(`${T("explorer-file")}[data-path="rtl/unit_0/part_0.v"]`);
    await page.keyboard.press(`${mod}+End`);
    out.typeSmall = await typing(60);
    await openFile(page, "big.v");
    await page.keyboard.press(`${mod}+End`);
    out.typeLarge = await typing(60);
    for (let i = 0; i < 30; i++) await page.click(`${T("explorer-file")}[data-path="rtl/unit_${i % 12}/part_${i}.v"]`);
    out.tabs = (await tabs()).length;
    out.switch = await page.evaluate(async () => {
      const list = [...document.querySelectorAll("[data-testid=ws-tab]")];
      const times = [];
      for (const b of [...list, ...list]) {
        const t = performance.now();
        b.click();
        await new Promise((r) => requestAnimationFrame(() => setTimeout(r)));
        times.push(performance.now() - t);
      }
      times.sort((a, b) => a - b);
      return { median: Math.round(times[times.length >> 1]), max: Math.round(times[times.length - 1]) };
    });
    await page.waitForSelector(`${T("ws-save-status")}[data-kind=saved]`, { timeout: 40000 });
    await page.click(T("studio-left-search"));
    t0 = Date.now();
    await page.fill(T("studio-search-input"), "part_59");
    await page.waitForFunction(() => /1 place in 1 file/.test(document.querySelector("[data-testid=studio-search-count]").textContent));
    out.search = Date.now() - t0;
    await page.click(T("studio-left-files"));
    await shot(page, "12-large-project");
    if (process.env.PERF_JSON) fs.writeFileSync(process.env.PERF_JSON, JSON.stringify(out, null, 2));
    assert(out.typeSmall.p95 < 100 && out.typeLarge.median < 100 && out.switch.median < 150 && out.open < 8000, JSON.stringify(out));
    return JSON.stringify(out);
  });

  await run("tablet: portrait and landscape keep a usable editor and don't scroll sideways", async () => {
    for (const [name, opts] of [["tablet-portrait", devices["iPad (gen 7)"]], ["tablet-landscape", devices["iPad (gen 7) landscape"]], ["phone", devices["Pixel 7"]]]) {
      const { defaultBrowserType, ...o } = opts;
      const c = await newContext(o);
      const p = await c.newPage();
      await returnTo(p, email);
      await openDesign(p, id);
      assert((await overflow(p)) <= 1, `${name}: ${await overflow(p)}px too wide`);
      const e = await p.locator(T("ws-editor")).boundingBox();
      assert(e.width >= Math.min(330, p.viewportSize().width - 60) && e.height >= 240, `${name}: editor ${Math.round(e.width)} x ${Math.round(e.height)}`);
      await shot(p, `13-${name}`);
      await c.close();
    }
  });

  await run("no page errors", async () => {
    const real = errors.filter((e) => !/ERR_INTERNET_DISCONNECTED|Failed to fetch/.test(e));
    assert(real.length === 0, real.slice(0, 5).join("\n"));
  });

  await browser.close();
  server.close();
  await mock.stop();
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  if (process.env.RESULTS_JSON) fs.writeFileSync(process.env.RESULTS_JSON, JSON.stringify(results, null, 2));
  process.exit(failed.length ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
