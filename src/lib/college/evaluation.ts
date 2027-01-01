/**
 * Automatic evaluation (migration 32, docs/AUTOMATIC_EVALUATION.md): what the pages ask the database. Compiling, simulating, comparing and
 * marking happen elsewhere: a separate worker runs the code, the database works out the marks.
 */
import type { Json } from "@/lib/supabase/database.types";
import { ask, type Db } from "./api";
import type { TestCase } from "./assignments";
import type { Tone } from "./text";

export interface GradingSettings {
  enabled: boolean;
  method: "marks" | "weighted";
  compile_marks: number;
  record: "suggest" | "record";
  show_compile: boolean;
  show_results: "released" | "at_once";
}
export const NO_SETTINGS: GradingSettings = { enabled: false, method: "marks", compile_marks: 0, record: "suggest", show_compile: true, show_results: "released" };

export type TestStatus = "passed" | "partial" | "failed" | "timeout" | "runtime_error" | "limit" | "link_error";
export interface TestResult {
  n: number;
  name: string;
  status: TestStatus;
  marks: number;
  max: number;
  good: number;
  bad: number;
  mode: "compare" | "self_check";
  show: boolean;
  expected: string | null;
  output: string;
  detail: string;
  ms: number;
}
export interface Evaluation {
  id: string;
  job_id: string;
  submission_version_id: string | null;
  version_number: number | null;
  config_version: number;
  testbench_version: number;
  scoring_version: number;
  outcome: "graded" | "compile_error" | "setup_error" | "platform_failure";
  compiled: boolean | null;
  compiler: string | null;
  worker: string | null;
  sandbox: string | null;
  results: TestResult[];
  marks: number | null;
  auto_marks: number;
  max_marks: number;
  compiler_output: string | null;
  failure: string | null;
  attempts: number;
  duration_ms: number | null;
  started_at: string | null;
  completed_at: string;
  reason?: string;
  log?: Array<{ at: string; event: string; detail: string | null }> | null;
}
export interface Grading {
  settings: GradingSettings | null;
  problems: string[];
  can_check: boolean;
  has_solution: boolean;
  config: { version: number; testbench_version: number; scoring_version: number; auto_marks: number; max_marks: number; passed_at: string | null; tests: number; created_at: string } | null;
  check: { status: string; at: string; same_tests: boolean; error: string | null; evaluation: Evaluation | null } | null;
  queue: { queued: number; running: number };
  worker: { known: boolean; last_seen: string | null; online: boolean };
}
export interface OpenJob {
  id: string;
  status: "queued" | "running";
  version_id: string;
  version_number: number;
  attempts: number;
  error: string | null;
  created_at: string;
}
export type EvaluationList = Record<string, { state: "none" | "queued" | "running" | "completed" | "failed"; outcome: Evaluation["outcome"] | null; marks: number | null; auto_marks: number | null }>;
export interface MyEvaluation {
  version_id: string;
  version_number: number;
  assignment_id: string;
  state: "queued" | "running" | "done" | "delayed";
  at: string | null;
  compiled: boolean | null;
  message: string | null;
  score: number | null;
  out_of: number | null;
  tests: Array<Pick<TestResult, "name" | "status" | "marks" | "max">> | null;
}

export const readGrading = (db: Db, id: string) => ask<Grading>(db.rpc("academic_grading", { p_assignment: id }));
export const saveGrading = (db: Db, id: string, v: Partial<GradingSettings>) => ask<Grading>(db.rpc("academic_save_grading", { p_assignment: id, p_settings: v as Json }));
export const checkSolution = (db: Db, id: string) => ask<Grading>(db.rpc("academic_check_solution", { p_assignment: id }));
/** One version, or the latest one of every student the caller marks. How many were added to the queue. */
export const evaluate = (db: Db, id: string, version?: string) => ask<number>(db.rpc("academic_evaluate", { p_assignment: id, p_version: version }));
export const listEvaluations = (db: Db, submission: string) => ask<{ evaluations: Evaluation[]; open: OpenJob[] }>(db.rpc("academic_evaluations", { p_submission: submission }));
export const evaluationList = (db: Db, id: string) => ask<EvaluationList>(db.rpc("academic_evaluation_list", { p_assignment: id }));
export const myEvaluations = (db: Db, id: string) => ask<MyEvaluation[]>(db.rpc("academic_my_evaluations", { p_assignment: id }));

const STATUS: Record<TestStatus, [string, Tone]> = {
  passed: ["Passed", "success"],
  partial: ["Partly right", "warning"],
  failed: ["Wrong output", "danger"],
  timeout: ["Took too long", "danger"],
  runtime_error: ["Broke off", "danger"],
  limit: ["Over a limit", "danger"],
  link_error: ["Doesn't fit the test", "danger"],
};
export const testStatus = (s: string): { label: string; tone: Tone } => ({ label: STATUS[s as TestStatus]?.[0] ?? s, tone: STATUS[s as TestStatus]?.[1] ?? "neutral" });

/** What an evaluation came to, for teachers. A failure of ours never reads as the student's. */
export function outcomeLabel(e: { outcome: string | null; marks?: number | null; auto_marks?: number | null }): { label: string; tone: Tone } {
  if (e.outcome === "compile_error") return { label: "Doesn't compile", tone: "danger" };
  if (e.outcome === "setup_error") return { label: "The tests don't work", tone: "warning" };
  if (e.outcome === "platform_failure") return { label: "Not evaluated", tone: "warning" };
  return { label: `${Number(e.marks)} of ${Number(e.auto_marks)}`, tone: Number(e.marks) >= Number(e.auto_marks) ? "success" : Number(e.marks) > 0 ? "warning" : "danger" };
}

const isHdl = (p: string) => /\.(v|sv)$/i.test(p);
export const testbenchPaths = (files: string[]) => files.map((f) => f.trim()).filter(isHdl);
/** The same rules as the database's, for one private test case. */
export function caseProblem(t: TestCase, files: string[]): string | null {
  if (!t.testbench) return null;
  const who = `Test "${t.name.trim()}":`;
  if (!files.includes(t.testbench)) return `${who} choose one of the private testbenches.`;
  if (t.seconds !== undefined && !(t.seconds >= 1 && t.seconds <= 30)) return `${who} the time limit is 1 to 30 seconds.`;
  if (t.args && !/^\+[A-Za-z_][A-Za-z0-9_]{0,63}(=[A-Za-z0-9_.,:+\-/]{0,100})?$/.test(t.args)) return `${who} the argument looks like +CASE=3.`;
  return null;
}
/** The test cases with what the solution printed as the expected output, where they differ. Long outputs are stored cut, so they can't be taken over. */
export function withPrinted(cases: TestCase[], results: TestResult[]): { cases: TestCase[]; changed: number } {
  let changed = 0;
  const out = cases.map((c) => {
    const r = results.find((x) => c.testbench && x.name === c.name && x.mode === "compare" && (x.status === "failed" || x.status === "partial") && x.output.trim() && x.output.length < 20000);
    if (!r) return c;
    changed++;
    return { ...c, expected: r.output };
  });
  return { cases: out, changed };
}
/** Waiting time between two looks at the queue: soon at first, then less often, and not for ever. null: stop. */
export const nextLook = (n: number): number | null => (n < 6 ? 3000 : n < 20 ? 8000 : n < 60 ? 20000 : null);
