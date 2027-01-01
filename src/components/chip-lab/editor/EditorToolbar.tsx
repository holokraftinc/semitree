"use client";

import { keys, place } from "@/features/chip-lab/platform/words";
import { Button } from "@/components/ui/Button";
import { cn } from "@/lib/utils/cn";

export type ToolbarAction = "new" | "open" | "save" | "undo" | "redo" | "format" | "reset" | "find" | "download";

const ACTIONS: { id: ToolbarAction; label: string; title: string }[] = [
  { id: "new", label: "New", title: "Replace this file with an empty module (Undo brings it back)" },
  { id: "open", label: "Open file", title: "Open a .v, .sv or .vhd file from your device into this tab" },
  { id: "save", label: "Save", title: keys(`Save both files to ${place.home} as a new version (Ctrl+S)`) },
  { id: "undo", label: "Undo", title: keys("Undo (Ctrl+Z)") },
  { id: "redo", label: "Redo", title: keys("Redo (Ctrl+Shift+Z or Ctrl+Y)") },
  { id: "format", label: "Format", title: "Tidy the indentation. Shows what changes before applying" },
  { id: "reset", label: "Reset", title: "Put the starter file back in this tab (Undo brings your code back)" },
  { id: "find", label: "Find", title: keys("Find and replace (Ctrl+F)") },
  { id: "download", label: "Download", title: "Download this file to your device" },
];

/** The editor's buttons, using the site's Button. Scrolls sideways on narrow screens instead of wrapping. */
export function EditorToolbar({
  onAction,
  canUndo,
  canRedo,
  canSave,
  saving,
  className,
}: {
  onAction: (a: ToolbarAction) => void;
  canUndo: boolean;
  canRedo: boolean;
  canSave: boolean;
  saving: boolean;
  className?: string;
}) {
  const disabled: Partial<Record<ToolbarAction, boolean>> = { undo: !canUndo, redo: !canRedo, save: !canSave || saving };
  return (
    <div role="toolbar" aria-label="Editor" className={cn("flex gap-1.5 overflow-x-auto [scrollbar-width:thin]", className)}>
      {ACTIONS.map((a) => (
        <Button
          key={a.id}
          size="sm"
          variant={a.id === "save" ? "primary" : "outline"}
          className="shrink-0"
          title={a.title}
          disabled={disabled[a.id]}
          data-testid={`editor-${a.id}`}
          // Keep the cursor in the editor when a button is clicked with a mouse.
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => onAction(a.id)}
        >
          {a.id === "save" && saving ? "Saving…" : a.label}
        </Button>
      ))}
    </div>
  );
}
