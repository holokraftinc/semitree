/**
 * Importing work saved in this browser before signing in.
 *
 * Decision of 2026-12-13 (Ankur): nothing made before sign-in is uploaded until the user has seen it and
 * confirmed. After signing in, the site lists what this browser holds that the account doesn't, the user ticks
 * what to bring in, and only then is it sent. Newer account data is never overwritten:
 *  - designs and project copies carry the time they last changed, and the database ignores an older write;
 *  - reading progress only ever goes up (record_progress);
 *  - chip explorer saves are added as new library entries, never written over existing ones.
 * Each imported item is logged in anonymous_imports (owner-only), so it is never offered or imported twice.
 *
 * Sources (all localStorage; no Semitree feature uses IndexedDB, checked 2026-12-13):
 *   chip-explorer     semitree.chip-explorer.saves     → saved_explorations
 *   circuit-builder   semitree.circuit-builder.v1      → chip_lab_designs (kind logic-circuit)
 *   projects          semitree.projects                → project_progress
 *   reading-progress  semitree:learning-progress:v1    → learning_progress (record_progress)
 * Not imported: quiz results kept in the browser (the database grades quizzes itself, so a browser score can't
 * be trusted), lab tour completions, recent searches and "continue learning" history.
 *
 * Detection and planning are pure functions over plain data, so they are unit-tested without a browser.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Json } from "@/lib/supabase/database.types";
import { isCircuit, PRESETS, type Circuit } from "@/lib/lab/circuit";
import { parseStore, PROJECT_STORE_KEY, type ProjectCopy, type ProjectStore } from "@/lib/projects/progress";
import { copyToRow } from "@/lib/supabase/projects";
import type { TopicProgress } from "@/lib/learning-progress";
import { percentOf, splitTopicKey, type RemoteProgress } from "./progress";
import { isChipExploration, type ChipExploration } from "@/components/lab/chip/persistence";
import { chipRow, chipTitle } from "@/components/lab/chip/accountPersistence";

type Client = SupabaseClient<Database>;

export type ImportSource = "chip-explorer" | "circuit-builder" | "projects" | "reading-progress";

export const SOURCE_LABEL: Record<ImportSource, { title: string; where: string }> = {
  // The 3D chip explorer and the Projects section were removed on 2026-12-15. Work saved in a browser before then
  // can still be brought into the account, where it is kept (saved_explorations, project_progress).
  "chip-explorer": { title: "Saved chip explorer views", where: "your account" },
  "circuit-builder": { title: "Circuit builder design", where: "your Chip Lab designs" },
  projects: { title: "Project work", where: "your account" },
  "reading-progress": { title: "Lesson reading progress", where: "your learning progress" },
};

export const STORAGE_KEYS = {
  chipExplorer: "semitree.chip-explorer.saves",
  circuitBuilder: "semitree.circuit-builder.v1",
  projects: PROJECT_STORE_KEY,
  readingProgress: "semitree:learning-progress:v1",
} as const;

/** Reading progress that is ahead of the account by less than this (and not a completion) is not offered. */
export const PROGRESS_NOISE = 10;

export interface LocalWork {
  chipSaves: ChipExploration[];
  circuit: Circuit | null;
  projects: ProjectStore;
  progress: Record<string, TopicProgress>;
}

export interface AccountWork {
  /** "<source>|<item key>" of everything already imported or deliberately kept in the browser. */
  imported: Set<string>;
  projects: Array<{ copy_id: string; client_updated_at: string }>;
  progress: RemoteProgress[];
  designs: Array<{ client_id: string }>;
}

export interface ImportItem {
  source: ImportSource;
  /** Stable key of this version of the item (the same work is offered once). */
  key: string;
  title: string;
  detail: string;
  /** "new": not in the account; "newer": the account has an older copy, which this replaces. */
  status: "new" | "newer";
  payload: unknown;
}

export const itemId = (i: Pick<ImportItem, "source" | "key">) => `${i.source}|${i.key}`;

/* ------------------------------------------------------------------ reading the browser */

export interface StorageLike {
  getItem(key: string): string | null;
}

function parse(storage: StorageLike, key: string): unknown {
  try {
    const raw = storage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function readLocalWork(storage: StorageLike): LocalWork {
  const chip = parse(storage, STORAGE_KEYS.chipExplorer);
  const circuit = parse(storage, STORAGE_KEYS.circuitBuilder);
  const progress = parse(storage, STORAGE_KEYS.readingProgress);
  let projects: ProjectStore;
  try {
    projects = parseStore(storage.getItem(STORAGE_KEYS.projects));
  } catch {
    projects = { version: 1, copies: [] };
  }
  return {
    chipSaves: Array.isArray(chip) ? chip.filter(isChipExploration) : [],
    circuit: isCircuit(circuit) ? circuit : null,
    projects,
    progress: progress && typeof progress === "object" && !Array.isArray(progress) ? (progress as Record<string, TopicProgress>) : {},
  };
}

/* ------------------------------------------------------------------ keys */

/** 64-bit FNV-1a as hex, for stable keys of browser items (not a security hash). */
export function stableHash(text: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193 ^ text.length;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ c, 0x5bd1e995) >>> 0;
  }
  return h1.toString(16).padStart(8, "0") + h2.toString(16).padStart(8, "0");
}

