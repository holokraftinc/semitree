/** Synchronization as the app's native side tells it (desktop/src-tauri/src/sync), in the words the pages use. */
import { DEFAULT_CONFIG, PROJECT_FILE, isHdl, parseConfig } from "@/features/chip-lab/workspace/project-files";
import type { ProjectView } from "@/features/chip-lab/workspace/project-build";
import type { ConflictKind } from "@/features/chip-lab/sync/merge";
import type { SyncState } from "./account";

export type Choice = "mine" | "theirs" | "both" | "merged";
/** `there` and `mine` name the two copies the person looked at: the choice is only carried out while both are the same. */
export interface Decision {
  choice: Choice;
  there: string | null;
  mine: string | null;
  text?: string;
}
export interface OpenConflict {
  file: string;
  path: string;
  kind: ConflictKind;
  here: string | null;
  there: string | null;
  /** Written down, and carried out as soon as it can be. */
  chosen: Choice | null;
}

export type ConnectionState = "local" | "sign-in" | "connecting" | "service" | "local-work" | "offline" | "paused" | "syncing" | "error" | "online";
export type Found = "fine" | "trouble" | "unreachable";
export type ServicePart = "auth" | "database" | "storage" | "notices";
export type ProjectState = "local-only" | "cloud-only" | "synced" | "pending" | "cloud-changes" | "conflict" | "error";

export interface Standing {
  id: string;
  name: string;
  state: ProjectState;
  pending: number;
  cloudChanges: boolean;
  offline: boolean;
  archived: boolean;
  trashed: boolean;
  folder: string | null;
  updatedAt: string;
  keepOffline: boolean;
  paused: boolean;
  message?: string | null;
  syncedAt?: string | null;
}
export type OperationStatus = "pending" | "uploading" | "downloading" | "committed" | "conflict" | "retry" | "failed" | "cancelled";
export interface Operation {
  id: string;
  project: string;
  projectName: string;
  type: string;
  path: string | null;
  previous: string | null;
  folder: string | null;
  baseRevision: number | null;
  bytes: number | null;
  modifiedAt: string;
  held: string | null;
  status: OperationStatus;
  tries: number;
  createdAt: string;
  attemptedAt: string | null;
  finishedAt: string | null;
  error: string | null;
}
export interface DeletedFile {
  id: number;
  project: string;
  projectName: string;
  path: string;
  bytes: number;
  source: string;
  deletedAt: string;
  sent: boolean;
}
export interface Overview {
  connection: { state: ConnectionState; parts: Partial<Record<ServicePart, Found>>; internet: boolean | null };
  paused: boolean;
  /** The project that is being synchronized at the moment. */
  working: string | null;
  projects: Standing[];
  operations: Operation[];
  states: SyncState[];
  deletedFiles: DeletedFile[];
  /** Projects of the account whose copy to this Mac isn't finished. */
  copying: string[];
  repairedAt: string | null;
  device: string | null;
  lastSynchronized: string | null;
}

export type Piece =
  | { kind: "same"; text: string }
  | { kind: "mine"; base: string; mine: string }
  | { kind: "theirs"; base: string; theirs: string }
  | { kind: "both"; base: string; mine: string }
  | { kind: "conflict"; base: string; mine: string; theirs: string };
export type NoMerge = "overlap" | "no-base" | "generated" | "deleted" | "binary" | "size";
interface Copy {
  path: string | null;
  text: string | null;
  revision: number | null;
}
export interface ConflictDetail {
  project: string;
  file: string;
  path: string;
  kind: ConflictKind;
  mine: Copy & { sha256: string | null; modifiedAt: string | null };
  theirs: Copy & { sha256: string | null; modifiedAt: string | null; revisionId: string | null; client: string | null };
  base: Copy & { revisionId: string | null };
  foundAt: string;
  /** A merged text that was chosen before. */
  draft: string | null;
  merge: { clean: boolean; why: NoMerge | null; pieces: Piece[] };
}

