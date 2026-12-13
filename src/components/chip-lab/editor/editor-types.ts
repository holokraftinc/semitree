/**
 * Types for the Chip Lab Verilog editor.
 *
 * The editor keeps its own state: nothing here is shared with the 3D labs, the learning platform or any other
 * Semitree tool, and its browser drafts live in their own IndexedDB database (see editor-storage.ts).
 */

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
export interface EditorDraft {
  /** Bumped when the stored shape changes; older shapes are ignored. */
  version: 1;
  /** Storage key: user id + design id, so two accounts on one browser never see each other's drafts. */
  key: string;
  files: EditorFiles;
  /** The tab that was open when the draft was written. */
  active: EditorFileKind;
  /** When the draft was written (ms since epoch). */
  updatedAt: number;
  /** The saved design's updated_at when editing began, to spot a newer save from another device. */
  baseUpdatedAt: string | null;
}

/** Where the work stands, shown next to the toolbar. */
export type SaveStatus =
  | { kind: "loading" }
  /** Matches the copy saved in the account. */
  | { kind: "saved" }
  /** Changed, and the browser draft is about to be written. */
  | { kind: "unsaved" }
  /** Changed, and the change is kept in this browser's draft (not yet in the account). */
  | { kind: "draft"; at: number }
  | { kind: "saving" }
  /** Browser storage refused the write (private mode, full disk, blocked). */
  | { kind: "error"; message: string };

/** Largest file the Open button accepts. Matches the account's per-file limit. */
export const MAX_OPEN_FILE_CHARS = 200_000;
