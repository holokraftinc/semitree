"use client";

import { useEffect, useState } from "react";
import { cn } from "@/lib/utils/cn";
import { useAuth, usePendingAction } from "./context";

/**
 * Bookmark and private notes for a lesson ("semi:<slug>" or "learn:<slug>").
 * Visitors can see both; using them asks to sign in, then finishes the action.
 * Nothing renders while accounts are switched off.
 */

export function BookmarkButton({ lessonRef, title }: { lessonRef: string; title: string }) {
  const { status, db, requireAuth, notify } = useAuth();
  const [id, setId] = useState<string | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (status !== "signed-in" || !db) {
      setId(null);
      return;
    }
    void db
      .from("bookmarks")
      .select("id")
      .eq("resource_type", "lesson")
      .eq("resource_id", lessonRef)
      .maybeSingle()
      .then(({ data }) => setId(data?.id ?? null));
  }, [status, db, lessonRef]);

  const add = async () => {
    if (!db) return;
    setBusy(true);
    let { data, error } = await db.from("bookmarks").insert({ resource_type: "lesson", resource_id: lessonRef }).select("id").single();
    // Already bookmarked (e.g. in another tab): use the existing one.
    if (error?.code === "23505") ({ data, error } = await db.from("bookmarks").select("id").eq("resource_type", "lesson").eq("resource_id", lessonRef).single());
    setBusy(false);
    if (error || !data) notify("The bookmark couldn't be saved. Please try again.");
    else {
      setId(data.id);
      notify(`Bookmarked "${title}". Find it on your dashboard.`);
    }
  };

  usePendingAction(`lesson:bookmark:${lessonRef}`, add);

  if (status === "disabled") return null;
  const on = !!id;
  return (
    <button
      type="button"
      aria-pressed={on}
      disabled={busy || id === undefined}
      onClick={async () => {
        if (!requireAuth(`lesson:bookmark:${lessonRef}`, { reason: "Sign in to bookmark lessons and find them again on any device." })) return;
        if (!db) return;
        if (on) {
          setBusy(true);
          await db.from("bookmarks").delete().eq("id", id!);
          setBusy(false);
          setId(null);
        } else await add();
      }}
      className={cn(
        "inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        on ? "border-brand bg-brand/10 text-brand" : "border-border hover:bg-muted",
      )}
      data-testid="bookmark-lesson"
    >
      <span aria-hidden="true">{on ? "★" : "☆"}</span>
      {on ? "Bookmarked" : "Bookmark"}
    </button>
  );
}

interface Note {
  id: string;
  content: string;
  updated_at: string;
}

export function LessonNotes({ lessonRef }: { lessonRef: string }) {
  const { status, db, requireAuth } = useAuth();
  const [notes, setNotes] = useState<Note[]>([]);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const draftKey = `semitree:note-draft:${lessonRef}`;

  useEffect(() => {
    if (status !== "signed-in" || !db) {
      setNotes([]);
      return;
    }
    void db
      .from("exploration_notes")
      .select("id, content, updated_at")
      .eq("learning_module_id", lessonRef)
      .order("updated_at", { ascending: false })
      .then(({ data }) => setNotes(data ?? []));
  }, [status, db, lessonRef]);

  const save = async (text: string) => {
    const content = text.trim();
    if (!db || !content) return;
    setBusy(true);
    setError(null);
    const { data, error: e } = await db.from("exploration_notes").insert({ learning_module_id: lessonRef, content: content.slice(0, 20000) }).select("id, content, updated_at").single();
    setBusy(false);
    if (e || !data) {
      setError("Your note couldn't be saved. Please try again.");
      return;
    }
    setNotes((n) => [data, ...n]);
    setDraft("");
  };

  // A note written before signing in is kept with the pending action and saved on return.
  usePendingAction(`lesson:note:${lessonRef}`, async (payload) => {
    if (typeof payload === "string") await save(payload);
  });

  // Keep an unsaved draft in this browser.
  useEffect(() => {
    try {
      const d = window.localStorage.getItem(draftKey);
      if (d) setDraft(d);
    } catch {
      // ignore
    }
  }, [draftKey]);
  useEffect(() => {
    try {
      if (draft) window.localStorage.setItem(draftKey, draft);
      else window.localStorage.removeItem(draftKey);
    } catch {
      // ignore
    }
  }, [draft, draftKey]);

  if (status === "disabled") return null;
  return (
    <section id="my-notes" className="scroll-mt-24 space-y-3 rounded-xl border border-border p-5" aria-labelledby="my-notes-title" data-testid="lesson-notes">
      <h2 id="my-notes-title" className="text-lg font-semibold">
        My notes
      </h2>
      <p className="text-sm text-muted-foreground">Private to you. They also appear on your dashboard.</p>
      <form
        className="space-y-2"
        onSubmit={async (e) => {
          e.preventDefault();
          if (!draft.trim()) return;
          if (!requireAuth(`lesson:note:${lessonRef}`, { payload: draft.slice(0, 20000), reason: "Sign in to keep private notes on lessons." })) return;
          await save(draft);
        }}
      >
        <label htmlFor={`note-${lessonRef}`} className="sr-only">
          New note
        </label>
        <textarea
          id={`note-${lessonRef}`}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          rows={3}
          maxLength={20000}
          placeholder="Write a note about this lesson…"
          className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          data-testid="note-input"
        />
        {error && (
          <p role="alert" className="text-xs font-medium text-danger">
            {error}
          </p>
        )}
        <button type="submit" disabled={busy || !draft.trim()} className="rounded-md bg-brand px-4 py-1.5 text-sm font-semibold text-brand-foreground hover:opacity-90 disabled:opacity-50" data-testid="note-save">
          {busy ? "Saving…" : "Save note"}
        </button>
      </form>
      {notes.length > 0 && (
        <ul className="space-y-2" data-testid="note-list">
          {notes.map((n) => (
            <li key={n.id} className="group rounded-lg bg-muted/40 p-3 text-sm">
              <p className="whitespace-pre-wrap">{n.content}</p>
              <div className="mt-1 flex items-center justify-between text-xs text-muted-foreground">
                <span>{new Date(n.updated_at).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}</span>
                <button
                  type="button"
                  className="hover:text-danger hover:underline"
                  onClick={async () => {
                    if (!db) return;
                    await db.from("exploration_notes").delete().eq("id", n.id);
                    setNotes((all) => all.filter((x) => x.id !== n.id));
                  }}
                >
                  Delete
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
