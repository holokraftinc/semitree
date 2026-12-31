/**
 * Chip Lab designs, version history and share links ↔ Supabase (migrations 14 and 15).
 *
 * Nothing here decides who may do what: every call runs as the signed-in user (or as a visitor for
 * getSharedDesign), and the database's Row Level Security and checked functions enforce ownership. user_id is never
 * sent from the browser. A call on someone else's design gets the same answer as a call on a design that doesn't
 * exist.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Json, Tables } from "@/lib/supabase/database.types";
import { newClientId, starterFiles, type Hdl } from "@/lib/chip-lab/designs";
import { isShareToken } from "../sharing/share-token";
import { parseSimulationSummary, type SimulationSummary } from "./DesignStorage";
import { deleteDesignLogs } from "../workspace/run-history";

type Client = SupabaseClient<Database>;
export type DesignRow = Tables<"chip_lab_designs">;
export type VersionRow = Tables<"chip_lab_design_versions">;
export type ShareRow = Omit<Tables<"chip_lab_shares">, "token_hash" | "content">;

export const LIST_COLUMNS = "id, client_id, name, description, kind, language, origin, top_module, template_id, revision, version_number, updated_at, created_at" as const;
export type DesignListRow = Pick<DesignRow, "id" | "client_id" | "name" | "description" | "kind" | "language" | "origin" | "top_module" | "template_id" | "revision" | "version_number" | "updated_at" | "created_at">;

export type SaveMode = "save" | "autosave" | "overwrite";

export type SaveResult =
  | { status: "saved"; revision: number; updated_at: string; version_number: number; version_created: boolean }
  | { status: "conflict"; revision: number; updated_at: string; version_number: number }
  | { status: "not_found" }
  | { status: "error"; message: string };

function asSaveResult(data: unknown, error: { message: string } | null): SaveResult {
  if (error) return { status: "error", message: error.message };
  const d = data as Partial<SaveResult> | null;
  if (d && (d.status === "saved" || d.status === "conflict" || d.status === "not_found")) return d as SaveResult;
  return { status: "error", message: "Unexpected answer from the server." };
}

// ---------------------------------------------------------------------------------------------- designs

/** The user's projects, without those in the trash. Working copies of assignments aren't saved designs: they open from their assignment. */
export async function listDesigns(db: Client) {
  return db.from("chip_lab_designs").select(LIST_COLUMNS).neq("origin", "assignment").is("deleted_at", null).order("updated_at", { ascending: false }).limit(200);
}

/** Projects in the trash (Phase 5): restorable, or deleted forever from there. */
export async function listTrash(db: Client) {
  return db.from("chip_lab_designs").select(`${LIST_COLUMNS}, deleted_at`).neq("origin", "assignment").not("deleted_at", "is", null).order("deleted_at", { ascending: false }).limit(200);
}

export async function getDesign(db: Client, id: string) {
  return db.from("chip_lab_designs").select("*").eq("id", id).maybeSingle();
}

export interface NewDesign {
  name: string;
  language: Hdl;
  description?: string;
  /** Files { path: text }. Omit for the empty starter module. */
  files?: Record<string, string>;
  top?: string;
  templateId?: string | null;
  simulationSummary?: SimulationSummary | null;
}

/** Creates a design (New, or Save As). The database starts its history at version 1. */
export async function createDesign(db: Client, d: NewDesign) {
  const starter = d.files ? null : starterFiles(d.name, d.language);
  return db
    .from("chip_lab_designs")
    .insert({
      client_id: newClientId(),
      name: d.name.trim(),
      description: (d.description ?? "").slice(0, 2000),
      kind: "hdl",
      language: d.language,
      files: (d.files ?? starter!.files) as Json,
      top_module: d.top ?? starter?.top ?? null,
      template_id: d.templateId ?? null,
      simulation_summary: (d.simulationSummary ?? null) as Json,
      client_updated_at: new Date().toISOString(),
    })
    .select("id")
    .single();
}

/**
 * Saves the editor's files (and optionally name, description, simulation summary) if the design is still at
 * `expectedRevision`. See chip_lab_save_design in migration 15 for the modes.
 */
