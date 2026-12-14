/**
 * Source-line <-> netlist-cell mapping for the gate diagram.
 *
 * Yosys records where each cell came from in its "src" attribute ("design.v:4.15-4.23"). Two things make that
 * incomplete for a learner's gate-level netlist:
 *
 * 1. ABC rebuilds all combinational logic and the gates it writes back carry no "src" at all. Flip-flops (and any
 *    cell ABC didn't touch) keep theirs: those mappings are **exact** (Yosys's own record on that cell).
 * 2. For ABC's gates we compare the final netlist with earlier netlists of the same run, whose cells still have
 *    "src": first the one written after the design check, before optimisation merges logic from different lines
 *    (pre_opt.json), then the one written just before ABC (pre_abc.json), which also reaches logic feeding
 *    flip-flops. Some signals keep their identity across optimisation: module ports, pins of cells that exist in
 *    both netlists (flip-flops, by cell name) and wires named in the learner's Verilog. For a final gate G we find
 *    those edge signals its logic reads (I) and feeds (O), then take the earlier cells that lie on a path from I
 *    to O: their source lines are G's **traced** lines. That is the honest answer to "which lines
 *    does this gate help implement", but it is not exact: ABC can merge logic from several lines into one gate and
 *    split one line over many, so traced mappings are always labelled approximate.
 *
 * Nothing here guesses from names or positions, and a gate with no evidence gets confidence "none".
 */
import type { YosysJsonNetlist } from "../synthesis/netlist-parser";
import { DIAGRAM_LIMITS } from "./diagram-limits";
import type { CellMapping, LineCells, MapConfidence, SourceMap, SrcRange } from "./diagram-types";
import { buildGraph, isPortBit, type Bit, type NetlistGraph } from "./netlist-graph";

const SRC_RE = /^(.+?):(\d+)(?:\.(\d+))?(?:-(\d+)(?:\.(\d+))?)?$/;

/**
 * Parses a Yosys "src" attribute into ranges in the learner's files. Yosys joins several locations with "|"
 * (the user's line, then lines of its own techmap library, which are dropped).
 */
export function parseSrc(src: string | null | undefined, userFiles: ReadonlySet<string>): SrcRange[] {
  if (!src) return [];
  const out: SrcRange[] = [];
  for (const part of String(src).split("|")) {
    const m = part.trim().match(SRC_RE);
    if (!m) continue;
    const file = m[1];
    if (!userFiles.has(file)) continue;
    const startLine = Number(m[2]);
    const endLine = m[4] ? Number(m[4]) : startLine;
    if (!Number.isFinite(startLine) || startLine < 1 || endLine < startLine) continue;
    out.push({ file, startLine, endLine });
  }
  return out;
}

export const rangeKey = (r: SrcRange) => `${r.file}:${r.startLine}-${r.endLine}`;
export const lineKey = (file: string, line: number) => `${file}:${line}`;

function dedupe(ranges: SrcRange[]): SrcRange[] {
  const seen = new Map<string, SrcRange>();
  for (const r of ranges) seen.set(rangeKey(r), r);
  return [...seen.values()].sort((a, b) => (a.file === b.file ? a.startLine - b.startLine || a.endLine - b.endLine : a.file < b.file ? -1 : 1));
}

/** ABC's cells are named "$abc$<run>$..." by Yosys. */
export const isAbcCell = (name: string) => name.startsWith("$abc$");

/** Word-level and gate-level storage cells: tracing never walks through them (they are where logic cones end). */
const SEQ_RE = /^\$(_DFF|_DFFE|_SDFF|_SDFFE|_SDFFCE|_DFFSR|_DFFSRE|_ALDFF|_ALDFFE|_DLATCH|_DLATCHSR|_SR_|_FF_|dff|adff|sdff|dffe|adffe|sdffe|sdffce|dffsr|dffsre|aldff|aldffe|dlatch|adlatch|dlatchsr|sr$|ff$|mem)/;
export const isStorageType = (type: string) => SEQ_RE.test(type);

/**
 * Names that identify a net in two netlists of the same run: port bits, pins of cells that exist in both (by cell
 * name), and wire names from the learner's Verilog that Yosys kept.
 */
