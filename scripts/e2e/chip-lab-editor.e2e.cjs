/* eslint-disable */
/**
 * Browser acceptance test for Chip Lab Phase 2: the Verilog editor.
 *
 *   npm run build:accounts-e2e && npm run e2e:chip-lab-editor
 *
 * Same set-up as chip-lab-auth.e2e.cjs (static site + mock-supabase.cjs with the real migrations and RLS).
 * Covers the brief's acceptance tests that a headless browser can check: a 100-line edit on a laptop, colours and
 * line numbers, undo/redo, symbol bar inserts at the cursor without losing focus, the keyboard not covering the
 * active line or the symbol bar (with a simulated visualViewport), refresh restoring the draft, and tabs keeping
 * their text. Real Android Chrome and iPhone Safari checks are manual (docs/CHIP_LAB_EDITOR.md).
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
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".glb": "model/gltf-binary", ".svg": "image/svg+xml", ".txt": "text/plain", ".png": "image/png", ".ico": "image/x-icon", ".woff2": "font/woff2", ".webp": "image/webp" };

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
  await page.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage: false });
}


/** A 100-line Verilog file: a register file with a test pattern, typical of a teaching exercise. */
function hundredLines() {
  const lines = ["// 100-line edit test", "module regfile (", "    input  wire       clk,", "    input  wire       we,", "    input  wire [3:0] waddr,", "    input  wire [7:0] wdata,", "    input  wire [3:0] raddr,", "    output wire [7:0] rdata", ");", "", "    reg [7:0] mem [0:15];", "", "    assign rdata = mem[raddr];", "", "    always @(posedge clk) begin", "        if (we) begin", "            mem[waddr] <= wdata;", "        end", "    end", ""];
  let i = 0;
  while (lines.length < 98) lines.push(`    // slot ${i} holds value ${i++} after reset (comment line to reach 100 lines)`);
  lines.push("endmodule", "");
  return lines.join("\n");
}

