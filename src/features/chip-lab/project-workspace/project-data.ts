/**
 * The project workspace's data: one Chip Lab design and everything recorded about it (migration 22 and earlier).
 *
 * Every call runs as the signed-in user; Row Level Security and the database functions decide what is allowed. Stored
 * files are read with the user's session (storage download), never through a public or signed URL.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Json, Tables } from "@/lib/supabase/database.types";
import { RUN_LIST_COLUMNS, type RunListRow, INPUTS_BUCKET, LOG_BUCKET, storageFull, WAVE_BUCKET } from "../workspace/run-history";
import { VERSION_LIST_COLUMNS, type VersionListRow, type DesignRow } from "../projects/DesignRepository";

type Client = SupabaseClient<Database>;

export const DOC_BUCKET = "chip-lab-documents";
/** Files too large for the editor, kept by the Mac app (sync/contract.ts). */
export const SOURCE_BUCKET = "chip-lab-sources";

export type SpecRow = Tables<"chip_lab_specs">;
export type SpecVersionRow = Tables<"chip_lab_spec_versions">;
export const SPEC_VERSION_META = "id, spec_id, version_number, note, body_format, body_sha256, source, extraction, extraction_note, file_name, file_path, file_mime, file_bytes, file_sha256, created_at" as const;
export type SpecVersionMeta = Omit<SpecVersionRow, "body" | "user_id" | "design_id">;
export type SpecLinkRow = Pick<Tables<"chip_lab_spec_links">, "id" | "spec_id" | "kind" | "target" | "created_at">;
export type ArtifactRow = Tables<"chip_lab_artifacts">;
export type ReportRow = Tables<"chip_lab_verification_reports">;
export type ReportListRow = Pick<ReportRow, "id" | "design_id" | "project_name" | "title" | "review" | "created_at">;
export type ProjectRun = RunListRow & { kept: boolean };
export type CoverageSummaryRow = Pick<Tables<"chip_lab_run_coverage">, "run_id" | "category" | "metric" | "covered" | "total" | "source">;
export interface AssertionCounts {
  sites: number;
  passed: number;
  failed: number;
  not_executed: number;
  other: number;
}
export type RepoLink = Pick<Tables<"chip_lab_repo_links">, "repo_full_name" | "branch" | "default_branch" | "base_commit" | "status" | "synced_at" | "private">;
export interface ActivityRow {
  happened_at: string;
  kind: string;
  title: string;
  detail: string | null;
  ref: string;
}

export interface ProjectData {
  design: DesignRow;
  versions: VersionListRow[];
  runs: ProjectRun[];
  assertions: Record<string, AssertionCounts>;
  coverage: CoverageSummaryRow[];
  specs: SpecRow[];
  specVersions: SpecVersionMeta[];
  links: SpecLinkRow[];
  artifacts: ArtifactRow[];
  reports: ReportListRow[];
  repo: RepoLink | null;
  activity: ActivityRow[];
}

export const RUN_COLUMNS = `${RUN_LIST_COLUMNS}, kept` as const;

export type LoadResult = { ok: true; data: ProjectData } | { ok: false; reason: "not_found" | "error"; message?: string };

/** Loads everything the workspace shows. Any failure is reported, never papered over with empty lists. */
export async function loadProject(db: Client, id: string): Promise<LoadResult> {
  const d = await db.from("chip_lab_designs").select("*").eq("id", id).maybeSingle();
  if (d.error) return { ok: false, reason: "error", message: d.error.message };
  if (!d.data) return { ok: false, reason: "not_found" };
  const [versions, runs, counts, coverage, specs, specVersions, links, artifacts, reports, repo, activity] = await Promise.all([
    db.from("chip_lab_design_versions").select(VERSION_LIST_COLUMNS).eq("design_id", id).order("version_number", { ascending: false }).limit(60),
    db.from("chip_lab_runs").select(RUN_COLUMNS).eq("design_id", id).order("created_at", { ascending: false }).limit(150),
    db.rpc("chip_lab_run_assertion_counts", { p_design: id }),
    db.from("chip_lab_run_coverage").select("run_id, category, metric, covered, total, source").eq("design_id", id).order("created_at", { ascending: false }).limit(1000),
    db.from("chip_lab_specs").select("*").eq("design_id", id).order("folder").order("title"),
    db.from("chip_lab_spec_versions").select(SPEC_VERSION_META).eq("design_id", id).order("version_number", { ascending: false }).limit(1000),
    db.from("chip_lab_spec_links").select("id, spec_id, kind, target, created_at").eq("design_id", id).order("target").limit(1000),
    db.from("chip_lab_artifacts").select("*").eq("design_id", id).order("path"),
    db.from("chip_lab_verification_reports").select("id, design_id, project_name, title, review, created_at").eq("design_id", id).order("created_at", { ascending: false }).limit(200),
    db.from("chip_lab_repo_links").select("repo_full_name, branch, default_branch, base_commit, status, synced_at, private").eq("design_id", id).maybeSingle(),
    db.rpc("chip_lab_project_activity", { p_design: id, p_limit: 40 }),
  ]);
  const failed = [versions, runs, counts, coverage, specs, specVersions, links, artifacts, reports, repo, activity].find((r) => r.error);
  if (failed?.error) return { ok: false, reason: "error", message: failed.error.message };
  const assertions: Record<string, AssertionCounts> = {};
  for (const c of (counts.data ?? []) as ({ run_id: string } & AssertionCounts)[]) assertions[c.run_id] = { sites: c.sites, passed: c.passed, failed: c.failed, not_executed: c.not_executed, other: c.other };
  return {
    ok: true,
    data: {
      design: d.data,
      versions: (versions.data ?? []) as VersionListRow[],
      runs: (runs.data ?? []) as unknown as ProjectRun[],
      assertions,
      coverage: (coverage.data ?? []) as CoverageSummaryRow[],
      specs: specs.data ?? [],
      specVersions: (specVersions.data ?? []) as SpecVersionMeta[],
      links: (links.data ?? []) as SpecLinkRow[],
      artifacts: artifacts.data ?? [],
      reports: (reports.data ?? []) as ReportListRow[],
      repo: (repo.data ?? null) as RepoLink | null,
      activity: (activity.data ?? []) as ActivityRow[],
    },
  };
}