/** The circuit builder writes its starting preset to storage on first open; an untouched preset isn't "work". */
export function isUntouchedPreset(c: Circuit): boolean {
  // Switch positions don't count as an edit.
  const shape = (x: Circuit) => JSON.stringify({ parts: x.parts.map((p) => ({ ...p, value: undefined })), wires: x.wires });
  const s = shape(c);
  return c.parts.length === 0 || PRESETS.some((p) => shape(p.circuit) === s);
}

const safeKey = (s: string) => s.replace(/[^A-Za-z0-9_.:~/-]/g, "_").slice(0, 200);

/* ------------------------------------------------------------------ planning */

/**
 * What this browser holds that the account doesn't, ready to show for review.
 * Items already imported (or kept in the browser on purpose) and items the account has a newer copy of are left out.
 */
export function findImportableWork(local: LocalWork, account: AccountWork): ImportItem[] {
  const out: ImportItem[] = [];
  const seen = (source: ImportSource, key: string) => account.imported.has(`${source}|${key}`);

  for (const e of local.chipSaves) {
    const key = safeKey(`chip-${stableHash(JSON.stringify(e))}`);
    if (seen("chip-explorer", key)) continue;
    const when = new Date(e.savedAt);
    out.push({
      source: "chip-explorer",
      key,
      title: e.title?.trim() || chipTitle(e, Number.isNaN(when.getTime()) ? new Date() : when),
      detail: `Saved in this browser${Number.isNaN(when.getTime()) ? "" : ` on ${when.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}`}`,
      status: "new",
      payload: e,
    });
  }

  if (local.circuit && !isUntouchedPreset(local.circuit)) {
    const key = `circuit-${stableHash(JSON.stringify(local.circuit))}`;
    if (!seen("circuit-builder", key) && !account.designs.some((d) => d.client_id === key)) {
      const gates = local.circuit.parts.filter((p) => p.kind !== "input" && p.kind !== "output").length;
      out.push({
        source: "circuit-builder",
        key,
        title: "Circuit from the circuit builder",
        detail: `${gates} gate${gates === 1 ? "" : "s"}, ${local.circuit.wires.length} wire${local.circuit.wires.length === 1 ? "" : "s"}`,
        status: "new",
        payload: local.circuit,
      });
    }
  }

  const remoteCopies = new Map(account.projects.map((p) => [p.copy_id, p.client_updated_at]));
  for (const c of local.projects.copies) {
    const key = safeKey(`${c.copyId}@${c.updatedAt}`);
    if (seen("projects", key)) continue;
    const remote = remoteCopies.get(c.copyId);
    if (remote && new Date(remote).getTime() >= new Date(c.updatedAt).getTime()) continue;
    out.push({
      source: "projects",
      key,
      title: c.name,
      detail: `${c.status === "completed" ? "Completed" : `${c.steps.length} step${c.steps.length === 1 ? "" : "s"} done`}${remote ? " (newer than the copy in your account)" : ""}`,
      status: remote ? "newer" : "new",
      payload: c,
    });
  }

  const remoteProgress = new Map(account.progress.map((r) => [`${r.module_id}:${r.lesson_id}`, r.status === "completed" ? 100 : r.completion_percentage]));
  for (const [topicKey, p] of Object.entries(local.progress)) {
    if (!p || typeof p.progress !== "number") continue;
    const parts = splitTopicKey(topicKey);
    if (!parts) continue;
    const pct = percentOf(p);
    const have = remoteProgress.get(topicKey);
    if (pct <= 0 || (have !== undefined && pct <= have)) continue;
    if (pct < 100 && pct - (have ?? 0) < PROGRESS_NOISE) continue;
    const key = safeKey(`${topicKey}@${pct}`);
    if (seen("reading-progress", key)) continue;
    out.push({
      source: "reading-progress",
      key,
      title: parts.lesson.replace(/[-_]/g, " ").replace(/^\w/, (x) => x.toUpperCase()),
      detail: pct === 100 ? "Finished" : `${pct}% read${have ? ` (your account has ${have}%)` : ""}`,
      status: have !== undefined ? "newer" : "new",
      payload: { module: parts.module, lesson: parts.lesson, pct },
    });
  }
  return out;
}

export function groupBySource(items: ImportItem[]): Array<{ source: ImportSource; items: ImportItem[] }> {
  const order: ImportSource[] = ["circuit-builder", "chip-explorer", "projects", "reading-progress"];
  return order.map((source) => ({ source, items: items.filter((i) => i.source === source) })).filter((g) => g.items.length > 0);
}

/* ------------------------------------------------------------------ choices kept in this browser */

/** Items the user chose to keep in this browser only, per account, so they are not offered again. */
const KEPT_KEY = (userId: string) => `semitree.import-kept.v1.${userId}`;

