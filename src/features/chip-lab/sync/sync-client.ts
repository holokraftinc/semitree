/**
 * The website's side of the synchronization service (contract.ts, docs/CHIP_LAB_SYNC.md).
 *
 * Every write names the revision it was made from and carries an operation id. If the answer to a write is lost, the same
 * operation is sent again or asked about, so it is never carried out twice; if the account has moved on, nothing is written
 * and the caller gets a conflict. Nothing here decides who may do what: the database does.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";
import { sha256Hex } from "../project-workspace/file-types";
import type {
  Changes,
  CommitConflict,
  CommitSettings,
  Committed,
  Download,
  FileChange,
  Manifest,
  ManifestFile,
  NewProject,
  OperationState,
  ProjectChangedNotice,
  Reconciled,
  SyncErrorCode,
  SyncFailure,
} from "./contract";
import { deviceId, deviceName } from "./device";
import { identify, type FileState } from "./merge";

type Client = SupabaseClient<Database>;
type Answer<T> = T | SyncFailure;
type FunctionName = Extract<keyof Database["public"]["Functions"], `chip_lab_sync_${string}`>;

/** As long as a request may take on a slow connection, repeats included; the page gives up on a save a little later. */
const ANSWER_MS = 26_000;
const RETRY_MS = [500, 2000];
/** What one download call takes (chip_lab_sync_download). */
const DOWNLOAD_FILES = 64;
const DOWNLOAD_BYTES = 4_000_000;

const failure = (code: SyncErrorCode, message: string): SyncFailure => ({ status: "error", code, message });
export const isFailure = (a: { status: string }): a is SyncFailure => a.status === "error";
/** Worth sending again as it is: nobody knows whether it arrived. */
const unanswered = (a: { status: string }) => isFailure(a) && (a.code === "offline" || a.code === "server");
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
const textHash = (text: string) => sha256Hex(text);

/** SHA-256 over "<path>\n<sha256>\n" of every file, in the order of the paths' bytes. File names are plain ASCII. */
export async function treeHash(files: { path: string; sha256: string }[]): Promise<string> {
  const sorted = [...files].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return textHash(sorted.map((f) => `${f.path}\n${f.sha256}\n`).join(""));
}

interface CommitRequest {
  p_operation: string;
  p_device: string;
  p_project: string;
  p_base_revision: number;
  p_changes: FileChange[];
  p_settings: CommitSettings;
}

export interface SaveFiles {
  files?: Record<string, string>;
  settings?: CommitSettings;
}
/** A deleted file: its id, and the revision that marks the deletion. */
export interface Revived {
  file_id: string;
  revision_id: string;
}
export type SaveAnswer = Committed | CommitConflict | SyncFailure;

export class SyncClient {
  private readonly device = deviceId();
  private registered: Promise<Answer<{ status: "ok" }>> | null = null;
  /** The newest manifests read or committed, by project. A few are enough: the base of the open editor and the one after. */
  private readonly manifests = new Map<string, Manifest>();
  /** A commit whose answer never came, by project. It may have been carried out. */
  private readonly open = new Map<string, CommitRequest>();
  /** { new name: name in the base } of files renamed here since the last commit, by project. */
  private readonly renamed = new Map<string, Record<string, string>>();
  /** Files that were deleted elsewhere and are to be kept here, by project and path: the next commit brings the same file back. */
  private readonly revived = new Map<string, Record<string, Revived>>();
  /** Projects that the service leaves alone (not_synced). They stay that way, so it is asked once. */
  private readonly apart = new Map<string, SyncFailure>();
  /** One commit of a project at a time. */
  private readonly queue = new Map<string, Promise<unknown>>();

  constructor(private readonly db: Client) {}

  // ------------------------------------------------------------------ talking to the database

  private async once<T extends { status: string }>(name: FunctionName, args: object, until: number): Promise<Answer<T>> {
    const stop = new AbortController();
    const timer = setTimeout(() => stop.abort(), until - Date.now());
    try {
      const { data, error, status } = await this.db.rpc(name, args as never).abortSignal(stop.signal);
      if (!error) return (data as unknown as T | null) ?? failure("server", "The account gave no answer.");
      if (error.code === "PGRST202" || (status === 404 && !error.code)) return failure("unavailable", "This account's database can't synchronize yet.");
      if (status === 401 || error.code === "PGRST301" || error.code === "42501") return failure("signed_out", "Sign in again to save to your account.");
      if (status === 0 || !status) return failure("offline", "The account couldn't be reached.");
      return failure(status >= 500 ? "server" : "invalid_change", error.message);
    } catch (e) {
      return failure("offline", String(e));
    } finally {
      clearTimeout(timer);
    }
  }

