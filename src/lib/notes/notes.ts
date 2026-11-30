/**
 * Notes: what a note is attached to, and the lists on the notes page and in
 * the explorer's notes panel (views, search, grouping). Pure functions.
 */
import type { Tables } from "@/lib/supabase/database.types";
import { plainText } from "./markdown";

export type NoteRow = Pick<
  Tables<"exploration_notes">,
  "id" | "title" | "content" | "is_pinned" | "model_id" | "level_id" | "component_id" | "exploration_id" | "learning_module_id" | "created_at" | "updated_at" | "revision"
>;

export const NOTE_COLUMNS = "id, title, content, is_pinned, model_id, level_id, component_id, exploration_id, learning_module_id, created_at, updated_at, revision";

/** What a new note is attached to. */
export interface NoteTarget {
  model_id?: string | null;
  level_id?: string | null;
  component_id?: string | null;
  exploration_id?: string | null;
  learning_module_id?: string | null;
}

export type NoteScope = "component" | "chip" | "exploration" | "lesson";

export function noteScope(n: NoteTarget): NoteScope {
  if (n.component_id) return "component";
  if (n.model_id) return "chip";
  if (n.exploration_id) return "exploration";
  return "lesson";
}

export const SCOPE_LABEL: Record<NoteScope, string> = {
  component: "Part",
  chip: "Whole chip",
  exploration: "Saved view",
  lesson: "Lesson",
};

export type NoteView = "all" | "chip" | "component" | "module" | "pinned" | "recent";

export const NOTE_VIEWS: { id: NoteView; label: string }[] = [
  { id: "all", label: "All" },
  { id: "chip", label: "By chip" },
  { id: "component", label: "By component" },
  { id: "module", label: "By lesson" },
  { id: "pinned", label: "Pinned" },
  { id: "recent", label: "Recent" },
];

/** Pinned first, then most recently changed. */
export function sortNotes<T extends Pick<NoteRow, "is_pinned" | "updated_at">>(notes: T[]): T[] {
  return [...notes].sort((a, b) => Number(b.is_pinned) - Number(a.is_pinned) || b.updated_at.localeCompare(a.updated_at));
}

export function matchesQuery(n: Pick<NoteRow, "title" | "content">, query: string): boolean {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const hay = `${n.title ?? ""} ${plainText(n.content)}`.toLowerCase();
  return words.every((w) => hay.includes(w));
}

export const RECENT_DAYS = 7;

/** The notes a view shows, searched and sorted (grouping is separate). */
export function viewNotes<T extends NoteRow>(notes: T[], view: NoteView, query = "", now: Date = new Date()): T[] {
  let list = notes.filter((n) => matchesQuery(n, query));
  if (view === "pinned") list = list.filter((n) => n.is_pinned);
  if (view === "chip") list = list.filter((n) => n.model_id || n.exploration_id);
  if (view === "component") list = list.filter((n) => n.component_id);
  if (view === "module") list = list.filter((n) => n.learning_module_id);
  if (view === "recent") {
    const since = now.getTime() - RECENT_DAYS * 86400_000;
    return list.filter((n) => new Date(n.updated_at).getTime() >= since).sort((a, b) => b.updated_at.localeCompare(a.updated_at));
  }
  return sortNotes(list);
}

export interface NoteGroup<T> {
  key: string;
  notes: T[];
}

/** Groups for "By chip", "By component" and "By lesson" (in first-seen order of the sorted list). */
export function groupNotes<T extends NoteRow>(notes: T[], view: NoteView): NoteGroup<T>[] | null {
  const keyOf =
    view === "chip"
      ? (n: T) => n.model_id ?? "saved-view"
      : view === "component"
        ? (n: T) => `${n.model_id ?? ""}/${n.component_id}`
        : view === "module"
          ? (n: T) => n.learning_module_id ?? ""
          : null;
  if (!keyOf) return null;
  const groups = new Map<string, T[]>();
  for (const n of notes) {
    const k = keyOf(n);
    groups.set(k, [...(groups.get(k) ?? []), n]);
  }
  return [...groups].map(([key, list]) => ({ key, notes: list }));
}

/** A title for a note without one: its first words. */
export function noteHeading(n: Pick<NoteRow, "title" | "content">, max = 60): string {
  if (n.title?.trim()) return n.title.trim();
  const t = plainText(n.content);
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t || "Untitled note";
}

/** Notes shown in the explorer for one model: the whole chip, a part, or the saved view open now. */
export function notesForModel<T extends NoteRow>(notes: T[], modelId: string | null, explorationId?: string | null): T[] {
  return notes.filter((n) => (modelId && n.model_id === modelId) || (explorationId && n.exploration_id === explorationId));
}
