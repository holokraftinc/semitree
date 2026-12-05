"use client";

import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils/cn";

export interface SaveChoice {
  title: string;
  description: string;
  thumbnail: boolean;
  /** Overwrite the saved exploration that is open, or make a new one. */
  mode: "update" | "new";
}

/**
 * Save to the library: a title, a private description and an optional
 * picture of the view. When a saved exploration is open, it can be updated
 * in place or saved as a new one.
 */
export function SaveDialog({
  initialTitle,
  initialDescription = "",
  existingTitle,
  busy,
  error,
  onSubmit,
  onClose,
}: {
  initialTitle: string;
  initialDescription?: string;
  /** Title of the saved exploration that is open, if any. */
  existingTitle?: string | null;
  busy: boolean;
  error?: string | null;
  onSubmit: (c: SaveChoice) => void;
  onClose: () => void;
}) {
  const [title, setTitle] = useState(initialTitle);
  const [description, setDescription] = useState(initialDescription);
  const [thumbnail, setThumbnail] = useState(true);
  const [mode, setMode] = useState<"update" | "new">(existingTitle ? "update" : "new");
  const first = useRef<HTMLInputElement>(null);

  useEffect(() => {
    first.current?.focus();
    first.current?.select();
    const esc = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [onClose]);

  const field = "w-full rounded-md border border-border bg-background px-2 py-1.5 text-sm text-foreground outline-none placeholder:text-muted-foreground focus:border-brand";
  return (
    <div className="pointer-events-auto absolute inset-0 z-30 grid place-items-center bg-background/60 p-3" role="presentation" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <form
        role="dialog"
        aria-modal="true"
        aria-labelledby="save-dialog-title"
        className="w-full max-w-md space-y-3 rounded-xl border border-border bg-card p-4 text-foreground shadow-2xl"
        data-testid="save-dialog"
        onSubmit={(e) => {
          e.preventDefault();
          if (!title.trim() || busy) return;
          onSubmit({ title: title.trim(), description: description.trim(), thumbnail, mode });
        }}
      >
        <h2 id="save-dialog-title" className="text-base font-semibold">
          Save to your library
        </h2>
        {existingTitle && (
          <fieldset className="space-y-1 text-sm">
            <legend className="sr-only">Save as</legend>
            <label className="flex items-center gap-2">
              <input type="radio" name="save-mode" checked={mode === "update"} onChange={() => setMode("update")} data-testid="save-mode-update" />
              Update &ldquo;{existingTitle}&rdquo;
            </label>
            <label className="flex items-center gap-2">
              <input type="radio" name="save-mode" checked={mode === "new"} onChange={() => setMode("new")} data-testid="save-mode-new" />
              Save as a new exploration
            </label>
          </fieldset>
        )}
        <label className="block space-y-1 text-xs text-muted-foreground">
          <span>Title</span>
          <input ref={first} value={title} onChange={(e) => setTitle(e.target.value)} maxLength={120} required className={field} data-testid="save-title" />
        </label>
        <label className="block space-y-1 text-xs text-muted-foreground">
          <span>Description (private, only you see it)</span>
          <textarea value={description} onChange={(e) => setDescription(e.target.value)} maxLength={2000} rows={3} className={cn(field, "resize-y")} placeholder="What were you looking at?" data-testid="save-description" />
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={thumbnail} onChange={(e) => setThumbnail(e.target.checked)} data-testid="save-thumbnail" />
          Save a picture of this view for the library
        </label>
        <p className="text-[11px] leading-snug text-muted-foreground">
          Saved: the chip and level, camera, selected part, layers, exploded view, x-ray or cutaway and other display settings. The 3D model itself is not copied.
        </p>
        {error && (
          <p className="rounded-md border border-danger/50 bg-danger/60 px-2 py-1.5 text-xs text-danger" role="alert">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="rounded-md border border-border px-3 py-1.5 text-sm hover:bg-muted">
            Cancel
          </button>
          <button type="submit" disabled={busy || !title.trim()} className="rounded-md bg-brand px-3 py-1.5 text-sm font-medium text-brand-foreground hover:bg-brand disabled:opacity-50" data-testid="save-submit">
            {busy ? "Saving…" : mode === "update" ? "Save changes" : "Save"}
          </button>
        </div>
      </form>
    </div>
  );
}