function anchorKeys(g: NetlistGraph, bit: number, sharedCells: ReadonlySet<string>): string[] {
  const keys: string[] = [];
  const d = g.driver.get(bit);
  for (const e of [...(d ? [d] : []), ...(g.loads.get(bit) ?? [])]) {
    if (isPortBit(e)) keys.push(`p:${e.port}:${e.bit}`);
    else if (sharedCells.has(g.cells[e.cell].name)) keys.push(`c:${g.cells[e.cell].name}:${e.pin}:${e.bit}`);
  }
  // Register outputs are left out: the fsm pass re-encodes state registers under the same name (state[0] then means
  // something else), so a register's name is not evidence of the same signal.
  if (!(d && !isPortBit(d) && isStorageType(g.cells[d.cell].type))) for (const nm of g.netNames.get(bit) ?? []) keys.push(`n:${nm}`);
  return keys;
}

function allNetBits(g: NetlistGraph): Set<number> {
  const s = new Set<number>(g.driver.keys());
  for (const b of g.loads.keys()) s.add(b);
  return s;
}

/** A fixed-size bit set over pre-ABC cell indices. */
class BitSet {
  readonly w: Uint32Array;
  constructor(n: number) {
    this.w = new Uint32Array((n + 31) >>> 5);
  }
  add(i: number) {
    this.w[i >>> 5] |= 1 << (i & 31);
  }
  or(o: BitSet) {
    for (let i = 0; i < this.w.length; i++) this.w[i] |= o.w[i];
  }
  and(o: BitSet) {
    for (let i = 0; i < this.w.length; i++) this.w[i] &= o.w[i];
  }
  empty(): boolean {
    for (let i = 0; i < this.w.length; i++) if (this.w[i]) return false;
    return true;
  }
  *items(): Generator<number> {
    for (let i = 0; i < this.w.length; i++) {
      let x = this.w[i];
      while (x) {
        const t = x & -x;
        yield (i << 5) + (31 - Math.clz32(t));
        x ^= t;
      }
    }
  }
}

interface Tracer {
  /** Ranges for a final ABC gate, or null when nothing was found. */
  trace(cell: number): SrcRange[] | null;
}

/**
 * Traces final ABC gates through one earlier netlist of the same run (`pre`). Cells of `pre` that are absent from
 * the final netlist (by name) form the region optimisation rebuilt; storage cells always end a cone.
 */
