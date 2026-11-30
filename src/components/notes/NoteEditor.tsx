"use client";

import { useEffect, useRef, useState } from "react";
import type { SemitreeSupabase } from "@/lib/supabase/client";
import { NoteAutosaver, statusText, type AutosaveState, type NoteDraft } from "@/lib/notes/autosave";
import { noteBackend } from "@/lib/notes/notesApi";
import type { NoteRow, NoteTarget } from "@/lib/notes/notes";
import { cn } from "@/lib/utils/cn";
import { Markdown } from "./Markdown";

export type NoteTone = "dark" | "site";

const TONE: Record<NoteTone, { field: string; muted: string; button: string; danger: string; box: string }> = {
  dark: {
    field: "border-slate-700 bg-slate-950 text-slate-100 placeholder:text-slate-500 focus:border-teal-500",
    muted: "text-slate-400",
    button: "border-slate-700 text-slate-200 hover:bg-slate-800",
    danger: "border-rose-800 text-rose-200 hover:bg-rose-950",
    box: "border-slate-700 bg-slate-900",
  },
  site: {
    field: "border-border bg-background text-foreground placeholder:text-muted-foreground focus:border-brand",
    muted: "text-muted-foreground",
    button: "border-border hover:bg-muted",
    danger: "border-danger/50 text-danger hover:bg-danger/10",
    box: "border-border bg-card",
  },
};

export function formatWhen(iso: string): string {
  return new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" });
}

/**
 * Edit one note with autosave. A new note (no `note`) is created on the
 * first save, attached to `target`. Saving is debounced, shown in a status
 * line, retried after errors, and never overwrites a newer copy saved in
 * another tab or device: the user chooses which copy to keep.
 */
