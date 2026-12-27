/**
 * Types shared by the HDL workspace (Chip Lab Phase 1 of the design and verification environment) and the design
 * page that hosts it.
 */
import type { ProjectStore } from "../platform/project-store";
import type { DraftBase, DraftBaseFields } from "@/components/chip-lab/editor/draft-base";
import type { EditorSaveOutcome } from "@/components/chip-lab/editor/editor-types";
import type { SimulationResult } from "../simulation/simulation-types";

/** What the page can do with the workspace's content (save as, export, restore a version, conflicts). */
export interface WorkspaceController {
  /** Every file of the project as it is now (unsaved edits included), settings file included. */
  getFiles(): Record<string, string> | null;
  /** Replaces the whole project and treats it as the copy saved in the account. */
  loadSaved(files: Record<string, string>, message?: string): void;
  /** Replaces the whole project as unsaved changes (e.g. "Reset to template"). */
  loadFiles(files: Record<string, string>, message?: string): void;
  /**
   * Puts in what changed in the account, keeping the edits here: `files` becomes the project, `saved` is the account's copy,
   * and `moved` says which files got another name there ({ old: new }). Files that don't change keep their cursor and Undo.
   */
  rebase(files: Record<string, string>, saved: Record<string, string>, moved: Record<string, string>, message?: string): void;
  /** Marks these files as saved (the page saved them itself). */
  markSaved(files: Record<string, string>): void;
  /** Drops this project's browser draft and any pending autosave. */
  dropDraft(): Promise<void>;
  /** Saves now, as the Save button would. */
  save(): Promise<EditorSaveOutcome | "skipped">;
  readonly dirty: boolean;
  /** A save is on its way to the account. */
  readonly saving: boolean;
}

export interface HdlWorkspaceProps {
  store: ProjectStore;
  userId: string;
  designId: string;
  projectName: string;
  description: string;
  /** The design row's main language and top module (fallbacks when the settings name none). */
  language: string | null;
  rowTop: string | null;
  versionNumber: number;
  /** IndexedDB key for this user's draft of this design. */
  storageKey: string;
  /** The files as saved in the account. */
  saved: Record<string, string>;
  savedAt: string | null;
  /** The saved copy the workspace's text is based on (kept with each browser draft). */
  getBase: () => DraftBase;
  /** A restored draft was written from an older copy than the account's: the page asks what to keep. */
  onStaleDraft: (draft: DraftBaseFields) => void;
  createdAt: string | null;
  /** The owner as shown in the settings panel. */
  owner: string;
  /** Looks for a newer copy in the account. "updated": it was loaded. "conflict": there is one, but edits here aren't saved. */
  onRefresh: () => Promise<"same" | "updated" | "conflict" | "error">;
  /** The design's current revision (recorded with each run). */
  getRevision: () => number;
  onSave: (files: Record<string, string>, mode: "manual" | "auto") => Promise<EditorSaveOutcome>;
  autosave: boolean;
  controllerRef?: React.MutableRefObject<WorkspaceController | null>;
  onSimulationResult?: (result: SimulationResult, files: Record<string, string>) => void;
  /** Other unsaved changes on the page (such as a new simulation summary), so Save stays available. */
  externalDirty?: boolean;
  savedText?: string;
}