  /** Every operation here may be sent twice: reading changes nothing, and writing has an operation id. */
  private async call<T extends { status: string }>(name: FunctionName, args: object): Promise<Answer<T>> {
    const until = Date.now() + ANSWER_MS;
    let answer = await this.once<T>(name, args, until);
    if (isFailure(answer) && answer.code === "signed_out") {
      // The session ran out while the page slept. If it can be renewed, nobody has to notice.
      const { data } = await this.db.auth.refreshSession().catch(() => ({ data: { session: null } }));
      if (data.session) answer = await this.once<T>(name, args, until);
    }
    for (const ms of RETRY_MS) {
      if (!unanswered(answer) || Date.now() + ms + 1000 > until) break;
      await pause(ms);
      answer = await this.once<T>(name, args, until);
    }
    return answer;
  }

  /** A write, by a device that the account knows. */
  private async write<T extends { status: string }>(name: FunctionName, args: object): Promise<Answer<T>> {
    for (let again = false; ; again = true) {
      this.registered ??= this.call("chip_lab_sync_register_device", { p_device: this.device, p_platform: "web", p_name: deviceName() });
      const known = await this.registered;
      if (isFailure(known)) {
        this.registered = null;
        return known;
      }
      const answer = await this.call<T>(name, args);
      // Forgotten: an account keeps its hundred latest devices.
      if (again || !isFailure(answer) || answer.code !== "unknown_device") return answer;
      this.registered = null;
    }
  }

  // ------------------------------------------------------------------ reading

  /** What a project consists of, now or at an earlier revision. */
  async manifest(project: string, revision?: number): Promise<Answer<Manifest>> {
    const kept = this.apart.get(project) ?? (revision !== undefined ? this.manifests.get(`${project} ${revision}`) : undefined);
    if (kept) return kept;
    const m = await this.call<Manifest>("chip_lab_sync_manifest", { p_project: project, ...(revision !== undefined ? { p_revision: revision } : {}) });
    if (!isFailure(m)) this.keep(m);
    else if (m.code === "not_synced") this.apart.set(project, m);
    return m;
  }
  private keep(m: Manifest) {
    this.manifests.set(`${m.project_id} ${m.revision}`, m);
    const oldest = [...this.manifests.keys()];
    if (oldest.length > 12) this.manifests.delete(oldest[0]);
  }

  changes(project: string, since: number) {
    return this.call<Changes>("chip_lab_sync_changes", { p_project: project, p_since: since });
  }

  /** The texts of file revisions, by revision id, each checked against its hash. Large stored files are left out. */
  async texts(project: string, files: ManifestFile[]): Promise<Map<string, string> | SyncFailure> {
    const out = new Map<string, string>();
    const wanted = files.filter((f) => f.storage_path === null);
    while (wanted.length) {
      let bytes = 0;
      const batch: ManifestFile[] = [];
      while (wanted.length && batch.length < DOWNLOAD_FILES && (!batch.length || bytes + wanted[0].bytes <= DOWNLOAD_BYTES)) {
        bytes += wanted[0].bytes;
        batch.push(wanted.shift()!);
      }
      const got = await this.call<Download>("chip_lab_sync_download", { p_project: project, p_revisions: batch.map((f) => f.revision_id) });
      if (isFailure(got)) return got;
      for (const f of got.files) if (f.content !== null && (await textHash(f.content)) === f.sha256) out.set(f.revision_id, f.content);
      const missing = batch.find((f) => !out.has(f.revision_id));
      if (missing) return failure("content_missing", `The account's copy of ${missing.path} couldn't be read.`);
    }
    return out;
  }

  /** A project's text files at a revision, with their ids: one side of a merge. */
  async filesAt(project: string, revision?: number): Promise<{ manifest: Manifest; files: FileState[] } | SyncFailure> {
    const manifest = await this.manifest(project, revision);
    if (isFailure(manifest)) return manifest;
    const texts = await this.texts(project, manifest.files);
    if (!(texts instanceof Map)) return texts;
    return { manifest, files: manifest.files.filter((f) => f.storage_path === null).map((f) => ({ id: f.file_id, path: f.path, content: texts.get(f.revision_id)! })) };
  }

