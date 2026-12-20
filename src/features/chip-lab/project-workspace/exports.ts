/**
 * Project exports: compilation, simulation, coverage and verification reports, the traceability table and the project
 * metadata, as CSV, JSON, plain text or PDF. Every number comes from the stored runs and reports; nothing is
 * estimated, and coverage categories are always listed separately (never added into one percentage).
 */
import type { DesignRow, VersionListRow } from "../projects/DesignRepository";
import { makePdf, type PdfLine } from "./pdf-writer";
import type { ArtifactRow, AssertionCounts, CoverageSummaryRow, ProjectRun, RepoLink, ReportRow, SpecLinkRow, SpecRow, SpecVersionMeta, Judgement } from "./project-data";
import { JUDGEMENT_LABEL } from "./project-data";
import { designVersionFor, STATE_LABEL, type TraceRow } from "./traceability";

export type Cell = string | number | boolean | null;
export interface ReportTable {
  title: string;
  /** Lines above the table: project, when, scope. */
  intro: string[];
  columns: string[];
  rows: Cell[][];
  /** Lines below the table: limits and cautions. */
  notes: string[];
}

export type ExportFormat = "csv" | "json" | "txt" | "pdf";

const when = (iso: string | null | undefined) => (iso ? new Date(iso).toISOString().replace("T", " ").slice(0, 19) + " UTC" : "");
const short = (sha: string | null | undefined) => (sha ? sha.slice(0, 12) : "");
const pct = (c: number, t: number) => (t > 0 ? `${((100 * c) / t).toFixed(1)}%` : "n/a");

// ---------------------------------------------------------------------------------------------- serialisers