(async () => {
  if (!fs.existsSync(path.join(OUT, "chip-lab/design/index.html"))) {
    console.error("out/chip-lab/ is missing: build with accounts and Chip Lab on first (npm run build:accounts-e2e).");
    process.exit(2);
  }
  const mock = await startMockSupabase(MOCK_PORT);
  const server = await serve();
  const BASE = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch();
  const errors = [];
  const watch = (p) => {
    p.on("pageerror", (e) => errors.push(`${p.url()}: ${e.message}`));
    p.on("console", (m) => m.type() === "error" && !/Failed to load resource|status of 40[0-9]/.test(m.text()) && errors.push(`${p.url()}: ${m.text()}`));
  };
  const newContext = async (opts = {}) => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 }, acceptDownloads: true, ...opts });
    // These checks cover the simple two-tab editor; the HDL workspace has its own suite (chip-lab-workspace.e2e.cjs).
    await ctx.addInitScript(() => {
      try {
        if (!localStorage.getItem("semitree.chip-lab.view")) localStorage.setItem("semitree.chip-lab.view", "classic");
      } catch {}
    });
    ctx.on("page", watch);
    ctx.on("page", answerLocation);
    // These checks are about browser drafts (Phase 2). Phase 7's autosave to the account is tested in
    // chip-lab-projects.e2e.cjs, so it is switched off here to keep "no server writes while typing" exact.
    await ctx.addInitScript(() => {
      try {
        localStorage.setItem("semitree.chip-lab.autosave", "off");
      } catch {}
    });
    return ctx;
  };
  const sql = async (q, args) => (await mock.pool.query(q, args)).rows;
  const go = (page, p) => page.goto(BASE + p, { waitUntil: "domcontentloaded" });
  const lastEmail = (to) => [...mock.emails].reverse().find((e) => e.to === to && e.kind === "otp");

  async function signInAndCreate(page, email, username, designName) {
    await go(page, "/chip-lab/");
    // Visitors see the Chip Lab introduction; Start Chip Lab goes to sign-in and back.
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
    await page.fill("[data-testid=new-design-name]", designName);
    await page.click("[data-testid=new-design-create]");
    await page.waitForURL(/\/chip-lab\/design\/\?id=/, { timeout: 15000 });
    await page.waitForSelector("[data-testid=verilog-editor][data-ready=true]", { timeout: 20000 });
    return new URL(page.url()).searchParams.get("id");
  }
  /** The editor's visible text (fine for short files; long ones are checked through the draft or the database). */
  const visibleText = (page) => page.locator(".cm-content").innerText();
  /** Text from the top of the file (the editor renders only the lines on screen). */
  const topText = async (page) => {
    await page.keyboard.press(`${mod}+Home`);
    return visibleText(page);
  };
  /** The browser draft for this design, straight from IndexedDB. */
  const readDraft = (page) =>
    page.evaluate(
      () =>
        new Promise((resolve) => {
          const req = indexedDB.open("semitree-chip-lab-editor");
          req.onsuccess = () => {
            const tx = req.result.transaction("drafts", "readonly");
            const all = tx.objectStore("drafts").getAll();
            all.onsuccess = () => resolve(all.result);
          };
          req.onerror = () => resolve(null);
        }),
    );
  const waitStatus = (page, kind) => page.waitForSelector(`[data-testid=editor-status][data-status=${kind}]`, { timeout: 10000 });
  const mod = process.platform === "darwin" ? "Meta" : "Control";

  console.log(`Chip Lab editor e2e against ${BASE}`);

  // ------------------------------------------------------------------ laptop
  const ctx = await newContext();
  const page = await ctx.newPage();
  const scriptsOn = async (p, url) => {
    const seen = new Set();
    const onResp = (r) => r.request().resourceType() === "script" && seen.add(r.url());
    p.on("response", onResp);
    await go(p, url);
    await p.waitForLoadState("networkidle");
    p.off("response", onResp);
    return seen;
  };
  await step("CodeMirror isn't downloaded on public pages", async () => {
    const urls = await scriptsOn(page, "/");
    for (const u of urls) {
      const js = await (await fetch(u)).text();
      assert(!js.includes("cm-scroller"), `editor code in ${u}`);
    }
    return `${urls.size} scripts checked on /`;
  });

  let designId;
  await step("signed in: a new design opens in the editor with line numbers and colours", async () => {
    designId = await signInAndCreate(page, "vera.editor@example.test", "vera_e", "Register file");
    assert(await page.locator(".cm-lineNumbers .cm-gutterElement").count() > 2, "no line numbers");
    // "module" is a keyword: brand teal (teal-700 in light mode).
    const color = await page.locator(".cm-line span", { hasText: /^module$/ }).first().evaluate((el) => getComputedStyle(el).color);
    assert(color === "rgb(15, 118, 110)", `keyword colour ${color}`);
    assert(await page.locator("[data-testid=editor-tab-design][aria-selected=true]").count(), "Design tab not active");
    await shot(page, "editor-01-new-design");
  });

  await step("edit a 100-line file: type, autosave to the browser, no server request", async () => {
    const writes = [];
    const onReq = (r) => r.url().startsWith(mock.url) && r.method() !== "GET" && writes.push(`${r.method()} ${r.url()}`);
    page.on("request", onReq);
    await page.click(".cm-content");
    await page.keyboard.press(`${mod}+a`);
    await page.keyboard.insertText(hundredLines());
    // Typed at the end, with auto-indent: an always block.
    await page.keyboard.press(`${mod}+End`);
    await page.keyboard.press("ArrowUp");
    await page.keyboard.press("ArrowUp");
    await page.keyboard.press("End");
    await page.keyboard.press("Enter");
    await page.keyboard.type("    wire [7:0] spare = 8'hA5;");
    await waitStatus(page, "draft");
    page.off("request", onReq);
    const [draft] = await readDraft(page);
    const lines = draft.files.design.text.split("\n");
    assert(lines.length >= 100, `${lines.length} lines`);
    assert(draft.files.design.text.includes("wire [7:0] spare = 8'hA5;"), "typed line missing");
    assert(!writes.length, `server writes during autosave: ${writes.join(", ")}`);
    await shot(page, "editor-02-hundred-lines");
    return `${lines.length} lines, draft in IndexedDB, 0 server writes`;
  });

  await step("refresh restores the latest draft", async () => {
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForSelector("[data-testid=verilog-editor][data-ready=true]", { timeout: 20000 });
    await page.waitForSelector("[data-testid=editor-notice] >> text=Restored your unsaved draft");
    await page.waitForSelector(".cm-content >> text=module regfile");
    const [draft] = await readDraft(page);
    assert(draft.files.design.text.includes("spare"), "draft lost");
  });

  await step("save writes both files to the account and clears the draft", async () => {
    await page.click("[data-testid=editor-save]");
    await waitStatus(page, "saved");
    const [row] = await sql("select files from public.chip_lab_designs where id = $1", [designId]);
    const paths = Object.keys(row.files).sort();
    assert(paths.length === 2 && paths[0] === "register_file.v" && paths[1] === "register_file_tb.v", `paths ${paths}`);
    assert(row.files["register_file.v"].includes("spare") && row.files["register_file.v"].split("\n").length >= 100, "design text not saved");
    assert((await readDraft(page)).length === 0, "draft not cleared");
    return paths.join(", ");
  });

  await step("Ctrl+S saves too", async () => {
    await page.click(".cm-content");
    await page.keyboard.press(`${mod}+End`);
    await page.keyboard.type("// saved with the keyboard");
    await waitStatus(page, "draft");
    await page.keyboard.press(`${mod}+s`);
    await waitStatus(page, "saved");
    const [row] = await sql("select files from public.chip_lab_designs where id = $1", [designId]);
    assert(row.files["register_file.v"].includes("saved with the keyboard"), "not saved");
  });

  await step("undo and redo (buttons and keys)", async () => {
    await page.click("[data-testid=editor-new]");
    let text = await visibleText(page);
    assert(/^module register_file \(\s*\);\s*endmodule\s*$/.test(text.trim()), `New gave: ${text}`);
    await page.keyboard.press(`${mod}+End`);
    await page.keyboard.type("abc");
    assert((await visibleText(page)).includes("abc"), "typing");
    await page.click("[data-testid=editor-undo]");
    assert(!(await visibleText(page)).includes("abc"), "undo button");
    await page.click("[data-testid=editor-redo]");
    assert((await visibleText(page)).includes("abc"), "redo button");
    // Typing may be one undo step or several (it groups by pause); New is always a step of its own.
    for (let i = 0; i < 6 && (await visibleText(page)).includes("abc"); i++) await page.keyboard.press(`${mod}+z`);
    assert(!(await visibleText(page)).includes("abc"), "typing not undone");
    assert((await visibleText(page)).includes("module register_file"), "undoing the typing also undid New");
    await page.keyboard.press(`${mod}+z`);
    assert((await topText(page)).includes("module regfile"), "one more undo didn't bring back the code from before New");
    // Playwright sends a lowercase "z" with Shift held, which a real keyboard doesn't ("Z").
    await page.keyboard.press(`${mod}+Shift+Z`);
    assert((await visibleText(page)).includes("module register_file"), `redo key: ${(await visibleText(page)).slice(0, 80)}`);
    await page.keyboard.press(`${mod}+z`);
  });

  await step("Design and Testbench tabs keep their own text and undo history", async () => {
    await page.click("[data-testid=editor-tab-testbench]");
    await page.waitForSelector(".cm-content >> text=module register_file_tb");
    await page.click(".cm-content");
    await page.keyboard.press(`${mod}+End`);
    await page.keyboard.type("// tb edit");
    await page.click("[data-testid=editor-tab-design]");
    await page.click(".cm-content");
    assert((await topText(page)).includes("module regfile"), "design lost");
    assert(!(await topText(page)).includes("tb edit"), "testbench text in design");
    await page.click("[data-testid=editor-tab-testbench]");
    await page.click(".cm-content");
    await page.keyboard.press(`${mod}+End`);
    assert((await visibleText(page)).includes("// tb edit"), "testbench edit lost");
    await page.click("[data-testid=editor-undo]");
    await page.click(".cm-content");
    await page.keyboard.press(`${mod}+End`);
    assert(!(await visibleText(page)).includes("// tb edit"), "testbench undo");
    await page.click("[data-testid=editor-tab-design]");
    await page.click(".cm-content");
    assert((await topText(page)).includes("module regfile"), "design changed by testbench undo");
  });

  await step("find and replace", async () => {
    await page.click(".cm-content");
    await page.keyboard.press(`${mod}+f`);
    await page.waitForSelector(".cm-search");
    await page.fill(".cm-search input[name=search]", "mem");
    await page.fill(".cm-search input[name=replace]", "store");
    await page.click(".cm-search button[name=replaceAll]");
    const t = await topText(page);
    assert(t.includes("reg [7:0] store [0:15]") && !/\bmem\[/.test(t), "replace all");
    await page.keyboard.press("Escape");
    await page.click("[data-testid=editor-undo]");
    assert((await topText(page)).includes("reg [7:0] mem [0:15]"), "undo replace");
  });

  await step("bracket matching and folding", async () => {
    await page.click(".cm-content");
    await page.keyboard.press(`${mod}+Home`);
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("End"); // after "module regfile ("
    assert(await page.locator(".cm-matchingBracket").count() >= 1, "no bracket match");
    // Fold the always block: click the fold marker level with its first line.
    const pos = await page.evaluate(() => {
      const line = [...document.querySelectorAll(".cm-line")].find((l) => l.textContent.includes("always @(posedge clk) begin"));
      const y = line.getBoundingClientRect().top;
      const m = [...document.querySelectorAll(".cm-foldGutter .cm-gutterElement")].find((g) => g.textContent.trim() && Math.abs(g.getBoundingClientRect().top - y) < 4);
      const r = m.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    });
    await page.mouse.click(pos.x, pos.y);
    await page.waitForSelector(".cm-foldPlaceholder");
    const t = await visibleText(page);
    assert(t.includes("always @(posedge clk) begin") && !t.includes("mem[waddr] <= wdata;"), "fold didn't hide the block");
    await page.click(".cm-foldPlaceholder");
    assert((await visibleText(page)).includes("mem[waddr] <= wdata;"), "unfold");
  });

  await step("Format previews, changes only indentation, and undoes", async () => {
    await page.click("[data-testid=editor-new]");
    await page.click(".cm-content");
    await page.keyboard.press(`${mod}+a`);
    const messy = "module m(input a, output reg y);\nalways @(*) begin\nif (a) begin\ny = 1'b1;   \nend else begin\ny = 1'b0;\nend\nend\nendmodule\n";
    await page.keyboard.insertText(messy);
    await page.click("[data-testid=editor-format]");
    await page.waitForSelector("[data-testid=format-preview]");
    assert((await visibleText(page)).includes("\nalways @(*) begin"), "Format changed code before Apply");
    await page.click("[data-testid=format-apply]");
    const t = await visibleText(page);
    assert(t.includes("    always @(*) begin") && t.includes("            y = 1'b1;") && !t.includes("1'b1;   "), `formatted: ${t}`);
    assert(t.replace(/\s+/g, "") === messy.replace(/\s+/g, ""), "Format changed non-whitespace");
    await shot(page, "editor-03-formatted");
    await page.click("[data-testid=editor-undo]");
    assert((await visibleText(page)).includes("y = 1'b1;   ".trimEnd()), "undo format");
    await page.click("[data-testid=editor-format]");
    await page.click("[data-testid=format-cancel]");
    assert(!(await page.locator("[data-testid=format-preview]").count()), "cancel");
  });

  await step("Reset puts the starter back, with helpful comments; Undo returns your code", async () => {
    await page.click("[data-testid=editor-reset]");
    const t = await visibleText(page);
    assert(t.includes("// Design file: the hardware you are describing.") && t.includes("module register_file ("), "starter");
    await page.click("[data-testid=editor-undo]");
    assert((await visibleText(page)).includes("module m("), "undo reset");
  });

  await step("Open loads a file from the device; Download saves one", async () => {
    await page.setInputFiles("[data-testid=editor-file-input]", { name: "and_gate.v", mimeType: "text/plain", buffer: Buffer.from("module and_gate(input a, b, output y);\n    assign y = a & b;\nendmodule\n") });
    await page.waitForSelector(".cm-content >> text=module and_gate");
    const [dl] = await Promise.all([page.waitForEvent("download"), page.click("[data-testid=editor-download]")]);
    assert(dl.suggestedFilename() === "register_file.v", dl.suggestedFilename());
    const body = fs.readFileSync(await dl.path(), "utf8");
    assert(body.includes("assign y = a & b;"), "download content");
  });

  await step("Discard draft returns to the saved copy", async () => {
    await waitStatus(page, "draft");
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForSelector("[data-testid=editor-discard-draft]", { timeout: 20000 });
    await page.click("[data-testid=editor-discard-draft]");
    await waitStatus(page, "saved");
    assert((await visibleText(page)).includes("module regfile"), "saved copy not shown");
  });

  await step("drafts are per user: another account on this browser doesn't see them", async () => {
    await page.click(".cm-content");
    await page.keyboard.press(`${mod}+End`);
    await page.keyboard.type("// vera's unsaved line");
    await waitStatus(page, "draft");
    const drafts = await readDraft(page);
    const vera = (await sql("select id from auth.users where email = 'vera.editor@example.test'"))[0].id;
    assert(drafts.length === 1 && drafts[0].key === `${vera}:${designId}`, `keys ${drafts.map((d) => d.key)}`);
  });

  // ------------------------------------------------------------------ phones
  for (const [label, device] of [["iPhone 13", devices["iPhone 13"]], ["Android (Pixel 7)", devices["Pixel 7"]]]) {
    const pctx = await newContext({ ...device });
    // A controllable visualViewport, so the test can open a "keyboard" (real devices: see the manual checks).
    await pctx.addInitScript(() => {
      const target = new EventTarget();
      const state = { height: window.innerHeight, offsetTop: 0 };
      const fake = {
        get height() { return state.height; },
        get width() { return window.innerWidth; },
        get offsetTop() { return state.offsetTop; },
        offsetLeft: 0, pageTop: 0, pageLeft: 0, scale: 1,
        addEventListener: target.addEventListener.bind(target),
        removeEventListener: target.removeEventListener.bind(target),
        dispatchEvent: target.dispatchEvent.bind(target),
      };
      Object.defineProperty(window, "visualViewport", { get: () => fake, configurable: true });
      window.__setKeyboard = (px, offsetTop = 0) => {
        state.height = window.innerHeight - px;
        state.offsetTop = offsetTop;
        target.dispatchEvent(new Event("resize"));
        target.dispatchEvent(new Event("scroll"));
      };
    });
    const p = await pctx.newPage();
    const slug = label.split(" ")[0].toLowerCase();
    await step(`${label}: editor, symbol bar and 16px text`, async () => {
      await signInAndCreate(p, `phone.${slug}@example.test`, `phone_${slug}`, "Phone design");
      await p.waitForSelector("[data-testid=symbol-bar]");
      const symbols = await p.locator("[data-testid=symbol-bar] [data-symbol]").evaluateAll((els) => els.map((e) => e.getAttribute("data-symbol")));
      assert(symbols.slice(0, 13).join(" ") === "; [ ] { } <= = & | ~ ^ ( )", symbols.join(" "));
      const fs_ = await p.locator(".cm-content").evaluate((el) => getComputedStyle(el).fontSize);
      assert(fs_ === "16px", `font ${fs_}`);
      const lig = await p.locator(".cm-content").evaluate((el) => getComputedStyle(el).fontVariantLigatures);
      assert(lig === "none", `ligatures ${lig}`);
      await shot(p, `editor-${slug}-01`);
    });
    await step(`${label}: symbols insert at the cursor and keep focus`, async () => {
      await p.tap(".cm-content");
      // Type a fresh line and put the cursor between "a" and "b".
      await p.keyboard.press(`${mod}+End`);
      await p.keyboard.type("\nassign y = ab");
      await p.keyboard.press("ArrowLeft");
      for (const s of ["&", "<=", "(", ")", ";"]) await p.tap(`[data-testid=symbol-bar] [data-symbol="${s}"]`);
      const focused = await p.evaluate(() => document.activeElement && document.activeElement.classList.contains("cm-content"));
      assert(focused, "editor lost focus");
      const t = await p.locator(".cm-content").innerText();
      assert(t.includes("assign y = a&<=();b"), `got: ${t.split("\n").find((l) => l.includes("assign y"))}`);
      await p.tap('[data-testid=symbol-bar] [data-symbol="tab"]');
      assert(await p.evaluate(() => document.activeElement.classList.contains("cm-content")), "Tab lost focus");
      assert((await p.locator(".cm-content").innerText()).includes("a&<=();    b"), "Tab didn't indent at the cursor");
    });
    await step(`${label}: with the keyboard open, the active line and symbol bar stay visible`, async () => {
      await p.evaluate(() => window.__setKeyboard(Math.round(window.innerHeight * 0.45)));
      await p.waitForSelector("[data-testid=verilog-editor][data-keyboard-mode=true]");
      await p.waitForTimeout(300);
      const m = await p.evaluate(() => {
        const vv = window.visualViewport;
        const r = (s) => document.querySelector(s).getBoundingClientRect();
        return { top: vv.offsetTop, bottom: vv.offsetTop + vv.height, editor: r("[data-testid=verilog-editor]"), bar: r("[data-testid=symbol-bar]"), line: r(".cm-activeLine") };
      });
      const box = (r) => `${Math.round(r.top)}-${Math.round(r.bottom)}`;
      assert(m.bar.bottom <= m.bottom + 1 && m.bar.top >= m.top, `bar ${box(m.bar)} vs visible ${m.top}-${m.bottom}; editor ${box(m.editor)}`);
      assert(m.line.top >= m.top && m.line.bottom <= m.bar.top + 1, `active line ${m.line.top}-${m.line.bottom}, bar at ${m.bar.top}`);
      await shot(p, `editor-${slug}-02-keyboard`);
      // Typing on many lines keeps the cursor above the bar.
      for (let i = 0; i < 25; i++) await p.keyboard.press("Enter");
      await p.waitForTimeout(600);
      const line = await p.evaluate(() => document.querySelector(".cm-activeLine").getBoundingClientRect());
      const bar = await p.evaluate(() => document.querySelector("[data-testid=symbol-bar]").getBoundingClientRect());
      const sc = await p.evaluate(() => {
        const b = (sel) => { const r = document.querySelector(sel).getBoundingClientRect(); return `${Math.round(r.top)}-${Math.round(r.bottom)}`; };
        const host = document.querySelector("[data-testid=editor-host]");
        return `${b(".cm-scroller")} editor ${b(".cm-editor")} host ${b("[data-testid=editor-host]")} hostScrollTop ${host.scrollTop} scrollY ${Math.round(window.scrollY)} mode ${document.querySelector("[data-testid=verilog-editor]").dataset.keyboardMode} outer ${b("[data-testid=verilog-editor]")}`;
      });
      assert(sc.includes("hostScrollTop 0"), `the editor box scrolled instead of the editor: ${sc}`);
      assert(line.bottom <= bar.top + 1, `after typing: line ${line.bottom}, bar ${bar.top}, scroller ${sc}`);
      // iPhone Safari also scrolls the visible area: the editor follows it.
      await p.evaluate(() => window.__setKeyboard(Math.round(window.innerHeight * 0.45), 120));
      await p.waitForTimeout(300);
      const e2 = await p.evaluate(() => document.querySelector("[data-testid=verilog-editor]").getBoundingClientRect());
      assert(Math.abs(e2.top - 120) <= 1, `editor top ${e2.top}`);
      await p.evaluate(() => window.__setKeyboard(0));
      await p.waitForSelector("[data-testid=verilog-editor][data-keyboard-mode=false]");
      return `bar ${Math.round(m.bar.top)}–${Math.round(m.bar.bottom)} px inside ${Math.round(m.top)}–${Math.round(m.bottom)} px`;
    });
    await step(`${label}: tabs and refresh keep the work`, async () => {
      await p.tap("[data-testid=editor-tab-testbench]");
      await p.tap("[data-testid=editor-tab-design]");
      assert((await p.locator(".cm-content").innerText()).includes("a&<=();"), "lost after tab switch");
      await waitStatus(p, "draft");
      await p.reload({ waitUntil: "domcontentloaded" });
      await p.waitForSelector("[data-testid=verilog-editor][data-ready=true]", { timeout: 20000 });
      assert((await p.locator(".cm-content").innerText()).includes("a&<=();"), "lost after refresh");
    });
    await pctx.close();
  }

  await step("no page errors", async () => {
    assert(!errors.length, errors.slice(0, 5).join("\n"));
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
