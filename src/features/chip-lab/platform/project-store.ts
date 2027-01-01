/**
 * Where Chip Lab keeps projects, versions and runs. The interface below is all the shared workspace knows about
 * storage: the website uses the account (cloud-store.ts), the Mac app uses the Mac's own disk (desktop/web).
 * Answers keep the shape the pages already read: `data`, or an `error` with a message.
 */
import type { DesignListRow, DesignRow, NewDesign, SaveMode, SaveResult, VersionListRow, VersionRow } from "../projects/DesignRepository";
import type { SimulationSummary } from "../projects/DesignStorage";
import type { MergeConflict } from "../sync/merge";
import type { NewRun, RecordOutcome, RunAssertionRow, RunCoverageRow, RunFiles, RunListRow } from "../workspace/run-history";

export interface Answer<T> {
  data: T | null;
  error: { message: string } | null;
}

export type TrashRow = DesignListRow & { deleted_at: string | null };
export type StoredRunAssertion = Pick<RunAssertionRow, "file" | "line" | "label" | "kind" | "status" | "pass_count" | "fail_count" | "message">;

export interface DesignPatch {
  name?: string;
  description?: string;
  files?: Record<string, string>;
  top?: string;
  /** null clears the stored summary. */
  simulationSummary?: SimulationSummary | null;
  label?: string;
  /** Also keeps the copy this one replaces in the version history: the person chose theirs after a conflict. */
  keepReplaced?: boolean;
}

/** The account's newest copy of a project next to the one an editor started from (sync/merge.ts). */
export interface Comparison {
  /** The newest copy. */
  latest: DesignRow;
  /**
   * Puts an editor's files together with it. Without `prefer`, a file that both sides changed is listed in `conflicts`, and
   * `files` is only of use when there are none. `moved` are the files that have another name there: { old: new }.
   */
  merge(files: Record<string, string>, prefer?: "mine"): { files: Record<string, string>; conflicts: MergeConflict[]; moved: Record<string, string> };
}

/** Synthesis results, where they are kept. */
export interface SynthesisHistory {
  /** Newest first. */
  list(designId: string): Promise<Answer<RunListRow[]>>;
  readNetlist(runId: string): Promise<Uint8Array | null>;
}

export interface ProjectStore {
  /** Only the Mac app keeps synthesis results, and the runs of the simple view (run-keeper.ts). The account's tables hold neither. */
  synthesis?: SynthesisHistory;

  listDesigns(): Promise<Answer<DesignListRow[]>>;
  listTrash(): Promise<Answer<TrashRow[]>>;
  getDesign(id: string): Promise<Answer<DesignRow>>;
  /** The stored revision, without reading the files again. Null when it can't be told. */
  latestRevision(id: string): Promise<number | null>;
  createDesign(design: NewDesign): Promise<Answer<{ id: string }>>;
  /** Saves only if the project is still at `expectedRevision`; otherwise answers "conflict" and writes nothing. */
  saveDesign(id: string, expectedRevision: number, mode: SaveMode, patch: DesignPatch): Promise<SaveResult>;
  /** `seen` is the name that was shown when the person changed it: if it is another by now, theirs isn't put over it. */
  renameDesign(id: string, name: string, description?: string, seen?: string): Promise<{ status: "saved"; revision: number; updated_at: string; name: string } | { status: "not_found" } | { status: "error"; message: string }>;
  /** What changed elsewhere since `baseRevision`. Null when the store can't tell; then the person chooses between whole copies. */
  compare?(id: string, baseRevision: number): Promise<Comparison | null>;
  /** The editor renamed a file: it is the same file when it is saved, also if its text changes too. */
  noteRename?(id: string, from: string, to: string): void;
  /** Calls `look` when a project may have changed elsewhere (null: any). Only a hint, which may be missed. */
  watch?(look: (project: { id: string; revision: number } | null) => void): () => void;
  /** Answers with the copy's id. */
  duplicateDesign(id: string): Promise<Answer<string>>;
  /** Moves a project to the trash or back. Answers why it failed, or null. */
  trashDesign(id: string, trash: boolean): Promise<string | null>;
  purgeDesign(id: string, confirmName: string, keepReports: boolean): Promise<{ error: string } | { reportsKept: number }>;

  listVersions(designId: string): Promise<Answer<VersionListRow[]>>;
  getVersion(versionId: string): Promise<Answer<VersionRow>>;
  restoreVersion(versionId: string, expectedRevision: number): Promise<SaveResult>;

  recordRun(designId: string, run: NewRun, log: string, runId?: string, files?: RunFiles): Promise<RecordOutcome>;
  listRuns(designId: string): Promise<Answer<RunListRow[]>>;
  getRun(designId: string, runId: string): Promise<Answer<RunListRow>>;
  latestRunId(designId: string): Promise<Answer<string>>;
  listRunAssertions(runId: string): Promise<Answer<StoredRunAssertion[]>>;
  listRunCoverage(runId: string): Promise<Answer<RunCoverageRow[]>>;
  listDesignCoverage(designId: string): Promise<Answer<RunCoverageRow[]>>;
  /** The path is the one stored with the run (log_path, wave_path, inputs_path). */
  readRunLog(path: string): Promise<string | null>;
  readRunWave(path: string): Promise<Uint8Array | null>;
  readRunInputs(path: string): Promise<Uint8Array | null>;
  deleteRun(run: Pick<RunListRow, "id" | "log_path" | "wave_path" | "inputs_path">): Promise<{ error: { message: string } | null }>;
}