function makeTracer(fin: NetlistGraph, pre: NetlistGraph, userFiles: ReadonlySet<string>): Tracer {
  const finNames = new Set(fin.cells.map((c) => c.name));
  const preNames = new Set(pre.cells.map((c) => c.name));
  const shared = new Set([...finNames].filter((x) => preNames.has(x)));

  // Keys present on each side; a net is an edge signal only if one of its keys exists on both sides.
  const finKeys = new Map<number, string[]>();
  const finKeySet = new Set<string>();
  for (const b of allNetBits(fin)) {
    const k = anchorKeys(fin, b, shared);
    finKeys.set(b, k);
    for (const x of k) finKeySet.add(x);
  }
  const preAnchor = new Map<string, number>();
  const preBoundary = new Set<number>();
  for (const b of allNetBits(pre)) {
    for (const k of anchorKeys(pre, b, shared)) {
      if (!finKeySet.has(k)) continue;
      if (!preAnchor.has(k)) preAnchor.set(k, b);
      preBoundary.add(b);
    }
  }
  const inRegion = pre.cells.map((c) => !finNames.has(c.name) && !isStorageType(c.type));
  const preRanges = pre.cells.map((c) => parseSrc(c.src, userFiles));
  const n = pre.cells.length;

  const backMemo = new Map<number, BitSet>();
  const fwdMemo = new Map<number, BitSet>();
  /** Region cells in the fan-in of edge net `bit`, stopping at other edge nets and storage cells. */
  const back = (bit: number): BitSet => {
    let s = backMemo.get(bit);
    if (s) return s;
    s = new BitSet(n);
    const stack: number[] = [bit];
    const seen = new Set<number>([bit]);
    while (stack.length) {
      const b = stack.pop()!;
      const d = pre.driver.get(b);
      if (!d || isPortBit(d) || !inRegion[d.cell]) continue;
      s.add(d.cell);
      for (const inp of pre.cells[d.cell].inputs)
        for (const x of inp.bits)
          if (typeof x === "number" && !seen.has(x) && !preBoundary.has(x)) {
            seen.add(x);
            stack.push(x);
          }
    }
    backMemo.set(bit, s);
    return s;
  };
  /** Region cells in the fan-out of edge net `bit`, stopping at other edge nets and storage cells. */
  const fwd = (bit: number): BitSet => {
    let s = fwdMemo.get(bit);
    if (s) return s;
    s = new BitSet(n);
    const stack: number[] = [bit];
    const seen = new Set<number>([bit]);
    while (stack.length) {
      const b = stack.pop()!;
      for (const l of pre.loads.get(b) ?? []) {
        if (isPortBit(l) || !inRegion[l.cell]) continue;
        s.add(l.cell);
        for (const o of pre.cells[l.cell].outputs)
          for (const x of o.bits)
            if (typeof x === "number" && !seen.has(x) && !preBoundary.has(x)) {
              seen.add(x);
              stack.push(x);
            }
      }
    }
    fwdMemo.set(bit, s);
    return s;
  };

  const preNetsMemo = new Map<number, number[]>();
  /** Final edge net -> the same signal's net(s) in `pre`. */
  const preNetsOf = (bit: number): number[] => {
    let r = preNetsMemo.get(bit);
    if (r) return r;
    r = [];
    for (const k of finKeys.get(bit) ?? []) {
      const pb = preAnchor.get(k);
      if (pb !== undefined && !r.includes(pb)) r.push(pb);
    }
    preNetsMemo.set(bit, r);
    return r;
  };
  const isFinEdge = (bit: number) => preNetsOf(bit).length > 0;
  const isAbcAt = (c: number) => isAbcCell(fin.cells[c].name);

  const outMemo = new Map<number, Set<number>>();
  const inMemo = new Map<number, Set<number>>();
  /** Edge nets (final ids) that ABC gate `c`'s output reaches. */
  const outs = (c: number): Set<number> => {
    const m = outMemo.get(c);
    if (m) return m;
    const s = new Set<number>();
    outMemo.set(c, s); // also guards against a (malformed) loop
    for (const o of fin.cells[c].outputs)
      for (const b of o.bits) {
        if (typeof b !== "number") continue;
        if (isFinEdge(b)) s.add(b);
        else for (const l of fin.loads.get(b) ?? []) if (!isPortBit(l) && isAbcAt(l.cell)) for (const x of outs(l.cell)) s.add(x);
      }
    return s;
  };
  /** Edge nets (final ids) that ABC gate `c`'s logic reads. */
  const ins = (c: number): Set<number> => {
    const m = inMemo.get(c);
    if (m) return m;
    const s = new Set<number>();
    inMemo.set(c, s);
    for (const i of fin.cells[c].inputs)
      for (const b of i.bits) {
        if (typeof b !== "number") continue;
        if (isFinEdge(b)) s.add(b);
        else {
          const d = fin.driver.get(b);
          if (d && !isPortBit(d) && isAbcAt(d.cell)) for (const x of ins(d.cell)) s.add(x);
        }
      }
    return s;
  };

  const cache = new Map<string, SrcRange[] | null>();
  return {
    trace(c) {
      const O = [...new Set([...outs(c)].flatMap(preNetsOf))].sort((a, b) => a - b);
      const I = [...new Set([...ins(c)].flatMap(preNetsOf))].sort((a, b) => a - b);
      if (O.length === 0) return null;
      const key = `${O.join(",")}|${I.join(",")}`;
      if (cache.has(key)) return cache.get(key)!;
      const cand = new BitSet(n);
      for (const o of O) cand.or(back(o));
      if (I.length) {
        const f = new BitSet(n);
        for (const i of I) f.or(fwd(i));
        const both = new BitSet(n);
        both.or(cand);
        both.and(f);
        if (!both.empty()) cand.and(f);
      }
      const ranges: SrcRange[] = [];
      for (const i of cand.items()) ranges.push(...preRanges[i]);
      const r = ranges.length ? dedupe(ranges) : null;
      cache.set(key, r);
      return r;
    },
  };
}

function parseJson(text: string | null): YosysJsonNetlist | null {
  if (!text) return null;
  try {
    return JSON.parse(text) as YosysJsonNetlist;
  } catch {
    return null;
  }
}