export function NoteEditor({
  db,
  note,
  target,
  draftKey,
  tone = "site",
  onSaved,
  onDelete,
  onClose,
  autoFocus = false,
  contextLabel,
}: {
  db: SemitreeSupabase;
  note?: NoteRow | null;
  target: NoteTarget;
  /** Key for the unsaved-draft backup of a new note, e.g. "new:finfet:gate". */
  draftKey?: string;
  tone?: NoteTone;
  onSaved?: (row: NoteRow) => void;
  onDelete?: (id: string) => void;
  onClose?: () => void;
  autoFocus?: boolean;
  /** What the note is attached to, in words. */
  contextLabel?: string;
}) {
  const t = TONE[tone];
  const [draft, setDraft] = useState<NoteDraft>(() => ({ title: note?.title ?? "", content: note?.content ?? "", is_pinned: note?.is_pinned ?? false }));
  const [preview, setPreview] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [state, setState] = useState<AutosaveState | null>(null);
  const [times, setTimes] = useState<{ created: string; updated: string } | null>(note ? { created: note.created_at, updated: note.updated_at } : null);
  const saverRef = useRef<NoteAutosaver | null>(null);
  const onSavedRef = useRef(onSaved);
  onSavedRef.current = onSaved;

  useEffect(() => {
    const saver = new NoteAutosaver(
      noteBackend(db, target, (row) => {
        setTimes({ created: row.created_at, updated: row.updated_at });
        onSavedRef.current?.(row);
      }),
      {
        id: note?.id ?? null,
        revision: note?.revision ?? null,
        draftKey: note ? `note:${note.id}` : draftKey,
        onChange: setState,
        onReplace: (d) => setDraft(d),
      },
    );
    saverRef.current = saver;
    setState(saver.state);
    const restored = saver.restoreDraft();
    if (restored) setDraft(restored);
    const online = () => saver.retry();
    const hide = () => document.visibilityState === "hidden" && void saver.flush();
    const leave = () => void saver.flush();
    window.addEventListener("online", online);
    document.addEventListener("visibilitychange", hide);
    window.addEventListener("pagehide", leave);
    return () => {
      window.removeEventListener("online", online);
      document.removeEventListener("visibilitychange", hide);
      window.removeEventListener("pagehide", leave);
      void saver.flush().finally(() => saver.dispose());
    };
    // One saver per note: the note id identifies it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [db, note?.id]);

  const change = (patch: Partial<NoteDraft>) => {
    const next = { ...draft, ...patch };
    setDraft(next);
    saverRef.current?.edit(next);
    return next;
  };

  const status = state?.status ?? "idle";
  const noteId = state?.id ?? note?.id ?? null;

  return (
    <div className={cn("space-y-2 rounded-lg border p-3", t.box)} data-testid="note-editor">
      {contextLabel && <p className={cn("text-[11px] uppercase tracking-wide", t.muted)}>{contextLabel}</p>}
      <input
        value={draft.title}
        onChange={(e) => change({ title: e.target.value })}
        onBlur={() => void saverRef.current?.flush()}
        placeholder="Title (optional)"
        maxLength={120}
        aria-label="Note title"
        data-testid="note-title"
        className={cn("w-full rounded-md border px-2 py-1.5 text-sm font-medium outline-none", t.field)}
      />
      {preview ? (
        <div className={cn("min-h-[8rem] rounded-md border px-2 py-1.5", t.field)} data-testid="note-preview">
          {draft.content.trim() ? <Markdown source={draft.content} /> : <p className={cn("text-sm", t.muted)}>Nothing to preview yet.</p>}
        </div>
      ) : (
        <textarea
          value={draft.content}
          onChange={(e) => change({ content: e.target.value })}
          onBlur={() => void saverRef.current?.flush()}
          placeholder="Write your note. Markdown works: **bold**, *italic*, - lists, `code`, [links](https://…)"
          maxLength={20000}
          rows={6}
          autoFocus={autoFocus}
          aria-label="Note text"
          data-testid="note-content"
          className={cn("min-h-[8rem] w-full resize-y rounded-md border px-2 py-1.5 font-mono text-[13px] leading-relaxed outline-none", t.field)}
        />
      )}
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <button type="button" className={cn("rounded-md border px-2 py-1", t.button)} onClick={() => setPreview((p) => !p)} data-testid="note-preview-toggle">
          {preview ? "Edit" : "Preview"}
        </button>
        <button
          type="button"
          aria-pressed={draft.is_pinned}
          className={cn("rounded-md border px-2 py-1", t.button, draft.is_pinned && "font-semibold")}
          onClick={() => {
            change({ is_pinned: !draft.is_pinned });
            void saverRef.current?.flush();
          }}
          data-testid="note-pin"
        >
          {draft.is_pinned ? "Pinned" : "Pin"}
        </button>
        {noteId && onDelete && !confirmDelete && (
          <button type="button" className={cn("rounded-md border px-2 py-1", t.danger)} onClick={() => setConfirmDelete(true)} data-testid="note-delete">
            Delete
          </button>
        )}
        {noteId && onDelete && confirmDelete && (
          <span className="flex items-center gap-1">
            <span>Delete this note?</span>
            <button
              type="button"
              className={cn("rounded-md border px-2 py-1", t.danger)}
              onClick={() => {
                saverRef.current?.dispose();
                onDelete(noteId);
              }}
              data-testid="note-delete-confirm"
            >
              Yes, delete
            </button>
            <button type="button" className={cn("rounded-md border px-2 py-1", t.button)} onClick={() => setConfirmDelete(false)}>
              Keep
            </button>
          </span>
        )}
        {onClose && (
          <button
            type="button"
            className={cn("ml-auto rounded-md border px-2 py-1", t.button)}
            onClick={async () => {
              await saverRef.current?.flush();
              onClose();
            }}
            data-testid="note-done"
          >
            Done
          </button>
        )}
      </div>
      <div className={cn("flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px]", t.muted)}>
        <span
          role="status"
          data-testid="note-status"
          data-status={status}
          className={cn(status === "error" || status === "offline" ? "text-amber-500" : status === "conflict" ? "text-rose-400" : undefined)}
        >
          {state ? statusText(state) : ""}
          {state?.restored && status !== "saved" ? " (restored from this browser)" : ""}
          {status === "pending" && !draft.content.trim() ? " Empty notes aren't saved." : ""}
        </span>
        {(status === "error" || status === "offline") && (
          <button type="button" className="underline" onClick={() => saverRef.current?.retry()} data-testid="note-retry">
            Try again now
          </button>
        )}
        {times && (
          <span>
            Created {formatWhen(times.created)}
            {times.updated !== times.created ? ` · Edited ${formatWhen(times.updated)}` : ""}
          </span>
        )}
      </div>
      {status === "conflict" && (
        <div className="flex flex-wrap gap-2 text-xs" data-testid="note-conflict">
          <button type="button" className={cn("rounded-md border px-2 py-1", t.button)} onClick={() => saverRef.current?.resolve("mine")} data-testid="note-keep-mine">
            {state?.server ? "Keep my version" : "Save mine again"}
          </button>
          {state?.server && (
            <button type="button" className={cn("rounded-md border px-2 py-1", t.button)} onClick={() => saverRef.current?.resolve("theirs")} data-testid="note-keep-theirs">
              Use the other version
            </button>
          )}
        </div>
      )}
    </div>
  );
}
