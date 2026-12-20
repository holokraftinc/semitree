/**
 * Traceability: Specification → Design files → Source revision → Testbench → Simulation → Assertions → Coverage →
 * Verification report, built from what is stored. Nothing here decides that a specification is "verified": the
 * strongest state is that a reviewer accepted the recorded evidence in a report, and even that is shown as the
 * reviewer's judgement, with the evidence's limits.
 */
import type { VersionListRow } from "../projects/DesignRepository";
import type { AssertionCounts, CoverageSummaryRow, ProjectRun, ReportListRow, SpecLinkRow, SpecRow, SpecVersionMeta, Judgement } from "./project-data";
import { JUDGEMENT_LABEL } from "./project-data";

export type EvidenceState = "no-testbench" | "no-runs" | "failing" | "incomplete" | "passing-unreviewed" | "reviewed";

export interface TraceTestbench {
  path: string;
  exists: boolean;
  runs: number;
  latest: ProjectRun | null;
}

export interface TraceRow {
  spec: SpecRow;
  version: SpecVersionMeta | null;
  designFiles: { path: string; exists: boolean }[];
  testbenches: TraceTestbench[];
  /** The source revision of each latest run: saved version (if the run's revision was saved as one) and Git commit. */
  revisions: { runId: string; testbench: string | null; designRevision: number; designVersion: number | null; gitCommit: string | null; gitDirty: boolean | null }[];
  assertions: AssertionCounts;
  /** Coverage of the latest runs, one entry per run and metric (never combined). */
  coverage: (CoverageSummaryRow & { testbench: string | null })[];
  reports: { id: string; title: string; created_at: string; judgement: Judgement; note: string }[];
  state: EvidenceState;
  stateText: string;
  /** Extra cautions (spec changed after the evidence, missing files, …). */
  cautions: string[];
}

const empty = (): AssertionCounts => ({ sites: 0, passed: 0, failed: 0, not_executed: 0, other: 0 });

function runPassed(r: ProjectRun): boolean {
  return r.kind === "simulate" && r.status === "completed" && r.verdict === "PASS";
}

export function designVersionFor(versions: Pick<VersionListRow, "version_number" | "design_revision">[], revision: number): number | null {
  let best: number | null = null;
  for (const v of versions) if (v.design_revision === revision && (best === null || v.version_number > best)) best = v.version_number;
  return best;
}

export interface TraceInput {
  specs: SpecRow[];
  specVersions: SpecVersionMeta[];
  links: SpecLinkRow[];
  files: string[];
  runs: ProjectRun[];
  assertions: Record<string, AssertionCounts>;
  coverage: CoverageSummaryRow[];
  reports: ReportListRow[];
  versions: Pick<VersionListRow, "version_number" | "design_revision">[];
}

export function buildTrace(inp: TraceInput): TraceRow[] {
  const fileSet = new Set(inp.files);
  // Newest first.
  const sims = [...inp.runs].filter((r) => r.kind === "simulate").sort((a, b) => b.created_at.localeCompare(a.created_at));
  return inp.specs.map((spec) => {
    const version = inp.specVersions.find((v) => v.spec_id === spec.id && v.version_number === spec.current_version) ?? null;
    const links = inp.links.filter((l) => l.spec_id === spec.id);
    const designFiles = links.filter((l) => l.kind === "design-file").map((l) => ({ path: l.target, exists: fileSet.has(l.target) }));
    const testbenches: TraceTestbench[] = links
      .filter((l) => l.kind === "testbench")
      .map((l) => {
        const runs = sims.filter((r) => r.testbench === l.target);
        return { path: l.target, exists: fileSet.has(l.target), runs: runs.length, latest: runs[0] ?? null };
      });
    const latest = testbenches.map((t) => t.latest).filter((r): r is ProjectRun => !!r);
    const assertions = empty();
    for (const r of latest) {
      const c = inp.assertions[r.id];
      if (!c) continue;
      assertions.sites += c.sites;
      assertions.passed += c.passed;
      assertions.failed += c.failed;
      assertions.not_executed += c.not_executed;
      assertions.other += c.other;
    }
    const coverage = latest.flatMap((r) => inp.coverage.filter((c) => c.run_id === r.id).map((c) => ({ ...c, testbench: r.testbench })));
    const revisions = latest.map((r) => ({
      runId: r.id,
      testbench: r.testbench,
      designRevision: r.design_revision,
      designVersion: designVersionFor(inp.versions, r.design_revision),
      gitCommit: r.git_commit,
      gitDirty: r.git_dirty,
    }));
    const reports = inp.reports
      .flatMap((rep) => {
        const entry = (Array.isArray(rep.review) ? rep.review : []).find((e) => (e as { spec_id?: string }).spec_id === spec.id) as { judgement?: Judgement; note?: string } | undefined;
        return entry && entry.judgement ? [{ id: rep.id, title: rep.title, created_at: rep.created_at, judgement: entry.judgement, note: entry.note ?? "" }] : [];
      })
      .sort((a, b) => b.created_at.localeCompare(a.created_at));

    const cautions: string[] = [];
    for (const f of designFiles) if (!f.exists) cautions.push(`${f.path} is linked but no longer in the project.`);
    for (const t of testbenches) if (!t.exists) cautions.push(`${t.path} is linked but no longer in the project.`);
    if (version && latest.some((r) => r.created_at < version.created_at)) cautions.push(`The specification changed (version ${version.version_number}) after some of the latest runs.`);
    if (latest.some((r) => r.git_dirty)) cautions.push("Some of the latest runs used code with changes not committed to Git.");
    if (assertions.not_executed > 0) cautions.push(`${assertions.not_executed} assertion${assertions.not_executed === 1 ? " was" : "s were"} never reached in the latest runs.`);
    if (coverage.length === 0 && latest.length > 0) cautions.push("No coverage was measured for the latest runs.");

    let state: EvidenceState;
    let stateText: string;
    if (testbenches.length === 0) {
      state = "no-testbench";
      stateText = "No testbench is linked, so there is no verification evidence.";
    } else if (latest.length === 0) {
      state = "no-runs";
      stateText = "A testbench is linked but hasn't been simulated yet.";
    } else if (latest.some((r) => r.verdict === "FAIL" || assertions.failed > 0)) {
      state = "failing";
      stateText = "The latest run of a linked testbench failed.";
    } else if (testbenches.some((t) => !t.latest) || !latest.every(runPassed)) {
      state = "incomplete";
      stateText = testbenches.some((t) => !t.latest) ? "Not every linked testbench has been run." : "The latest runs finished without a pass (incomplete, stopped or not run to the end).";
    } else if (reports.length > 0) {
      state = "reviewed";
      const r = reports[0];
      stateText = `Reviewer's judgement in "${r.title}": ${JUDGEMENT_LABEL[r.judgement]}.`;
      if (version && r.created_at < version.created_at) cautions.push("The specification changed after that review.");
      if (latest.some((x) => x.created_at > r.created_at)) cautions.push("There are newer runs than that review.");
    } else {
      state = "passing-unreviewed";
      stateText = "The latest runs passed. That is evidence for the checks that ran, not proof the specification is fully verified; a review is still needed.";
    }
    return { spec, version, designFiles, testbenches, revisions, assertions, coverage, reports, state, stateText, cautions };
  });
}

export const STATE_LABEL: Record<EvidenceState, string> = {
  "no-testbench": "No evidence",
  "no-runs": "Not run",
  failing: "Failing",
  incomplete: "Incomplete",
  "passing-unreviewed": "Passing, not reviewed",
  reviewed: "Reviewed",
};