export async function saveDesign(
  db: Client,
  id: string,
  expectedRevision: number,
  mode: SaveMode,
  patch: { name?: string; description?: string; files?: Record<string, string>; top?: string; simulationSummary?: SimulationSummary | null; label?: string },
): Promise<SaveResult> {
  const args: Database["public"]["Functions"]["chip_lab_save_design"]["Args"] = { p_design_id: id, p_expected_revision: expectedRevision, p_mode: mode };
  if (patch.name !== undefined) args.p_name = patch.name.trim();
  if (patch.description !== undefined) args.p_description = patch.description;
  if (patch.files !== undefined) args.p_files = patch.files as Json;
  if (patch.top !== undefined) args.p_top_module = patch.top;
  if (patch.simulationSummary) args.p_simulation_summary = patch.simulationSummary as unknown as Json;
  if (patch.simulationSummary === null) args.p_clear_simulation = true;
  if (patch.label) args.p_label = patch.label.slice(0, 120);
  const { data, error } = await db.rpc("chip_lab_save_design", args);
  return asSaveResult(data, error);
}

export async function renameDesign(db: Client, id: string, name: string, description?: string) {
  const { data, error } = await db.rpc("chip_lab_rename_design", { p_design_id: id, p_name: name.trim(), ...(description !== undefined ? { p_description: description.slice(0, 2000) } : {}) });
  if (error) return { status: "error" as const, message: error.message };
  return data as { status: "saved"; revision: number; updated_at: string; name: string } | { status: "not_found" };
}

/** Copies a design as it is saved now. Returns the new id, or null if the design isn't the caller's. */
export async function duplicateDesign(db: Client, id: string, name?: string) {
  return db.rpc("chip_lab_duplicate_design", { p_design_id: id, ...(name ? { p_name: name.trim() } : {}) });
}

/**
 * Deletes a design at once with its runs' logs. Since Phase 5 the app moves projects to the trash instead
 * (chip_lab_trash_design) and deletes forever only from there (chip_lab_purge_design, which keeps verification
 * reports); this direct delete is kept for scripts and tests but no longer used by the pages.
 */
export async function deleteDesign(db: Client, id: string) {
  // Run logs live in Storage, which doesn't cascade: remove them first (best effort; the rows go with the design).
  await deleteDesignLogs(db, id).catch(() => {});
  return db.from("chip_lab_designs").delete().eq("id", id);
}

// ---------------------------------------------------------------------------------------------- versions

export const VERSION_LIST_COLUMNS = "id, design_id, version_number, reason, label, name, top_module, design_revision, created_at" as const;
export type VersionListRow = Pick<VersionRow, "id" | "design_id" | "version_number" | "reason" | "label" | "name" | "top_module" | "design_revision" | "created_at">;

export async function listVersions(db: Client, designId: string) {
  return db.from("chip_lab_design_versions").select(VERSION_LIST_COLUMNS).eq("design_id", designId).order("version_number", { ascending: false }).limit(100);
}

export async function getVersion(db: Client, versionId: string) {
  return db.from("chip_lab_design_versions").select("*").eq("id", versionId).maybeSingle();
}

export async function restoreVersion(db: Client, versionId: string, expectedRevision: number): Promise<SaveResult> {
  const { data, error } = await db.rpc("chip_lab_restore_version", { p_version_id: versionId, p_expected_revision: expectedRevision });
  return asSaveResult(data, error);
}

/** Words for a history entry's reason. */
export const VERSION_REASON_TEXT: Record<string, string> = {
  created: "Created",
  save: "Saved",
  autosave: "Autosaved",
  restore: "Restored",
  "before-restore": "Kept before a restore",
  "before-overwrite": "Kept before a conflict choice",
  duplicate: "Duplicated",
  "shared-copy": "Copied from a shared link",
};

// ---------------------------------------------------------------------------------------------- shares

export const SHARE_LIST_COLUMNS =
  "id, design_id, user_id, token_hint, include_testbench, include_description, include_simulation, author_label, source_version_number, expires_at, revoked_at, created_at" as const;

export interface ShareOptions {
  includeTestbench: boolean;
  includeDescription: boolean;
  includeSimulation: boolean;
  /** A name to show on the link, typed by the owner. Never taken from the profile or email. */
  authorLabel?: string;
  expiresInDays: number | null;
}

