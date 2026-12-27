/**
 * Browser drafts for the HDL workspace, in IndexedDB.
 *
 * Its own database (semitree-chip-lab-workspace), separate from the classic editor's drafts and from every other
 * Semitree tool. Keyed "<user id>:<design id>", so two accounts on one browser never see each other's drafts.
 * Nothing here talks to a server: saving to the account is a separate, explicit action (or autosave).
 */
import { parseDraftBase, type DraftBaseFields } from "@/components/chip-lab/editor/draft-base";
import { DRAFT_MAX_WAIT_MS } from "@/components/chip-lab/editor/editor-storage";

export const WORKSPACE_DB_NAME = "semitree-chip-lab-workspace";
const STORE = "drafts";
const DB_VERSION = 1;
export const WORKSPACE_DRAFT_DEBOUNCE_MS = 700;

export interface WorkspaceDraft extends DraftBaseFields {
  version: 1;
  key: string;
  /** Every file of the project, settings file included. */
  files: Record<string, string>;
  /** Open tabs, in order, and the active one. */
  open: string[];
  active: string | null;
  updatedAt: number;
}

export const workspaceDraftKey = (userId: string, designId: string) => `${userId}:${designId}`;

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (typeof indexedDB === "undefined") return Promise.reject(new Error("This browser has no IndexedDB."));
  if (!dbPromise) {
    dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open(WORKSPACE_DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE, { keyPath: "key" });
      };
      req.onsuccess = () => {
        const db = req.result;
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

/** Checks a stored value's shape, so a damaged or older draft is ignored rather than breaking the workspace. */
export function parseWorkspaceDraft(v: unknown): WorkspaceDraft | null {
  if (!v || typeof v !== "object") return null;
  const d = v as Partial<WorkspaceDraft>;
  if (d.version !== 1 || typeof d.key !== "string" || typeof d.updatedAt !== "number") return null;
  if (!d.files || typeof d.files !== "object" || Array.isArray(d.files)) return null;
  const files: Record<string, string> = {};
  for (const [k, t] of Object.entries(d.files)) if (typeof t === "string") files[k] = t;
  if (!Object.keys(files).length) return null;
  const open = Array.isArray(d.open) ? d.open.filter((p): p is string => typeof p === "string" && p in files) : [];
  const active = typeof d.active === "string" && open.includes(d.active) ? d.active : (open[0] ?? null);
  return { version: 1, key: d.key, files, open, active, updatedAt: d.updatedAt, ...parseDraftBase(d) };
}

export async function loadWorkspaceDraft(key: string): Promise<WorkspaceDraft | null> {
  return parseWorkspaceDraft(await run("readonly", (s) => s.get(key)));
}

export async function writeWorkspaceDraft(d: WorkspaceDraft): Promise<void> {
  await run("readwrite", (s) => s.put(d));
}

export async function deleteWorkspaceDraft(key: string): Promise<void> {
  await run("readwrite", (s) => s.delete(key));
}

/** Same files, same text (order of keys ignored). */
export function sameFileMap(a: Record<string, string>, b: Record<string, string>): boolean {
  const ka = Object.keys(a);
  if (ka.length !== Object.keys(b).length) return false;
  return ka.every((k) => k in b && a[k] === b[k]);
}

/** A debounced writer; writes run one at a time, in order. Someone who never pauses has a draft every few seconds too. */
export function createWorkspaceDraftSaver(opts: { write: (d: WorkspaceDraft) => Promise<void>; delay?: number; onWritten?: (d: WorkspaceDraft) => void; onError?: (e: unknown) => void }) {
  const delay = opts.delay ?? WORKSPACE_DRAFT_DEBOUNCE_MS;
  let next: WorkspaceDraft | null = null;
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
        (e) => opts.onError?.(e),
      ),
    );
    return chain;
  };
  return {
    schedule(d: WorkspaceDraft) {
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
  };
}

/** SHA-256 of a whole project (sorted paths and text), hex: ties a simulation summary to exactly this code. */
export async function projectFingerprint(files: Record<string, string>): Promise<string> {
  const text = Object.keys(files)
    .sort()
    .map((k) => `${k}\u0000${files[k]}\u0000`)
    .join("");
  const d = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
  return Array.from(d, (b) => b.toString(16).padStart(2, "0")).join("");
}
