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
import { place } from "@/features/chip-lab/platform/words";
import type { AssertionResult } from "./assertions";
import type { CoverageResult } from "./coverage";
import type { Database, Json, Tables } from "@/lib/supabase/database.types";

type Client = SupabaseClient<Database>;
export type RunRow = Tables<"chip_lab_runs">;
export const RUN_LIST_COLUMNS = "id, design_id, design_revision, kind, engine, engine_version, status, verdict, top_module, exit_code, duration_ms, errors, warnings, summary, config, files_sha256, log_path, log_bytes, testbench, wave_path, wave_bytes, git_repo, git_branch, git_commit, git_dirty, created_at" as const;
/** Columns of migration 23. Read separately, so the history still opens while the account's database doesn't have them. */
export const SIM_COLUMNS = "rerun_of, inputs_path, inputs_bytes" as const;
export type RunListRow = Pick<RunRow, "id" | "design_id" | "design_revision" | "kind" | "engine" | "engine_version" | "status" | "verdict" | "top_module" | "exit_code" | "duration_ms" | "errors" | "warnings" | "summary" | "config" | "files_sha256" | "log_path" | "log_bytes" | "testbench" | "wave_path" | "wave_bytes" | "git_repo" | "git_branch" | "git_commit" | "git_dirty" | "created_at"> & Partial<Pick<RunRow, "rerun_of" | "inputs_path" | "inputs_bytes">>;

export const LOG_BUCKET = "chip-lab-logs";
/** Same as the bucket's size limit (2 MB); a longer log is cut, and says so. */
export const MAX_LOG_BYTES = 2 * 1024 * 1024;
export const WAVE_BUCKET = "chip-lab-waves";
/** Same as the waveform bucket's size limit (8 MB of gzip), and as much as a run can make on a Mac. A bigger waveform isn't stored, and the run says so. */
export const MAX_WAVE_GZ_BYTES = (place.offline ? 32 : 8) * 1024 * 1024;

export const INPUTS_BUCKET = "chip-lab-sim-inputs";
/** Same as the bucket's size limit (1 MB of gzip). */
export const MAX_INPUTS_BYTES = 1024 * 1024;

export interface NewRun {
  /** "synthesize" only where the store keeps synthesis results (project-store.ts). */
  kind: "compile" | "simulate" | "synthesize";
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
  /** Migration 23's columns of a simulation (sim-studio/sim-record.ts). An older database ignores them. */
  columns?: Record<string, unknown>;
}

export interface RunFiles {
  /** The waveform, gzipped. */
  wave?: Uint8Array | null;
  /** The exact files and settings the run used (sim-studio/snapshot.ts), gzipped. */
  inputs?: Uint8Array | null;
  /** What synthesis wrote (platform/run-keeper.ts), gzipped. Only where the store keeps synthesis results. */
  netlist?: Uint8Array | null;
  /** The whole project as it was when the run started, to tie the run to that saved revision. */
  project?: Record<string, string>;
}

export function cutLog(text: string): string {
  const bytes = new TextEncoder().encode(text);
  if (bytes.length <= MAX_LOG_BYTES) return text;
  const note = "\n[Semitree: log cut at 2 MB]\n";
  return new TextDecoder().decode(bytes.slice(0, MAX_LOG_BYTES - note.length * 2)) + note;
}

export type RecordOutcome = { ok: true; id: string; logSaved: boolean; waveSaved: boolean | null; inputsSaved: boolean | null; storageFull: boolean } | { ok: false; message: string };

/**
 * Uploads the log (and the gzipped waveform and inputs, if given and small enough), then records the run with their
 * paths; deletes the files of runs the per-design limits dropped. waveSaved and inputsSaved are null when there was
 * nothing to save.
 */
export async function recordRun(db: Client, userId: string, designId: string, run: NewRun, log: string, runId?: string, files: RunFiles = {}, sources: { tree_sha256?: string; device_id?: string } = {}): Promise<RecordOutcome> {
  const { wave: waveGz, inputs } = files;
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
  let inputsPath: string | null = null;
  if (inputs && inputs.length <= MAX_INPUTS_BYTES) {
    const ip = `${userId}/${designId}/${id}.src.json.gz`;
    const u = await db.storage
      .from(INPUTS_BUCKET)
      .upload(ip, new Blob([inputs as BlobPart], { type: "application/gzip" }), { contentType: "application/gzip", upsert: false })
      .catch((e: unknown) => ({ error: e as Error }));
    if (!u.error) inputsPath = ip;
  }
  const { columns, ...row } = run;
  // itemsCut is display-only; the stored items are already capped.
  const coverage = (run.coverage ?? []).map((c) => ({ category: c.category, metric: c.metric, covered: c.covered, total: c.total, source: c.source, items: c.items }));
  const { data, error } = await db.rpc("chip_lab_record_run", {
    p_design_id: designId,
    p_run: { ...columns, ...row, ...sources, coverage, id, ...(logSaved ? { log_path: path, log_bytes: new TextEncoder().encode(text).length } : {}), ...(wavePath ? { wave_path: wavePath } : {}), ...(inputsPath ? { inputs_path: inputsPath, inputs_bytes: inputs!.length } : {}) } as unknown as Json,
  });
  if (error) {
    if (logSaved) await db.storage.from(LOG_BUCKET).remove([path]).catch(() => {});
    if (wavePath) await db.storage.from(WAVE_BUCKET).remove([wavePath]).catch(() => {});
    if (inputsPath) await db.storage.from(INPUTS_BUCKET).remove([inputsPath]).catch(() => {});
    return { ok: false, message: error.message };
  }
  const strings = (v: unknown) => (Array.isArray(v) ? v.filter((p): p is string => typeof p === "string") : []);
  const res = data as { removed_logs?: unknown; removed_waves?: unknown; removed_inputs?: unknown } | null;
  const logs = strings(res?.removed_logs);
  const waves = strings(res?.removed_waves);
  if (logs.length) await db.storage.from(LOG_BUCKET).remove(logs).catch(() => {});
  if (waves.length) await db.storage.from(WAVE_BUCKET).remove(waves).catch(() => {});
  const old = strings(res?.removed_inputs);
  if (old.length) await db.storage.from(INPUTS_BUCKET).remove(old).catch(() => {});
  // An older database takes the record but doesn't know about the inputs: without a path they would never be found or deleted.
  const known = Array.isArray(res?.removed_inputs);
  if (inputsPath && !known) await db.storage.from(INPUTS_BUCKET).remove([inputsPath]).catch(() => {});
  return { ok: true, id, logSaved, waveSaved: waveGz ? !!wavePath : null, inputsSaved: inputs ? !!inputsPath && known : null, storageFull: !logSaved && (await storageFull(db)) };
}

