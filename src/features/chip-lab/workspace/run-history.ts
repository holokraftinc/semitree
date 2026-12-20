/**
 * Compile and simulation history ↔ Supabase (migration 18).
 *
 * Each finished run is one chip_lab_runs row (status, counts, a short summary, the settings it used) and one
 * plain-text log in the private chip-lab-logs bucket at <user id>/<design id>/<run id>.log. The row is written
 * through chip_lab_record_run, which checks ownership and the log path; Row Level Security keeps every row and log
 * visible to its owner only. Recording is best effort: a run is never shown as failed because history couldn't be
 * saved (the workspace says so instead).
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { AssertionResult } from "./assertions";
import type { CoverageResult } from "./coverage";
import type { Database, Json, Tables } from "@/lib/supabase/database.types";

type Client = SupabaseClient<Database>;
export type RunRow = Tables<"chip_lab_runs">;
export const RUN_LIST_COLUMNS = "id, design_id, design_revision, kind, engine, engine_version, status, verdict, top_module, exit_code, duration_ms, errors, warnings, summary, config, files_sha256, log_path, log_bytes, testbench, wave_path, wave_bytes, git_repo, git_branch, git_commit, git_dirty, created_at" as const;
export type RunListRow = Pick<RunRow, "id" | "design_id" | "design_revision" | "kind" | "engine" | "engine_version" | "status" | "verdict" | "top_module" | "exit_code" | "duration_ms" | "errors" | "warnings" | "summary" | "config" | "files_sha256" | "log_path" | "log_bytes" | "testbench" | "wave_path" | "wave_bytes" | "git_repo" | "git_branch" | "git_commit" | "git_dirty" | "created_at">;

export const LOG_BUCKET = "chip-lab-logs";
/** Same as the bucket's size limit (2 MB); a longer log is cut, and says so. */
export const MAX_LOG_BYTES = 2 * 1024 * 1024;
export const WAVE_BUCKET = "chip-lab-waves";
/** Same as the waveform bucket's size limit (8 MB of gzip); a bigger waveform isn't stored, and the run says so. */
export const MAX_WAVE_GZ_BYTES = 8 * 1024 * 1024;

export interface NewRun {
  kind: "compile" | "simulate";
  engine: string;
  engine_version: string;
  status: string;
  verdict?: "PASS" | "FAIL" | "INCOMPLETE" | null;
  top_module?: string | null;
  exit_code?: number | null;
  duration_ms: number;
  errors: number;
  warnings: number;
  summary: Record<string, unknown>;
  config: Record<string, unknown>;
  files_sha256?: string | null;
  design_revision: number;
  /** The testbench file a simulation ran (Phase 2). */
  testbench?: string | null;
  /** One result per assertion site (Phase 2), at most 500. */
  assertions?: AssertionResult[];
  /** Coverage the run measured (Phase 3), one entry per metric. */
  coverage?: CoverageResult[];
  /** Size of the run's VCD before compression. */
  wave_bytes?: number | null;
  /** The source revision (Phase 4): repository, branch and commit the design was in step with, and whether the run's
   * code had changes not yet committed. Absent when the design isn't linked to a repository. */
  git_repo?: string | null;
  git_branch?: string | null;
  git_commit?: string | null;
  git_dirty?: boolean | null;
}

export function cutLog(text: string): string {
  const bytes = new TextEncoder().encode(text);
  if (bytes.length <= MAX_LOG_BYTES) return text;
  const note = "\n[Semitree: log cut at 2 MB]\n";
  return new TextDecoder().decode(bytes.slice(0, MAX_LOG_BYTES - note.length * 2)) + note;
}

export type RecordOutcome = { ok: true; id: string; logSaved: boolean; waveSaved: boolean | null } | { ok: false; message: string };

/**
 * Uploads the log (and the gzipped waveform, if given and small enough), then records the run with their paths;
 * deletes logs and waveforms the per-design limits dropped. waveSaved is null when there was no waveform.
 */