type Tone = "neutral" | "info" | "success" | "warning" | "danger";
/** Ten different things that are easily taken for "online" and "offline". */
export const CONNECTION: Record<ConnectionState, { title: string; text: string; tone: Tone }> = {
  local: { title: "Not signed in", text: "Your projects are on this Mac only. Sign in to keep some of them in your Semitree account too.", tone: "neutral" },
  "sign-in": { title: "Sign in again", text: "Your session has ended. Your work goes on here, and what you change is sent when you have signed in again.", tone: "warning" },
  connecting: { title: "Connecting", text: "Asking Semitree's service.", tone: "info" },
  service: { title: "Semitree's service has a problem", text: "The internet works, but Semitree's service doesn't answer as it should. Your work goes on here, and the app keeps trying.", tone: "warning" },
  "local-work": { title: "Offline, with work to send", text: "Semitree can't be reached. Your changes are kept on this Mac and are sent when the connection is back.", tone: "info" },
  offline: { title: "Offline", text: "Semitree can't be reached. Everything on this Mac works as usual.", tone: "neutral" },
  paused: { title: "Sync is paused", text: "Nothing is sent or received. Your changes are still written down, to be sent later.", tone: "neutral" },
  syncing: { title: "Syncing", text: "Sending and receiving changes.", tone: "info" },
  error: { title: "Some of it couldn't be synced", text: "The connection is fine. See below what needs you.", tone: "warning" },
  online: { title: "Online and signed in", text: "Changes are sent and received by themselves.", tone: "success" },
};
export const PART: Record<ServicePart, string> = { auth: "Sign-in", database: "Projects", storage: "Large files", notices: "Live notices" };
export const FOUND: Record<Found, string> = { fine: "working", trouble: "has a problem", unreachable: "can't be reached" };

export const PROJECT_STATE: Record<ProjectState, { label: string; tone: Tone; title: string }> = {
  "local-only": { label: "On this Mac only", tone: "neutral", title: "Your account has no copy of this project" },
  "cloud-only": { label: "In your account only", tone: "neutral", title: "Not on this Mac, so it can't be opened offline until you copy it here" },
  synced: { label: "Synced", tone: "success", title: "This Mac and your account have the same" },
  pending: { label: "Changes to send", tone: "info", title: "Changed here, and not in your account yet" },
  "cloud-changes": { label: "Changes to receive", tone: "info", title: "Your account has newer files than this Mac" },
  conflict: { label: "Conflict", tone: "warning", title: "Changed here and elsewhere. Both copies are kept until you choose" },
  error: { label: "Sync error", tone: "danger", title: "See the Sync Centre" },
};

export const OPERATION_STATUS: Record<OperationStatus, string> = { pending: "Pending", uploading: "Uploading", downloading: "Downloading", committed: "Done", conflict: "Conflict", retry: "Trying again", failed: "Failed", cancelled: "Cancelled" };
const TYPE: Record<string, string> = {
  "create-project": "New project",
  settings: "Project name and description",
  trash: "Project to the trash",
  restore: "Project out of the trash",
  add: "New file",
  update: "Changed",
  rename: "Renamed",
  move: "Moved",
  delete: "Deleted",
  download: "To receive",
};
export const operationText = (o: Pick<Operation, "type">) => TYPE[o.type] ?? o.type;

