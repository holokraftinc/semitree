/**
 * Lab completion events.
 *
 * When a learner finishes a guided lab, the lab builds a `LabCompletion` and
 * hands it to a `LabProgressRecorder`. Today the recorder keeps it in this
 * browser and announces it with a DOM event; a Supabase recorder (a row per
 * completion in a `lab_progress` table under RLS, like quiz results in
 * learning_activity) can replace it later without touching the lab.
 */

export const LAB_COMPLETION_FORMAT = "semitree.lab-completion" as const;
export const LAB_COMPLETED_EVENT = "semitree:lab-completed";
const STORAGE_KEY = "semitree.lab-completions";

export interface LabCompletion {
  format: typeof LAB_COMPLETION_FORMAT;
  version: 1;
  labId: string;
  completedAt: string;
  /** Every guided step, in order, and whether the learner did it (false = skipped). */
  steps: Array<{ id: string; done: boolean }>;
  /** Levels the learner opened (1-based). */
  levelsVisited: number[];
  durationSeconds: number;
}

export interface RecordOutcome {
  saved: boolean;
  /** Plain-language note for the UI. */
  note: string;
}

export interface LabProgressRecorder {
  record(c: LabCompletion): Promise<RecordOutcome>;
}

export function buildCompletion(o: {
  labId: string;
  stepIds: string[];
  doneIds: Iterable<string>;
  levelsVisited: Iterable<number>;
  startedAt: number;
  now?: number;
}): LabCompletion {
  const now = o.now ?? Date.now();
  const done = new Set(o.doneIds);
  return {
    format: LAB_COMPLETION_FORMAT,
    version: 1,
    labId: o.labId,
    completedAt: new Date(now).toISOString(),
    steps: o.stepIds.map((id) => ({ id, done: done.has(id) })),
    levelsVisited: [...new Set(o.levelsVisited)].sort((a, b) => a - b),
    durationSeconds: Math.max(0, Math.round((now - o.startedAt) / 1000)),
  };
}

export function isLabCompletion(v: unknown): v is LabCompletion {
  const c = v as LabCompletion;
  return !!c && c.format === LAB_COMPLETION_FORMAT && c.version === 1 && typeof c.labId === "string" && Array.isArray(c.steps);
}

/** Completions kept in this browser, newest first. */
export function localCompletions(storage: Pick<Storage, "getItem"> | null = safeStorage()): LabCompletion[] {
  try {
    const raw = storage?.getItem(STORAGE_KEY);
    const list = raw ? (JSON.parse(raw) as unknown[]) : [];
    return list.filter(isLabCompletion);
  } catch {
    return [];
  }
}

function safeStorage(): Storage | null {
  try {
    return typeof window !== "undefined" ? window.localStorage : null;
  } catch {
    return null;
  }
}

/** Default recorder: keeps the last 20 completions in this browser and fires `semitree:lab-completed`. */
export const browserLabRecorder: LabProgressRecorder = {
  async record(c) {
    if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(LAB_COMPLETED_EVENT, { detail: c }));
    const storage = safeStorage();
    if (!storage) return { saved: false, note: "Completed. This browser doesn't allow saving, so it isn't kept." };
    try {
      const list = [c, ...localCompletions(storage)].slice(0, 20);
      storage.setItem(STORAGE_KEY, JSON.stringify(list));
      return { saved: true, note: "Your completion is kept in this browser. Saving it to your account comes later." };
    } catch {
      return { saved: false, note: "Completed, but this browser couldn't keep a record of it." };
    }
  },
};