export interface TraceSnapshots {
  /** After the design check, before optimisation (yosys-flow.ts PRE_OPT_FILE). Tried first: most precise. */
  preOpt: string | null;
  /** Just before ABC (PRE_ABC_FILE). Reaches gates whose cones end at flip-flops. */
  preAbc: string | null;
}

/** Builds the source map for the final netlist (already parsed into `fin`). */
export function buildSourceMap(fin: NetlistGraph, snapshots: TraceSnapshots, userFiles: string[]): SourceMap {
  const files = new Set(userFiles);
  const cells: Record<string, CellMapping> = {};
  const tracers: Tracer[] = [];
  let note: string | null = null;
  if (fin.cells.some((c) => isAbcCell(c.name))) {
    for (const json of [snapshots.preOpt, snapshots.preAbc]) {
      const data = parseJson(json);
      const pre = data ? buildGraph(data, fin.top) : null;
      if (!pre) continue;
      if (pre.cells.length > DIAGRAM_LIMITS.maxTraceCells || fin.cells.length > DIAGRAM_LIMITS.maxTraceCells) {
        note = `The design is too large to trace gates back to source lines (over ${DIAGRAM_LIMITS.maxTraceCells.toLocaleString("en")} cells).`;
        tracers.length = 0;
        break;
      }
      tracers.push(makeTracer(fin, pre, files));
    }
    if (!tracers.length && !note) note = "The netlists from before optimisation weren't available, so gates rebuilt by ABC aren't linked to source lines.";
  }
  const counts: Record<MapConfidence, number> = { exact: 0, traced: 0, none: 0 };
  for (const c of fin.cells) {
    const own = parseSrc(c.src, files);
    let m: CellMapping = { confidence: "none", ranges: [] };
    if (own.length) m = { confidence: "exact", ranges: dedupe(own) };
    else if (isAbcCell(c.name))
      for (const t of tracers) {
        const r = t.trace(c.index);
        if (r) {
          m = { confidence: "traced", ranges: r };
          break;
        }
      }
    cells[c.name] = m;
    counts[m.confidence]++;
  }
  const lines: Record<string, LineCells> = {};
  for (const [name, m] of Object.entries(cells)) {
    for (const r of m.ranges) {
      const end = Math.min(r.endLine, r.startLine + DIAGRAM_LIMITS.maxRangeLines - 1);
      for (let l = r.startLine; l <= end; l++) {
        const k = lineKey(r.file, l);
        const e = (lines[k] ??= { exact: [], traced: [] });
        const list = m.confidence === "exact" ? e.exact : e.traced;
        if (list[list.length - 1] !== name) list.push(name);
      }
    }
  }
  return { cells, lines, traced: tracers.length > 0, note, counts };
}

/** Cells for a clicked source line, exact first. */
export function cellsForLine(map: SourceMap, file: string, line: number): LineCells {
  return map.lines[lineKey(file, line)] ?? { exact: [], traced: [] };
}

/** Lines (in `file`) that a cell maps to, expanded from its ranges. */
export function linesForCell(map: SourceMap, cell: string, file: string): number[] {
  const m = map.cells[cell];
  if (!m) return [];
  const out = new Set<number>();
  for (const r of m.ranges) {
    if (r.file !== file) continue;
    const end = Math.min(r.endLine, r.startLine + DIAGRAM_LIMITS.maxRangeLines - 1);
    for (let l = r.startLine; l <= end; l++) out.add(l);
  }
  return [...out].sort((a, b) => a - b);
}

/** Every line in `file` that maps to at least one cell (for the editor's "has gates" marks). */
export function mappedLines(map: SourceMap, file: string): number[] {
  const prefix = `${file}:`;
  return Object.keys(map.lines)
    .filter((k) => k.startsWith(prefix))
    .map((k) => Number(k.slice(prefix.length)))
    .filter((n) => Number.isInteger(n))
    .sort((a, b) => a - b);
}

/** For tests and callers that hold only JSON. */
export function sourceMapFromJson(netlistJson: string, snapshots: TraceSnapshots, top: string, userFiles: string[]): SourceMap | null {
  const data = parseJson(netlistJson);
  const g = data ? buildGraph(data, top) : null;
  return g ? buildSourceMap(g, snapshots, userFiles) : null;
}

export type { Bit };
