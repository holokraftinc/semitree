/**
 * Line diffs and three-way merges for Chip Lab's Git integration, in the browser.
 *
 * diffLines: Myers' O(ND) diff on lines (common prefix and suffix trimmed first).
 * merge3:    the classic diff3 merge of two edits of one base. Where both sides changed the same lines differently
 *            the result keeps both, between conflict markers, and the file is reported as conflicted: Chip Lab never
 *            picks a side on its own.
 */

/** Splits text into lines, each keeping its "\n" (the last may have none). */
export function splitLines(text: string): string[] {
  if (text === "") return [];
  const out: string[] = [];
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) === 10) {
      out.push(text.slice(start, i + 1));
      start = i + 1;
    }
  }
  if (start < text.length) out.push(text.slice(start));
  return out;
}

/** Pairs [i, j] of equal lines a[i] === b[j], in order (a longest common subsequence). */
export function matchLines(a: string[], b: string[]): [number, number][] {
  let pre = 0;
  while (pre < a.length && pre < b.length && a[pre] === b[pre]) pre++;
  let suf = 0;
  while (suf < a.length - pre && suf < b.length - pre && a[a.length - 1 - suf] === b[b.length - 1 - suf]) suf++;
  const A = a.slice(pre, a.length - suf);
  const B = b.slice(pre, b.length - suf);
  const mid = myers(A, B).map(([i, j]) => [i + pre, j + pre] as [number, number]);
  const out: [number, number][] = [];
  for (let i = 0; i < pre; i++) out.push([i, i]);
  out.push(...mid);
  for (let k = suf; k > 0; k--) out.push([a.length - k, b.length - k]);
  return out;
}

/** Myers' greedy diff; returns the matched index pairs. Gives up past `maxD` edits and falls back to no matches. */
function myers(a: string[], b: string[], maxD = 20000): [number, number][] {
  const n = a.length;
  const m = b.length;
  if (n === 0 || m === 0) return [];
  const max = Math.min(n + m, maxD);
  const off = max + 1;
  let v = new Int32Array(2 * max + 3);
  const trace: Int32Array[] = [];
  let found = -1;
  for (let d = 0; d <= max; d++) {
    trace.push(v.slice());
    const nv = v;
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && v[off + k - 1] < v[off + k + 1]) ? v[off + k + 1] : v[off + k - 1] + 1;
      let y = x - k;
      while (x < n && y < m && a[x] === b[y]) {
        x++;
        y++;
      }
      nv[off + k] = x;
      if (x >= n && y >= m) {
        found = d;
        break;
      }
    }
    v = nv;
    if (found >= 0) break;
  }
  if (found < 0) return [];
  // Walk back through the saved frontiers.
  const pairs: [number, number][] = [];
  let x = n;
  let y = m;
  for (let d = found; d > 0; d--) {
    const pv = trace[d];
    const k = x - y;
    const prevK = k === -d || (k !== d && pv[off + k - 1] < pv[off + k + 1]) ? k + 1 : k - 1;
    const prevX = pv[off + prevK];
    const prevY = prevX - prevK;
    while (x > prevX && y > prevY) {
      x--;
      y--;
      pairs.push([x, y]);
    }
    x = prevX;
    y = prevY;
  }
  while (x > 0 && y > 0) {
    x--;
    y--;
    pairs.push([x, y]);
  }
  return pairs.reverse();
}

export type DiffLine = { kind: "same" | "add" | "del"; text: string; a: number | null; b: number | null };

/** A line diff of a -> b (1-based line numbers). */
export function diffLines(aText: string, bText: string): DiffLine[] {
  const a = splitLines(aText);
  const b = splitLines(bText);
  const out: DiffLine[] = [];
  let i = 0;
  let j = 0;
  for (const [mi, mj] of [...matchLines(a, b), [a.length, b.length] as [number, number]]) {
    while (i < mi) out.push({ kind: "del", text: a[i], a: ++i, b: null });
    while (j < mj) out.push({ kind: "add", text: b[j], a: null, b: ++j });
    if (mi < a.length && mj < b.length) {
      out.push({ kind: "same", text: a[mi], a: mi + 1, b: mj + 1 });
      i = mi + 1;
      j = mj + 1;
    }
  }
  return out;
}

