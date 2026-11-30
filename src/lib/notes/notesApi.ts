/**
 * Notes in Supabase (exploration_notes). Every update is conditional on the
 * revision the client last saw, so a stale write never wins (migration 9).
 */
import type { SemitreeSupabase } from "@/lib/supabase/client";
import type { NoteBackend, NoteDraft, SaveResult, SavedNote } from "./autosave";
import { NOTE_COLUMNS, type NoteRow, type NoteTarget } from "./notes";

const MAX_CONTENT = 20000;

/** A failed fetch (no connection, blocked request) rather than an answer from the database. */
export function isNetworkError(e: { message?: string; code?: string } | null | undefined): boolean {
  if (!e) return false;
  if (typeof navigator !== "undefined" && navigator.onLine === false) return true;
  return /failed to fetch|networkerror|load failed|network request failed|fetch failed|ECONNREFUSED/i.test(e.message ?? "");
}

const clean = (d: NoteDraft) => ({
  title: d.title.trim().slice(0, 120) || null,
  content: d.content.slice(0, MAX_CONTENT),
  is_pinned: d.is_pinned,
});

export function toSaved(row: Pick<NoteRow, "id" | "title" | "content" | "is_pinned" | "revision" | "updated_at">): SavedNote {
  return { id: row.id, title: row.title ?? "", content: row.content, is_pinned: row.is_pinned, revision: row.revision, updated_at: row.updated_at };
}

function failure(error: { message?: string; code?: string }): SaveResult {
  return { ok: false, error: error.message || "The note couldn't be saved.", offline: isNetworkError(error) };
}

/** The autosave backend for one note attached to `target`. `onSaved` gets the full row after each save. */
export function noteBackend(db: SemitreeSupabase, target: NoteTarget, onSaved?: (row: NoteRow) => void): NoteBackend {
  return {
    async create(d) {
      const { data, error } = await db
        .from("exploration_notes")
        .insert({ ...target, ...clean(d) })
        .select(NOTE_COLUMNS)
        .single();
      if (error || !data) return failure(error ?? {});
      onSaved?.(data as NoteRow);
      return { ok: true, note: toSaved(data as NoteRow) };
    },
    async update(id, base, d) {
      const { data, error } = await db.from("exploration_notes").update(clean(d)).eq("id", id).eq("revision", base).select(NOTE_COLUMNS);
      if (error) return failure(error);
      const row = (data as NoteRow[] | null)?.[0];
      if (row) {
        onSaved?.(row);
        return { ok: true, note: toSaved(row) };
      }
      // No row matched: it changed (or was deleted) elsewhere. Fetch the current copy.
      const cur = await db.from("exploration_notes").select(NOTE_COLUMNS).eq("id", id).maybeSingle();
      if (cur.error) return failure(cur.error);
      return { ok: false, conflict: true, server: cur.data ? toSaved(cur.data as NoteRow) : null };
    },
  };
}

/** All of the user's notes, newest first (RLS returns only their own). Lists filter them in the browser. */
export async function listNotes(db: SemitreeSupabase, limit = 1000) {
  const { data, error } = await db.from("exploration_notes").select(NOTE_COLUMNS).order("updated_at", { ascending: false }).limit(limit);
  return { notes: (data as NoteRow[] | null) ?? [], error };
}

export async function deleteNote(db: SemitreeSupabase, id: string) {
  return db.from("exploration_notes").delete().eq("id", id);
}
