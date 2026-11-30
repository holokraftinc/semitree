/**
 * Anonymous, login-free learning progress via localStorage.
 *
 * Per-browser and best-effort: every read/write is guarded so a blocked or
 * empty store never breaks the UI. Keyed by a stable topic key ("<domain>:<slug>")
 * so the persistence layer can later be swapped for an account/database without
 * changing the learning UI.
 */

export interface TopicProgress {
  /** Furthest reading progress reached, 0-100. */
  progress: number;
  /** Whether the learner has reached the end of the topic content. */
  completed: boolean;
  /** Last update timestamp. */
  ts: number;
}

const KEY = "semitree:learning-progress:v1";

type Store = Record<string, TopicProgress>;

function readStore(): Store {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? (parsed as Store) : {};
  } catch {
    return {};
  }
}

export function getTopicProgress(topicKey: string): TopicProgress | undefined {
  return readStore()[topicKey];
}

/**
 * Merge progress for a topic: keeps the highest progress seen and never clears
 * a completion once earned.
 */
export function saveTopicProgress(
  topicKey: string,
  update: { progress: number; completed: boolean },
): void {
  if (typeof window === "undefined") return;
  try {
    const store = readStore();
    const prev = store[topicKey];
    const progress = Math.max(0, Math.min(100, Math.round(update.progress)), prev?.progress ?? 0);
    const completed = Boolean(prev?.completed) || update.completed;
    store[topicKey] = { progress, completed, ts: Date.now() };
    window.localStorage.setItem(KEY, JSON.stringify(store));
    // Lets the account layer copy the change to the signed-in user's progress.
    window.dispatchEvent(new CustomEvent<ProgressChange>(PROGRESS_EVENT, { detail: { topicKey, progress, completed } }));
  } catch {
    // storage unavailable — ignore
  }
}

/** Fired on window after every local progress change. */
export const PROGRESS_EVENT = "semitree:progress";
export interface ProgressChange {
  topicKey: string;
  progress: number;
  completed: boolean;
}

/** Every topic's progress in this browser. */
export function allTopicProgress(): Record<string, TopicProgress> {
  return { ...readStore() };
}

/**
 * Bring progress saved in an account into this browser, with the same rule:
 * the higher progress wins and a completion is never undone. Does not fire
 * PROGRESS_EVENT, so it does not echo back to the account.
 */
export function mergeTopicProgress(entries: Array<{ topicKey: string; progress: number; completed: boolean }>): void {
  if (typeof window === "undefined" || !entries.length) return;
  try {
    const store = readStore();
    for (const e of entries) {
      const prev = store[e.topicKey];
      store[e.topicKey] = {
        progress: Math.max(prev?.progress ?? 0, Math.max(0, Math.min(100, Math.round(e.progress)))),
        completed: Boolean(prev?.completed) || e.completed,
        ts: prev?.ts ?? Date.now(),
      };
    }
    window.localStorage.setItem(KEY, JSON.stringify(store));
  } catch {
    // storage unavailable — ignore
  }
}
