/**
 * Logic gates and their CMOS transistor implementations, evaluated at switch
 * level: an nMOS transistor conducts when its gate is 1, a pMOS when its gate
 * is 0. A stage drives its output to 1 when the pull-up network connects it to
 * VDD and to 0 when the pull-down network connects it to ground. This is the
 * standard switch-level abstraction; it has no voltages, currents or delays.
 */

export type Bit = 0 | 1;
export type GateType = "NOT" | "AND" | "OR" | "NAND" | "NOR" | "XOR" | "XNOR";

export const GATE_TYPES: GateType[] = ["NOT", "AND", "OR", "NAND", "NOR", "XOR", "XNOR"];

export interface GateInfo {
  type: GateType;
  name: string;
  arity: 1 | 2;
  /** Boolean expression with inputs A and B. */
  expression: string;
  summary: string;
  evaluate(inputs: Bit[]): Bit;
}

const b = (v: boolean): Bit => (v ? 1 : 0);

export const GATES: Record<GateType, GateInfo> = {
  NOT: { type: "NOT", name: "NOT (inverter)", arity: 1, expression: "Y = NOT A", summary: "The output is the opposite of the input.", evaluate: ([a]) => b(!a) },
  AND: { type: "AND", name: "AND", arity: 2, expression: "Y = A · B", summary: "1 only when both inputs are 1.", evaluate: ([a, c]) => b(!!a && !!c) },
  OR: { type: "OR", name: "OR", arity: 2, expression: "Y = A + B", summary: "1 when either input (or both) is 1.", evaluate: ([a, c]) => b(!!a || !!c) },
  NAND: { type: "NAND", name: "NAND", arity: 2, expression: "Y = NOT (A · B)", summary: "0 only when both inputs are 1. Any logic can be built from NAND gates alone.", evaluate: ([a, c]) => b(!(a && c)) },
  NOR: { type: "NOR", name: "NOR", arity: 2, expression: "Y = NOT (A + B)", summary: "1 only when both inputs are 0. Also universal on its own.", evaluate: ([a, c]) => b(!(a || c)) },
  XOR: { type: "XOR", name: "XOR (exclusive OR)", arity: 2, expression: "Y = A ⊕ B", summary: "1 when the inputs differ. The sum bit of an adder.", evaluate: ([a, c]) => b(a !== c) },
  XNOR: { type: "XNOR", name: "XNOR (equivalence)", arity: 2, expression: "Y = NOT (A ⊕ B)", summary: "1 when the inputs are equal.", evaluate: ([a, c]) => b(a === c) },
};

/** All input combinations in binary order, with the output. */
export function truthTable(type: GateType): Array<{ inputs: Bit[]; output: Bit }> {
  const g = GATES[type];
  const rows = 1 << g.arity;
  return Array.from({ length: rows }, (_, r) => {
    const inputs = Array.from({ length: g.arity }, (_, i) => ((r >> (g.arity - 1 - i)) & 1) as Bit);
    return { inputs, output: g.evaluate(inputs) };
  });
}

/* ----------------------------- CMOS networks ----------------------------- */

/** A series-parallel transistor network. `gate` names the signal on the transistor's gate. */
export type Network =
  | { kind: "fet"; id: string; gate: string }
  | { kind: "series"; items: Network[] }
  | { kind: "parallel"; items: Network[] };

export interface Stage {
  /** Signal this stage drives. */
  out: string;
  /** What the stage is, in words (e.g. "NAND of A and B"). */
  label: string;
  /** pMOS network between VDD and the output. */
  pullUp: Network;
  /** nMOS network between the output and ground. */
  pullDown: Network;
}

export interface CmosImplementation {
  type: GateType;
  stages: Stage[];
  transistorCount: number;
  note: string;
}

const fet = (id: string, gate: string): Network => ({ kind: "fet", id, gate });
const ser = (...items: Network[]): Network => ({ kind: "series", items });
const par = (...items: Network[]): Network => ({ kind: "parallel", items });
const inverter = (input: string, out: string, prefix: string, label = `Inverter: ${out} = NOT ${input}`): Stage => ({
  out,
  label,
  pullUp: fet(`${prefix}p`, input),
  pullDown: fet(`${prefix}n`, input),
});

function countFets(n: Network): number {
  return n.kind === "fet" ? 1 : n.items.reduce((s, i) => s + countFets(i), 0);
}

function impl(type: GateType, stages: Stage[], note: string): CmosImplementation {
  return { type, stages, note, transistorCount: stages.reduce((s, st) => s + countFets(st.pullUp) + countFets(st.pullDown), 0) };
}

/**
 * Static CMOS implementations. Inverted signals are written with a prime
 * (A′). AND and OR are a NAND / NOR followed by an inverter, as in real cell
 * libraries; XOR and XNOR use input inverters and a complex gate.
 */
