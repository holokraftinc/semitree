import { describe, expect, it } from "vitest";
import { makeZip } from "../projects/zip";
import { checkUpload, cleanDocPath, contentProblem, decodeText, docNameFor, DOCX_MIME, SPEC_MIME_BY_EXT, ARTIFACT_EXTENSIONS } from "./file-types";
import { docxXmlToText, extractDocx, extractPlain, MAX_SPEC_CHARS } from "./extract-text";
import { makePdf, toWinAnsi, wrap } from "./pdf-writer";
import { csvCell, compilationReport, coverageReport, simulationReport, tableCsv, tableJson, verificationReport } from "./exports";
import { buildTrace, designVersionFor } from "./traceability";
import type { ProjectRun, SpecRow, SpecVersionMeta } from "./project-data";
import { zipEntries, readZipEntry, ZipError } from "./zip-read";

const enc = new TextEncoder();

async function deflateRaw(bytes: Uint8Array): Promise<Uint8Array> {
  const s = new Blob([bytes as BlobPart]).stream().pipeThrough(new CompressionStream("deflate-raw"));
  return new Uint8Array(await new Response(s).arrayBuffer());
}

/** A one-entry ZIP with a deflated entry (what Word writes). */
async function deflatedZip(name: string, text: string, declaredSize?: number): Promise<Uint8Array> {
  const stored = makeZip([{ name, text }]);
  const data = enc.encode(text);
  const comp = await deflateRaw(data);
  const n = enc.encode(name);
  const local = new Uint8Array(30 + n.length + comp.length);
  const lv = new DataView(local.buffer);
  const sv = new DataView(stored.buffer);
  lv.setUint32(0, 0x04034b50, true);
  lv.setUint16(4, 20, true);
  lv.setUint16(8, 8, true);
  lv.setUint32(14, sv.getUint32(14, true), true);
  lv.setUint32(18, comp.length, true);
  lv.setUint32(22, declaredSize ?? data.length, true);
  lv.setUint16(26, n.length, true);
  local.set(n, 30);
  local.set(comp, 30 + n.length);
  const central = new Uint8Array(46 + n.length);
  const cv = new DataView(central.buffer);
  cv.setUint32(0, 0x02014b50, true);
  cv.setUint16(10, 8, true);
  cv.setUint32(20, comp.length, true);
  cv.setUint32(24, declaredSize ?? data.length, true);
  cv.setUint16(28, n.length, true);
  cv.setUint32(42, 0, true);
  central.set(n, 46);
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, 1, true);
  ev.setUint16(10, 1, true);
  ev.setUint32(12, central.length, true);
  ev.setUint32(16, local.length, true);
  const out = new Uint8Array(local.length + central.length + end.length);
  out.set(local);
  out.set(central, local.length);
  out.set(end, local.length + central.length);
  return out;
}

const DOC_XML = `<?xml version="1.0"?><!DOCTYPE x [<!ENTITY lol "lol">]><w:document xmlns:w="x"><w:body>
<w:p><w:r><w:t>ALU &amp; flags</w:t></w:r></w:p>
<w:p><w:r><w:t xml:space="preserve">ADD </w:t></w:r><w:r><w:tab/><w:t>sets carry &#8212; &lol;</w:t></w:r><w:r><w:br/><w:t>SUB</w:t></w:r></w:p>
</w:body></w:document>`;