/** The design files map as { path: text } (non-text values are dropped). */
export function filesOf(design: Pick<DesignRow, "files">): Record<string, string> {
  const out: Record<string, string> = {};
  const f = design.files as Record<string, unknown> | null;
  if (f && typeof f === "object") for (const [k, v] of Object.entries(f)) if (typeof v === "string") out[k] = v;
  return out;
}

const rpcError = (e: { message: string } | null) => (e ? e.message : null);

// ---------------------------------------------------------------------------------------------- uploads

/** Uploads bytes to the user's private folder for this project. Returns the object path. */
export async function uploadDocument(db: Client, userId: string, designId: string, bytes: Uint8Array, mime: string): Promise<{ path: string } | { error: string }> {
  const path = `${userId}/${designId}/${crypto.randomUUID()}`;
  const { error } = await db.storage.from(DOC_BUCKET).upload(path, new Blob([bytes as BlobPart], { type: mime }), { contentType: mime, upsert: false });
  if (error && (await storageFull(db))) return { error: "Your Chip Lab storage is full. Delete old runs or documents to make room." };
  if (error) return { error: error.message.includes("mime") ? "That file type isn't accepted." : error.message.includes("size") || error.message.includes("large") ? "Files can be at most 10 MB." : "The file couldn't be uploaded. Please try again." };
  return { path };
}

export async function removeDocuments(db: Client, paths: string[]) {
  for (let i = 0; i < paths.length; i += 100) await db.storage.from(DOC_BUCKET).remove(paths.slice(i, i + 100)).catch(() => {});
}

export async function downloadDocument(db: Client, path: string): Promise<Blob | null> {
  const { data, error } = await db.storage.from(DOC_BUCKET).download(path);
  return error ? null : data;
}

// ---------------------------------------------------------------------------------------------- specifications

export interface NewSpecVersion {
  body: string;
  body_format: "markdown" | "text";
  note?: string;
  source: "written" | "upload";
  extraction?: string;
  extraction_note?: string;
  file_name?: string;
  file_path?: string;
  file_mime?: string;
  file_bytes?: number;
  file_sha256?: string;
}

export async function createSpec(db: Client, designId: string, title: string, description: string, folder: string, v: NewSpecVersion) {
  const { data, error } = await db.rpc("chip_lab_create_spec", { p_design: designId, p_title: title, p_description: description, p_folder: folder, p_version: v as unknown as Json });
  return { data: data as { spec_id: string; version_number: number } | null, error: rpcError(error) };
}

export async function addSpecVersion(db: Client, specId: string, expected: number, v: NewSpecVersion) {
  const { data, error } = await db.rpc("chip_lab_add_spec_version", { p_spec: specId, p_expected: expected, p_version: v as unknown as Json });
  return { data: data as { status: "saved"; version_number: number } | { status: "conflict"; current_version: number } | null, error: rpcError(error) };
}

export async function updateSpec(db: Client, specId: string, p: { title?: string; description?: string; folder?: string; status?: string }) {
  const { error } = await db.rpc("chip_lab_update_spec", { p_spec: specId, p_title: p.title, p_description: p.description, p_folder: p.folder, p_status: p.status });
  return rpcError(error);
}

