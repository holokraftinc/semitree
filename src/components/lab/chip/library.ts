/**
 * The personal chip library: saved explorations in the user's account, with
 * thumbnails, and the list logic for the library page (search, filters,
 * sort). Rows hold a reference to a standard model plus the engine's
 * versioned export; the 3D model itself is never copied.
 *
 * Writes that change an existing exploration are conditional on its
 * revision (migration 9), so two tabs can't silently overwrite each other.
 */
import type { SemitreeSupabase } from "@/lib/supabase/client";
import type { Json, Tables, TablesUpdate } from "@/lib/supabase/database.types";
import { chipRow } from "./accountPersistence";
import { CHIP_MODELS, JOURNEY, chipModelName, journeyFor } from "./journey";
import type { ChipExploration } from "./persistence";

export const THUMBNAIL_BUCKET = "exploration-thumbnails";

export const LIBRARY_COLUMNS = "id, title, description, model_id, exploration_level, selected_component_id, thumbnail_url, created_at, updated_at, revision";

export type LibraryRow = Pick<
  Tables<"saved_explorations">,
  "id" | "title" | "description" | "model_id" | "exploration_level" | "selected_component_id" | "thumbnail_url" | "created_at" | "updated_at" | "revision"
>;

export interface LibraryItem extends LibraryRow {
  /** The explorer level (1 to 6) this view is on. */
  journeyLevel: number;
}

export const toItem = (r: LibraryRow): LibraryItem => ({ ...r, journeyLevel: journeyFor(r.model_id, r.exploration_level)?.level.n ?? 1 });

export const levelTitle = (n: number) => JOURNEY.find((j) => j.n === n)?.title ?? `Level ${n}`;

// ---------------------------------------------------------------- list logic

export type LibrarySort = "recent" | "oldest" | "title" | "level";

export const LIBRARY_SORTS: { id: LibrarySort; label: string }[] = [
  { id: "recent", label: "Last changed" },
  { id: "oldest", label: "Oldest first" },
  { id: "title", label: "Title (A to Z)" },
  { id: "level", label: "Level (package first)" },
];

export interface LibraryFilter {
  query?: string;
  modelId?: string | null;
  journeyLevel?: number | null;
}