export function keptLocally(storage: StorageLike, userId: string): Set<string> {
  const v = parse(storage, KEPT_KEY(userId));
  return new Set(Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
}

export function keepLocally(storage: StorageLike & { setItem(k: string, v: string): void }, userId: string, ids: string[]): void {
  try {
    const all = [...new Set([...keptLocally(storage, userId), ...ids])].slice(-2000);
    storage.setItem(KEPT_KEY(userId), JSON.stringify(all));
  } catch {
    /* storage blocked: the list is offered again next time */
  }
}

export function forgetKeptChoices(storage: { removeItem(k: string): void }, userId: string): void {
  try {
    storage.removeItem(KEPT_KEY(userId));
  } catch {
    /* ignore */
  }
}

/* ------------------------------------------------------------------ the account side */

export async function loadAccountWork(db: Client, kept: Set<string> = new Set()): Promise<{ account: AccountWork; error: boolean }> {
  const [imports, projects, progress, designs] = await Promise.all([
    db.from("anonymous_imports").select("source, item_key").limit(5000),
    db.from("project_progress").select("copy_id, client_updated_at").limit(1000),
    db.from("learning_progress").select("module_id, lesson_id, completion_percentage, status").limit(2000),
    db.from("chip_lab_designs").select("client_id").limit(1000),
  ]);
  const imported = new Set<string>(kept);
  for (const r of imports.data ?? []) imported.add(`${r.source}|${r.item_key}`);
  return {
    account: { imported, projects: projects.data ?? [], progress: progress.data ?? [], designs: designs.data ?? [] },
    // The import log and designs come from migration 14; without them nothing can be imported safely.
    error: !!(imports.error || projects.error || progress.error || designs.error),
  };
}

export interface ImportResult {
  item: ImportItem;
  outcome: "imported" | "kept-newer-account-copy" | "failed";
}

async function importOne(db: Client, item: ImportItem): Promise<{ outcome: ImportResult["outcome"]; table: string; id?: string }> {
  switch (item.source) {
    case "chip-explorer": {
      const e = item.payload as ChipExploration;
      const { data, error } = await db.from("saved_explorations").insert(chipRow(e, item.title)).select("id").single();
      return { outcome: error ? "failed" : "imported", table: "saved_explorations", id: data?.id };
    }
    case "circuit-builder": {
      const circuit = item.payload as Circuit;
      const { data, error } = await db
        .from("chip_lab_designs")
        .insert({ client_id: item.key, name: item.title, kind: "logic-circuit", language: "semitree-circuit", origin: "browser-import", files: { "circuit.json": JSON.stringify(circuit) } as Json })
        .select("id")
        .single();
      if (error?.code === "23505") return { outcome: "kept-newer-account-copy", table: "chip_lab_designs" };
      return { outcome: error ? "failed" : "imported", table: "chip_lab_designs", id: data?.id };
    }
    case "projects": {
      const c = item.payload as ProjectCopy;
      // The database ignores this if the account's copy changed later (ignore_stale_project_update).
      const { data, error } = await db.from("project_progress").upsert(copyToRow(c), { onConflict: "user_id,copy_id" }).select("client_updated_at").maybeSingle();
      if (error) return { outcome: "failed", table: "project_progress" };
      // No row back means the database skipped the write: the account's copy is newer.
      const kept = !data || new Date(data.client_updated_at).getTime() > new Date(c.updatedAt).getTime();
      return { outcome: kept ? "kept-newer-account-copy" : "imported", table: "project_progress", id: c.copyId };
    }
    case "reading-progress": {
      const p = item.payload as { module: string; lesson: string; pct: number };
      const { error } = await db.rpc("record_progress", { p_module_id: p.module, p_lesson_id: p.lesson, p_percentage: p.pct });
      return { outcome: error ? "failed" : "imported", table: "learning_progress", id: `${p.module}:${p.lesson}` };
    }
  }
}

/** Imports the items the user confirmed, one by one, and logs each one. Never called without that confirmation. */
export async function importConfirmedWork(db: Client, confirmed: ImportItem[]): Promise<ImportResult[]> {
  const results: ImportResult[] = [];
  for (const item of confirmed) {
    const r = await importOne(db, item);
    if (r.outcome !== "failed") {
      await db.from("anonymous_imports").insert({ source: item.source, item_key: item.key, outcome: r.outcome, target_table: r.table, target_id: r.id ?? null });
    }
    results.push({ item, outcome: r.outcome });
  }
  return results;
}

export function summarize(results: ImportResult[]): string {
  const ok = results.filter((r) => r.outcome === "imported").length;
  const kept = results.filter((r) => r.outcome === "kept-newer-account-copy").length;
  const failed = results.filter((r) => r.outcome === "failed").length;
  const parts = [`${ok} item${ok === 1 ? "" : "s"} imported`];
  if (kept) parts.push(`${kept} skipped because your account already had a newer copy`);
  if (failed) parts.push(`${failed} couldn't be imported (try again later)`);
  return `${parts.join(", ")}.`;
}