  /** Of the projects in `known` ({ project id: revision }), and those that aren't: which are to be looked at. */
  reconcile(known: Record<string, number>) {
    return this.call<Reconciled>("chip_lab_sync_reconcile", { p_known: known });
  }

  operation(id: string) {
    return this.call<OperationState>("chip_lab_sync_operation", { p_operation: id });
  }

  acknowledge(project: string, revision: number) {
    return this.write<{ status: "ok"; revision: number }>("chip_lab_sync_ack", { p_device: this.device, p_project: project, p_revision: revision });
  }

  // ------------------------------------------------------------------ writing

  /** Files of this project that were renamed in the editor since they were last saved: { new name: old name }. */
  renames(project: string): Record<string, string> {
    return { ...this.renamed.get(project) };
  }
  setRenames(project: string, notes: Record<string, string>) {
    this.renamed.set(project, notes);
  }
  noteRename(project: string, from: string, to: string) {
    const notes = { ...this.renamed.get(project) };
    const first = notes[from] ?? from;
    delete notes[from];
    if (first !== to) notes[to] = first;
    this.renamed.set(project, notes);
  }

  setRevived(project: string, files: Record<string, Revived>) {
    this.revived.set(project, files);
  }

  async create(project: NewProject, files: Record<string, string>): Promise<Answer<Committed>> {
    const list = await Promise.all(Object.entries(files).map(async ([path, content]) => ({ file_id: crypto.randomUUID(), revision_id: crypto.randomUUID(), path, sha256: await textHash(content), content })));
    return this.write<Committed>("chip_lab_sync_create", { p_operation: crypto.randomUUID(), p_device: this.device, p_id: crypto.randomUUID(), p_project: project, p_files: list });
  }

  /** Commits what differs between `files` and the project at `base`, all of it or nothing. */
  save(project: string, base: number, { files, settings = {} }: SaveFiles): Promise<SaveAnswer> {
    const run = (this.queue.get(project) ?? Promise.resolve()).then(() => this.saveNow(project, base, files, settings));
    this.queue.set(project, run.catch(() => {}));
    return run;
  }

  private async saveNow(project: string, base: number, files: Record<string, string> | undefined, settings: CommitSettings, again = true): Promise<SaveAnswer> {
    // An earlier commit got no answer. If it was carried out, the project is where that commit left it, not at `base`.
    const own = await this.settleOpen(project, base);
    if (typeof own !== "number") return own;
    const notes = this.renames(project);
    this.renamed.delete(project);
    const answer = await this.commitOnce(project, own, files, notes, settings);
    if (answer.status !== "committed") {
      // The renames still have to be told, those made meanwhile on top of them.
      const later = this.renames(project);
      const merged = { ...notes };
      for (const [to, from] of Object.entries(later)) {
        merged[to] = notes[from] ?? from;
        if (!(from in later)) delete merged[from];
      }
      this.renamed.set(project, merged);
    }
    // Files that aren't what the manifest of the very same revision says: this page's copy of that manifest is wrong.
    if (answer.status === "conflict" && answer.revision === own && again && this.manifests.delete(`${project} ${own}`)) return this.saveNow(project, own, files, settings, false);
    if (answer.status === "conflict" && this.open.has(project)) {
      // The lost commit arrived after all, just before this one.
      const settled = await this.settleOpen(project, base);
      if (typeof settled !== "number") return settled;
      if (settled === answer.revision) return this.saveNow(project, settled, files, settings);
    }
    return answer;
  }

  /** The revision to go on from: `base`, or the one an unanswered commit from `base` turns out to have made. */
  private async settleOpen(project: string, base: number): Promise<number | SyncFailure> {
    const request = this.open.get(project);
    if (!request) return base;
    const state = await this.operation(request.p_operation);
    if (isFailure(state)) return state;
    // "unknown" is not "never": it may still be on its way, so it is kept until something newer is committed.
    return state.state === "committed" && request.p_base_revision === base ? state.response.revision : base;
  }

  private async commitOnce(project: string, base: number, files: Record<string, string> | undefined, renamed: Record<string, string>, settings: CommitSettings): Promise<SaveAnswer> {
    let changes: FileChange[] = [];
    if (files) {
      const m = await this.manifest(project, base);
      if (isFailure(m)) return m;
      changes = await changesOf(m, files, renamed, this.revived.get(project));
    }
    const request: CommitRequest = { p_operation: crypto.randomUUID(), p_device: this.device, p_project: project, p_base_revision: base, p_changes: changes, p_settings: settings };
    const answer = await this.write<Committed | CommitConflict>("chip_lab_sync_commit", request);
    if (unanswered(answer)) this.open.set(project, request);
    else if (answer.status === "committed") {
      this.open.delete(project);
      if (files) this.revived.delete(project);
      await this.keepCommitted(base, request.p_changes, answer);
    }
    return answer;
  }

