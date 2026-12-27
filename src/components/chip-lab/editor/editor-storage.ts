/**
 * Browser drafts for the Chip Lab editor, in IndexedDB.
 *
 * - Local only: nothing here talks to a server. Saving to the account is a separate, explicit action.
 * - Isolated: its own database (semitree-chip-lab-editor), separate from every other Semitree tool's storage.
 * - Per user and design: the key is "<user id>:<design id>", so two accounts on one browser never mix drafts.
 * - Debounced: typing schedules one write after a short pause; leaving the page flushes it at once.
 */
import { parseDraftBase } from "./draft-base";
import type { EditorDraft, EditorFileKind, EditorFiles } from "./editor-types";

export const EDITOR_DB_NAME = "semitree-chip-lab-editor";
const STORE = "drafts";
const DB_VERSION = 1;
/** Pause after the last keystroke before the draft is written. */
export const DRAFT_DEBOUNCE_MS = 700;
/** Typing without a pause is written this often, so a crash never costs more. */
export const DRAFT_MAX_WAIT_MS = 2000;

export const draftKey = (userId: string, designId: string) => `${userId}:${designId}`;

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (typeof indexedDB === "undefined") return Promise.reject(new Error("This browser has no IndexedDB."));
  if (!dbPromise) {
    dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open(EDITOR_DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE, { keyPath: "key" });
      };
      req.onsuccess = () => {
        const db = req.result;
        // Another tab upgrading the database: close so it isn't blocked, and reopen next time.
        db.onversionchange = () => {
          db.close();
          dbPromise = null;
        };
        resolve(db);
      };
      req.onerror = () => reject(req.error ?? new Error("Couldn't open browser storage."));
      req.onblocked = () => reject(new Error("Browser storage is busy in another tab."));
    });
    dbPromise.catch(() => {
      dbPromise = null;
    });
  }
  return dbPromise;
}

async function run<T>(mode: IDBTransactionMode, fn: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openDb();
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction(STORE, mode);
    const req = fn(tx.objectStore(STORE));
    tx.oncomplete = () => resolve(req.result);
    tx.onerror = () => reject(tx.error ?? req.error ?? new Error("Browser storage refused the change."));
    tx.onabort = () => reject(tx.error ?? new Error("Browser storage refused the change."));
  });
}

const isFile = (v: unknown): v is { path: string; text: string } =>
  !!v && typeof v === "object" && typeof (v as { path?: unknown }).path === "string" && typeof (v as { text?: unknown }).text === "string";

/** Checks a stored value's shape, so a damaged or older draft is ignored rather than crashing the editor. */
export function parseDraft(v: unknown): EditorDraft | null {
  if (!v || typeof v !== "object") return null;
  const d = v as Partial<EditorDraft>;
  if (d.version !== 1 || typeof d.key !== "string" || typeof d.updatedAt !== "number") return null;
  const files = d.files as Partial<EditorFiles> | undefined;
  if (!files || !isFile(files.design) || !isFile(files.testbench)) return null;
  const active: EditorFileKind = d.active === "testbench" ? "testbench" : "design";
  return { version: 1, key: d.key, files: { design: files.design, testbench: files.testbench }, active, updatedAt: d.updatedAt, ...parseDraftBase(d) };
}

export async function loadDraft(key: string): Promise<EditorDraft | null> {
  return parseDraft(await run("readonly", (s) => s.get(key)));
}

export async function writeDraft(draft: EditorDraft): Promise<void> {
  await run("readwrite", (s) => s.put(draft));
}

export async function deleteDraft(key: string): Promise<void> {
  await run("readwrite", (s) => s.delete(key));
}

/** Removes every editor draft in this browser (all users and designs). */
export async function clearAllDrafts(): Promise<void> {
  await run("readwrite", (s) => s.clear());
}

export interface DraftSaver {
  /** Schedules a write of this draft after the debounce pause (replacing any pending one). */
  schedule(draft: EditorDraft): void;
  /** Writes the pending draft now, if there is one. */
  flush(): Promise<void>;
  /** Drops the pending draft without writing it. */
  cancel(): void;
  readonly pending: boolean;
}

/**
 * A debounced writer. Writes run one at a time, in order, so an older draft can never land after a newer one.
 * `onWritten` / `onError` report each write's outcome.
 */
export function createDraftSaver(opts: {
  write: (d: EditorDraft) => Promise<void>;
  delay?: number;
  onWritten?: (d: EditorDraft) => void;
  onError?: (err: unknown) => void;
}): DraftSaver {
  const delay = opts.delay ?? DRAFT_DEBOUNCE_MS;
  let next: EditorDraft | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  /** When the oldest typing that isn't in a draft yet came. */
  let first: number | null = null;
  let chain: Promise<void> = Promise.resolve();

  const doWrite = (): Promise<void> => {
    if (timer) clearTimeout(timer);
    timer = first = null;
    const d = next;
    next = null;
    if (!d) return chain;
    chain = chain.then(() =>
      opts.write(d).then(
        () => opts.onWritten?.(d),
        (err) => opts.onError?.(err),
      ),
    );
    return chain;
  };

  return {
    schedule(d) {
      next = d;
      if (timer) clearTimeout(timer);
      first ??= Date.now();
      timer = setTimeout(() => void doWrite(), Math.min(delay, Math.max(0, first + DRAFT_MAX_WAIT_MS - Date.now())));
    },
    flush: doWrite,
    cancel() {
      if (timer) clearTimeout(timer);
      timer = first = null;
      next = null;
    },
    get pending() {
      return next !== null;
    },
  };
}