export async function createShare(db: Client, designId: string, o: ShareOptions) {
  const { data, error } = await db.rpc("create_chip_lab_share", {
    p_design_id: designId,
    p_include_testbench: o.includeTestbench,
    p_include_description: o.includeDescription,
    p_include_simulation: o.includeSimulation,
    ...(o.authorLabel?.trim() ? { p_author_label: o.authorLabel.trim().slice(0, 60) } : {}),
    ...(o.expiresInDays ? { p_expires_in_days: o.expiresInDays } : {}),
  });
  if (error) return { error: error.message, share: null };
  const s = data as { id: string; token: string; expires_at: string | null; created_at: string } | null;
  if (!s || !isShareToken(s.token)) return { error: "Unexpected answer from the server.", share: null };
  return { error: null, share: s };
}

export async function listShares(db: Client, designId: string) {
  return db.from("chip_lab_shares").select(SHARE_LIST_COLUMNS).eq("design_id", designId).order("created_at", { ascending: false }).limit(50);
}

export async function revokeShare(db: Client, shareId: string) {
  return db.rpc("revoke_chip_lab_share", { p_share_id: shareId });
}

export async function deleteShare(db: Client, shareId: string) {
  return db.from("chip_lab_shares").delete().eq("id", shareId);
}

/** What a share link shows: only what the owner picked. No user id, email or profile. */
export interface SharedDesign {
  name: string;
  language: string;
  top_module: string | null;
  template_id: string | null;
  design_version: number;
  files: Record<string, string>;
  testbench_files?: Record<string, string>;
  description?: string;
  simulation_summary?: SimulationSummary | null;
  author_label: string | null;
  shared_at: string;
  expires_at: string | null;
  includes: { testbench: boolean; description: boolean; simulation: boolean };
}

const stringMap = (v: unknown): Record<string, string> => {
  const out: Record<string, string> = {};
  if (v && typeof v === "object") for (const [k, x] of Object.entries(v as Record<string, unknown>)) if (typeof x === "string") out[k] = x;
  return out;
};

export function parseSharedDesign(v: unknown): SharedDesign | null {
  if (!v || typeof v !== "object") return null;
  const d = v as Record<string, unknown>;
  if (d.format !== "semitree.chip-lab-share" || typeof d.name !== "string") return null;
  const inc = (d.includes ?? {}) as Record<string, unknown>;
  return {
    name: d.name,
    language: typeof d.language === "string" ? d.language : "verilog",
    top_module: typeof d.top_module === "string" ? d.top_module : null,
    template_id: typeof d.template_id === "string" ? d.template_id : null,
    design_version: typeof d.design_version === "number" ? d.design_version : 1,
    files: stringMap(d.files),
    testbench_files: d.testbench_files ? stringMap(d.testbench_files) : undefined,
    description: typeof d.description === "string" ? d.description : undefined,
    simulation_summary: d.simulation_summary ? parseSimulationSummary(d.simulation_summary) : undefined,
    author_label: typeof d.author_label === "string" ? d.author_label : null,
    shared_at: typeof d.shared_at === "string" ? d.shared_at : "",
    expires_at: typeof d.expires_at === "string" ? d.expires_at : null,
    includes: { testbench: inc.testbench === true, description: inc.description === true, simulation: inc.simulation === true },
  };
}

/** Reads a share by its token. Works without signing in. null = the link doesn't work (any reason). */
export async function getSharedDesign(db: Client, token: string): Promise<{ design: SharedDesign | null; error: string | null }> {
  if (!isShareToken(token)) return { design: null, error: null };
  const { data, error } = await db.rpc("get_chip_lab_share", { p_token: token });
  if (error) return { design: null, error: error.message };
  return { design: parseSharedDesign(data), error: null };
}

/** A signed-in viewer keeps their own copy. The owner's design is never touched. Returns the new design id. */
export async function copySharedDesign(db: Client, token: string, name?: string) {
  return db.rpc("chip_lab_copy_shared_design", { p_token: token, ...(name ? { p_name: name.trim() } : {}) });
}