export interface DiffHunk {
  lines: DiffLine[];
}

/** Changed lines with `context` lines around them, as hunks. */
export function hunks(lines: DiffLine[], context = 3): DiffHunk[] {
  const keep = new Array(lines.length).fill(false);
  lines.forEach((l, i) => {
    if (l.kind === "same") return;
    for (let k = Math.max(0, i - context); k <= Math.min(lines.length - 1, i + context); k++) keep[k] = true;
  });
  const out: DiffHunk[] = [];
  let cur: DiffLine[] | null = null;
  lines.forEach((l, i) => {
    if (keep[i]) (cur ??= []).push(l);
    else if (cur) {
      out.push({ lines: cur });
      cur = null;
    }
  });
  if (cur) out.push({ lines: cur });
  return out;
}

export const diffStats = (lines: DiffLine[]) => ({ added: lines.filter((l) => l.kind === "add").length, removed: lines.filter((l) => l.kind === "del").length });

export const MARK_MINE = "<<<<<<< this design";
export const MARK_SPLIT = "=======";
export const markTheirs = (label: string) => `>>>>>>> ${label}`;

/** True while the text still has conflict markers that Chip Lab wrote. */
export function hasConflictMarkers(text: string): boolean {
  return /^<<<<<<< this design$/m.test(text) || (/^=======$/m.test(text) && /^>>>>>>> /m.test(text));
}

export interface Merge3Result {
  text: string;
  conflicts: number;
}

const eq = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i]);
const withNewline = (lines: string[]) => (lines.length && !lines[lines.length - 1].endsWith("\n") ? [...lines.slice(0, -1), lines[lines.length - 1] + "\n"] : lines);

/** Three-way merge of `mine` and `theirs`, both edited from `base`. */
export function merge3(base: string, mine: string, theirs: string, theirsLabel = "repository"): Merge3Result {
  if (mine === theirs) return { text: mine, conflicts: 0 };
  if (mine === base) return { text: theirs, conflicts: 0 };
  if (theirs === base) return { text: mine, conflicts: 0 };
  const O = splitLines(base);
  const A = splitLines(mine);
  const B = splitLines(theirs);
  const mA = new Map(matchLines(O, A));
  const mB = new Map(matchLines(O, B));
  const out: string[] = [];
  let conflicts = 0;
  let i = 0;
  let a = 0;
  let b = 0;
  while (i < O.length || a < A.length || b < B.length) {
    if (i < O.length && mA.get(i) === a && mB.get(i) === b) {
      out.push(O[i]);
      i++;
      a++;
      b++;
      continue;
    }
    // The next base line kept by both sides, after the current position.
    let k = i;
    while (k < O.length && !(mA.has(k) && mB.has(k) && mA.get(k)! >= a && mB.get(k)! >= b)) k++;
    const ak = k < O.length ? mA.get(k)! : A.length;
    const bk = k < O.length ? mB.get(k)! : B.length;
    const o = O.slice(i, k);
    const ca = A.slice(a, ak);
    const cb = B.slice(b, bk);
    if (eq(ca, o)) out.push(...cb);
    else if (eq(cb, o)) out.push(...ca);
    else if (eq(ca, cb)) out.push(...ca);
    else {
      conflicts++;
      out.push(`${MARK_MINE}\n`, ...withNewline(ca), `${MARK_SPLIT}\n`, ...withNewline(cb), `${markTheirs(theirsLabel)}\n`);
    }
    i = k;
    a = ak;
    b = bk;
  }
  return { text: out.join(""), conflicts };
}
