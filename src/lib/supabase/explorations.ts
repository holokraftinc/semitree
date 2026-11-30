/**
 * Saved explorations ↔ the engine's versioned state export.
 *
 * A row stores a reference to a standard model (model_id, model_version) and the
 * engine snapshot; the 3D model itself is never copied. The separate columns
 * (level, part, camera, layers, explosion, visualization) are taken from the
 * snapshot so lists and filters do not need to parse it.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { EXPLORATION_FORMAT, type ExplorationState } from "@/three/state/explorationState";
import type { Database, Json, Tables, TablesInsert } from "./database.types";

type Client = SupabaseClient<Database>;
export type SavedExploration = Tables<"saved_explorations">;

export interface ExplorationMeta {
  title: string;
  description?: string | null;
  /** Storage path '<user id>/<file>' in exploration-thumbnails, if one was uploaded. */
  thumbnailPath?: string | null;
}

const json = (v: unknown) => JSON.parse(JSON.stringify(v)) as Json;

/** The insert row for a snapshot. user_id is left out on purpose: the database sets it from the session. */
export function explorationRow(state: ExplorationState, meta: ExplorationMeta): Omit<TablesInsert<"saved_explorations">, "user_id"> {
  if (state.format !== EXPLORATION_FORMAT) throw new Error("Not an engine exploration export.");
  return {
    title: meta.title.trim().slice(0, 120) || "Untitled exploration",
    description: meta.description ?? null,
    model_id: state.model.id,
    model_version: state.model.version,
    exploration_level: state.model.levelId,
    selected_component_id: state.selection.selectedId,
    camera_state: json(state.camera),
    layer_visibility: json(state.layers),
    exploded_view_state: json(state.animation),
    visualization_settings: json(state.visualization),
    snapshot: json(state),
    thumbnail_url: meta.thumbnailPath ?? null,
  };
}

/** The snapshot of a saved row, or null if it is not a format this engine knows (the UI then says so). */
export function snapshotOf(row: Pick<SavedExploration, "snapshot">): ExplorationState | null {
  const s = row.snapshot as unknown as ExplorationState | null;
  return s && s.format === EXPLORATION_FORMAT && typeof s.version === "number" ? s : null;
}

export async function saveExploration(db: Client, state: ExplorationState, meta: ExplorationMeta) {
  return db.from("saved_explorations").insert(explorationRow(state, meta)).select().single();
}

export async function updateExploration(db: Client, id: string, state: ExplorationState, meta: ExplorationMeta) {
  return db.from("saved_explorations").update(explorationRow(state, meta)).eq("id", id).select().single();
}

export async function listExplorations(db: Client, limit = 50) {
  return db.from("saved_explorations").select("id, title, description, model_id, exploration_level, selected_component_id, thumbnail_url, updated_at").order("updated_at", { ascending: false }).limit(limit);
}

export async function shareExploration(db: Client, explorationId: string, visibility: "unlisted" | "public" = "unlisted", title?: string) {
  return db.rpc("create_exploration_share", { p_exploration_id: explorationId, p_visibility: visibility, p_title: title });
}

export async function openSharedExploration(db: Client, slug: string) {
  const { data, error } = await db.rpc("get_shared_exploration", { p_slug: slug });
  return { data: data?.[0] ?? null, error };
}
