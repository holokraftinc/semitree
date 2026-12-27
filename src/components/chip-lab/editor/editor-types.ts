/**
 * Types for the Chip Lab Verilog editor.
 *
 * The editor keeps its own state: nothing here is shared with the 3D labs, the learning platform or any other
 * Semitree tool, and its browser drafts live in their own IndexedDB database (see editor-storage.ts).
 */
import type { DraftBaseFields } from "./draft-base";

/** The two source files a Chip Lab design has, each in its own tab. */
export type EditorFileKind = "design" | "testbench";

export const EDITOR_FILE_KINDS: readonly EditorFileKind[] = ["design", "testbench"];

export const EDITOR_FILE_LABELS: Record<EditorFileKind, string> = {
  design: "Design",
  testbench: "Testbench",
};

/** Languages the editor can colour. SystemVerilog uses the Verilog mode, which knows its keywords. */
export type EditorLanguage = "verilog" | "systemverilog" | "vhdl";

/** The two files of a design: their paths in the saved design and their text. */
export type EditorFiles = Record<EditorFileKind, { path: string; text: string }>;

/**
 * A draft kept in this browser (IndexedDB), so a refresh or an accidental close loses nothing.
 * Never sent to a server: saving to the account is a separate, explicit action.
 */
export interface EditorDraft extends DraftBaseFields {
  /** Bumped when the stored shape changes; older shapes are ignored. */
  version: 1;
  /** Storage key: user id + design id, so two accounts on one browser never see each other's drafts. */
  key: string;
  files: EditorFiles;
  /** The tab that was open when the draft was written. */
  active: EditorFileKind;
  /** When the draft was written (ms since epoch). */
  updatedAt: number;
}

/** Where the work stands, shown next to the toolbar. */
export type SaveStatus =
  | { kind: "loading" }
  /** Matches the copy saved in the account. `auto`: it got there by autosave. */
  | { kind: "saved"; auto?: boolean }
  /** Changed, and the browser draft is about to be written. */
  | { kind: "unsaved" }
  /** Changed, and the change is kept in this browser's draft (not yet in the account). */
  | { kind: "draft"; at: number }
  | { kind: "saving"; auto?: boolean }
  /** The account copy changed elsewhere since this editor loaded it; nothing was saved (Chip Lab Phase 7). */
  | { kind: "conflict" }
  /** Browser storage refused the write (private mode, full disk, blocked). */
  | { kind: "error"; message: string };

/** Largest file the Open button accepts. Matches the account's per-file limit. */
export const MAX_OPEN_FILE_CHARS = 200_000;

/**
 * How a save to the account went (Chip Lab Phase 7). `true`/`false` are kept for older callers. "rebased": other files had
 * changed elsewhere; the page has put them into the editor, and what is there now is still to be saved.
 */
export type EditorSaveOutcome = "saved" | "conflict" | "error" | "rebased" | boolean;

/**
 * Lets the design page work with the editor's content (Chip Lab Phase 7): read both files for Save As and export,
 * load another copy (restore a version, take the copy saved elsewhere), and forget this browser's draft.
 */
export interface EditorController {
  getFiles(): EditorFiles | null;
  /** Replaces both tabs (as undoable edits) and treats these files as the copy saved in the account. */
  loadSaved(files: EditorFiles, message?: string): void;
  /**
   * Replaces the text of both tabs (as undoable edits) without treating it as saved: the work becomes unsaved
   * changes, like typing. Used by "Reset to template" (Chip Lab Phase 8). File names stay as they are.
   */
  loadFiles(text: Record<EditorFileKind, string>, message?: string): void;
  /** Marks these files as saved (the page saved them itself, e.g. "keep my version"). */
  markSaved(files: EditorFiles): void;
  /** Drops this design's browser draft and any pending autosave (e.g. after Save As moved the edits elsewhere). */
  dropDraft(): Promise<void>;
  readonly dirty: boolean;
}
