/**
 * Autosave for one note: debounced saves, a status for the UI, retry with
 * backoff, conflict protection and recovery after a lost connection.
 *
 * Ordering rules, so an older request can never overwrite newer content:
 *  1. Only one request is in flight at a time. Edits made meanwhile wait and
 *     go out as one save when it returns.
 *  2. Every update carries the revision it was based on. The database bumps
 *     the revision on each write and the update only matches that revision
 *     (see migration 9), so a stale write changes nothing and comes back as a
 *     conflict instead of silently winning.
 *  3. A response only moves the saver forward (revision, "saved") if no newer
 *     local edit exists; otherwise the newer edit is sent next.
 *
 * The draft is kept in local storage until it is saved, so closing the tab or
 * losing the connection doesn't lose typing.
 *
 * Framework-free and backend-agnostic: the host passes a `NoteBackend`.
 */

export interface NoteDraft {
  title: string;
  content: string;
  is_pinned: boolean;
}

export interface SavedNote extends NoteDraft {
  id: string;
  revision: number;
  updated_at: string;
}

export type SaveResult =
  | { ok: true; note: SavedNote }
  /** The note changed elsewhere (server holds the newer copy), or was deleted (server null). */
  | { ok: false; conflict: true; server: SavedNote | null }
  | { ok: false; conflict?: false; error: string; offline?: boolean };

export interface NoteBackend {
  create(draft: NoteDraft): Promise<SaveResult>;
  update(id: string, baseRevision: number, draft: NoteDraft): Promise<SaveResult>;
}

export type SaveStatus = "idle" | "pending" | "saving" | "saved" | "error" | "offline" | "conflict";

export interface AutosaveState {
  status: SaveStatus;
  id: string | null;
  revision: number | null;
  savedAt: string | null;
  error: string | null;
  /** In a conflict: the newer copy from the server (null if it was deleted elsewhere). */
  server: SavedNote | null;
  /** A draft restored from this browser that had not been saved. */
  restored: boolean;
}

export interface DraftStore {
  get(key: string): string | null;
  set(key: string, value: string): void;
  remove(key: string): void;
}

export interface AutosaveOptions {
  /** Existing note (omit for a new one; the first save creates it). */
  id?: string | null;
  revision?: number | null;
  /** Debounce after the last keystroke. */
  delayMs?: number;
  /** Waits between automatic retries after a failure. */
  retryMs?: number[];
  /** Where unsaved drafts are kept (local storage by default; pass null for none). */
  store?: DraftStore | null;
  /** Key for the unsaved draft, e.g. "note:<id>" or "new:<context>". */
  draftKey?: string;
  onChange?: (s: AutosaveState) => void;
  /** Called when the draft was replaced (keeping the server's copy in a conflict). */
  onReplace?: (d: NoteDraft) => void;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (t: unknown) => void;
}

const DRAFT_PREFIX = "semitree:note-draft:v1:";

export const localDraftStore: DraftStore = {
  get: (k) => {
    try {
      return window.localStorage.getItem(DRAFT_PREFIX + k);
    } catch {
      return null;
    }
  },
  set: (k, v) => {
    try {
      window.localStorage.setItem(DRAFT_PREFIX + k, v);
    } catch {
      /* storage blocked: autosave still works, only the local backup is lost */
    }
  },
  remove: (k) => {
    try {
      window.localStorage.removeItem(DRAFT_PREFIX + k);
    } catch {
      /* ignore */
    }
  },
};

const sameDraft = (a: NoteDraft, b: NoteDraft) => a.title === b.title && a.content === b.content && a.is_pinned === b.is_pinned;

export class NoteAutosaver {
  private backend: NoteBackend;
  private opts: Required<Pick<AutosaveOptions, "delayMs" | "retryMs">> & AutosaveOptions;
  private draft: NoteDraft | null = null;
  /** Bumped on every edit; a response only counts as "saved" if nothing newer was typed. */
  private version = 0;
  private savedVersion = 0;
  private inFlight = false;
  private timer: unknown = null;
  private retryIndex = 0;
  private disposed = false;
  private draftKey: string | null;
  state: AutosaveState;

  constructor(backend: NoteBackend, opts: AutosaveOptions = {}) {
    this.backend = backend;
    this.opts = { delayMs: 800, retryMs: [1000, 2000, 5000, 10000, 30000], ...opts };
    this.draftKey = opts.draftKey ?? (opts.id ? `note:${opts.id}` : null);
    this.state = { status: "idle", id: opts.id ?? null, revision: opts.revision ?? null, savedAt: null, error: null, server: null, restored: false };
  }

  private get store(): DraftStore | null {
    return this.opts.store === undefined ? (typeof window === "undefined" ? null : localDraftStore) : this.opts.store;
  }

  private set(patch: Partial<AutosaveState>) {
    this.state = { ...this.state, ...patch };
    this.opts.onChange?.(this.state);
  }

  private schedule(ms: number) {
    this.cancelTimer();
    const set = this.opts.setTimer ?? ((fn: () => void, t: number) => setTimeout(fn, t));
    this.timer = set(() => {
      this.timer = null;
      void this.run();
    }, ms);
  }

  private cancelTimer() {
    if (this.timer === null) return;
    (this.opts.clearTimer ?? ((t: unknown) => clearTimeout(t as ReturnType<typeof setTimeout>)))(this.timer);
    this.timer = null;
  }