export const CMOS: Record<GateType, CmosImplementation> = {
  NOT: impl("NOT", [inverter("A", "Y", "M", "Inverter")], "Two transistors: the pMOS pulls the output up when A is 0, the nMOS pulls it down when A is 1."),
  NAND: impl(
    "NAND",
    [{ out: "Y", label: "NAND", pullUp: par(fet("PA", "A"), fet("PB", "B")), pullDown: ser(fet("NA", "A"), fet("NB", "B")) }],
    "pMOS in parallel, nMOS in series: the output is pulled down only when both A and B are 1.",
  ),
  NOR: impl(
    "NOR",
    [{ out: "Y", label: "NOR", pullUp: ser(fet("PA", "A"), fet("PB", "B")), pullDown: par(fet("NA", "A"), fet("NB", "B")) }],
    "pMOS in series, nMOS in parallel: the output is pulled up only when both A and B are 0.",
  ),
  AND: impl(
    "AND",
    [
      { out: "X", label: "NAND stage: X = NOT (A AND B)", pullUp: par(fet("PA", "A"), fet("PB", "B")), pullDown: ser(fet("NA", "A"), fet("NB", "B")) },
      inverter("X", "Y", "I", "Inverter: Y = NOT X"),
    ],
    "CMOS stages naturally invert, so AND is a NAND followed by an inverter (6 transistors).",
  ),
  OR: impl(
    "OR",
    [
      { out: "X", label: "NOR stage: X = NOT (A OR B)", pullUp: ser(fet("PA", "A"), fet("PB", "B")), pullDown: par(fet("NA", "A"), fet("NB", "B")) },
      inverter("X", "Y", "I", "Inverter: Y = NOT X"),
    ],
    "OR is a NOR followed by an inverter (6 transistors).",
  ),
  XOR: impl(
    "XOR",
    [
      inverter("A", "A′", "IA"),
      inverter("B", "B′", "IB"),
      {
        out: "Y",
        label: "Complex gate: Y = A·B′ + A′·B",
        pullUp: ser(par(fet("P1", "A"), fet("P2", "B")), par(fet("P3", "A′"), fet("P4", "B′"))),
        pullDown: par(ser(fet("N1", "A"), fet("N2", "B")), ser(fet("N3", "A′"), fet("N4", "B′"))),
      },
    ],
    "Input inverters make A′ and B′; the complex gate pulls down when the inputs are equal (12 transistors).",
  ),
  XNOR: impl(
    "XNOR",
    [
      inverter("A", "A′", "IA"),
      inverter("B", "B′", "IB"),
      {
        out: "Y",
        label: "Complex gate: Y = A·B + A′·B′",
        pullUp: ser(par(fet("P1", "A"), fet("P2", "B′")), par(fet("P3", "A′"), fet("P4", "B"))),
        pullDown: par(ser(fet("N1", "A"), fet("N2", "B′")), ser(fet("N3", "A′"), fet("N4", "B"))),
      },
    ],
    "Like XOR with the inverted inputs swapped on one branch, so it pulls down when the inputs differ (12 transistors).",
  ),
};

export type Level = Bit | "Z" | "X";

/** Does a network conduct, given the signals? `p` networks use pMOS (on at 0). */
export function conducts(n: Network, signals: Record<string, Level>, polarity: "p" | "n"): boolean {
  if (n.kind === "fet") {
    const g = signals[n.gate];
    return polarity === "n" ? g === 1 : g === 0;
  }
  return n.kind === "series" ? n.items.every((i) => conducts(i, signals, polarity)) : n.items.some((i) => conducts(i, signals, polarity));
}

/** Ids of transistors that are switched on (whether or not they carry current). */
export function onFets(n: Network, signals: Record<string, Level>, polarity: "p" | "n", into: Set<string> = new Set()): Set<string> {
  if (n.kind === "fet") {
    if (conducts(n, signals, polarity)) into.add(n.id);
  } else n.items.forEach((i) => onFets(i, signals, polarity, into));
  return into;
}

/**
 * Transistors on a complete conducting path through the network (the
 * highlighted signal path). A transistor that is on but in a broken series
 * branch carries no current and is not included.
 */
export function pathFets(n: Network, signals: Record<string, Level>, polarity: "p" | "n", into: Set<string> = new Set()): Set<string> {
  if (!conducts(n, signals, polarity)) return into;
  if (n.kind === "fet") into.add(n.id);
  else n.items.forEach((i) => pathFets(i, signals, polarity, into));
  return into;
}

export interface StageResult {
  stage: Stage;
  value: Level;
  pullUpOn: boolean;
  pullDownOn: boolean;
  onIds: Set<string>;
  pathIds: Set<string>;
}