/** Whether an upload was refused because the account is at its storage limit. False when it can't be told (before migration 24). */
export async function storageFull(db: Client): Promise<boolean> {
  const { data } = await db.rpc("chip_lab_storage_ok");
  return data === false;
}

const CLEANED = "semitree.chip-lab.cleaned";
/**
 * Removes the account's stored files that no run or document names any more: what is left when a tab is closed in the
 * middle of an upload. The database lists them (only the caller's own, only after a day). Once per tab, and silent: it is
 * housekeeping, and there is nothing for the student to do if it fails.
 */
export async function removeUnusedFiles(db: Client): Promise<number> {
  try {
    if (sessionStorage.getItem(CLEANED)) return 0;
    sessionStorage.setItem(CLEANED, "1");
  } catch {
    return 0;
  }
  const { data, error } = await db.rpc("chip_lab_unused_files");
  if (error || !Array.isArray(data)) return 0;
  const byBucket = new Map<string, string[]>();
  for (const f of data) byBucket.set(f.bucket, [...(byBucket.get(f.bucket) ?? []), f.path]);
  for (const [bucket, paths] of byBucket) await db.storage.from(bucket).remove(paths).catch(() => {});
  return data.length;
}

export async function listRuns(db: Client, designId: string, limit = 50) {
  const full = await db.from("chip_lab_runs").select(`${RUN_LIST_COLUMNS}, ${SIM_COLUMNS}`).eq("design_id", designId).order("created_at", { ascending: false }).limit(limit);
  // 42703: no such column. The database hasn't had migration 23 yet.
  if (full.error?.code !== "42703") return full;
  return db.from("chip_lab_runs").select(RUN_LIST_COLUMNS).eq("design_id", designId).order("created_at", { ascending: false }).limit(limit);
}

export type RunAssertionRow = Tables<"chip_lab_run_assertions">;

/** The assertion results stored with a run. */
export async function listRunAssertions(db: Client, runId: string) {
  return db.from("chip_lab_run_assertions").select("file, line, label, kind, status, pass_count, fail_count, message").eq("run_id", runId).order("id").limit(500);
}

/** The text of a run's log, or null if it has none or it can't be read. */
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
export const readRunWave = (db: Client, wavePath: string) => readBytes(db, WAVE_BUCKET, wavePath);
/** A run's stored inputs, gzipped, or null. Read them with unpackSnapshot(), which checks they are that run's. */
export const readRunInputs = (db: Client, inputsPath: string) => readBytes(db, INPUTS_BUCKET, inputsPath);

async function readBytes(db: Client, bucket: string, path: string): Promise<Uint8Array | null> {
  const { data, error } = await db.storage.from(bucket).createSignedUrls([path], 60);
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

export async function deleteRun(db: Client, run: Pick<RunListRow, "id" | "log_path" | "wave_path" | "inputs_path">) {
  if (run.log_path) await db.storage.from(LOG_BUCKET).remove([run.log_path]).catch(() => {});
  if (run.wave_path) await db.storage.from(WAVE_BUCKET).remove([run.wave_path]).catch(() => {});
  if (run.inputs_path) await db.storage.from(INPUTS_BUCKET).remove([run.inputs_path]).catch(() => {});
  return db.from("chip_lab_runs").delete().eq("id", run.id);
}

/** Deletes every stored file of a design's runs from Storage (before the design itself is deleted; the rows go with it). */
export async function deleteDesignLogs(db: Client, designId: string) {
  const withInputs = await db.from("chip_lab_runs").select("log_path, wave_path, inputs_path").eq("design_id", designId);
  const { data } = withInputs.error?.code === "42703" ? await db.from("chip_lab_runs").select("log_path, wave_path").eq("design_id", designId) : withInputs;
  const rows = (data ?? []) as { log_path: string | null; wave_path: string | null; inputs_path?: string | null }[];
  const remove = async (bucket: string, found: (string | null | undefined)[]) => {
    const paths = found.filter((p): p is string => !!p);
    for (let i = 0; i < paths.length; i += 100) await db.storage.from(bucket).remove(paths.slice(i, i + 100)).catch(() => {});
  };
  await remove(LOG_BUCKET, rows.map((r) => r.log_path));
  await remove(WAVE_BUCKET, rows.map((r) => r.wave_path));
  await remove(INPUTS_BUCKET, rows.map((r) => r.inputs_path));
}