  /** An unsaved draft from an earlier visit, if any (the host shows it instead of the server copy). */
  restoreDraft(): NoteDraft | null {
    if (!this.draftKey) return null;
    const raw = this.store?.get(this.draftKey);
    if (!raw) return null;
    try {
      const d = JSON.parse(raw) as Partial<NoteDraft> & { base?: number | null };
      if (typeof d.content !== "string") return null;
      // A draft based on an older revision than the one we have is still shown, but saving it is checked like any edit.
      const draft = { title: typeof d.title === "string" ? d.title : "", content: d.content, is_pinned: d.is_pinned === true };
      this.draft = draft;
      this.version++;
      this.set({ restored: true, status: "pending" });
      this.schedule(this.opts.delayMs);
      return draft;
    } catch {
      return null;
    }
  }

  /** A change from the editor. Saves after the debounce. */
  edit(draft: NoteDraft) {
    if (this.disposed) return;
    if (this.draft && sameDraft(this.draft, draft)) return;
    this.draft = { ...draft };
    this.version++;
    this.backup();
    if (this.state.status === "conflict") return; // wait for the user's choice
    this.set({ status: this.inFlight ? "saving" : "pending", error: null });
    if (!this.inFlight) this.schedule(this.opts.delayMs);
  }

  /** Save now (e.g. on blur, pin, or leaving the page). Resolves when idle. */
  async flush(): Promise<void> {
    this.cancelTimer();
    await this.run();
  }

  /** Try again now after an error or when the connection is back. */
  retry() {
    if (this.state.status === "error" || this.state.status === "offline") {
      this.retryIndex = 0;
      void this.flush();
    }
  }

  /** Resolve a conflict: keep my text (saved over the newer copy) or take the server's. */
  resolve(choice: "mine" | "theirs") {
    if (this.state.status !== "conflict") return;
    const server = this.state.server;
    if (choice === "theirs") {
      if (server) {
        this.draft = { title: server.title, content: server.content, is_pinned: server.is_pinned };
        this.savedVersion = ++this.version;
        this.clearBackup();
        this.set({ status: "saved", revision: server.revision, savedAt: server.updated_at, server: null, error: null });
        this.opts.onReplace?.(this.draft);
      }
      return;
    }
    // Mine: base the next write on the server's revision; if it was deleted elsewhere, create it again.
    this.set({ status: "pending", revision: server ? server.revision : null, id: server ? this.state.id : null, server: null });
    void this.flush();
  }

  dispose() {
    this.disposed = true;
    this.cancelTimer();
  }

  get dirty(): boolean {
    return this.version !== this.savedVersion;
  }

  private backup() {
    if (!this.draftKey || !this.draft) return;
    this.store?.set(this.draftKey, JSON.stringify({ ...this.draft, base: this.state.revision }));
  }

  private clearBackup() {
    if (this.draftKey) this.store?.remove(this.draftKey);
  }

  private async run(): Promise<void> {
    if (this.disposed || this.inFlight || !this.draft || !this.dirty || this.state.status === "conflict") return;
    if (!this.draft.content.trim()) {
      // Nothing to keep yet (the database needs some content). Not an error.
      this.set({ status: this.state.id ? "pending" : "idle" });
      return;
    }
    this.inFlight = true;
    const sentVersion = this.version;
    const sent = { ...this.draft };
    this.set({ status: "saving", error: null });
    let r: SaveResult;
    try {
      r = this.state.id && this.state.revision !== null ? await this.backend.update(this.state.id, this.state.revision, sent) : await this.backend.create(sent);
    } catch (e) {
      r = { ok: false, error: e instanceof Error ? e.message : String(e), offline: true };
    }
    this.inFlight = false;
    if (this.disposed) return;

    if (r.ok) {
      this.retryIndex = 0;
      const wasNew = !this.state.id;
      this.savedVersion = sentVersion;
      if (wasNew && this.draftKey) this.clearBackup();
      if (wasNew) this.draftKey = `note:${r.note.id}`;
      const newer = this.version !== sentVersion;
      this.set({ id: r.note.id, revision: r.note.revision, savedAt: r.note.updated_at, status: newer ? "pending" : "saved", error: null, restored: false });
      if (newer) {
        this.backup();
        this.schedule(0);
      } else this.clearBackup();
      return;
    }
    if (r.conflict) {
      this.set({ status: "conflict", server: r.server, error: null });
      return;
    }
    const status: SaveStatus = r.offline ? "offline" : "error";
    this.set({ status, error: r.error });
    const wait = this.opts.retryMs[Math.min(this.retryIndex, this.opts.retryMs.length - 1)];
    this.retryIndex++;
    this.schedule(wait);
  }
}

/** Words for the status line. */
export function statusText(s: AutosaveState, now: Date = new Date()): string {
  switch (s.status) {
    case "idle":
      return s.id ? "Saved" : "Not saved yet";
    case "pending":
      return "Unsaved changes";
    case "saving":
      return "Saving…";
    case "saved": {
      if (!s.savedAt) return "Saved";
      const secs = Math.max(0, Math.round((now.getTime() - new Date(s.savedAt).getTime()) / 1000));
      return secs < 10 ? "Saved just now" : `Saved at ${new Date(s.savedAt).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" })}`;
    }
    case "offline":
      return "You're offline. Your changes are kept in this browser and will save when you're back.";
    case "error":
      return "Couldn't save. Trying again…";
    case "conflict":
      return s.server ? "This note was changed in another tab or device." : "This note was deleted in another tab or device.";
  }
}
