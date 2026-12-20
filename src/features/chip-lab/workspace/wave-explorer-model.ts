/**
 * Pure helpers for the Waveforms tab: the signal hierarchy, the list of shown rows (with groups), time parsing and
 * transition search. Kept apart from the component so they can be unit-tested.
 */
import type { WaveSignal, WaveTrack } from "../simulation/simulation-types";
import { changeIndexAt } from "../simulation/vcd-parser";

export interface TreeNode {
  kind: "scope" | "signal";
  /** Full path: scope path, or signal path. */
  path: string;
  name: string;
  depth: number;
  /** Signal index (kind signal). */
  signal?: number;
  /** Signals at or below this scope (kind scope). */
  count?: number;
}

interface ScopeTree {
  scopes: Map<string, { name: string; depth: number; children: string[]; signals: number[]; count: number }>;
  roots: string[];
}

export function buildScopeTree(signals: WaveSignal[]): ScopeTree {
  const scopes: ScopeTree["scopes"] = new Map();
  const roots: string[] = [];
  const ensure = (path: string): void => {
    if (scopes.has(path)) return;
    const dot = path.lastIndexOf(".");
    const parent = dot < 0 ? null : path.slice(0, dot);
    scopes.set(path, { name: dot < 0 ? path : path.slice(dot + 1), depth: path.split(".").length - 1, children: [], signals: [], count: 0 });
    if (parent === null) roots.push(path);
    else {
      ensure(parent);
      scopes.get(parent)!.children.push(path);
    }
  };
  for (const s of signals) {
    const scope = s.scope || "(top)";
    ensure(scope);
    scopes.get(scope)!.signals.push(s.index);
  }
  // Counts include sub-scopes.
  const count = (p: string): number => {
    const n = scopes.get(p)!;
    n.count = n.signals.length + n.children.reduce((a, c) => a + count(c), 0);
    return n.count;
  };
  roots.forEach(count);
  return { scopes, roots };
}

/** The visible rows of the hierarchy: expanded scopes show their sub-scopes, then their signals. */
export function flattenTree(tree: ScopeTree, signals: WaveSignal[], expanded: Set<string>): TreeNode[] {
  const out: TreeNode[] = [];
  const walk = (p: string) => {
    const n = tree.scopes.get(p)!;
    out.push({ kind: "scope", path: p, name: n.name, depth: n.depth, count: n.count });
    if (!expanded.has(p)) return;
    for (const c of n.children) walk(c);
    for (const i of n.signals) out.push({ kind: "signal", path: signals[i].path, name: signals[i].name, depth: n.depth + 1, signal: i });
  };
  tree.roots.forEach(walk);
  return out;
}

/** Signals whose path contains every word of the query (case-insensitive), capped. */
export function searchSignals(signals: WaveSignal[], query: string, cap = 500): { hits: TreeNode[]; total: number } {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return { hits: [], total: 0 };
  const hits: TreeNode[] = [];
  let total = 0;
  for (const s of signals) {
    const p = s.path.toLowerCase();
    if (words.every((w) => p.includes(w))) {
      total++;
      if (hits.length < cap) hits.push({ kind: "signal", path: s.path, name: s.path, depth: 0, signal: s.index });
    }
  }
  return { hits, total };
}

/** All signals at or below a scope, in tree order. */
export function signalsUnder(tree: ScopeTree, scope: string): number[] {
  const n = tree.scopes.get(scope);
  if (!n) return [];
  return [...n.signals, ...n.children.flatMap((c) => signalsUnder(tree, c))];
}

// ---- Shown rows and groups ----------------------------------------------------------------------------------

export type Entry = { k: "s"; i: number } | { k: "g"; id: string; name: string; open: boolean; items: number[] };
export type Row = { k: "s"; i: number; group?: string } | { k: "g"; id: string; name: string; open: boolean; size: number };

export const MAX_ROWS = 512;

export function shownSignals(layout: Entry[]): number[] {
  return layout.flatMap((e) => (e.k === "s" ? [e.i] : e.items));
}

