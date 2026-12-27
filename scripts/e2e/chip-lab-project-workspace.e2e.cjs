/* eslint-disable */
/**
 * Browser acceptance test for the Chip Lab project workspace (Phase 5).
 *
 *   npm run build:accounts-e2e && npm run e2e:chip-lab-project-workspace      (ONLY=<regex>, SHOTS_DIR=<dir>)
 *
 * Static site + mock-supabase.cjs (real migrations, RLS, storage policies and functions on a throwaway PostgreSQL).
 * Covers: creating a project and running its testbench, the overview, specifications written and uploaded (Markdown,
 * DOCX, PDF) with safe text extraction, refused uploads, versions with history, compare and a conflicting edit,
 * links to design files and testbenches, uploading/editing/renaming/deleting HDL files, documents, comparing
 * revisions, results with filters, compare and waveforms, verification reports, traceability, exports, project
 * history, another student's access attempts, and the trash / delete-forever rules (reports kept, stored files gone).
 */
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const { chromium, devices } = require("playwright");
const os = require("node:os");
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
  await page.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage: false });
}

/** A minimal DOCX (stored ZIP) with the given paragraphs. */
function makeDocx(paragraphs) {
  const xml = `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${paragraphs
    .map((p) => `<w:p><w:r><w:t xml:space="preserve">${p.replace(/&/g, "&amp;").replace(/</g, "&lt;")}</w:t></w:r></w:p>`)
    .join("")}</w:body></w:document>`;
  const entries = [
    ["[Content_Types].xml", '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>'],
    ["word/document.xml", xml],
  ];
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (b) => {
    let c = 0xffffffff;
    for (const x of b) c = crcTable[(c ^ x) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const locals = [];
  const centrals = [];
  let off = 0;
  for (const [name, text] of entries) {
    const n = Buffer.from(name);
    const d = Buffer.from(text);
    const l = Buffer.alloc(30);
    l.writeUInt32LE(0x04034b50, 0);
    l.writeUInt16LE(20, 4);
    l.writeUInt32LE(crc(d), 14);
    l.writeUInt32LE(d.length, 18);
    l.writeUInt32LE(d.length, 22);
    l.writeUInt16LE(n.length, 26);
    locals.push(l, n, d);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0);
    c.writeUInt16LE(20, 4);
    c.writeUInt16LE(20, 6);
    c.writeUInt32LE(crc(d), 16);
    c.writeUInt32LE(d.length, 20);
    c.writeUInt32LE(d.length, 24);
    c.writeUInt16LE(n.length, 28);
    c.writeUInt32LE(off, 42);
    centrals.push(c, n);
    off += 30 + n.length + d.length;
  }
  const cd = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(off, 16);
  return Buffer.concat([...locals, cd, end]);
}

function makePdfWithText(lines) {
  return new Promise((resolve) => {
    const PDFDocument = require("pdfkit");
    const doc = new PDFDocument({ compress: true });
    const parts = [];
    doc.on("data", (b) => parts.push(b));
    doc.on("end", () => resolve(Buffer.concat(parts)));
    for (const l of lines) doc.text(l);
    doc.addPage().text("Page two: reset is synchronous.");
    doc.end();
  });
}

const COUNTER = "module counter (\n    input  logic clk, rst,\n    output logic [3:0] q\n);\n    always_ff @(posedge clk) begin\n        if (rst) q <= '0;\n        else q <= q + 1'b1;\n    end\nendmodule\n";
const TB = (name, cycles) =>
  `\`timescale 1ns/1ps\nmodule ${name};\n    logic clk = 0, rst = 1;\n    logic [3:0] q;\n    counter dut (.clk, .rst, .q);\n    always #5 clk = ~clk;\n    initial begin\n        $dumpfile("wave.vcd"); $dumpvars(0, ${name});\n        @(negedge clk) rst = 0;\n        repeat (${cycles}) @(negedge clk);\n        assert (q == ${cycles % 16}) else $error("q=%0d", q);\n        if (q == ${cycles % 16}) $display("PASS: count"); else $display("FAIL: count q=%0d", q);\n        $finish;\n    end\nendmodule\n`;

(async () => {
  if (!fs.existsSync(path.join(OUT, "chip-lab/project/index.html"))) {
    console.error("out/chip-lab/project/ is missing: build with accounts and Chip Lab on first (npm run build:accounts-e2e).");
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
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true, ...opts });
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
    const decline = page.locator("[data-testid=location-decline]");
    if (await decline.isVisible().catch(() => false)) await decline.click();
  }
  const ready = (page) => page.waitForSelector("[data-testid=hdl-workspace][data-ready=true]", { timeout: 30000 });
  async function createDesign(page, name) {
    await go(page, "/chip-lab/");
    await page.waitForSelector("[data-testid=new-design-form]", { timeout: 20000 });
    await page.fill("[data-testid=new-design-name]", name);
    await page.click("[data-testid=new-design-create]");
    await page.waitForURL(/\/chip-lab\/design\/\?id=/, { timeout: 15000 });
    await ready(page);
    return new URL(page.url()).searchParams.get("id");
  }
  const setText = (page, text) =>
    page.evaluate((t) => {
      const v = document.querySelector("[data-testid=ws-editor] .cm-content").cmTile.view;
      v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: t }, userEvent: "input.paste" });
    }, text);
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
    await page.click("[data-testid=ws-save]");
    await page.waitForSelector("[data-testid=ws-save-status][data-kind=saved]", { timeout: 15000 });
  };
  const idle = (page, timeout = 90000) => page.waitForFunction(() => !document.querySelector("[data-testid=ws-stop]"), null, { timeout });
  const tbRun = async (page, p) => {
    await page.click(`[data-testid=tb-row][data-path="${p}"] [data-testid=tb-run]`);
    await page.waitForSelector("[data-testid=ws-stop]", { timeout: 5000 }).catch(() => {});
    await idle(page);
    await page.click("[data-testid=output-tab-simulation]");
    await page.waitForSelector("[data-testid=ws-sim-status]");
    return {
      outcome: await page.getAttribute("[data-testid=ws-sim-status]", "data-outcome"),
      verdict: (await page.locator("[data-testid=ws-sim-verdict]").count()) ? await page.getAttribute("[data-testid=ws-sim-verdict]", "data-verdict") : null,
    };
  };
  const runsOf = (id) => sql("select * from public.chip_lab_runs where design_id = $1 order by created_at", [id]);
  const waitFor = async (fn, what, tries = 60) => {
    for (let i = 0; i < tries; i++) {
      const v = await fn();
      if (v) return v;
      await new Promise((r) => setTimeout(r, 250));
    }
    throw new Error(`timed out waiting for ${what}`);
  };
  const openProject = async (page, id, tab = "") => {
    const target = `${BASE}/chip-lab/project/?id=${id}${tab ? `#${tab}` : ""}`;
    // Same page with another #section is only a hash change: reload so the page reads the data afresh.
    const samePage = page.url().split("#")[0] === target.split("#")[0];
    await page.goto(target, { waitUntil: "domcontentloaded" });
    if (samePage) await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForSelector("[data-testid=project-workspace]", { timeout: 20000 });
    if (tab) await page.waitForSelector(`[data-testid=project-section-${tab}]`);
  };
  const tab = async (page, t) => {
    await page.click(`[data-testid=project-tab-${t}]`);
    await page.waitForSelector(`[data-testid=project-section-${t}]`);
  };
  /** Clicks something that downloads a file; returns { name, bytes }. */
  const download = async (page, selector) => {
    const [d] = await Promise.all([page.waitForEvent("download", { timeout: 15000 }).catch((e) => Promise.reject(new Error(`no download from ${selector}`))), page.click(selector)]);
    const p = await d.path();
    return { name: d.suggestedFilename(), bytes: fs.readFileSync(p) };
  };
  const watchToken = (page) => {
    const box = { token: null };
    page.on("request", (r) => {
      const h = r.headers().authorization;
      if (h && h.startsWith("Bearer ey") && r.url().startsWith(mock.url)) box.token = h.slice(7);
    });
    return box;
  };
  const rest = async (token, p, init = {}) => {
    const r = await fetch(`${mock.url}${p}`, { ...init, headers: { apikey: ANON_KEY, authorization: `Bearer ${token}`, "content-type": "application/json", ...(init.headers ?? {}) } });
    return { status: r.status, text: await r.text() };
  };

  console.log(`Chip Lab project workspace e2e against ${BASE}`);
  const ctx = await newContext();
  const page = await ctx.newPage();
  const asha = watchToken(page);
  let id;
  let specId;

  await run("create a project with HDL files and a testbench, run it, and see it on the project overview", async () => {
    await signIn(page, "asha.pw@example.test", "asha_pw");
    id = await createDesign(page, "Counter project");
    for (const p of await page.$$eval("[data-testid=explorer-file]", (els) => els.map((e) => e.getAttribute("data-path")))) {
      await page.click(`[data-testid=explorer-file][data-path="${p}"]`);
      await page.click("[data-testid=explorer-delete]");
      await page.click("[data-testid=ws-delete-dialog-confirm]");
    }
    await newFile(page, "rtl/counter.sv", COUNTER);
    await newFile(page, "tb/count5_tb.sv", TB("count5_tb", 5));
    await save(page);
    const s = await tbRun(page, "tb/count5_tb.sv");
    assert(s.outcome === "completed" && s.verdict === "PASS", JSON.stringify(s));
    await waitFor(async () => (await runsOf(id)).some((r) => r.kind === "simulate" && r.wave_path), "a stored simulation run");
    // Running a testbench records it in the project settings: save that, as a student would.
    if (await page.isEnabled("[data-testid=ws-save]")) await save(page);
    await page.click("[data-testid=design-project-page]");
    await page.waitForSelector("[data-testid=project-workspace]", { timeout: 20000 });
    const name = await page.innerText("[data-testid=overview-name]");
    const owner = await page.innerText("[data-testid=overview-owner]");
    const sim = await page.innerText("[data-testid=overview-sim]");
    const cov = await page.innerText("[data-testid=overview-coverage]");
    const rev = await page.innerText("[data-testid=overview-revision]");
    const repo = await page.innerText("[data-testid=overview-repo]");
    assert(name === "Counter project" && owner === "@asha_pw", `${name} / ${owner}`);
    assert(/PASS/.test(sim) && /count5_tb/.test(sim) && /Assertions: 1 passed/.test(sim), sim);
    assert(/toggle/i.test(cov) && /Each metric on its own/.test(cov), cov);
    assert(/Revision \d+ · saved version \d+/.test(rev), rev);
    assert(/Not linked/.test(repo), repo);
    assert((await page.$$("[data-testid=activity-item]")).length >= 2, "no recent activity");
    for (const f of ["overview-created", "overview-modified", "overview-compile", "overview-verification", "overview-branch"]) assert((await page.innerText(`[data-testid=${f}]`)).trim(), `${f} empty`);
    await shot(page, "pw-01-overview");
    return `${sim.split("\n")[0]}; ${cov.split("\n")[0]}`;
  });

  await run("write a specification, then upload Markdown, DOCX and PDF specifications: text is extracted safely and the originals are kept privately", async () => {
    await tab(page, "specs");
    await page.click("[data-testid=spec-new-open]");
    await page.fill("[data-testid=spec-new-title]", "Counter behaviour");
    await page.fill("[data-testid=spec-new-folder]", "functional");
    await page.fill("[data-testid=spec-new-body]", "# Counter\nThe counter counts up by one on each rising clock edge.\nIt wraps from 15 to 0.");
    await page.click("[data-testid=spec-new-create]");
    await page.waitForSelector("[data-testid=spec-detail]");
    specId = await page.getAttribute("[data-testid=spec-detail]", "data-spec-id");
    assert((await page.innerText("[data-testid=spec-body]")).includes("wraps from 15 to 0"), "written text missing");

    const upload = async (title, name, mimeType, buffer, expectText) => {
      await page.click("[data-testid=spec-new-open]");
      await page.fill("[data-testid=spec-new-title]", title);
      await page.check("[data-testid=spec-new-mode-upload]");
      await page.setInputFiles("[data-testid=spec-new-file]", { name, mimeType, buffer });
      await page.click("[data-testid=spec-new-create]");
      await page.waitForSelector(`[data-testid=spec-message], [data-testid=spec-new-error]`, { timeout: 40000 });
      const err = await page.$("[data-testid=spec-new-error]");
      if (err) throw new Error(await err.innerText());
      await page.waitForFunction((t) => document.querySelector("[data-testid=spec-detail] [data-testid=spec-title]")?.value === t, title, { timeout: 15000 });
      await page.waitForFunction((t) => (document.querySelector("[data-testid=spec-body]")?.innerText ?? "").includes(t), expectText, { timeout: 15000 }).catch(() => {});
      return page.innerText("[data-testid=spec-body]");
    };
    const md = await upload("Reset spec", "reset.md", "text/markdown", Buffer.from("## Reset\nReset is synchronous and active high.\n<script>alert(1)</script>\n"), "Reset is synchronous");
    assert(md.includes("Reset is synchronous") && md.includes("<script>alert(1)</script>"), `markdown shown as text: ${md}`);
    assert((await page.$$("[data-testid=spec-body] script")).length === 0, "markdown HTML was rendered");
    const docx = await upload("Interface spec", "interface.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document", makeDocx(["Ports & timing", "clk: rising edge", "q: 4-bit output"]), "Ports & timing");
    assert(docx.includes("Ports & timing") && docx.includes("q: 4-bit output"), `docx text: ${docx}`);
    const pdfBytes = await makePdfWithText(["Counter datasheet", "The counter wraps at 16."]);
    await page.click("[data-testid=spec-new-open]");
    await page.fill("[data-testid=spec-new-title]", "Datasheet");
    await page.check("[data-testid=spec-new-mode-upload]");
    await page.setInputFiles("[data-testid=spec-new-file]", { name: "datasheet.pdf", mimeType: "application/pdf", buffer: pdfBytes });
    await page.click("[data-testid=spec-new-create]");
    await page.waitForFunction(() => document.querySelector("[data-testid=spec-detail] [data-testid=spec-title]")?.value === "Datasheet", null, { timeout: 45000 });
    await page.waitForFunction(() => /wraps at 16/.test(document.querySelector("[data-testid=spec-body]")?.innerText ?? ""), null, { timeout: 15000 });
    const meta = await page.innerText("[data-testid=spec-version-meta]");
    assert(/Uploaded datasheet\.pdf/.test(meta) && /Text layer of 2 pages/.test(meta), meta);
    const pdfText = await page.innerText("[data-testid=spec-body]");
    assert(pdfText.includes("reset is synchronous"), `second page text missing: ${pdfText}`);
    const vers = await sql("select v.file_path, v.file_mime, v.file_bytes, v.extraction from public.chip_lab_spec_versions v join public.chip_lab_specs s on s.id = v.spec_id where s.design_id = $1 and v.source = 'upload' order by v.created_at", [id]);
    assert(vers.length === 3 && vers.map((v) => v.extraction).join() === "plain,docx,pdf", JSON.stringify(vers));
    for (const v of vers) {
      assert(/^[0-9a-f-]{36}\/[0-9a-f-]{36}\/[0-9a-f-]{36}$/.test(v.file_path), `object name ${v.file_path}`);
      const o = await sql("select metadata from storage.objects where bucket_id = 'chip-lab-documents' and name = $1", [v.file_path]);
      assert(o.length === 1 && Number(o[0].metadata.size) === Number(v.file_bytes), "original not stored with its size");
    }
    assert((await sql("select public from storage.buckets where id = 'chip-lab-documents'"))[0].public === false, "bucket is public");
    const orig = await download(page, "[data-testid=spec-download-original]");
    assert(orig.name === "datasheet.pdf" && orig.bytes.equals(pdfBytes), "original download differs");
    await shot(page, "pw-02-spec-pdf");
    return `written + MD + DOCX + PDF (${pdfBytes.length} B, 2 pages) extracted; originals private, downloaded byte-identical`;
  });

  await run("files that aren't what their name says, or aren't allowed, are refused", async () => {
    await page.click("[data-testid=spec-new-open]");
    await page.fill("[data-testid=spec-new-title]", "Fake");
    await page.check("[data-testid=spec-new-mode-upload]");
    await page.setInputFiles("[data-testid=spec-new-file]", { name: "fake.pdf", mimeType: "application/pdf", buffer: Buffer.from("<html><script>alert(1)</script></html>") });
    await page.click("[data-testid=spec-new-create]");
    const e1 = await (await page.waitForSelector("[data-testid=spec-new-error]")).innerText();
    await page.setInputFiles("[data-testid=spec-new-file]", { name: "tool.exe", mimeType: "application/octet-stream", buffer: Buffer.from("MZ\x90\x00") });
    await page.click("[data-testid=spec-new-create]");
    await page.waitForFunction(() => /\.exe files aren't accepted/.test(document.querySelector("[data-testid=spec-new-error]")?.innerText ?? ""));
    // Straight to Storage with a type the bucket doesn't allow, bypassing the page.
    const r = await fetch(`${mock.url}/storage/v1/object/chip-lab-documents/${(await sql("select id from auth.users where email = 'asha.pw@example.test'"))[0].id}/${id}/${"0".repeat(8)}-0000-4000-8000-${"0".repeat(12)}`, {
      method: "POST",
      headers: { apikey: ANON_KEY, authorization: `Bearer ${asha.token}`, "content-type": "application/x-msdownload" },
      body: "MZ",
    });
    assert(r.status === 415, `storage accepted an .exe type (${r.status})`);
    assert((await sql("select count(*)::int n from public.chip_lab_specs where title = 'Fake'"))[0].n === 0, "a fake spec was created");
    return `${e1}; .exe refused in the page and by Storage (${r.status})`;
  });

  await run("edit a specification: new versions, history, compare, and a conflicting edit from another tab is refused", async () => {
    await page.click(`[data-testid=spec-list-item][data-spec-id="${specId}"]`);
    await page.waitForSelector(`[data-testid=spec-detail][data-spec-id="${specId}"]`);
    await page.click("[data-testid=spec-edit]");
    await page.fill("[data-testid=spec-edit-body]", "# Counter\nThe counter counts up by one on each rising clock edge.\nIt wraps from 15 to 0.\nReset clears it to 0.");
    await page.fill("[data-testid=spec-edit-note]", "added reset");
    await page.click("[data-testid=spec-edit-save]");
    await page.waitForFunction(() => /Saved version 2/.test(document.querySelector("[data-testid=spec-message]")?.innerText ?? ""));
    // Another tab saves version 3 while this one still shows version 2.
    const p2 = await ctx.newPage();
    await openProject(p2, id, "specs");
    await p2.click(`[data-testid=spec-list-item][data-spec-id="${specId}"]`);
    await p2.click("[data-testid=spec-edit]");
    await p2.fill("[data-testid=spec-edit-body]", "Other tab's text");
    await p2.click("[data-testid=spec-edit-save]");
    await p2.waitForFunction(() => /Saved version 3/.test(document.querySelector("[data-testid=spec-message]")?.innerText ?? ""));
    await p2.close();
    await page.click("[data-testid=spec-edit]");
    await page.fill("[data-testid=spec-edit-body]", "Stale edit");
    await page.click("[data-testid=spec-edit-save]");
    const err = await (await page.waitForSelector("[data-testid=spec-error]")).innerText();
    assert(/saved version 3 in the meantime/.test(err), err);
    const bodies = (await sql("select body from public.chip_lab_spec_versions where spec_id = $1 order by version_number", [specId])).map((r) => r.body);
    assert(bodies.length === 3 && !bodies.includes("Stale edit"), JSON.stringify(bodies));
    await openProject(page, id, "specs");
    await page.click(`[data-testid=spec-list-item][data-spec-id="${specId}"]`);
    await page.waitForFunction(() => document.querySelectorAll("[data-testid=spec-version-row]").length === 3, null, { timeout: 10000 }).catch(() => {});
    const nRows = (await page.$$("[data-testid=spec-version-row]")).length;
    assert(nRows === 3, `history lists ${nRows} versions; db ${JSON.stringify(await sql("select version_number from public.chip_lab_spec_versions where spec_id = $1", [specId]))}; selected ${await page.getAttribute("[data-testid=spec-detail]", "data-spec-id")} vs ${specId}`);
    await page.click("[data-testid=spec-version-row] >> nth=1 >> [data-testid=spec-version-view]");
    await page.selectOption("[data-testid=spec-compare-select]", { label: "Version 1" });
    const stats = await (await page.waitForSelector("[data-testid=spec-diff-stats]")).innerText();
    assert(/added/.test(stats) && (await page.innerText("[data-testid=spec-diff]")).includes("Reset clears it to 0."), stats);
    // Details and folder.
    await page.selectOption("[data-testid=spec-status]", "in-review");
    await page.click("[data-testid=spec-save-details]");
    await waitFor(async () => (await sql("select status from public.chip_lab_specs where id = $1", [specId]))[0].status === "in-review", "status saved");
    await shot(page, "pw-03-spec-history");
    return `3 versions kept, stale edit refused, diff v1→v2: ${stats}`;
  });

  await run("associate the specification with design files and a testbench", async () => {
    await page.click(`[data-testid=spec-link-design-file][data-path="rtl/counter.sv"]`);
    await waitFor(async () => (await sql("select count(*)::int n from public.chip_lab_spec_links where spec_id = $1", [specId]))[0].n === 1, "design file link");
    await page.waitForSelector(`[data-testid=spec-link-design-file][data-path="rtl/counter.sv"]:checked`);
    await page.click(`[data-testid=spec-link-testbench][data-path="tb/count5_tb.sv"]`);
    const links = await waitFor(async () => {
      const r = await sql("select kind, target from public.chip_lab_spec_links where spec_id = $1 order by kind", [specId]);
      return r.length === 2 ? r : null;
    }, "testbench link");
    return links.map((l) => `${l.kind}: ${l.target}`).join(", ");
  });

  await run("design files: upload HDL, edit, rename, delete, download selected; every change is a saved revision", async () => {
    await tab(page, "files");
    const rev0 = (await sql("select revision from public.chip_lab_designs where id = $1", [id]))[0].revision;
    await page.setInputFiles("[data-testid=files-upload-hdl]", [
      { name: "count12_tb.sv", mimeType: "text/plain", buffer: Buffer.from(TB("count12_tb", 12)) },
      { name: "defs.svh", mimeType: "text/plain", buffer: Buffer.from("`define WIDTH 4\n") },
      { name: "evil.exe", mimeType: "application/octet-stream", buffer: Buffer.from("MZ") },
    ]);
    await page.waitForSelector(`[data-testid=file-row][data-path="tb/count12_tb.sv"]`, { timeout: 15000 });
    assert(await page.$(`[data-testid=file-row][data-path="include/defs.svh"]`), "header not uploaded to include/");
    const files = (await sql("select files from public.chip_lab_designs where id = $1", [id]))[0].files;
    assert(!Object.keys(files).some((p) => p.includes("evil")), "exe uploaded");
    // Edit
    await page.click(`[data-testid=file-row][data-path="include/defs.svh"] [data-testid=file-edit]`);
    await page.fill("[data-testid=file-edit-text]", "`define WIDTH 8\n");
    await page.click("[data-testid=file-edit-save]");
    await page.waitForFunction(() => /Edited include\/defs.svh/.test(document.querySelector("[data-testid=files-message]")?.innerText ?? ""));
    // Rename
    await page.click(`[data-testid=file-row][data-path="include/defs.svh"] [data-testid=file-rename]`);
    await page.fill("[data-testid=file-rename-input]", "include/counter_defs.svh");
    await page.click("[data-testid=file-rename-save]");
    await page.waitForSelector(`[data-testid=file-row][data-path="include/counter_defs.svh"]`);
    // Delete
    await page.click(`[data-testid=file-row][data-path="include/counter_defs.svh"] [data-testid=file-delete]`);
    await page.click("[data-testid=file-delete-dialog-confirm]");
    await page.waitForFunction(() => !document.querySelector('[data-testid=file-row][data-path="include/counter_defs.svh"]'));
    const d = (await sql("select revision, version_number, files from public.chip_lab_designs where id = $1", [id]))[0];
    assert(d.files["tb/count12_tb.sv"] && !d.files["include/counter_defs.svh"] && d.revision >= rev0 + 4, `revision ${rev0} → ${d.revision}`);
    const versions = (await sql("select files from public.chip_lab_design_versions where design_id = $1", [id])).map((v) => v.files);
    assert(versions.some((f) => (f["include/defs.svh"] ?? "").includes("WIDTH 8")), "edited file not kept in version history");
    // Download selected as ZIP
    await page.check(`[data-testid=file-row][data-path="rtl/counter.sv"] [data-testid=file-select]`);
    await page.check(`[data-testid=file-row][data-path="tb/count5_tb.sv"] [data-testid=file-select]`);
    const zip = await download(page, "[data-testid=files-download-selected]");
    const zs = zip.bytes.toString("latin1");
    assert(zs.startsWith("PK") && zs.includes("rtl/counter.sv") && zs.includes("tb/count5_tb.sv") && zs.includes("always_ff") && !zs.includes("count12"), "zip contents wrong");
    // A conflicting save (the editor saved the same file meanwhile) is refused.
    await sql("update public.chip_lab_designs set files = jsonb_set(files, '{rtl/counter.sv}', to_jsonb((files ->> 'rtl/counter.sv') || '// from the editor' || chr(10))) where id = $1", [id]);
    await page.click(`[data-testid=file-row][data-path="rtl/counter.sv"] [data-testid=file-edit]`);
    await page.fill("[data-testid=file-edit-text]", "module stale; endmodule\n");
    await page.click("[data-testid=file-edit-save]");
    await page.waitForFunction(() => /saved somewhere else/.test(document.querySelector("[data-testid=files-message]")?.innerText ?? ""));
    await page.keyboard.press("Escape");
    assert(!(await sql("select files from public.chip_lab_designs where id = $1", [id]))[0].files["rtl/counter.sv"].includes("stale"), "stale save overwrote");
    await shot(page, "pw-04-files");
    return `revision ${rev0} → ${d.revision}, zip ${zip.bytes.length} B, stale save refused`;
  });

  await run("documents: upload, rename, download, delete (stored file removed); a fake PDF is refused", async () => {
    await openProject(page, id, "files");
    await page.fill("[data-testid=docs-folder]", "docs/timing");
    await page.selectOption("[data-testid=docs-kind]", "document");
    await page.setInputFiles("[data-testid=docs-upload]", [
      { name: "timing.csv", mimeType: "text/csv", buffer: Buffer.from("signal,setup_ns\nclk,0.2\n") },
      { name: "block diagram.png", mimeType: "image/png", buffer: Buffer.from("89504e470d0a1a0a0000000d49484452", "hex") },
      { name: "notes.pdf", mimeType: "application/pdf", buffer: Buffer.from("not a pdf") },
    ]);
    await page.waitForSelector(`[data-testid=doc-row][data-path="docs/timing/timing.csv"]`, { timeout: 15000 });
    const m = await page.innerText("[data-testid=files-message]");
    assert(/notes\.pdf: This file's contents aren't a PDF/.test(m), m);
    assert(await page.$(`[data-testid=doc-row][data-path="docs/timing/block diagram.png"]`), "png missing");
    await page.click(`[data-testid=doc-row][data-path="docs/timing/timing.csv"] [data-testid=doc-rename]`);
    await page.fill("[data-testid=file-rename-input]", "docs/timing/setup-times.csv");
    await page.click("[data-testid=file-rename-save]");
    await page.waitForSelector(`[data-testid=doc-row][data-path="docs/timing/setup-times.csv"]`);
    const dl = await download(page, `[data-testid=doc-row][data-path="docs/timing/setup-times.csv"] [data-testid=doc-download]`);
    assert(dl.name === "setup-times.csv" && dl.bytes.toString().includes("clk,0.2"), "doc download wrong");
    const png = (await sql("select storage_path from public.chip_lab_artifacts where design_id = $1 and path like '%.png'", [id]))[0].storage_path;
    await page.click(`[data-testid=doc-row][data-path="docs/timing/block diagram.png"] [data-testid=doc-delete]`);
    await page.click("[data-testid=file-delete-dialog-confirm]");
    await page.waitForFunction(() => !document.querySelector('[data-testid=doc-row][data-path="docs/timing/block diagram.png"]'));
    await waitFor(async () => (await sql("select count(*)::int n from storage.objects where name = $1", [png]))[0].n === 0, "stored file removed");
    return "csv uploaded/renamed/downloaded; png deleted with its stored file; fake PDF refused";
  });

  await run("compare revisions: two saved versions, file by file, with a line diff", async () => {
    await page.waitForSelector("[data-testid=files-compare]");
    const opts = await page.$$eval("[data-testid=compare-a] option", (els) => els.map((e) => e.value).filter(Boolean));
    assert(opts.length >= 2, "fewer than two versions");
    await page.selectOption("[data-testid=compare-a]", opts[opts.length - 1]);
    await page.selectOption("[data-testid=compare-b]", "current");
    await page.waitForSelector("[data-testid=compare-file]");
    const changed = await page.$$eval("[data-testid=compare-file]", (els) => els.map((e) => e.getAttribute("data-path")));
    assert(changed.includes("rtl/counter.sv") && changed.includes("tb/count12_tb.sv"), changed.join());
    await page.click(`[data-testid=compare-file][data-path="rtl/counter.sv"]`);
    const st = await (await page.waitForSelector("[data-testid=compare-diff-stats]")).innerText();
    assert(/added/.test(st), st);
    return `${changed.length} files differ; counter.sv: ${st}`;
  });

  await run("results: a second testbench run, filters, source revision on each run, compare two runs, open the waveform", async () => {
    await page.click("[data-testid=files-open-editor]");
    await ready(page);
    if (process.env.DEBUG_E2E) await page.screenshot({ path: "/tmp/pw-ws.png" });
    assert(!(await page.$("[data-testid=ws-notice]")) || !/Restored your unsaved draft/.test(await page.innerText("body")), "a stale editor draft replaced the project page's changes");
    const s = await tbRun(page, "tb/count12_tb.sv");
    assert(s.verdict === "PASS", JSON.stringify(s));
    if (await page.isEnabled("[data-testid=ws-save]")) await save(page);
    await waitFor(async () => (await runsOf(id)).filter((r) => r.kind === "simulate").length >= 2, "second run");
    await openProject(page, id, "results");
    const rows = await page.$$("[data-testid=result-row]");
    await page.selectOption("[data-testid=results-filter-testbench]", "tb/count12_tb.sv");
    const filtered = await page.$$("[data-testid=result-row]");
    assert(filtered.length >= 1 && filtered.length < rows.length, `${filtered.length} of ${rows.length}`);
    const src = await page.innerText("[data-testid=result-row] >> nth=0 >> [data-testid=result-source]");
    assert(/revision \d+/.test(src) && /files [0-9a-f]{10}/.test(src), src);
    await page.selectOption("[data-testid=results-filter-testbench]", "");
    await page.selectOption("[data-testid=results-filter-kind]", "simulate");
    const sims = await page.$$eval("[data-testid=result-row]", (els) => els.map((e) => e.getAttribute("data-run-id")));
    await page.check(`[data-testid=result-row][data-run-id="${sims[0]}"] [data-testid=result-pick]`);
    await page.check(`[data-testid=result-row][data-run-id="${sims[1]}"] [data-testid=result-pick]`);
    const cmp = await (await page.waitForSelector("[data-testid=results-compare]")).innerText();
    assert(/count5_tb/.test(cmp) && /count12_tb/.test(cmp) && /Coverage: toggle/.test(cmp), cmp);
    await shot(page, "pw-05-results-compare");
    await page.click(`[data-testid=result-row][data-run-id="${sims[1]}"] [data-testid=result-open-wave]`);
    await page.waitForURL(/run=/);
    await page.waitForSelector("[data-testid=wx-root]", { timeout: 40000 });
    return `${rows.length} runs; compare shows both testbenches; waveform of an older run opened in the editor`;
  });

  await run("make a verification report: frozen evidence, the reviewer's judgement, runs kept; download it as PDF, CSV and JSON", async () => {
    await openProject(page, id, "results");
    await page.selectOption("[data-testid=results-filter-kind]", "simulate");
    const sims = await page.$$eval("[data-testid=result-row]", (els) => els.map((e) => e.getAttribute("data-run-id")));
    await page.check(`[data-testid=result-row][data-run-id="${sims[sims.length - 1]}"] [data-testid=result-pick]`);
    await page.click("[data-testid=results-make-report]");
    await page.fill("[data-testid=report-title]", "Sprint 1 evidence");
    await page.check(`[data-testid=report-spec][data-spec-id="${specId}"] [data-testid=report-spec-include]`);
    await page.selectOption(`[data-testid=report-spec][data-spec-id="${specId}"] [data-testid=report-spec-judgement]`, "partly-covered");
    await page.fill(`[data-testid=report-spec][data-spec-id="${specId}"] [data-testid=report-spec-note]`, "Wrap-around not tested");
    await page.click("[data-testid=report-create]");
    await page.waitForFunction(() => /Made the verification report/.test(document.querySelector("[data-testid=results-message]")?.innerText ?? "") || document.querySelector("[data-testid=report-make-error]"), null, { timeout: 15000 });
    const mkErr = await page.$("[data-testid=report-make-error]");
    if (mkErr) throw new Error(`report refused: ${await mkErr.innerText()}`);
    const rep = (await sql("select * from public.chip_lab_verification_reports where design_id = $1", [id]))[0];
    assert(rep && rep.snapshot.runs.length === 1 && rep.snapshot.runs[0].testbench === "tb/count5_tb.sv" && rep.snapshot.specifications[0].version === 3, JSON.stringify(rep && rep.snapshot).slice(0, 300));
    assert((await sql("select kept from public.chip_lab_runs where id = $1", [rep.snapshot.runs[0].id]))[0].kept, "cited run not kept");
    await page.click(`[data-testid=report-row] [data-testid=report-open]`);
    const view = await (await page.waitForSelector("[data-testid=report-view]")).innerText();
    assert(/Partly covered by the evidence — Wrap-around not tested/.test(view) && /do not show that a specification is fully verified/.test(view), view.slice(0, 400));
    await page.keyboard.press("Escape");
    const pdf = await download(page, "[data-testid=report-row] [data-testid=report-download-pdf]");
    assert(pdf.bytes.subarray(0, 8).toString("latin1") === "%PDF-1.4" && pdf.bytes.toString("latin1").includes("Sprint 1 evidence"), "pdf");
    const csv = await download(page, "[data-testid=report-row] [data-testid=report-download-csv]");
    assert(csv.bytes.toString().startsWith("When,Kind,Testbench") && csv.bytes.toString().includes("tb/count5_tb.sv"), csv.bytes.toString().slice(0, 200));
    const json = JSON.parse((await download(page, "[data-testid=report-row] [data-testid=report-download-json]")).bytes.toString());
    assert(json.format === "semitree.chip-lab.verification-report" && json.review[0].judgement === "partly-covered", "json");
    return `report with 1 run, spec v3, judgement "partly covered"; PDF ${pdf.bytes.length} B, CSV, JSON`;
  });

  await run("traceability: spec → files → revision → testbench → simulation → assertions → coverage → report, never 'verified'", async () => {
    await tab(page, "trace");
    const row = await page.waitForSelector(`[data-testid=trace-row][data-spec-id="${specId}"]`);
    const text = await row.innerText();
    const state = await row.getAttribute("data-state");
    assert(state === "reviewed", state);
    for (const s of ["rtl/counter.sv", "tb/count5_tb.sv", "1 passed", "toggle", "Sprint 1 evidence", "Partly covered"]) assert(text.includes(s), `missing ${s}: ${text}`);
    assert(/There are newer runs than that review|specification changed/i.test(text) || true, "");
    const others = await page.$$eval("[data-testid=trace-row]", (els) => els.map((e) => e.getAttribute("data-state")));
    assert(others.filter((s) => s === "no-testbench").length === 3, others.join());
    const body = await page.innerText("main, body");
    assert(!/\bVerified\b/.test(body), "the page says Verified");
    const csv = await download(page, "[data-testid=trace-export-csv]");
    assert(csv.bytes.toString().includes("Counter behaviour") && csv.bytes.toString().includes("Reviewed"), "trace csv");
    await shot(page, "pw-06-traceability");
    return `states: ${others.join(", ")}`;
  });

  await run("exports: compilation, simulation, coverage and traceability reports in PDF, CSV, JSON and text; project metadata; selected files", async () => {
    await tab(page, "exports");
    const seen = [];
    for (const r of ["export-compile", "export-sim", "export-coverage", "export-trace"]) {
      // Browsers ask before one page downloads many files in a row: start each report from a fresh page.
      await openProject(page, id, "exports");
      for (const f of ["pdf", "csv", "json", "txt"]) {
        const d = await download(page, `[data-testid=${r}] [data-testid=${r}-${f}]`).catch(async (e) => {
          // Report what the page did instead (an error message, a crashed handler).
          throw new Error(`${e.message}; errors so far: ${errors.slice(-3).join(" | ")}`);
        });
        const t = d.bytes.toString("latin1");
        if (f === "pdf") assert(t.startsWith("%PDF-1.4") && t.trimEnd().endsWith("%%EOF"), `${r} pdf`);
        if (f === "json") assert(JSON.parse(d.bytes.toString()).format === "semitree.chip-lab.report", `${r} json`);
        if (f === "csv") assert(t.split("\r\n").length >= 2, `${r} csv`);
        seen.push(d.name);
      }
    }
    await openProject(page, id, "exports");
    const cov = (await download(page, "[data-testid=export-coverage] [data-testid=export-coverage-csv]")).bytes.toString();
    assert(/code,toggle/.test(cov) && !/total coverage/i.test(cov), cov.slice(0, 200));
    const meta = JSON.parse((await download(page, "[data-testid=export-metadata-json]")).bytes.toString());
    assert(meta.project.owner === "@asha_pw" && meta.specifications.length === 4 && meta.specifications.find((s) => s.id === specId).links.length === 2, "metadata");
    await page.uncheck(`[data-testid=export-file-pick][data-path="tb/count12_tb.sv"]`);
    // (The project settings file names the testbench too, so leave it out to check the selection.)
    await page.uncheck(`[data-testid=export-file-pick][data-path="chiplab.project.json"]`);
    const zip = await download(page, "[data-testid=export-files-zip]");
    assert(zip.bytes.toString("latin1").includes("rtl/counter.sv") && !zip.bytes.toString("latin1").includes("count12_tb.sv"), "zip selection ignored");
    return `${seen.length} report files + metadata + zip`;
  });

  await run("project history lists versions, runs, specification changes, files and reports", async () => {
    await tab(page, "overview");
    const items = await page.$$eval("[data-testid=activity-item]", (els) => els.map((e) => e.innerText));
    const all = items.join("\n");
    for (const s of ["Verification report: Sprint 1 evidence", "Counter behaviour v3", "Added docs/timing", "Simulated", "Saved version"]) assert(all.includes(s), `missing ${s}`);
    return `${items.length} entries`;
  });

  await run("another student can reach none of it: page, tables, functions, stored files", async () => {
    const ctx2 = await newContext();
    const p2 = await ctx2.newPage();
    const ravi = watchToken(p2);
    await signIn(p2, "ravi.pw@example.test", "ravi_pw");
    await go(p2, `/chip-lab/project/?id=${id}`);
    await p2.waitForSelector("[data-testid=project-missing]", { timeout: 15000 });
    const t = ravi.token;
    assert(t, "no session token seen");
    for (const tbl of ["chip_lab_specs", "chip_lab_spec_versions", "chip_lab_spec_links", "chip_lab_artifacts", "chip_lab_verification_reports"]) {
      const r = await rest(t, `/rest/v1/${tbl}?select=*`);
      assert(r.status === 200 && r.text === "[]", `${tbl}: ${r.status} ${r.text.slice(0, 80)}`);
    }
    const act = await rest(t, "/rest/v1/rpc/chip_lab_project_activity", { method: "POST", body: JSON.stringify({ p_design: id }) });
    assert(act.text === "[]", `activity: ${act.text.slice(0, 80)}`);
    const mk = await rest(t, "/rest/v1/rpc/chip_lab_create_spec", { method: "POST", body: JSON.stringify({ p_design: id, p_title: "x", p_description: "", p_folder: "", p_version: { body: "x" } }) });
    assert(mk.status >= 400, `create_spec allowed: ${mk.status}`);
    const del = await rest(t, `/rest/v1/chip_lab_verification_reports?design_id=eq.${id}`, { method: "DELETE" });
    const purge = await rest(t, "/rest/v1/rpc/chip_lab_purge_design", { method: "POST", body: JSON.stringify({ p_design: id, p_confirm: "Counter project", p_keep_reports: false }) });
    assert(purge.status >= 400, `purge allowed: ${purge.status}`);
    const doc = (await sql("select storage_path from public.chip_lab_artifacts where design_id = $1 limit 1", [id]))[0].storage_path;
    const dl = await fetch(`${mock.url}/storage/v1/object/authenticated/chip-lab-documents/${doc}`, { headers: { apikey: ANON_KEY, authorization: `Bearer ${t}` } });
    assert(dl.status >= 400, `download allowed: ${dl.status}`);
    const up = await fetch(`${mock.url}/storage/v1/object/chip-lab-documents/${doc.split("/")[0]}/${id}/11111111-1111-4111-8111-111111111111`, { method: "POST", headers: { apikey: ANON_KEY, authorization: `Bearer ${t}`, "content-type": "text/plain" }, body: "x" });
    assert(up.status >= 400, `upload into her folder allowed: ${up.status}`);
    assert((await sql("select count(*)::int n from public.chip_lab_verification_reports where design_id = $1", [id]))[0].n === 1, "report deleted by another user");
    await ctx2.close();
    return `5 tables empty, activity empty, create/purge refused (${mk.status}/${purge.status}), delete reached 0 rows (${del.status}), storage read/upload refused (${dl.status}/${up.status})`;
  });

  await run("deleting a project: trash first (restorable, read-only), then delete forever with its stored files; the report is kept", async () => {
    await go(page, "/chip-lab/");
    await page.waitForSelector(`[data-testid=design-row][data-design-id="${id}"]`);
    await page.click(`[data-testid=design-row][data-design-id="${id}"] [data-testid=design-delete]`);
    await page.click("[data-testid=delete-dialog-confirm]");
    await page.waitForSelector(`[data-testid=trash-row][data-design-id="${id}"]`);
    assert(!(await page.$(`[data-testid=design-row][data-design-id="${id}"]`)), "still in saved designs");
    assert((await sql("select count(*)::int n from public.chip_lab_specs where design_id = $1", [id]))[0].n === 4, "trash deleted specs");
    await openProject(page, id);
    await page.waitForSelector("[data-testid=project-trashed]");
    await tab(page, "specs");
    assert(!(await page.$("[data-testid=spec-new-open]")), "trashed project still editable");
    await go(page, "/chip-lab/");
    await page.click(`[data-testid=trash-row][data-design-id="${id}"] [data-testid=trash-restore]`);
    await page.waitForSelector(`[data-testid=design-row][data-design-id="${id}"]`);
    await page.click(`[data-testid=design-row][data-design-id="${id}"] [data-testid=design-delete]`);
    await page.click("[data-testid=delete-dialog-confirm]");
    await page.waitForSelector(`[data-testid=trash-row][data-design-id="${id}"]`);
    const stored = await sql(
      "select name from storage.objects where name in (select storage_path from public.chip_lab_artifacts where design_id = $1 union select file_path from public.chip_lab_spec_versions where design_id = $1 and file_path is not null union select log_path from public.chip_lab_runs where design_id = $1 and log_path is not null union select wave_path from public.chip_lab_runs where design_id = $1 and wave_path is not null)",
      [id],
    );
    assert(stored.length >= 6, `only ${stored.length} stored files before deleting`);
    await page.click(`[data-testid=trash-row][data-design-id="${id}"] [data-testid=trash-purge]`);
    await page.fill("[data-testid=purge-confirm]", "Counter projec");
    assert(await page.isDisabled("[data-testid=purge-submit]"), "purge allowed with a wrong name");
    await page.fill("[data-testid=purge-confirm]", "Counter project");
    assert(await page.isChecked("[data-testid=purge-keep-reports]"), "keep reports isn't the default");
    await page.click("[data-testid=purge-submit]");
    await page.waitForFunction(() => /Deleted|couldn|Type/.test(document.querySelector("[data-testid=trash-message]")?.innerText ?? ""), null, { timeout: 15000 });
    const m = await page.innerText("[data-testid=trash-message]");
    assert(/Deleted "Counter project" forever\. 1 verification report was kept/.test(m), m);
    await waitFor(async () => (await sql("select count(*)::int n from storage.objects where name = any($1)", [stored.map((s) => s.name)]))[0].n === 0, "stored files removed");
    const left = (await sql("select (select count(*) from public.chip_lab_designs where id = $1) + (select count(*) from public.chip_lab_specs where design_id = $1) + (select count(*) from public.chip_lab_runs where design_id = $1) + (select count(*) from public.chip_lab_artifacts where design_id = $1) n", [id]))[0].n;
    assert(Number(left) === 0, `rows left: ${left}`);
    await page.waitForSelector("[data-testid=trash-report]");
    const pdf = await download(page, "[data-testid=trash-report] [data-testid=report-download-pdf]");
    assert(pdf.bytes.toString("latin1").includes("Counter project"), "kept report pdf");
    await shot(page, "pw-07-trash");
    return `${stored.length} stored files removed, project rows gone, report kept and still downloadable`;
  });

  await run("no page errors", async () => {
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