describe("file types", () => {
  it("checks contents against the extension", () => {
    expect(checkUpload("spec.pdf", enc.encode("%PDF-1.7\n..."), SPEC_MIME_BY_EXT)).toEqual({ ok: true, mime: "application/pdf", ext: "pdf" });
    expect(checkUpload("spec.pdf", enc.encode("<html>"), SPEC_MIME_BY_EXT)).toMatchObject({ ok: false, message: expect.stringContaining("aren't a PDF") });
    expect(checkUpload("spec.docx", enc.encode("plain"), SPEC_MIME_BY_EXT)).toMatchObject({ ok: false });
    expect(checkUpload("evil.exe", enc.encode("MZ"), ARTIFACT_EXTENSIONS)).toMatchObject({ ok: false, message: expect.stringContaining(".exe files aren't accepted") });
    expect(checkUpload("spec.docm", enc.encode("PK\x03\x04"), SPEC_MIME_BY_EXT)).toMatchObject({ ok: false });
    expect(checkUpload("big.txt", new Uint8Array(10 * 1024 * 1024 + 1).fill(65), SPEC_MIME_BY_EXT)).toMatchObject({ ok: false, message: "Files can be at most 10 MB." });
    expect(checkUpload("empty.md", new Uint8Array(0), SPEC_MIME_BY_EXT)).toMatchObject({ ok: false });
    expect(contentProblem(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), "image/png")).toBeNull();
  });
  it("only accepts real UTF-8 text without NUL bytes", () => {
    expect(decodeText(enc.encode("\ufeffhello"))).toBe("hello");
    expect(decodeText(new Uint8Array([0xff, 0xfe, 0x41]))).toBeNull();
    expect(decodeText(new Uint8Array([0x41, 0, 0x42]))).toBeNull();
  });
  it("keeps document paths inside the project", () => {
    expect(cleanDocPath("docs/Timing (v2).pdf")).toBe("docs/Timing (v2).pdf");
    expect(cleanDocPath("../etc/passwd")).toBeNull();
    expect(cleanDocPath("docs/../x")).toBeNull();
    expect(cleanDocPath("a/")).toBeNull();
    expect(docNameFor("C:\\Users\\me\\Spec #1 – ALU.pdf")).toBe("Spec _1 _ ALU.pdf");
  });
});

describe("text extraction", () => {
  it("reads Markdown and TXT as plain text and caps the length", () => {
    expect(extractPlain(enc.encode("# Title\r\nline"))).toEqual({ text: "# Title\nline", extraction: "plain", note: "" });
    expect(extractPlain(new Uint8Array([0xc3]))).toMatchObject({ extraction: "none", text: "" });
    const long = extractPlain(enc.encode("a".repeat(MAX_SPEC_CHARS + 5)));
    expect(long.text.length).toBe(MAX_SPEC_CHARS);
    expect(long.note).toContain("Only the first");
  });
  it("takes DOCX text without expanding entities from a DTD", () => {
    expect(docxXmlToText(DOC_XML)).toBe("ALU & flags\nADD \tsets carry \u2014 &lol;\nSUB");
  });
  it("reads a DOCX with stored and deflated entries", async () => {
    const stored = makeZip([{ name: "[Content_Types].xml", text: "<Types/>" }, { name: "word/document.xml", text: DOC_XML }]);
    expect((await extractDocx(stored)).text).toContain("ALU & flags");
    const deflated = await deflatedZip("word/document.xml", DOC_XML);
    const r = await extractDocx(deflated);
    expect(r.extraction).toBe("docx");
    expect(r.text).toContain("sets carry");
  });
  it("refuses macro-enabled documents and non-Word archives", async () => {
    const macro = makeZip([{ name: "[Content_Types].xml", text: '<Types><Override ContentType="application/vnd.ms-word.document.macroEnabled.main+xml"/></Types>' }, { name: "word/document.xml", text: DOC_XML }]);
    expect(await extractDocx(macro)).toMatchObject({ extraction: "none", note: expect.stringContaining("Macro-enabled") });
    expect(await extractDocx(makeZip([{ name: "a.txt", text: "x" }]))).toMatchObject({ extraction: "none" });
    expect(await extractDocx(enc.encode("PK\x03\x04 not really"))).toMatchObject({ extraction: "none" });
  });
  it("stops an entry that unpacks past its limit (zip bomb)", async () => {
    const bomb = await deflatedZip("word/document.xml", "a".repeat(2_000_000), 10);
    const e = zipEntries(bomb)[0];
    await expect(readZipEntry(bomb, e, 1000)).rejects.toBeInstanceOf(ZipError);
  });
});