export function filterLibrary<T extends LibraryItem>(items: T[], f: LibraryFilter): T[] {
  const words = (f.query ?? "").toLowerCase().split(/\s+/).filter(Boolean);
  return items.filter((i) => {
    if (f.modelId && i.model_id !== f.modelId) return false;
    if (f.journeyLevel && i.journeyLevel !== f.journeyLevel) return false;
    if (!words.length) return true;
    const hay = `${i.title} ${i.description ?? ""} ${chipModelName(i.model_id)} ${levelTitle(i.journeyLevel)}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

export function sortLibrary<T extends LibraryItem>(items: T[], sort: LibrarySort): T[] {
  const byRecent = (a: T, b: T) => b.updated_at.localeCompare(a.updated_at);
  const list = [...items];
  if (sort === "oldest") return list.sort((a, b) => a.updated_at.localeCompare(b.updated_at));
  if (sort === "title") return list.sort((a, b) => a.title.localeCompare(b.title, "en", { sensitivity: "base" }) || byRecent(a, b));
  if (sort === "level") return list.sort((a, b) => a.journeyLevel - b.journeyLevel || byRecent(a, b));
  return list.sort(byRecent);
}

/** Chips that appear in the list, for the filter menu, in journey order. */
export const chipsIn = (items: LibraryItem[]) => CHIP_MODELS.filter((m) => items.some((i) => i.model_id === m.id));

// ---------------------------------------------------------------- thumbnails

export function dataUrlToBlob(dataUrl: string): Blob | null {
  const m = /^data:(image\/(?:webp|png|jpeg));base64,(.+)$/.exec(dataUrl);
  if (!m) return null;
  const bin = atob(m[2]);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: m[1] });
}

const randomName = (ext: string) => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}.${ext}`;

/** Upload a captured picture into the user's folder. Returns its storage path, or null (a thumbnail is optional). */
export async function uploadThumbnail(db: SemitreeSupabase, userId: string, dataUrl: string | null): Promise<string | null> {
  const blob = dataUrl ? dataUrlToBlob(dataUrl) : null;
  if (!blob || blob.size > 500_000) return null;
  const path = `${userId}/${randomName(blob.type.split("/")[1] === "jpeg" ? "jpg" : blob.type.split("/")[1])}`;
  const { error } = await db.storage.from(THUMBNAIL_BUCKET).upload(path, blob, { contentType: blob.type, upsert: false });
  return error ? null : path;
}

export async function removeThumbnail(db: SemitreeSupabase, path: string | null | undefined) {
  if (path) await db.storage.from(THUMBNAIL_BUCKET).remove([path]);
}

/** Short-lived links for the thumbnails in the list (the bucket is private). */
export async function thumbnailUrls(db: SemitreeSupabase, paths: string[]): Promise<Record<string, string>> {
  const list = [...new Set(paths.filter(Boolean))];
  if (!list.length) return {};
  const { data } = await db.storage.from(THUMBNAIL_BUCKET).createSignedUrls(list, 3600);
  const out: Record<string, string> = {};
  for (const d of data ?? []) if (d.path && d.signedUrl) out[d.path] = d.signedUrl;
  return out;
}

// ---------------------------------------------------------------- reads and writes

export async function listLibrary(db: SemitreeSupabase, limit = 200) {
  const { data, error } = await db.from("saved_explorations").select(LIBRARY_COLUMNS).order("updated_at", { ascending: false }).limit(limit);
  return { items: ((data as LibraryRow[] | null) ?? []).map(toItem), error };
}

export interface SaveMeta {
  title: string;
  description?: string | null;
  thumbnailPath?: string | null;
}

/** A new saved exploration from the explorer. */
export async function createSaved(db: SemitreeSupabase, e: ChipExploration, meta: SaveMeta) {
  const row = chipRow(e, meta.title);
  return db
    .from("saved_explorations")
    .insert({ ...row, description: meta.description?.trim() || null, thumbnail_url: meta.thumbnailPath ?? null })
    .select(LIBRARY_COLUMNS)
    .single();
}

export type WriteResult = { ok: true; row: LibraryRow } | { ok: false; conflict: boolean; error: string };

async function conditionalUpdate(db: SemitreeSupabase, id: string, revision: number, patch: TablesUpdate<"saved_explorations">): Promise<WriteResult> {
  const { data, error } = await db.from("saved_explorations").update(patch).eq("id", id).eq("revision", revision).select(LIBRARY_COLUMNS);
  if (error) return { ok: false, conflict: false, error: "Couldn't save. Please check your connection and try again." };
  const row = (data as LibraryRow[] | null)?.[0];
  if (row) return { ok: true, row };
  return { ok: false, conflict: true, error: "This exploration was changed in another tab or device. Reload to see the latest version." };
}

/** Overwrite a saved exploration with the explorer's current view (only if nobody changed it since it was opened). */
export async function updateSaved(db: SemitreeSupabase, id: string, revision: number, e: ChipExploration, meta: SaveMeta): Promise<WriteResult> {
  const row = chipRow(e, meta.title);
  const patch: TablesUpdate<"saved_explorations"> = { ...row, description: meta.description?.trim() || null };
  if (meta.thumbnailPath !== undefined) patch.thumbnail_url = meta.thumbnailPath;
  return conditionalUpdate(db, id, revision, patch);
}

/** Rename or change the private description. */
export async function editSaved(db: SemitreeSupabase, item: Pick<LibraryRow, "id" | "revision">, meta: { title: string; description: string | null }): Promise<WriteResult> {
  const title = meta.title.trim().slice(0, 120);
  if (!title) return { ok: false, conflict: false, error: "Please give it a title." };
  return conditionalUpdate(db, item.id, item.revision, { title, description: meta.description?.trim().slice(0, 2000) || null });
}

/** A copy with its own thumbnail file, so deleting one never breaks the other. */
export async function duplicateSaved(db: SemitreeSupabase, userId: string, id: string) {
  const { data: src, error } = await db.from("saved_explorations").select("*").eq("id", id).single();
  if (error || !src) return { data: null, error: error ?? { message: "Not found" } };
  let thumb: string | null = null;
  if (src.thumbnail_url) {
    const ext = src.thumbnail_url.split(".").pop() ?? "webp";
    const dest = `${userId}/${randomName(ext)}`;
    const copy = await db.storage.from(THUMBNAIL_BUCKET).copy(src.thumbnail_url, dest);
    thumb = copy.error ? null : dest;
  }
  const title = `${src.title.slice(0, 112)} (copy)`;
  const row = {
    title,
    description: src.description,
    model_id: src.model_id,
    model_version: src.model_version,
    exploration_level: src.exploration_level,
    selected_component_id: src.selected_component_id,
    camera_state: src.camera_state,
    layer_visibility: src.layer_visibility,
    exploded_view_state: src.exploded_view_state,
    visualization_settings: src.visualization_settings,
    snapshot: src.snapshot as Json,
    thumbnail_url: thumb,
  };
  return db.from("saved_explorations").insert(row).select(LIBRARY_COLUMNS).single();
}

/** Delete a saved exploration, its share links and notes attached to it (by cascade), and its thumbnail. */
export async function deleteSaved(db: SemitreeSupabase, item: Pick<LibraryRow, "id" | "thumbnail_url">) {
  const { error } = await db.from("saved_explorations").delete().eq("id", item.id);
  if (!error) await removeThumbnail(db, item.thumbnail_url);
  return { error };
}

export interface ShareRow {
  id: string;
  share_slug: string;
  description: string | null;
  revoked_at: string | null;
}

export async function sharesOf(db: SemitreeSupabase, explorationId: string) {
  const { data } = await db.from("exploration_shares").select("id, share_slug, description, revoked_at").eq("exploration_id", explorationId).order("created_at", { ascending: false });
  return ((data as ShareRow[] | null) ?? []).filter((s) => !s.revoked_at);
}

/** A share link. The description shown with it is only the public one written here, never the private one. */
export async function createShare(db: SemitreeSupabase, explorationId: string, publicDescription: string | null) {
  return db.rpc("create_exploration_share", { p_exploration_id: explorationId, p_visibility: "unlisted", p_description: publicDescription?.trim().slice(0, 2000) || undefined });
}

export async function stopShare(db: SemitreeSupabase, shareId: string) {
  return db.rpc("revoke_exploration_share", { p_share_id: shareId });
}

export const shareHref = (origin: string, slug: string) => `${origin}/labs/inside-a-chip/?share=${encodeURIComponent(slug)}`;
export const savedHref = (id: string) => `/labs/inside-a-chip/?saved=${encodeURIComponent(id)}`;