export function rowsOf(layout: Entry[]): Row[] {
  const out: Row[] = [];
  for (const e of layout) {
    if (e.k === "s") out.push(e);
    else {
      out.push({ k: "g", id: e.id, name: e.name, open: e.open, size: e.items.length });
      if (e.open) for (const i of e.items) out.push({ k: "s", i, group: e.id });
    }
  }
  return out;
}

export function addSignals(layout: Entry[], ids: number[]): Entry[] {
  const have = new Set(shownSignals(layout));
  const room = MAX_ROWS - have.size;
  const add = Array.from(new Set(ids)).filter((i) => !have.has(i)).slice(0, Math.max(0, room));
  return [...layout, ...add.map((i) => ({ k: "s" as const, i }))];
}

export function removeSignal(layout: Entry[], i: number): Entry[] {
  return layout
    .map((e) => (e.k === "g" ? { ...e, items: e.items.filter((x) => x !== i) } : e))
    .filter((e) => (e.k === "s" ? e.i !== i : e.items.length > 0));
}

/** Moves the given shown signals into a new group, placed where the first of them was. */
export function groupSignals(layout: Entry[], ids: number[], name: string, id: string): Entry[] {
  const set = new Set(ids);
  const items = shownSignals(layout).filter((i) => set.has(i));
  if (!items.length) return layout;
  let placed = false;
  const out: Entry[] = [];
  for (const e of layout) {
    const hit = e.k === "s" ? set.has(e.i) : e.items.some((i) => set.has(i));
    if (hit && !placed) {
      out.push({ k: "g", id, name: name.trim() || "Group", open: true, items });
      placed = true;
    }
    if (e.k === "s") {
      if (!set.has(e.i)) out.push(e);
    } else {
      const rest = e.items.filter((i) => !set.has(i));
      if (rest.length) out.push({ ...e, items: rest });
    }
  }
  return out;
}

export function ungroup(layout: Entry[], id: string): Entry[] {
  return layout.flatMap((e) => (e.k === "g" && e.id === id ? e.items.map((i) => ({ k: "s" as const, i })) : [e]));
}

export function toggleGroup(layout: Entry[], id: string): Entry[] {
  return layout.map((e) => (e.k === "g" && e.id === id ? { ...e, open: !e.open } : e));
}

// ---- Time and transitions -------------------------------------------------------------------------------------

const UNIT: Record<string, number> = { s: 1, ms: 1e-3, us: 1e-6, "µs": 1e-6, ns: 1e-9, ps: 1e-12, fs: 1e-15 };

/** "120ns", "1.5 us", "0" → ticks of the waveform's timescale. A bare number means ticks. Null if unreadable. */
export function parseTime(text: string, tickSeconds: number): number | null {
  const m = /^\s*([0-9]*\.?[0-9]+(?:e[-+]?\d+)?)\s*(s|ms|us|µs|ns|ps|fs)?\s*$/i.exec(text);
  if (!m) return null;
  const v = Number(m[1]);
  if (!Number.isFinite(v) || v < 0) return null;
  if (!m[2]) return Math.round(v);
  return Math.round((v * UNIT[m[2].toLowerCase()]) / tickSeconds);
}

/** The next change after `t` (dir 1) or the last change before `t` (dir -1), or null. */
export function nextTransition(track: WaveTrack, t: number, dir: 1 | -1): number | null {
  const times = track.times;
  if (!times.length) return null;
  const i = changeIndexAt(times, t);
  if (dir === 1) {
    for (let k = Math.max(0, i + 1); k < times.length; k++) if (times[k] > t) return times[k];
    return null;
  }
  for (let k = times[i] === t ? i - 1 : i; k >= 0; k--) if (times[k] < t) return times[k];
  return null;
}

/** Value changes of a track inside [from, to] (not counting the value it starts with at time 0). */
export function transitionsIn(track: WaveTrack, from: number, to: number): number {
  const times = track.times;
  const a = changeIndexAt(times, from);
  const b = changeIndexAt(times, to);
  let n = b - a;
  if (a < 0 && b >= 0 && times[0] === 0) n -= 1; // the initial value isn't a transition
  return Math.max(0, n);
}