export const WHAT: Record<ConflictKind, string> = {
  "changed-both": "Changed here and on another device",
  "renamed-both": "Given two different names",
  "deleted-there": "Changed here, deleted on another device",
  "deleted-here": "Deleted here, changed on another device",
  "same-name": "Two different files with this name",
};
/** The choices for a conflict in its own words. A merge needs two texts, and two names for one file can't both stay. */
export function choicesFor(kind: ConflictKind): { choice: "mine" | "theirs" | "both"; label: string; text: string }[] {
  if (kind === "renamed-both")
    return [
      { choice: "mine", label: "Keep Local", text: "The file gets this Mac's name everywhere." },
      { choice: "theirs", label: "Keep Cloud", text: "The file gets the account's name everywhere." },
    ];
  if (kind === "deleted-there")
    return [
      { choice: "mine", label: "Keep Local", text: "The file stays, and comes back in your account." },
      { choice: "theirs", label: "Keep Cloud", text: "It is deleted here too. For 30 days the Sync Centre can bring it back." },
    ];
  if (kind === "deleted-here")
    return [
      { choice: "mine", label: "Keep Local", text: "It is deleted in your account too. Its last version stays in the history." },
      { choice: "theirs", label: "Keep Cloud", text: "The file comes back here, with the other device's changes." },
    ];
  return [
    { choice: "mine", label: "Keep Local", text: "This Mac's text is used everywhere. The account's stays in the version history." },
    { choice: "theirs", label: "Keep Cloud", text: "The account's text is used here too. This Mac's stays in the version history." },
    { choice: "both", label: "Save Both as Separate Files", text: "The account's keeps the name, and this Mac's is saved beside it." },
  ];
}
export const CHOSEN: Record<Choice, string> = { mine: "Keep Local", theirs: "Keep Cloud", both: "Save Both", merged: "The merged text" };

/** Why the app doesn't put two copies together by itself. */
export const NO_MERGE: Record<NoMerge, string> = {
  overlap: "Both changed the same lines. Choose for each of those places, then read the whole file.",
  "no-base": "There is no version that both copies were made from, so which lines are new can't be told. You can still write the merged text yourself.",
  generated: "A tool wrote this file. Half of one result and half of another is neither, so choose one of them and make the file again.",
  deleted: "One side deleted the file, so there are no two texts to merge.",
  binary: "This isn't text, so its lines can't be merged.",
  size: "This file is too large to be merged here.",
};
export const canMerge = (why: NoMerge | null) => why === null || why === "overlap" || why === "no-base";

export type PieceChoice = "mine" | "theirs" | "mine-theirs" | "theirs-mine" | "base";
/** A last line without an end would run into what comes after it. */
const joined = (a: string, b: string) => (a && b && !a.endsWith("\n") ? `${a}\n${b}` : a + b);
/** The merged text, or null while a place that both changed has no answer. `picks` goes by the piece's number. */
export function assemble(pieces: Piece[], picks: Record<number, PieceChoice>): string | null {
  let out = "";
  for (const [i, p] of pieces.entries()) {
    const pick = picks[i];
    if (p.kind === "same") out = joined(out, p.text);
    else if (pick === "base") out = joined(out, p.base);
    else if (p.kind === "mine" || p.kind === "both") out = joined(out, p.mine);
    else if (p.kind === "theirs") out = joined(out, p.theirs);
    else if (!pick) return null;
    else out = joined(out, pick === "mine" ? p.mine : pick === "theirs" ? p.theirs : pick === "mine-theirs" ? joined(p.mine, p.theirs) : joined(p.theirs, p.mine));
  }
  return out;
}

/** What makes a merged text unusable, whatever the file is for. Null: nothing. */
export function mergedProblem(path: string, text: string): string | null {
  const marks = text.split("\n").findIndex((l) => /^(<{7}|>{7}|\|{7})( |$)|^={7}$/.test(l));
  if (marks >= 0) return `Line ${marks + 1} is a conflict mark. Take the marks out.`;
  if (/\0/.test(text)) return "It has characters a source file can't have.";
  if (path === PROJECT_FILE) {
    try {
      const v: unknown = JSON.parse(text);
      if (!v || typeof v !== "object" || Array.isArray(v)) return "The project's settings have to be one JSON object.";
    } catch (e) {
      return `The project's settings aren't valid JSON: ${e instanceof Error ? e.message : e}`;
    }
  }
  return null;
}
export const isCompiled = (path: string) => isHdl(path) && !/\.vhdl?$/i.test(path);

/** The project as it would be with the merged text in it. */
export function withMerged(p: { files: Record<string, string>; top_module?: string | null; language?: string | null }, was: string | null, path: string, text: string): ProjectView {
  const files = { ...p.files };
  if (was && was !== path) delete files[was];
  files[path] = text;
  return { files, config: files[PROJECT_FILE] ? parseConfig(files[PROJECT_FILE]) : DEFAULT_CONFIG, rowTop: p.top_module, language: p.language };
}
