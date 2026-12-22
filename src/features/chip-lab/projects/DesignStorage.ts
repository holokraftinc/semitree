/**
 * Chip Lab design storage helpers that don't talk to the database: the autosave scheduler, the simulation summary
 * kept with a design, and exporting files (.v and ZIP).
 *
 * Where things are kept:
 *  - Every keystroke: a draft in this browser's IndexedDB (components/chip-lab/editor/editor-storage.ts).
 *  - A few seconds after typing stops (autosave, on by default): the design row in the account, through
 *    chip_lab_save_design with the revision the editor started from. If someone saved in between (another tab or
 *    device), the database answers "conflict", autosave stops, and the learner chooses what to keep.
 *  - Save: the same call in 'save' mode, which also adds an entry to the version history.
 */
import type { EditorFiles } from "@/components/chip-lab/editor/editor-types";
import { makeZip, safeZipName, type ZipEntry } from "./zip";

// ---------------------------------------------------------------------------------------------- autosave

/** Pause after the last edit before autosaving to the account. */
export const AUTOSAVE_DELAY_MS = 4000;
/** While typing never stops, still autosave at least this often. */
export const AUTOSAVE_MAX_WAIT_MS = 30_000;
/** Wait before retrying after a network error (doubles up to 2 minutes). */
export const AUTOSAVE_RETRY_MS = 5000;

export type SaveOutcome = "saved" | "conflict" | "error";

export interface Autosaver {
  /** An edit happened: (re)start the pause. */
  touch(): void;
  /** Drop any pending autosave (e.g. after a manual save or when autosave is turned off). */
  cancel(): void;
  /** Stop for good (unmount). */
  dispose(): void;
  readonly pending: boolean;
}

/**
 * Debounced autosave. `run` does the save and says how it went; it is never called twice at once. After "conflict"
 * the autosaver stops until touch() is called again by the page (once the learner has chosen what to keep). After
 * "error" it retries with a growing pause.
 */
export function createAutosaver(opts: {
  run: () => Promise<SaveOutcome | "skipped">;
  /** The pause before a save; a function is asked each time, so a changed preference applies at once. */
  delay?: number | (() => number);
  maxWait?: number;
  retry?: number;
  now?: () => number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (t: unknown) => void;
}): Autosaver {
  const delay = () => (typeof opts.delay === "function" ? opts.delay() : (opts.delay ?? AUTOSAVE_DELAY_MS));
  const maxWait = opts.maxWait ?? AUTOSAVE_MAX_WAIT_MS;
  const retryBase = opts.retry ?? AUTOSAVE_RETRY_MS;
  const now = opts.now ?? Date.now;
  const setT = opts.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
  const clearT = opts.clearTimer ?? ((t) => clearTimeout(t as ReturnType<typeof setTimeout>));

  let timer: unknown = null;
  let firstEditAt: number | null = null;
  let running = false;
  let again = false;
  let disposed = false;
  let retry = retryBase;

  const arm = (ms: number) => {
    if (timer !== null) clearT(timer);
    timer = setT(fire, ms);
  };

  async function fire() {
    timer = null;
    if (disposed) return;
    if (running) {
      again = true;
      return;
    }
    running = true;
    firstEditAt = null;
    let outcome: SaveOutcome | "skipped" = "error";
    try {
      outcome = await opts.run();
    } catch {
      outcome = "error";
    }
    running = false;
    if (disposed) return;
    if (outcome === "error") {
      arm(retry);
      retry = Math.min(retry * 2, 120_000);
      return;
    }
    retry = retryBase;
    if (outcome === "conflict") {
      again = false;
      return;
    }
    if (again) {
      again = false;
      arm(delay());
    }
  }

  return {
    touch() {
      if (disposed) return;
      if (running) {
        again = true;
        return;
      }
      const t = now();
      firstEditAt ??= t;
      arm(Math.max(0, Math.min(delay(), firstEditAt + maxWait - t)));
    },
    cancel() {
      if (timer !== null) clearT(timer);
      timer = null;
      firstEditAt = null;
      again = false;
    },
    dispose() {
      disposed = true;
      if (timer !== null) clearT(timer);
      timer = null;
    },
    get pending() {
      return timer !== null || again;
    },
  };
}

const AUTOSAVE_PREF = "semitree.chip-lab.autosave";

/** Autosave is on unless the learner turned it off on this device. */
export function autosavePreference(): boolean {
  try {
    return localStorage.getItem(AUTOSAVE_PREF) !== "off";
  } catch {
    return true;
  }
}

export function setAutosavePreference(on: boolean): void {
  try {
    localStorage.setItem(AUTOSAVE_PREF, on ? "on" : "off");
  } catch {
    /* storage blocked: the choice lasts for this page only */
  }
}

// ---------------------------------------------------------------------------------------------- simulation summary

/** What is kept with a design from its last simulation. Small on purpose: no output, no waveform. */
export interface SimulationSummary {
  verdict: "PASS" | "FAIL" | "INCOMPLETE";
  reason: string;
  passed: number;
  failed: number;
  /** How the run ended (finished, limit, error, …). */
  outcome: string;
  /** Simulated time reached, as text, with its unit. */
  sim_time: string | null;
  ran_at: string;
  tool: string;
  /** SHA-256 of the Design and Testbench text it ran on: a summary is only kept while the code still matches. */
  files_sha256: string;
}

