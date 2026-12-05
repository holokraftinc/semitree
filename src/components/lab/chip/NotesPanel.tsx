"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useEngineApi, useExplorer, useModelDefinition } from "@/three";
import { Markdown } from "@/components/notes/Markdown";
import { NoteEditor, formatWhen } from "@/components/notes/NoteEditor";
import type { SemitreeSupabase } from "@/lib/supabase/client";
import { deleteNote, listNotes } from "@/lib/notes/notesApi";
import { matchesQuery, noteHeading, noteScope, sortNotes, type NoteRow, type NoteTarget } from "@/lib/notes/notes";
import { cn } from "@/lib/utils/cn";

type Filter = "all" | "part" | "chip" | "lesson";
type AttachTo = "part" | "chip" | "lesson";

/**
 * Notes inside the 3D explorer, for the chip that is open: on the whole
 * chip, on a part (the selected one), or on the lesson the explorer was
 * opened from. Private to the user; autosaved.
 */
export function NotesPanel({
  db,
  signedIn,
  onSignIn,
  explorationId,
  lesson,
  onClose,
}: {
  db: SemitreeSupabase | null;
  signedIn: boolean;
  onSignIn: () => void;
  /** The saved exploration that is open, if any (its notes are listed too). */
  explorationId?: string | null;
  /** The lesson the explorer was opened from. */
  lesson?: { ref: string; title?: string } | null;
  onClose: () => void;
}) {
  const def = useModelDefinition();
  const modelId = useExplorer((s) => s.model.id);
  const levelId = useExplorer((s) => s.model.levelId);
  const selectedId = useExplorer((s) => s.selection.selectedId);
  const api = useEngineApi();
  const [notes, setNotes] = useState<NoteRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>("all");
  const [query, setQuery] = useState("");
  const [editing, setEditing] = useState<string | "new" | null>(null);
  const [attach, setAttach] = useState<AttachTo>("chip");
  const [newTarget, setNewTarget] = useState<NoteTarget | null>(null);
  /** The note the "new note" editor has created (shown in the editor, not twice in the list). */
  const [newId, setNewId] = useState<string | null>(null);

  const partName = useCallback((id: string | null | undefined) => (id ? def?.components.find((c) => c.id === id)?.name ?? id : ""), [def]);

  const load = useCallback(async () => {
    if (!db) return;
    const r = await listNotes(db);
    if (r.error) setError("Your notes couldn't be loaded. Check your connection and try again.");
    else {
      setError(null);
      setNotes(r.notes);
    }
  }, [db]);

  useEffect(() => {
    if (signedIn) void load();
  }, [signedIn, load]);

  const upsert = (row: NoteRow) => setNotes((list) => [row, ...(list ?? []).filter((n) => n.id !== row.id)]);

  const here = useMemo(() => {
    const all = (notes ?? []).filter((n) => (modelId && n.model_id === modelId) || (explorationId && n.exploration_id === explorationId) || (lesson && n.learning_module_id === lesson.ref));
    const f = all.filter((n) => {
      if (filter === "part") return !!selectedId && n.component_id === selectedId;
      if (filter === "chip") return noteScope(n) === "chip" || noteScope(n) === "exploration";
      if (filter === "lesson") return !!lesson && n.learning_module_id === lesson.ref;
      return true;
    });
    return sortNotes(f.filter((n) => matchesQuery(n, query) && !(editing === "new" && n.id === newId)));
  }, [notes, modelId, explorationId, lesson, filter, selectedId, query, editing, newId]);

  const startNew = () => {
    const to: AttachTo = attach === "part" && !selectedId ? "chip" : attach;
    const base: NoteTarget = { model_id: modelId, level_id: levelId, exploration_id: explorationId ?? null };
    setNewTarget(
      to === "part" ? { ...base, component_id: selectedId } : to === "lesson" && lesson ? { learning_module_id: lesson.ref, model_id: modelId, level_id: levelId } : base,
    );
    setNewId(null);
    setEditing("new");
  };

  const label = (n: NoteTarget) => {
    const s = noteScope(n);
    if (s === "component") return `Part: ${partName(n.component_id)}`;
    if (n.learning_module_id && lesson && n.learning_module_id === lesson.ref) return `Lesson${lesson.title ? `: ${lesson.title}` : ""}`;
    if (s === "lesson") return "Lesson";
    return s === "exploration" ? "This saved view" : "Whole chip";
  };

  const chip = "rounded-md border px-2 py-0.5 text-[11px]";
  const chipOn = "border-brand/70 bg-brand/10 text-brand";
  const chipOff = "border-border text-foreground/85 hover:bg-muted";

  return (
    <section
      className="pointer-events-auto absolute bottom-2 right-2 top-2 z-20 flex w-[min(22rem,calc(100%-1rem))] flex-col overflow-hidden rounded-xl border border-border bg-card text-foreground shadow-2xl backdrop-blur"
      aria-label="Notes"
      data-testid="notes-panel"
    >
      <header className="flex items-center gap-2 border-b border-border px-3 py-2">
        <h2 className="text-sm font-semibold">My notes</h2>
        <span className="truncate text-[11px] text-muted-foreground">{def?.name}</span>
        <button type="button" className="ml-auto rounded px-1.5 text-muted-foreground hover:text-foreground" onClick={onClose} aria-label="Close notes">
          ✕
        </button>
      </header>

      {!signedIn ? (
        <div className="space-y-3 p-3 text-sm">
          <p>Sign in to write notes on this chip and its parts. Your notes are private and are saved to your account as you type.</p>
          <button type="button" onClick={onSignIn} className="rounded-md bg-brand px-3 py-1.5 font-medium text-brand-foreground hover:bg-brand" data-testid="notes-sign-in">
            Sign in to take notes
          </button>
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col">
          <div className="space-y-2 border-b border-border p-3">
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search notes"
              aria-label="Search notes"
              className="w-full rounded-md border border-border bg-background px-2 py-1 text-xs outline-none focus:border-brand"
              data-testid="notes-search"
            />
            <div className="flex flex-wrap gap-1" role="group" aria-label="Show">
              {(
                [
                  ["all", "All on this chip"],
                  ["part", selectedId ? `This part` : null],
                  ["chip", "Whole chip"],
                  ["lesson", lesson ? "This lesson" : null],
                ] as [Filter, string | null][]
              )
                .filter(([, l]) => l)
                .map(([id, l]) => (
                  <button key={id} type="button" aria-pressed={filter === id} className={cn(chip, filter === id ? chipOn : chipOff)} onClick={() => setFilter(id)}>
                    {l}
                  </button>
                ))}
            </div>
            {editing !== "new" && (
              <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                <label className="flex items-center gap-1 text-muted-foreground">
                  New note on
                  <select
                    value={attach === "part" && !selectedId ? "chip" : attach}
                    onChange={(e) => setAttach(e.target.value as AttachTo)}
                    className="rounded border border-border bg-background px-1 py-0.5 text-foreground"
                    data-testid="notes-attach"
                  >
                    <option value="chip">the whole chip</option>
                    {selectedId && <option value="part">{partName(selectedId)}</option>}
                    {lesson && <option value="lesson">this lesson</option>}
                  </select>
                </label>
                <button type="button" onClick={startNew} className="ml-auto rounded-md bg-brand px-2 py-1 font-medium text-brand-foreground hover:bg-brand" data-testid="notes-new">
                  New note
                </button>
              </div>
            )}
            {!selectedId && <p className="text-[11px] text-muted-foreground">Select a part in the model to write a note about it.</p>}
          </div>

          <div className="min-h-0 flex-1 space-y-2 overflow-y-auto overscroll-contain p-3" data-testid="notes-list">
            {editing === "new" && db && newTarget && (
              <NoteEditor
                db={db}
                tone="dark"
                target={newTarget}
                draftKey={`new:${newTarget.model_id ?? ""}:${newTarget.component_id ?? newTarget.learning_module_id ?? "chip"}`}
                contextLabel={label(newTarget)}
                autoFocus
                onSaved={(row) => {
                  setNewId(row.id);
                  upsert(row);
                }}
                onClose={() => setEditing(null)}
              />
            )}
            {error && (
              <p className="text-xs text-danger" role="alert">
                {error}{" "}
                <button type="button" className="underline" onClick={() => void load()}>
                  Try again
                </button>
              </p>
            )}
            {notes === null && !error && <p className="text-xs text-muted-foreground">Loading your notes…</p>}
            {notes && !here.length && editing !== "new" && <p className="text-xs text-muted-foreground">{query ? "No notes match your search." : "No notes here yet."}</p>}
            {here.map((n) =>
              editing === n.id && db ? (
                <NoteEditor
                  key={n.id}
                  db={db}
                  tone="dark"
                  note={n}
                  target={{}}
                  contextLabel={label(n)}
                  autoFocus
                  onSaved={upsert}
                  onClose={() => setEditing(null)}
                  onDelete={async (id) => {
                    await deleteNote(db, id);
                    setNotes((l) => (l ?? []).filter((x) => x.id !== id));
                    setEditing(null);
                  }}
                />
              ) : (
                <article key={n.id} className="rounded-lg border border-border bg-background/60 p-2.5" data-testid="note-card">
                  <div className="flex items-start gap-2">
                    <h3 className="min-w-0 flex-1 truncate text-sm font-medium">
                      {n.is_pinned && <span className="mr-1 text-warning" aria-label="Pinned">●</span>}
                      {noteHeading(n)}
                    </h3>
                    <button type="button" className="text-[11px] text-brand hover:underline" onClick={() => setEditing(n.id)} data-testid="note-edit">
                      Edit
                    </button>
                  </div>
                  <p className="mt-0.5 text-[10px] uppercase tracking-wide text-muted-foreground">{label(n)}</p>
                  <div className="mt-1 line-clamp-4 text-foreground/85">
                    <Markdown source={n.content} className="text-xs" />
                  </div>
                  <div className="mt-1.5 flex flex-wrap items-center gap-x-2 text-[10px] text-muted-foreground">
                    <span>Edited {formatWhen(n.updated_at)}</span>
                    {n.component_id && n.model_id === modelId && (
                      <button
                        type="button"
                        className="text-brand hover:underline"
                        onClick={() => {
                          api.select(n.component_id);
                          api.focusComponent(n.component_id!);
                        }}
                      >
                        Show this part
                      </button>
                    )}
                  </div>
                </article>
              ),
            )}
          </div>
          <footer className="border-t border-border px-3 py-2 text-[11px] text-muted-foreground">
            <Link href="/dashboard/notes/" className="text-brand hover:underline">
              All my notes
            </Link>
            <span className="mx-1.5">·</span>Only you can see your notes.
          </footer>
        </div>
      )}
    </section>
  );
}