  /**
   * The new manifest follows from the one before and the changes: the next save needn't read it. Not so when the account
   * changed more than was sent (restoring a version), which the hash of the tree shows; then it is read when it is needed.
   */
  private async keepCommitted(base: number, changes: FileChange[], done: Committed) {
    const before = this.manifests.get(`${done.project_id} ${base}`);
    if (!before) return;
    const touched = new Map(done.files.map((f) => [f.file_id, f]));
    const sizes = new Map(changes.map((c) => [c.file_id, c.op === "put" && "content" in c ? new Blob([c.content!]).size : before.files.find((f) => f.file_id === c.file_id)?.bytes]));
    const files = [
      ...before.files.filter((f) => !touched.has(f.file_id)),
      ...done.files.filter((f) => !f.deleted).map((f) => ({ file_id: f.file_id, revision_id: f.revision_id, path: f.path, sha256: f.sha256, bytes: sizes.get(f.file_id) ?? 0, storage_path: f.storage_path })),
    ];
    if ((await treeHash(files)) !== done.tree_sha256) return;
    this.keep({ ...before, ...{ manifest_id: done.manifest_id, parent_id: before.manifest_id, revision: done.revision, current_revision: done.revision, name: done.name, updated_at: done.updated_at, version_number: done.version_number, tree_sha256: done.tree_sha256, deleted_at: done.deleted_at }, files });
  }

  /** The hash of the project's tree with these texts in it, as the account would work it out: it ties a run to its sources. */
  async treeOf(project: string, revision: number, files: Record<string, string>): Promise<string | null> {
    const m = await this.manifest(project, revision);
    if (isFailure(m)) return null;
    const texts = await Promise.all(Object.entries(files).map(async ([path, text]) => ({ path, sha256: await textHash(text) })));
    return treeHash([...texts, ...m.files.filter((f) => f.storage_path !== null)]);
  }

  get id() {
    return this.device;
  }

  // ------------------------------------------------------------------ notices

  /**
   * Calls `look` when the account says that a project changed on another device, and once whenever the connection is there
   * (again), because notices sent in between are lost. Only the account's own notices can be received.
   */
  watch(userId: string, look: (notice: ProjectChangedNotice | null) => void): () => void {
    const channel = this.db
      .channel(`chip-lab:${userId}`, { config: { private: true } })
      .on("broadcast", { event: "project_changed" }, ({ payload }) => {
        const n = payload as ProjectChangedNotice;
        if (n?.device_id !== this.device) look(n);
      })
      .subscribe((state) => state === "SUBSCRIBED" && look(null));
    return () => void this.db.removeChannel(channel);
  }
}

/** The changes that turn the manifest's text files into `files`. */
export async function changesOf(m: Manifest, files: Record<string, string>, renamed: Record<string, string> = {}, revived: Record<string, Revived> = {}): Promise<FileChange[]> {
  const before = new Map(m.files.filter((f) => f.storage_path === null).map((f) => [f.file_id, f]));
  const hashes: Record<string, string> = {};
  await Promise.all(Object.entries(files).map(async ([path, text]) => (hashes[path] = await textHash(text))));
  const now = identify([...before.values()].map((f) => ({ id: f.file_id, path: f.path, content: f.sha256 })), hashes, renamed);
  const changes: FileChange[] = [];
  for (const f of now) {
    const was = before.get(f.id);
    const back = was ? undefined : revived[f.path];
    before.delete(f.id);
    if (was?.sha256 === f.content && was.path === f.path) continue;
    const ids = { file_id: back?.file_id ?? f.id, revision_id: crypto.randomUUID(), path: f.path };
    if (was && was.sha256 === f.content) changes.push({ op: "rename", ...ids, base_revision_id: was.revision_id });
    else changes.push({ op: "put", ...ids, base_revision_id: was?.revision_id ?? back?.revision_id ?? null, sha256: f.content, content: files[f.path] });
  }
  for (const f of before.values()) changes.push({ op: "delete", file_id: f.file_id, revision_id: crypto.randomUUID(), base_revision_id: f.revision_id });
  return changes;
}