/** The fields of a simulation result this module needs (keeps it independent of the simulator's types). */
export interface SimResultLike {
  outcome: string;
  simTime: string | null;
  precisionSeconds: number | null;
  verdict: { verdict: "PASS" | "FAIL" | "INCOMPLETE"; reason: string; passed: number; failed: number };
}

function formatSimTime(steps: string | null, precision: number | null): string | null {
  if (!steps) return null;
  if (!precision) return steps;
  const s = Number(steps) * precision;
  if (!Number.isFinite(s)) return steps;
  const units: [number, string][] = [
    [1, "s"],
    [1e-3, "ms"],
    [1e-6, "µs"],
    [1e-9, "ns"],
    [1e-12, "ps"],
    [1e-15, "fs"],
  ];
  const [f, u] = units.find(([f]) => s >= f) ?? units[units.length - 1];
  return `${Number((s / f).toPrecision(6))} ${u}`;
}

export function summarizeSimulation(r: SimResultLike, filesSha256: string, tool: string, ranAt = new Date()): SimulationSummary {
  return {
    verdict: r.verdict.verdict,
    reason: r.verdict.reason.slice(0, 300),
    passed: r.verdict.passed,
    failed: r.verdict.failed,
    outcome: r.outcome,
    sim_time: formatSimTime(r.simTime, r.precisionSeconds),
    ran_at: ranAt.toISOString(),
    tool: tool.slice(0, 60),
    files_sha256: filesSha256,
  };
}

export function parseSimulationSummary(v: unknown): SimulationSummary | null {
  if (!v || typeof v !== "object") return null;
  const s = v as Partial<SimulationSummary>;
  if (s.verdict !== "PASS" && s.verdict !== "FAIL" && s.verdict !== "INCOMPLETE") return null;
  if (typeof s.passed !== "number" || typeof s.failed !== "number") return null;
  return {
    verdict: s.verdict,
    reason: typeof s.reason === "string" ? s.reason : "",
    passed: s.passed,
    failed: s.failed,
    outcome: typeof s.outcome === "string" ? s.outcome : "",
    sim_time: typeof s.sim_time === "string" ? s.sim_time : null,
    ran_at: typeof s.ran_at === "string" ? s.ran_at : "",
    tool: typeof s.tool === "string" ? s.tool : "",
    files_sha256: typeof s.files_sha256 === "string" ? s.files_sha256 : "",
  };
}

/** A fingerprint of the editor's two files (paths and text). */
export async function filesFingerprint(files: EditorFiles): Promise<string> {
  const text = [files.design.path, files.design.text, files.testbench.path, files.testbench.text].join("\u0000");
  const bytes = new TextEncoder().encode(text);
  const subtle = typeof crypto !== "undefined" ? crypto.subtle : undefined;
  if (subtle) {
    const d = new Uint8Array(await subtle.digest("SHA-256", bytes));
    return Array.from(d, (b) => b.toString(16).padStart(2, "0")).join("");
  }
  // No Web Crypto (very old browser or insecure context): FNV-1a, still enough to spot changed code.
  let h = 0x811c9dc5;
  for (const b of bytes) h = Math.imul(h ^ b, 0x01000193) >>> 0;
  return `fnv1a-${h.toString(16)}`;
}

// ---------------------------------------------------------------------------------------------- export

/** The file name to save a path as: its last part, cleaned. */
export function downloadName(path: string, fallback: string): string {
  const base = safeZipName(path).split("/").pop();
  return base || fallback;
}

/** A folder-like name for a design's ZIP: letters, digits, - and _. */
export function zipBaseName(name: string): string {
  const s = name
    .trim()
    .replace(/[^A-Za-z0-9_-]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 60);
  return s || "design";
}

/** The ZIP entries for a design: its files (design first, then testbench, then any others) and a short README. */
export function designZipEntries(d: { name: string; top: string | null; language: string; files: Record<string, string>; note?: string }): ZipEntry[] {
  const paths = Object.keys(d.files).sort();
  const lines = [
    d.name,
    "",
    `Language: ${d.language}`,
    d.top ? `Top module: ${d.top}` : null,
    `Files: ${paths.join(", ")}`,
    d.note ?? null,
    "",
    "Exported from Chip Lab.",
    "",
  ].filter((l): l is string => l !== null);
  return [...paths.map((p) => ({ name: p, text: d.files[p] })), { name: "README.txt", text: lines.join("\n") }];
}

export function designZip(d: Parameters<typeof designZipEntries>[0]): Uint8Array {
  return makeZip(designZipEntries(d));
}

/** Starts a browser download of text or bytes. */
export function saveToDevice(name: string, data: string | Uint8Array, type = "text/plain"): void {
  const blob = typeof data === "string" ? new Blob([data], { type }) : new Blob([data.slice().buffer as ArrayBuffer], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