export interface SwitchLevelResult {
  output: Level;
  signals: Record<string, Level>;
  stages: StageResult[];
}

/** Evaluate a gate's CMOS implementation at switch level. */
export function simulateCmos(type: GateType, inputs: Bit[]): SwitchLevelResult {
  const signals: Record<string, Level> = { A: inputs[0] ?? 0 };
  if (GATES[type].arity === 2) signals.B = inputs[1] ?? 0;
  const stages = CMOS[type].stages.map((stage): StageResult => {
    const pullUpOn = conducts(stage.pullUp, signals, "p");
    const pullDownOn = conducts(stage.pullDown, signals, "n");
    const value: Level = pullUpOn && pullDownOn ? "X" : pullUpOn ? 1 : pullDownOn ? 0 : "Z";
    signals[stage.out] = value;
    const onIds = onFets(stage.pullUp, signals, "p");
    onFets(stage.pullDown, signals, "n", onIds);
    const pathIds = pathFets(stage.pullUp, signals, "p");
    pathFets(stage.pullDown, signals, "n", pathIds);
    return { stage, value, pullUpOn, pullDownOn, onIds, pathIds };
  });
  return { output: signals.Y ?? "X", signals, stages };
}

/** Layout of a series-parallel network on a grid of transistor cells. */
export interface FetCell {
  id: string;
  gate: string;
  col: number;
  row: number;
}
export interface NetworkLayout {
  cols: number;
  rows: number;
  fets: FetCell[];
  /** Vertical wire segments in cell units: x, y0, y1. */
  vertical: Array<[number, number, number]>;
  /** Horizontal rails in cell units: y, x0, x1. */
  horizontal: Array<[number, number, number]>;
  /** x of the network's top and bottom terminals. */
  top: number;
  bottom: number;
}

/**
 * Series stacks vertically, parallel side by side. Coordinates are cell
 * units: a transistor occupies one cell, its channel running from the top
 * edge (y = row) to the bottom edge (y = row + 1) at x = col + 0.5.
 */
export function layoutNetwork(n: Network): NetworkLayout {
  const out: NetworkLayout = { cols: 0, rows: 0, fets: [], vertical: [], horizontal: [], top: 0, bottom: 0 };
  const size = (m: Network): [number, number] => {
    if (m.kind === "fet") return [1, 1];
    const s = m.items.map(size);
    return m.kind === "series" ? [Math.max(...s.map((x) => x[0])), s.reduce((a, x) => a + x[1], 0)] : [s.reduce((a, x) => a + x[0], 0), Math.max(...s.map((x) => x[1]))];
  };
  /** Place `m` in the box (x, y, w, h); returns the x of its top and bottom terminals. */
  const place = (m: Network, x: number, y: number, h: number): { top: number; bottom: number } => {
    const [w, mh] = size(m);
    if (m.kind === "fet") {
      const cx = x + 0.5;
      out.fets.push({ id: m.id, gate: m.gate, col: x, row: y + (h - 1) / 2 });
      // Stretch to the box height with wire above and below the transistor.
      const r = y + (h - 1) / 2;
      if (r > y) out.vertical.push([cx, y, r]);
      if (r + 1 < y + h) out.vertical.push([cx, r + 1, y + h]);
      return { top: cx, bottom: cx };
    }
    if (m.kind === "series") {
      let yy = y;
      let first: number | null = null, last = 0;
      const extra = h - mh;
      m.items.forEach((it, i) => {
        const ih = size(it)[1] + (i === m.items.length - 1 ? extra : 0);
        const t = place(it, x + (w - size(it)[0]) / 2, yy, ih);
        if (first === null) first = t.top;
        else if (Math.abs(t.top - last) > 1e-6) out.horizontal.push([yy, Math.min(t.top, last), Math.max(t.top, last)]);
        last = t.bottom;
        yy += ih;
      });
      return { top: first ?? x + w / 2, bottom: last };
    }
    // Parallel: shared rails at the top and bottom of the box.
    let xx = x;
    const tops: number[] = [], bottoms: number[] = [];
    for (const it of m.items) {
      const t = place(it, xx, y, h);
      tops.push(t.top);
      bottoms.push(t.bottom);
      xx += size(it)[0];
    }
    out.horizontal.push([y, Math.min(...tops), Math.max(...tops)], [y + h, Math.min(...bottoms), Math.max(...bottoms)]);
    const mid = x + w / 2;
    return { top: mid, bottom: mid };
  };
  const [w, h] = size(n);
  out.cols = w;
  out.rows = h;
  const t = place(n, 0, 0, h);
  out.top = t.top;
  out.bottom = t.bottom;
  return out;
}