export async function recordRun(db: Client, userId: string, designId: string, run: NewRun, log: string, runId?: string, waveGz?: Uint8Array | null): Promise<RecordOutcome> {
  const id = runId ?? crypto.randomUUID();
  const path = `${userId}/${designId}/${id}.log`;
  const text = cutLog(log);
  const up = await db.storage
    .from(LOG_BUCKET)
    .upload(path, new Blob([text], { type: "text/plain" }), { contentType: "text/plain", upsert: false })
    .catch((e: unknown) => ({ error: e as Error }));
  const logSaved = !up.error;
  let wavePath: string | null = null;
  if (waveGz && waveGz.length <= MAX_WAVE_GZ_BYTES) {
    const wp = `${userId}/${designId}/${id}.vcd.gz`;
    const w = await db.storage
      .from(WAVE_BUCKET)
      .upload(wp, new Blob([waveGz as BlobPart], { type: "application/gzip" }), { contentType: "application/gzip", upsert: false })
      .catch((e: unknown) => ({ error: e as Error }));
    if (!w.error) wavePath = wp;
  }
  // itemsCut is display-only; the stored items are already capped.
  const coverage = (run.coverage ?? []).map((c) => ({ category: c.category, metric: c.metric, covered: c.covered, total: c.total, source: c.source, items: c.items }));
  const { data, error } = await db.rpc("chip_lab_record_run", {
    p_design_id: designId,
    p_run: { ...run, coverage, id, ...(logSaved ? { log_path: path, log_bytes: new TextEncoder().encode(text).length } : {}), ...(wavePath ? { wave_path: wavePath } : {}) } as unknown as Json,
  });
  if (error) {
    if (logSaved) await db.storage.from(LOG_BUCKET).remove([path]).catch(() => {});
    if (wavePath) await db.storage.from(WAVE_BUCKET).remove([wavePath]).catch(() => {});
    return { ok: false, message: error.message };
  }
  const strings = (v: unknown) => (Array.isArray(v) ? v.filter((p): p is string => typeof p === "string") : []);
  const res = data as { removed_logs?: unknown; removed_waves?: unknown } | null;
  const logs = strings(res?.removed_logs);
  const waves = strings(res?.removed_waves);
  if (logs.length) await db.storage.from(LOG_BUCKET).remove(logs).catch(() => {});
  if (waves.length) await db.storage.from(WAVE_BUCKET).remove(waves).catch(() => {});
  return { ok: true, id, logSaved, waveSaved: waveGz ? !!wavePath : null };
}

export async function listRuns(db: Client, designId: string, limit = 50) {
  return db.from("chip_lab_runs").select(RUN_LIST_COLUMNS).eq("design_id", designId).order("created_at", { ascending: false }).limit(limit);
}

/** The text of a run's log, or null if it has none or it can't be read. */
export type RunAssertionRow = Tables<"chip_lab_run_assertions">;

/** The assertion results stored with a run. */
export async function listRunAssertions(db: Client, runId: string) {
  return db.from("chip_lab_run_assertions").select("file, line, label, kind, status, pass_count, fail_count, message").eq("run_id", runId).order("id").limit(500);
}

export async function readRunLog(db: Client, logPath: string): Promise<string | null> {
  // The batch form: Storage checks the caller may read the object before it signs a short-lived link.
  const { data, error } = await db.storage.from(LOG_BUCKET).createSignedUrls([logPath], 60);
  const url = data?.[0]?.signedUrl;
  if (error || !url) return null;
  const res = await fetch(url).catch(() => null);
  if (!res || !res.ok) return null;
  return res.text();
}

/** A stored waveform's gzipped bytes, or null. */
export async function readRunWave(db: Client, wavePath: string): Promise<Uint8Array | null> {
  const { data, error } = await db.storage.from(WAVE_BUCKET).createSignedUrls([wavePath], 60);
  const url = data?.[0]?.signedUrl;
  if (error || !url) return null;
  const res = await fetch(url).catch(() => null);
  if (!res || !res.ok) return null;
  return new Uint8Array(await res.arrayBuffer());
}

export type RunCoverageRow = Pick<Tables<"chip_lab_run_coverage">, "run_id" | "category" | "metric" | "covered" | "total" | "source" | "created_at"> & { items?: unknown };

/** Coverage numbers of a design's runs (no per-item detail), newest first. */
export async function listDesignCoverage(db: Client, designId: string, limit = 400) {
  return db.from("chip_lab_run_coverage").select("run_id, category, metric, covered, total, source, created_at").eq("design_id", designId).order("created_at", { ascending: false }).limit(limit);
}

/** One run's coverage with its per-item detail. */
export async function listRunCoverage(db: Client, runId: string) {
  return db.from("chip_lab_run_coverage").select("run_id, category, metric, covered, total, source, created_at, items").eq("run_id", runId).order("id");
}

export async function deleteRun(db: Client, run: Pick<RunListRow, "id" | "log_path" | "wave_path">) {
  if (run.log_path) await db.storage.from(LOG_BUCKET).remove([run.log_path]).catch(() => {});
  if (run.wave_path) await db.storage.from(WAVE_BUCKET).remove([run.wave_path]).catch(() => {});
  return db.from("chip_lab_runs").delete().eq("id", run.id);
}

/** Deletes every run log of a design from Storage (before the design itself is deleted; the rows go with it). */
export async function deleteDesignLogs(db: Client, designId: string) {
  const { data } = await db.from("chip_lab_runs").select("log_path, wave_path").eq("design_id", designId);
  const paths = (data ?? []).map((r) => r.log_path).filter((p): p is string => !!p);
  for (let i = 0; i < paths.length; i += 100) await db.storage.from(LOG_BUCKET).remove(paths.slice(i, i + 100)).catch(() => {});
  const waves = (data ?? []).map((r) => r.wave_path).filter((p): p is string => !!p);
  for (let i = 0; i < waves.length; i += 100) await db.storage.from(WAVE_BUCKET).remove(waves.slice(i, i + 100)).catch(() => {});
}
