/**
 * Saving the chip explorer to a signed-in user's account (saved_explorations)
 * and opening saved or shared explorations from the database.
 *
 * The row's snapshot is the engine's own export, so the database checks
 * (format, version, model id) apply unchanged. The explorer's own context
 * (journey level and architecture) travels in an extra `app` key, which is
 * removed again before the state goes back to the engine.
 */
import type { SemitreeSupabase } from "@/lib/supabase/client";
import { explorationRow, snapshotOf } from "@/lib/supabase/explorations";
import type { Json } from "@/lib/supabase/database.types";
import type { ExplorationState } from "@/three";
import { ARCHITECTURES, JOURNEY, type Architecture } from "./journey";
import type { ChipExploration } from "./persistence";

interface ChipContext {
  app: "chip-explorer";
  journeyLevel: number;
  architecture: Architecture;
}

export function chipTitle(e: Pick<ChipExploration, "journeyLevel" | "architecture">, when = new Date()): string {
  const level = JOURNEY.find((j) => j.n === e.journeyLevel)?.title ?? "Chip";
  const arch = ARCHITECTURES.find((a) => a.id === e.architecture)?.label;
  const date = when.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
  return [level, arch, date].filter(Boolean).join(" · ");
}

export function chipRow(e: ChipExploration, title?: string) {
  const row = explorationRow(e.engine, { title: title ?? chipTitle(e) });
  const app: ChipContext = { app: "chip-explorer", journeyLevel: e.journeyLevel, architecture: e.architecture };
  return { ...row, snapshot: { ...(row.snapshot as Record<string, Json>), app: app as unknown as Json } as Json };
}

export async function saveChipToAccount(db: SemitreeSupabase, e: ChipExploration, title?: string) {
  return db.from("saved_explorations").insert(chipRow(e, title)).select("id, title").single();
}

/** A saved or shared row back into the explorer, or null if it isn't one the engine can open. */
export function chipFromSnapshot(snapshot: unknown): ChipExploration | null {
  const state = snapshotOf({ snapshot: snapshot as Json });
  if (!state) return null;
  const { app, ...engine } = state as ExplorationState & { app?: Partial<ChipContext> };
  const journeyLevel = typeof app?.journeyLevel === "number" && JOURNEY.some((j) => j.n === app.journeyLevel) ? app.journeyLevel : 1;
  const architecture = ARCHITECTURES.find((a) => a.id === app?.architecture)?.id ?? "finfet";
  return { format: "semitree.chip-explorer", version: 1, journeyLevel, architecture, engine: engine as ExplorationState, savedAt: new Date().toISOString() };
}

export interface SavedMeta {
  id: string;
  title: string;
  description: string | null;
  revision: number;
  thumbnail: string | null;
}

export type OpenResult = { ok: true; exploration: ChipExploration; title: string; author?: string | null; saved?: SavedMeta } | { ok: false; error: string };

/** ?saved=<id>: one of the signed-in user's own explorations (RLS returns nothing for anyone else's). */
export async function openSaved(db: SemitreeSupabase, id: string): Promise<OpenResult> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return { ok: false, error: "That saved exploration link isn't valid." };
  const { data } = await db.from("saved_explorations").select("id, title, description, revision, thumbnail_url, snapshot").eq("id", id).maybeSingle();
  if (!data) return { ok: false, error: "This saved exploration wasn't found in your account." };
  const e = chipFromSnapshot(data.snapshot);
  if (!e) return { ok: false, error: "This saved exploration was made with a format this site can't open." };
  return { ok: true, exploration: e, title: data.title, saved: { id: data.id, title: data.title, description: data.description, revision: data.revision, thumbnail: data.thumbnail_url } };
}

/** ?share=<slug>: anyone, signed in or not, through get_shared_exploration(). */
export async function openShared(db: SemitreeSupabase, slug: string): Promise<OpenResult> {
  if (!/^[A-Za-z0-9_-]{8,64}$/.test(slug)) return { ok: false, error: "That share link isn't valid." };
  const { data } = await db.rpc("get_shared_exploration", { p_slug: slug });
  const row = data?.[0];
  const e = row ? chipFromSnapshot(row.snapshot) : null;
  return e ? { ok: true, exploration: e, title: row!.title ?? "Shared exploration", author: row!.author_name ?? row!.author_username } : { ok: false, error: "This share link has been stopped by its owner, or doesn't exist." };
}