/** One CSV cell (RFC 4180). Text starting with = + - @ is prefixed with ' so spreadsheets don't run it as a formula. */
export function csvCell(v: Cell): string {
  if (v === null || v === undefined) return "";
  let s = String(v);
  if (typeof v === "string" && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function tableCsv(t: ReportTable): string {
  return [t.columns, ...t.rows].map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";
}

export function tableJson(t: ReportTable, extra?: Record<string, unknown>): string {
  const rows = t.rows.map((r) => Object.fromEntries(t.columns.map((c, i) => [c, r[i] ?? null])));
  return `${JSON.stringify({ format: "semitree.chip-lab.report", title: t.title, generated_at: new Date().toISOString(), intro: t.intro, rows, notes: t.notes, ...extra }, null, 2)}\n`;
}

export function tableLines(t: ReportTable): PdfLine[] {
  const out: PdfLine[] = [{ text: t.title, style: "title" }, ...t.intro.map((text) => ({ text, style: "body" as const }))];
  if (t.rows.length === 0) out.push({ text: "Nothing recorded.", style: "body" });
  t.rows.forEach((r, i) => {
    out.push({ text: `${i + 1}.`, style: "heading" });
    t.columns.forEach((c, j) => {
      if (r[j] !== null && r[j] !== "" && r[j] !== undefined) out.push({ text: `${c}: ${r[j]}`, style: "mono" });
    });
  });
  if (t.notes.length) out.push({ text: "Notes", style: "heading" }, ...t.notes.map((text) => ({ text, style: "small" as const })));
  return out;
}

export function tableText(t: ReportTable): string {
  return tableLines(t)
    .map((l) => (l.style === "title" ? `${l.text}\n${"=".repeat(Math.min(80, l.text.length))}` : l.style === "heading" ? `\n${l.text}` : l.style === "mono" ? `  ${l.text}` : l.text))
    .join("\n")
    .concat("\n");
}

export function tableBytes(t: ReportTable, format: ExportFormat): { bytes: Uint8Array; mime: string; ext: string } {
  const enc = new TextEncoder();
  if (format === "csv") return { bytes: enc.encode(tableCsv(t)), mime: "text/csv", ext: "csv" };
  if (format === "json") return { bytes: enc.encode(tableJson(t)), mime: "application/json", ext: "json" };
  if (format === "txt") return { bytes: enc.encode(tableText(t)), mime: "text/plain", ext: "txt" };
  return { bytes: makePdf(t.title, tableLines(t)), mime: "application/pdf", ext: "pdf" };
}

// ---------------------------------------------------------------------------------------------- report builders

function intro(design: Pick<DesignRow, "name" | "revision" | "version_number">, scope: string): string[] {
  return [`Project: ${design.name}`, `Current revision ${design.revision} (saved version ${design.version_number})`, `Generated ${when(new Date().toISOString())}`, scope];
}

export function compilationReport(design: Pick<DesignRow, "name" | "revision" | "version_number">, runs: ProjectRun[], versions: Pick<VersionListRow, "version_number" | "design_revision">[]): ReportTable {
  const rows = runs
    .filter((r) => r.kind === "compile")
    .map((r) => [when(r.created_at), r.status, r.errors, r.warnings, r.top_module, r.design_revision, designVersionFor(versions, r.design_revision), short(r.git_commit), r.git_dirty === null ? null : r.git_dirty ? "yes" : "no", short(r.files_sha256), r.engine_version, r.duration_ms, r.id] as Cell[]);
  return {
    title: "Compilation report",
    intro: intro(design, `${rows.length} recorded compilation${rows.length === 1 ? "" : "s"} (the newest 100 runs are kept, plus runs kept as evidence).`),
    columns: ["When", "Result", "Errors", "Warnings", "Top module", "Design revision", "Saved version", "Git commit", "Uncommitted changes", "Files SHA-256", "Compiler version", "Duration (ms)", "Run id"],
    rows,
    notes: ["Saved version is blank when the run's revision was never saved as a version.", "Files SHA-256 identifies the exact source text that was compiled."],
  };
}

function checks(r: ProjectRun): { passed: number | null; failed: number | null } {
  const v = (r.summary as { verdict?: { passed?: unknown; failed?: unknown } } | null)?.verdict;
  return { passed: typeof v?.passed === "number" ? v.passed : null, failed: typeof v?.failed === "number" ? v.failed : null };
}

export function simulationReport(design: Pick<DesignRow, "name" | "revision" | "version_number">, runs: ProjectRun[], assertions: Record<string, AssertionCounts>, versions: Pick<VersionListRow, "version_number" | "design_revision">[]): ReportTable {
  const rows = runs
    .filter((r) => r.kind === "simulate")
    .map((r) => {
      const c = checks(r);
      const a = assertions[r.id];
      return [when(r.created_at), r.testbench, r.status, r.verdict, c.passed, c.failed, a?.passed ?? null, a?.failed ?? null, a?.not_executed ?? null, a ? a.other : null, r.wave_path ? "yes" : "no", r.kept ? "yes" : "no", r.design_revision, designVersionFor(versions, r.design_revision), short(r.git_commit), short(r.files_sha256), r.id] as Cell[];
    });
  return {
    title: "Simulation report",
    intro: intro(design, `${rows.length} recorded simulation${rows.length === 1 ? "" : "s"}.`),
    columns: ["When", "Testbench", "Result", "Verdict", "Checks passed", "Checks failed", "Assertions passed", "Assertions failed", "Assertions not reached", "Assertions other", "Waveform kept", "Kept as evidence", "Design revision", "Saved version", "Git commit", "Files SHA-256", "Run id"],
    rows,
    notes: [
      "Verdict INCOMPLETE means the testbench reported no pass/fail checks.",
      "Assertion columns are blank when the run recorded no assertion results.",
      "A passing simulation shows only that the checks that ran passed for the stimulus applied; it is not full verification.",
    ],
  };
}

export function coverageReport(design: Pick<DesignRow, "name" | "revision" | "version_number">, runs: ProjectRun[], coverage: CoverageSummaryRow[]): ReportTable {
  const byId = new Map(runs.map((r) => [r.id, r]));
  const rows = coverage
    .filter((c) => byId.has(c.run_id))
    .map((c) => {
      const r = byId.get(c.run_id)!;
      return [when(r.created_at), r.testbench, c.category, c.metric, c.covered, c.total, pct(c.covered, c.total), c.source, short(r.git_commit), r.design_revision, r.id] as Cell[];
    });
  return {
    title: "Coverage report",
    intro: intro(design, `${rows.length} coverage measurement${rows.length === 1 ? "" : "s"}, one row per run and metric.`),
    columns: ["When", "Testbench", "Category", "Metric", "Covered", "Total", "Percent", "How it was measured", "Git commit", "Design revision", "Run id"],
    rows,
    notes: [
      "Each metric is listed on its own; categories (code, functional, assertion) are never added together.",
      "Metrics that were not measured (for example line, branch or covergroup coverage, which need the server engine) are absent, not zero.",
    ],
  };
}

export function traceReport(design: Pick<DesignRow, "name" | "revision" | "version_number">, trace: TraceRow[]): ReportTable {
  const rows = trace.map((t) => [
    t.spec.title,
    t.version?.version_number ?? null,
    t.spec.status,
    t.designFiles.map((f) => f.path + (f.exists ? "" : " (missing)")).join("; "),
    t.testbenches.map((x) => x.path + (x.exists ? "" : " (missing)")).join("; "),
    t.revisions.map((r) => `rev ${r.designRevision}${r.designVersion ? ` (v${r.designVersion})` : ""}${r.gitCommit ? ` @${r.gitCommit.slice(0, 7)}${r.gitDirty ? "+changes" : ""}` : ""}`).join("; "),
    t.testbenches.map((x) => (x.latest ? `${x.path}: ${x.latest.verdict ?? x.latest.status}` : `${x.path}: not run`)).join("; "),
    t.assertions.sites ? `${t.assertions.passed} passed, ${t.assertions.failed} failed, ${t.assertions.not_executed} not reached` : "",
    t.coverage.map((c) => `${c.metric} ${c.covered}/${c.total}`).join("; "),
    t.reports[0] ? `${t.reports[0].title}: ${JUDGEMENT_LABEL[t.reports[0].judgement]}` : "",
    STATE_LABEL[t.state],
    [t.stateText, ...t.cautions].join(" "),
  ]);
  return {
    title: "Traceability report",
    intro: intro(design, "Specification → design files → source revision → testbench → simulation → assertions → coverage → verification report."),
    columns: ["Specification", "Spec version", "Spec status", "Design files", "Testbenches", "Source revision", "Latest simulations", "Assertions", "Coverage", "Latest review", "Evidence", "Details"],
    rows,
    notes: ["No row is marked verified automatically. \"Reviewed\" means a person recorded a judgement in a verification report."],
  };
}

/** A stored verification report (its frozen snapshot and review), as a table of runs plus the review lines. */
export function verificationReport(rep: Pick<ReportRow, "title" | "project_name" | "created_at" | "snapshot" | "review">): ReportTable {
  const snap = (rep.snapshot ?? {}) as Record<string, unknown>;
  const project = (snap.project ?? {}) as Record<string, unknown>;
  const repo = (snap.repository ?? null) as Record<string, unknown> | null;
  const specs = (Array.isArray(snap.specifications) ? snap.specifications : []) as Record<string, unknown>[];
  const runs = (Array.isArray(snap.runs) ? snap.runs : []) as Record<string, unknown>[];
  const review = (Array.isArray(rep.review) ? rep.review : []) as { spec_id?: string; judgement?: Judgement; note?: string }[];
  const introLines = [
    `Project: ${rep.project_name}`,
    `Made ${when(rep.created_at)} at revision ${project.revision ?? "?"} (saved version ${project.version_number ?? "?"})`,
    repo ? `Repository ${repo.repo} on ${repo.branch}${repo.synced_commit ? `, in step with ${String(repo.synced_commit).slice(0, 12)}` : ""}` : "No Git repository linked.",
    "",
    "Specifications and the reviewer's judgement:",
    ...(specs.length
      ? specs.map((s) => {
          const r = review.find((x) => x.spec_id === s.id);
          const links = (Array.isArray(s.links) ? s.links : []) as { kind: string; target: string }[];
          return `- ${s.title} (version ${s.version}, text SHA-256 ${String(s.body_sha256 ?? "").slice(0, 12)}): ${r?.judgement ? JUDGEMENT_LABEL[r.judgement] : "No judgement recorded"}${r?.note ? ` — ${r.note}` : ""}${links.length ? ` [linked: ${links.map((l) => l.target).join(", ")}]` : ""}`;
        })
      : ["- No specification was cited."]),
    "",
    "Evidence (runs):",
  ];
  const rows = runs.map((r) => {
    const a = (r.assertions ?? {}) as Record<string, number>;
    const cov = (Array.isArray(r.coverage) ? r.coverage : []) as { category: string; metric: string; covered: number; total: number }[];
    const ch = (r.checks ?? null) as { passed?: number; failed?: number } | null;
    return [
      when(r.created_at as string),
      r.kind as string,
      (r.testbench as string) ?? null,
      r.status as string,
      (r.verdict as string) ?? null,
      ch && typeof ch.passed === "number" ? `${ch.passed} passed, ${ch.failed ?? 0} failed` : null,
      a.sites ? `${a.passed} passed, ${a.failed} failed, ${a.not_executed} not reached, ${a.other} other` : null,
      cov.map((c) => `${c.category}/${c.metric} ${c.covered}/${c.total} (${pct(c.covered, c.total)})`).join("; ") || null,
      `rev ${r.design_revision}${r.design_version ? ` (v${r.design_version})` : ""}`,
      r.git_commit ? `${String(r.git_commit).slice(0, 12)}${r.git_dirty ? " + uncommitted changes" : ""}` : null,
      short(r.files_sha256 as string),
      `${r.engine} ${r.engine_version}`,
      r.id as string,
    ] as Cell[];
  });
  return {
    title: `Verification report: ${rep.title}`,
    intro: introLines,
    columns: ["When", "Kind", "Testbench", "Result", "Verdict", "Checks", "Assertions", "Coverage (per metric)", "Source revision", "Git commit", "Files SHA-256", "Engine", "Run id"],
    rows,
    notes: [String(snap.statement ?? "Passing runs are evidence for the checks that ran, not full verification.")],
  };
}

export function projectMetadata(o: {
  design: DesignRow;
  owner: string;
  versions: VersionListRow[];
  specs: SpecRow[];
  specVersions: SpecVersionMeta[];
  links: SpecLinkRow[];
  artifacts: ArtifactRow[];
  repo: RepoLink | null;
  files: Record<string, string>;
}): string {
  const { design: d } = o;
  return `${JSON.stringify(
    {
      format: "semitree.chip-lab.project-metadata",
      version: 1,
      generated_at: new Date().toISOString(),
      project: { id: d.id, name: d.name, description: d.description, language: d.language, top_module: d.top_module, owner: o.owner, created_at: d.created_at, updated_at: d.updated_at, revision: d.revision, version_number: d.version_number },
      repository: o.repo ? { repo: o.repo.repo_full_name, branch: o.repo.branch, default_branch: o.repo.default_branch, synced_commit: o.repo.base_commit, status: o.repo.status, synced_at: o.repo.synced_at } : null,
      files: Object.entries(o.files).map(([path, text]) => ({ path, characters: text.length })),
      versions: o.versions.map((v) => ({ version: v.version_number, design_revision: v.design_revision, reason: v.reason, label: v.label, created_at: v.created_at })),
      specifications: o.specs.map((s) => ({
        id: s.id,
        title: s.title,
        folder: s.folder,
        status: s.status,
        current_version: s.current_version,
        versions: o.specVersions.filter((v) => v.spec_id === s.id).map((v) => ({ version: v.version_number, source: v.source, file_name: v.file_name, text_sha256: v.body_sha256, file_sha256: v.file_sha256, created_at: v.created_at })),
        links: o.links.filter((l) => l.spec_id === s.id).map((l) => ({ kind: l.kind, target: l.target })),
      })),
      documents: o.artifacts.map((a) => ({ path: a.path, kind: a.kind, type: a.mime, bytes: a.bytes, sha256: a.sha256, created_at: a.created_at })),
    },
    null,
    2,
  )}\n`;
}

/** Saves bytes as a file on the device (a download; nothing is opened or shown in the page). */
export function saveBytes(bytes: Uint8Array | string, name: string, mime: string) {
  const blob = new Blob([typeof bytes === "string" ? bytes : (bytes as BlobPart)], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

/** A file-name-safe version of a project name. */
export const fileBase = (name: string) => name.replace(/[^A-Za-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "project";