export async function linkSpec(db: Client, specId: string, kind: "design-file" | "testbench", target: string, linked: boolean) {
  const { error } = await db.rpc("chip_lab_link_spec", { p_spec: specId, p_kind: kind, p_target: target, p_linked: linked });
  return rpcError(error);
}

export async function deleteSpec(db: Client, specId: string) {
  const { data, error } = await db.rpc("chip_lab_delete_spec", { p_spec: specId });
  if (error) return rpcError(error);
  await removeDocuments(db, ((data as { documents?: string[] } | null)?.documents ?? []).filter(Boolean));
  return null;
}

export async function readSpecVersion(db: Client, versionId: string) {
  return db.from("chip_lab_spec_versions").select("*").eq("id", versionId).maybeSingle();
}

// ---------------------------------------------------------------------------------------------- artifacts

export async function registerArtifact(db: Client, designId: string, a: { path: string; kind: string; storage_path: string; mime: string; sha256?: string; note?: string; source_run_id?: string | null }) {
  const { data, error } = await db.rpc("chip_lab_register_artifact", { p_design: designId, p: a as unknown as Json });
  return { id: data as string | null, error: rpcError(error) };
}

export async function renameArtifact(db: Client, id: string, path: string) {
  const { error } = await db.rpc("chip_lab_rename_artifact", { p_artifact: id, p_path: path });
  return rpcError(error);
}

export async function deleteArtifact(db: Client, a: Pick<ArtifactRow, "id" | "storage_path">) {
  const { error } = await db.from("chip_lab_artifacts").delete().eq("id", a.id);
  if (error) return error.message;
  await removeDocuments(db, [a.storage_path]);
  return null;
}

// ---------------------------------------------------------------------------------------------- runs and reports

export async function keepRun(db: Client, runId: string, keep: boolean) {
  const { error } = await db.rpc("chip_lab_keep_run", { p_run: runId, p_keep: keep });
  return rpcError(error);
}

export type Judgement = "not-reviewed" | "evidence-missing" | "partly-covered" | "reviewer-accepts";
export const JUDGEMENT_LABEL: Record<Judgement, string> = {
  "not-reviewed": "Not reviewed yet",
  "evidence-missing": "Evidence missing",
  "partly-covered": "Partly covered by the evidence",
  "reviewer-accepts": "Reviewer accepts the evidence",
};

export async function createReport(db: Client, designId: string, title: string, runIds: string[], specIds: string[], review: { spec_id: string; judgement: Judgement; note: string }[]) {
  const { data, error } = await db.rpc("chip_lab_create_report", { p_design: designId, p_title: title, p_run_ids: runIds, p_spec_ids: specIds, p_review: review as unknown as Json });
  return { id: data as string | null, error: rpcError(error) };
}

export async function readReport(db: Client, id: string) {
  return db.from("chip_lab_verification_reports").select("*").eq("id", id).maybeSingle();
}

export async function deleteReport(db: Client, id: string) {
  const { error } = await db.from("chip_lab_verification_reports").delete().eq("id", id);
  return error ? error.message : null;
}

export async function listDetachedReports(db: Client) {
  return db.from("chip_lab_verification_reports").select("id, design_id, project_name, title, review, created_at").is("design_id", null).order("created_at", { ascending: false }).limit(200);
}

// ---------------------------------------------------------------------------------------------- trash

export async function trashProject(db: Client, id: string, trash: boolean) {
  const { error } = await db.rpc("chip_lab_trash_design", { p_design: id, p_trash: trash });
  return rpcError(error);
}

/** Deletes a trashed project for good, then removes its stored files. */
export async function purgeProject(db: Client, id: string, confirmName: string, keepReports: boolean): Promise<{ error: string } | { reportsKept: number }> {
  const { data, error } = await db.rpc("chip_lab_purge_design", { p_design: id, p_confirm: confirmName, p_keep_reports: keepReports });
  if (error) return { error: rpcError(error) ?? "The project couldn't be deleted." };
  const r = (data ?? {}) as { logs?: string[]; waves?: string[]; inputs?: string[]; documents?: string[]; sources?: string[]; reports_kept?: number };
  const rm = async (bucket: string, paths: string[] = []) => {
    for (let i = 0; i < paths.length; i += 100) await db.storage.from(bucket).remove(paths.slice(i, i + 100)).catch(() => {});
  };
  await rm(LOG_BUCKET, r.logs);
  await rm(WAVE_BUCKET, r.waves);
  await rm(INPUTS_BUCKET, r.inputs);
  await rm(DOC_BUCKET, r.documents);
  await rm(SOURCE_BUCKET, r.sources);
  return { reportsKept: r.reports_kept ?? 0 };
}