describe("PDF writer", () => {
  it("writes a valid PDF with a correct cross-reference table", () => {
    const lines = [{ text: "Coverage report", style: "title" as const }, ...Array.from({ length: 120 }, (_, i) => ({ text: `Line ${i} (with parens) and a \\ backslash – dash`, style: "body" as const }))];
    const pdf = makePdf("Test", lines);
    const s = Array.from(pdf, (b) => String.fromCharCode(b)).join("");
    expect(s.startsWith("%PDF-1.4")).toBe(true);
    expect(s.trimEnd().endsWith("%%EOF")).toBe(true);
    const xref = Number(s.match(/startxref\n(\d+)/)![1]);
    expect(s.slice(xref, xref + 4)).toBe("xref");
    const offsets = [...s.slice(xref).matchAll(/(\d{10}) 00000 n/g)].map((m) => Number(m[1]));
    offsets.forEach((o, i) => expect(s.slice(o).startsWith(`${i + 1} 0 obj`)).toBe(true));
    expect(Number(s.match(/\/Count (\d+)/)![1])).toBeGreaterThan(1);
    expect(s).not.toMatch(/\/JavaScript|\/JS|\/OpenAction|\/Launch/);
  });
  it("maps characters to the standard fonts and wraps long lines", () => {
    expect(toWinAnsi("a–b “c” ✓ → 中")).toBe("a\x96b \x93c\x94 v -> ?");
    expect(wrap("word ".repeat(60), "body", 300).length).toBeGreaterThan(3);
    expect(wrap("x".repeat(500), "mono", 100).every((l) => l.length <= 20)).toBe(true);
  });
});

const run = (o: Partial<ProjectRun>): ProjectRun =>
  ({
    id: o.id ?? "r1",
    design_id: "d",
    design_revision: 3,
    kind: "simulate",
    engine: "Chip Lab simulator",
    engine_version: "1",
    status: "completed",
    verdict: "PASS",
    top_module: "tb",
    exit_code: 0,
    duration_ms: 10,
    errors: 0,
    warnings: 0,
    summary: { verdict: { passed: 4, failed: 0 } },
    config: {},
    files_sha256: "a".repeat(64),
    log_path: null,
    log_bytes: null,
    testbench: "tb/alu_tb.sv",
    wave_path: null,
    wave_bytes: null,
    git_repo: null,
    git_branch: null,
    git_commit: null,
    git_dirty: null,
    created_at: "2026-12-20T10:00:00Z",
    kept: false,
    ...o,
  }) as ProjectRun;

const spec = (o: Partial<SpecRow> = {}): SpecRow => ({ id: "s1", user_id: "u", design_id: "d", title: "ALU", description: "", folder: "", status: "draft", current_version: 1, created_at: "2026-12-20T09:00:00Z", updated_at: "2026-12-20T09:00:00Z", ...o });
const sv = (o: Partial<SpecVersionMeta> = {}): SpecVersionMeta =>
  ({ id: "v1", spec_id: "s1", version_number: 1, note: "", body_format: "text", body_sha256: "b".repeat(64), source: "written", extraction: "written", extraction_note: "", file_name: null, file_path: null, file_mime: null, file_bytes: null, file_sha256: null, created_at: "2026-12-20T09:00:00Z", ...o }) as SpecVersionMeta;

describe("traceability", () => {
  const base = { specs: [spec()], specVersions: [sv()], files: ["rtl/alu.sv", "tb/alu_tb.sv"], assertions: {}, coverage: [], reports: [], versions: [{ version_number: 2, design_revision: 3 }] };
  it("never calls a specification verified because a simulation passed", () => {
    const [t] = buildTrace({ ...base, links: [{ id: 1, spec_id: "s1", kind: "testbench", target: "tb/alu_tb.sv", created_at: "" }], runs: [run({})] });
    expect(t.state).toBe("passing-unreviewed");
    expect(t.stateText).toContain("not proof the specification is fully verified");
    expect(t.revisions[0]).toMatchObject({ designRevision: 3, designVersion: 2 });
    expect(JSON.stringify(t)).not.toMatch(/"verified"/);
  });
  it("reports missing testbenches, unrun tests, failures and reviews", () => {
    expect(buildTrace({ ...base, links: [], runs: [] })[0].state).toBe("no-testbench");
    const link = [{ id: 1, spec_id: "s1", kind: "testbench" as const, target: "tb/alu_tb.sv", created_at: "" }];
    expect(buildTrace({ ...base, links: link, runs: [] })[0].state).toBe("no-runs");
    expect(buildTrace({ ...base, links: link, runs: [run({ verdict: "FAIL" }), run({ id: "old", created_at: "2026-12-19T00:00:00Z" })] })[0].state).toBe("failing");
    expect(buildTrace({ ...base, links: link, runs: [run({ verdict: "INCOMPLETE" })] })[0].state).toBe("incomplete");
    const reviewed = buildTrace({ ...base, links: link, runs: [run({})], reports: [{ id: "rep", design_id: "d", project_name: "p", title: "Sprint", created_at: "2026-12-20T11:00:00Z", review: [{ spec_id: "s1", judgement: "partly-covered", note: "" }] }] })[0];
    expect(reviewed.state).toBe("reviewed");
    expect(reviewed.stateText).toContain("Partly covered");
  });
  it("warns when the spec changed after the evidence or files went missing", () => {
    const [t] = buildTrace({
      ...base,
      specVersions: [sv({ version_number: 1, created_at: "2026-12-20T12:00:00Z" })],
      links: [{ id: 1, spec_id: "s1", kind: "testbench", target: "tb/alu_tb.sv", created_at: "" }, { id: 2, spec_id: "s1", kind: "design-file", target: "rtl/gone.sv", created_at: "" }],
      runs: [run({ git_dirty: true })],
    });
    expect(t.cautions.join(" ")).toMatch(/changed \(version 1\) after/);
    expect(t.cautions.join(" ")).toMatch(/rtl\/gone.sv is linked but no longer/);
    expect(t.cautions.join(" ")).toMatch(/not committed/);
  });
  it("maps a revision to the newest saved version", () => {
    expect(designVersionFor([{ version_number: 4, design_revision: 7 }, { version_number: 5, design_revision: 7 }], 7)).toBe(5);
    expect(designVersionFor([], 7)).toBeNull();
  });
});

