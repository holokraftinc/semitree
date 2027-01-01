/**
 * The synchronization service as every client sees it: the requests and answers of the functions in migration
 * 20261227002500_chip_lab_sync.sql. docs/CHIP_LAB_SYNC.md describes the rules; the Mac app's side is
 * desktop/src-tauri/src/sync/. A change here is a change there and in the database.
 */

/** Why something wasn't done. The first group comes from the database, the second from this client. */
export type SyncErrorCode =
  | "not_found"
  /** A student's working copy for a course or an examination: it is only on the website, and this service leaves it alone. */
  | "not_synced"
  | "project_deleted"
  | "project_exists"
  | "id_taken"
  | "unknown_device"
  | "device_mismatch"
  | "operation_mismatch"
  | "revision_unknown"
  | "invalid_change"
  | "invalid_path"
  | "path_taken"
  | "hash_mismatch"
  | "content_missing"
  | "limit_exceeded"
  | "rate_limited"
  // ---
  | "unavailable"
  | "signed_out"
  | "offline"
  | "server";

export interface SyncFailure {
  status: "error";
  code: SyncErrorCode;
  message: string;
}

export type SourceClient = "web" | "macos" | "other";

/** A file as it is in one manifest. */
export interface ManifestFile {
  file_id: string;
  revision_id: string;
  path: string;
  /** SHA-256 of the file's bytes (UTF-8 for text), in lower-case hex. */
  sha256: string;
  bytes: number;
  /** Null for text. Otherwise the object in the private bucket chip-lab-sources. */
  storage_path: string | null;
}

export interface Manifest {
  status: "ok";
  project_id: string;
  manifest_id: string;
  parent_id: string | null;
  revision: number;
  current_revision: number;
  name: string;
  description: string;
  kind: string;
  language: string;
  top_module: string | null;
  template_id: string | null;
  deleted_at: string | null;
  version_number: number;
  updated_at: string;
  /** The project's own settings file, parsed: include directories, defines, folders, simulations. */
  settings: unknown;
  /** In the order of their paths (by bytes). */
  files: ManifestFile[];
  tree_sha256: string;
  device_id: string | null;
  source_client: SourceClient;
  operation_id: string | null;
  git_commit: string | null;
  created_at: string;
}

export interface ChangedFile extends ManifestFile {
  deleted: boolean;
  deleted_at: string | null;
  device_id: string | null;
  source_client: SourceClient;
  project_revision: number;
  /** What the asking client had. Null for a file it didn't. */
  previous: { revision_id: string; path: string; sha256: string } | null;
}

export interface Changes {
  status: "ok";
  project_id: string;
  since: number;
  revision: number;
  deleted_at: string | null;
  files: ChangedFile[];
}

export interface Download {
  status: "ok";
  files: (ManifestFile & { content: string | null })[];
}

/** Each names the revision it was made from. base_revision_id is null for a new file. */
export type FileChange =
  | { op: "put"; file_id: string; revision_id: string; base_revision_id: string | null; path: string; sha256: string; content?: string }
  | { op: "put"; file_id: string; revision_id: string; base_revision_id: string | null; path: string; sha256: string; bytes: number; storage_path: string }
  | { op: "rename"; file_id: string; revision_id: string; base_revision_id: string; path: string }
  | { op: "delete"; file_id: string; revision_id: string; base_revision_id: string };

export interface CommitSettings {
  mode?: "save" | "autosave";
  label?: string;
  name?: string;
  description?: string;
  top_module?: string;
  /** Null clears the stored summary. */
  simulation_summary?: unknown;
  git_commit?: string;
  /** Also keeps the copy this one replaces in the version history. */
  keep_replaced?: true;
  /** These two only without file changes. */
  trashed?: boolean;
  restore_version?: string;
}

export interface Committed {
  status: "committed";
  project_id: string;
  revision: number;
  manifest_id: string;
  tree_sha256: string;
  name: string;
  updated_at: string;
  version_number: number;
  version_created: boolean;
  deleted_at: string | null;
  files: { file_id: string; revision_id: string; path: string; sha256: string; storage_path: string | null; deleted: boolean }[];
  /** The operation had been carried out before; this is the answer it got then. */
  replayed?: true;
}

export type CommitConflict =
  | { status: "conflict"; code: "stale_base"; base_revision: number; revision: number; updated_at: string; version_number: number; manifest_id: string; changes: ChangedFile[] }
  | {
      status: "conflict";
      code: "stale_file";
      base_revision: number;
      revision: number;
      updated_at: string;
      version_number: number;
      files: { file_id: string; path: string; code: "file_changed" | "file_deleted"; base_revision_id: string | null; revision_id: string; sha256: string; deleted_at: string | null }[];
    };

export interface NewProject {
  name: string;
  language: string;
  description?: string;
  top_module?: string | null;
  template_id?: string | null;
  simulation_summary?: unknown;
  git_commit?: string;
}

export interface Reconciled {
  status: "ok";
  /** Projects at another revision than the device named, and those it didn't name. */
  projects: { project_id: string; name: string; language: string; kind: string; revision: number; updated_at: string; deleted_at: string | null; known_revision: number | null }[];
  /** Named by the device, and not in the account any more. */
  gone: string[];
}

export type OperationState = { status: "ok"; state: "unknown" } | { status: "ok"; state: "committed"; response: Committed; committed_at: string };

/** The realtime notice on the private topic "chip-lab:<user id>". It may be missed: it only says when to look. */
export interface ProjectChangedNotice {
  project_id: string;
  revision: number;
  device_id: string | null;
}