describe("exports", () => {
  const design = { name: "ALU", revision: 3, version_number: 2 };
  it("guards CSV cells against formulas and escapes quotes", () => {
    expect(csvCell("=HYPERLINK(1)")).toBe("'=HYPERLINK(1)");
    expect(csvCell('a "b", c')).toBe('"a ""b"", c"');
    expect(csvCell(-5)).toBe("-5");
    expect(csvCell(null)).toBe("");
  });
  it("builds compilation, simulation and coverage reports from the stored runs only", () => {
    const runs = [run({}), run({ id: "c1", kind: "compile", status: "success", verdict: null, testbench: null })];
    const comp = compilationReport(design, runs, [{ version_number: 2, design_revision: 3 }]);
    expect(comp.rows).toHaveLength(1);
    expect(comp.rows[0][6]).toBe(2);
    const sim = simulationReport(design, runs, { r1: { sites: 2, passed: 1, failed: 0, not_executed: 1, other: 0 } }, []);
    expect(sim.rows[0].slice(1, 9)).toEqual(["tb/alu_tb.sv", "completed", "PASS", 4, 0, 1, 0, 1]);
    const cov = coverageReport(design, runs, [
      { run_id: "r1", category: "code", metric: "toggle", covered: 6, total: 8, source: "waveform" },
      { run_id: "r1", category: "assertion", metric: "assertion", covered: 1, total: 2, source: "counters" },
    ]);
    expect(cov.rows.map((r) => r[6])).toEqual(["75.0%", "50.0%"]);
    expect(cov.notes.join(" ")).toContain("never added together");
    expect(tableCsv(cov).split("\r\n")[0]).toContain("Category,Metric,Covered,Total");
    expect(JSON.parse(tableJson(cov)).rows[0].Metric).toBe("toggle");
  });
  it("renders a stored verification report with the reviewer's judgement and the statement", () => {
    const t = verificationReport({
      title: "Sprint 1",
      project_name: "ALU",
      created_at: "2026-12-20T10:00:00Z",
      review: [{ spec_id: "s1", judgement: "evidence-missing", note: "SUB untested" }],
      snapshot: {
        project: { revision: 3, version_number: 2 },
        specifications: [{ id: "s1", title: "ALU", version: 2, body_sha256: "c".repeat(64), links: [{ kind: "testbench", target: "tb/alu_tb.sv" }] }],
        runs: [{ id: "r1", kind: "simulate", status: "completed", verdict: "PASS", testbench: "tb/alu_tb.sv", design_revision: 3, design_version: 2, assertions: { sites: 1, passed: 1, failed: 0, not_executed: 0, other: 0 }, coverage: [], engine: "sim", engine_version: "1", created_at: "2026-12-20T09:00:00Z" }],
        statement: "This report lists recorded evidence.",
      },
    });
    expect(t.intro.join("\n")).toContain("Evidence missing — SUB untested");
    expect(t.rows[0][6]).toBe("1 passed, 0 failed, 0 not reached, 0 other");
    expect(t.notes[0]).toBe("This report lists recorded evidence.");
  });
});

it("DOCX mime is the Word one", () => expect(DOCX_MIME).toContain("wordprocessingml"));
