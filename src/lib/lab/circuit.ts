import { GATES, type Bit, type GateType, type Level } from "./logic";

/**
 * Digital circuit builder model: input switches, LEDs and logic gates joined by
 * wires. Evaluation is logic level only (each wire is 0, 1 or unknown);
 * there are no voltages, currents or timing, so this is not an electrical
 * circuit simulator. Circuits with feedback (latches) are settled by
 * repeated passes from the previous state; if they never settle the result
 * is reported as oscillating.
 */

export type PartKind = "input" | "output" | GateType;

export interface Part {
  id: string;
  kind: PartKind;
  /** Top-left position on the canvas, px. */
  x: number;
  y: number;
  label?: string;
  /** Switch position, for inputs. */
  value?: Bit;
}

export interface Wire {
  id: string;
  from: string;
  /** Destination part and input index. */
  to: string;
  port: number;
}

export interface Circuit {
  parts: Part[];
  wires: Wire[];
}

export const PART_W = 84;
export const PART_H = 56;

export function inputCount(kind: PartKind): number {
  if (kind === "input") return 0;
  if (kind === "output") return 1;
  return GATES[kind].arity;
}
export const hasOutput = (kind: PartKind) => kind !== "output";

/** Port positions relative to the part's top-left corner. */
export function inputPortPos(kind: PartKind, port: number): [number, number] {
  const n = inputCount(kind);
  return [0, n === 1 ? PART_H / 2 : port === 0 ? PART_H * 0.3 : PART_H * 0.7];
}
export const outputPortPos = (): [number, number] => [PART_W, PART_H / 2];

/** Three-valued evaluation: unknown inputs give a known output only if every completion agrees. */
export function evaluateGate(type: GateType, inputs: Level[]): Level {
  const known = (v: Level): v is Bit => v === 0 || v === 1;
  if (inputs.every(known)) return GATES[type].evaluate(inputs as Bit[]);
  const unknown = inputs.map((v, i) => (known(v) ? -1 : i)).filter((i) => i >= 0);
  const outs = new Set<Bit>();
  for (let m = 0; m < 1 << unknown.length; m++) {
    const filled = inputs.map((v, i) => (known(v) ? v : (((m >> unknown.indexOf(i)) & 1) as Bit)));
    outs.add(GATES[type].evaluate(filled));
  }
  return outs.size === 1 ? [...outs][0] : "X";
}

export interface Evaluation {
  /** Output value of every part (for LEDs: what they show). */
  values: Record<string, Level>;
  wires: Record<string, Level>;
  stable: boolean;
  passes: number;
}

const MAX_PASSES = 64;

/**
 * Settle the circuit. `previous` carries gate outputs from the last
 * evaluation so latches remember their state; new gates start at 0.
 */
export function evaluate(c: Circuit, previous: Record<string, Level> = {}): Evaluation {
  const byId = new Map(c.parts.map((p) => [p.id, p]));
  const driver = new Map<string, string>(); // `${to}:${port}` → from
  for (const w of c.wires) if (byId.has(w.from) && byId.has(w.to)) driver.set(`${w.to}:${w.port}`, w.from);
  const values: Record<string, Level> = {};
  for (const p of c.parts) {
    if (p.kind === "input") values[p.id] = p.value ?? 0;
    else if (p.kind !== "output") values[p.id] = previous[p.id] === 0 || previous[p.id] === 1 ? previous[p.id] : 0;
  }
  const read = (partId: string, port: number, from: Record<string, Level>): Level => {
    const src = driver.get(`${partId}:${port}`);
    return src === undefined ? "Z" : from[src] ?? "X";
  };
  let stable = false;
  let passes = 0;
  // Gates update one at a time in a fixed order, each seeing the latest values (like a unit-delay
  // simulation). A symmetric latch then settles instead of oscillating in lock step.
  for (; passes < MAX_PASSES && !stable; passes++) {
    stable = true;
    for (const p of c.parts) {
      if (p.kind === "input" || p.kind === "output") continue;
      const ins = Array.from({ length: inputCount(p.kind) }, (_, i) => read(p.id, i, values));
      const v = evaluateGate(p.kind, ins.map((x) => (x === "Z" ? "X" : x)));
      if (v !== values[p.id]) {
        values[p.id] = v;
        stable = false;
      }
    }
  }
  if (!stable) {
    // Mark gates still changing as unknown.
    for (const p of c.parts) if (p.kind !== "input" && p.kind !== "output") values[p.id] = "X";
  }
  for (const p of c.parts) if (p.kind === "output") values[p.id] = read(p.id, 0, values);
  const wires: Record<string, Level> = {};
  for (const w of c.wires) wires[w.id] = values[w.from] ?? "X";
  return { values, wires, stable, passes };
}

/** Why a wire can't be added, or null if it can. */
export function canConnect(c: Circuit, from: string, to: string, port: number): string | null {
  const a = c.parts.find((p) => p.id === from), z = c.parts.find((p) => p.id === to);
  if (!a || !z) return "Unknown part.";
  if (!hasOutput(a.kind)) return "An LED has no output to connect from.";
  if (port < 0 || port >= inputCount(z.kind)) return "That part has no such input.";
  if (c.wires.some((w) => w.to === to && w.port === port)) return "That input already has a wire. Remove it first.";
  return null;
}

export interface CircuitIssue {
  partId: string;
  severity: "error" | "warning";
  message: string;
}

const partName = (p: Part) => (p.kind === "input" ? `Switch ${p.label ?? ""}`.trim() : p.kind === "output" ? `LED ${p.label ?? ""}`.trim() : `${p.kind} gate`);

/**
 * Checks a whole circuit: wires must join existing parts from an output to a
 * free, existing input; every gate and LED input must be connected; parts
 * whose output goes nowhere are flagged. Errors stop a circuit working as
 * intended; warnings are parts that do nothing yet.
 */
export function validateCircuit(c: Circuit): CircuitIssue[] {
  const issues: CircuitIssue[] = [];
  const byId = new Map(c.parts.map((p) => [p.id, p]));
  const used = new Set<string>();
  for (const w of c.wires) {
    const a = byId.get(w.from), z = byId.get(w.to);
    if (!a || !z) {
      issues.push({ partId: a?.id ?? z?.id ?? w.id, severity: "error", message: "A wire is connected to a part that no longer exists." });
      continue;
    }
    if (!hasOutput(a.kind)) issues.push({ partId: a.id, severity: "error", message: `${partName(a)} has no output, so a wire cannot start there.` });
    if (w.port < 0 || w.port >= inputCount(z.kind)) issues.push({ partId: z.id, severity: "error", message: `${partName(z)} has no input ${w.port + 1}.` });
    const key = `${w.to}:${w.port}`;
    if (used.has(key)) issues.push({ partId: z.id, severity: "error", message: `${partName(z)} has two wires on one input. An input can take only one.` });
    used.add(key);
  }
  for (const p of c.parts) {
    const n = inputCount(p.kind);
    const missing = Array.from({ length: n }, (_, i) => i).filter((i) => !used.has(`${p.id}:${i}`));
    if (missing.length)
      issues.push({
        partId: p.id,
        severity: "error",
        message: p.kind === "output" ? `${partName(p)} is not connected, so it cannot light.` : `${partName(p)} has ${missing.length === n ? "no inputs" : `input ${missing[0] + 1} not`} connected.`,
      });
    if (hasOutput(p.kind) && !c.wires.some((w) => w.from === p.id)) issues.push({ partId: p.id, severity: "warning", message: `${partName(p)}'s output is not used.` });
  }
  if (!c.parts.some((p) => p.kind === "output")) issues.push({ partId: "", severity: "warning", message: "Add an LED to see an output." });
  return issues;
}

let seq = 0;
export const newId = (prefix: string) => `${prefix}${Date.now().toString(36)}${(seq++).toString(36)}`;

/** Truth table of a combinational circuit over its switches, read at its LEDs. */
export function circuitTruthTable(c: Circuit): { inputs: Part[]; outputs: Part[]; rows: Array<{ in: Bit[]; out: Level[] }> } | null {
  const inputs = c.parts.filter((p) => p.kind === "input");
  const outputs = c.parts.filter((p) => p.kind === "output");
  if (inputs.length === 0 || inputs.length > 4 || outputs.length === 0) return null;
  const rows = Array.from({ length: 1 << inputs.length }, (_, r) => {
    const bits = inputs.map((_, i) => ((r >> (inputs.length - 1 - i)) & 1) as Bit);
    const parts = c.parts.map((p) => (p.kind === "input" ? { ...p, value: bits[inputs.indexOf(p)] } : p));
    const e = evaluate({ ...c, parts });
    return { in: bits, out: outputs.map((o) => e.values[o.id]) };
  });
  return { inputs, outputs, rows };
}

/* --------------------------------- Presets -------------------------------- */

export interface Preset {
  id: string;
  name: string;
  description: string;
  circuit: Circuit;
}

const P = (id: string, kind: PartKind, x: number, y: number, label?: string): Part => ({ id, kind, x, y, label, ...(kind === "input" ? { value: 0 as Bit } : {}) });
const W = (from: string, to: string, port = 0): Wire => ({ id: `w-${from}-${to}-${port}`, from, to, port });

export const PRESETS: Preset[] = [
  {
    id: "half-adder",
    name: "Half adder",
    description: "Adds two bits: XOR gives the sum, AND gives the carry.",
    circuit: {
      parts: [P("a", "input", 40, 60, "A"), P("b", "input", 40, 200, "B"), P("x", "XOR", 260, 60), P("n", "AND", 260, 200), P("s", "output", 480, 60, "Sum"), P("c", "output", 480, 200, "Carry")],
      wires: [W("a", "x", 0), W("b", "x", 1), W("a", "n", 0), W("b", "n", 1), W("x", "s"), W("n", "c")],
    },
  },
  {
    id: "full-adder",
    name: "Full adder",
    description: "Adds two bits and a carry in. Chain these to add whole numbers.",
    circuit: {
      parts: [
        P("a", "input", 20, 40, "A"),
        P("b", "input", 20, 140, "B"),
        P("ci", "input", 20, 300, "Carry in"),
        P("x1", "XOR", 200, 60),
        P("x2", "XOR", 400, 120),
        P("a1", "AND", 200, 220),
        P("a2", "AND", 400, 260),
        P("o", "OR", 580, 240),
        P("s", "output", 600, 100, "Sum"),
        P("co", "output", 760, 240, "Carry out"),
      ],
      wires: [W("a", "x1", 0), W("b", "x1", 1), W("x1", "x2", 0), W("ci", "x2", 1), W("a", "a1", 0), W("b", "a1", 1), W("x1", "a2", 0), W("ci", "a2", 1), W("a1", "o", 0), W("a2", "o", 1), W("x2", "s"), W("o", "co")],
    },
  },
  {
    id: "mux",
    name: "2-to-1 multiplexer",
    description: "The select input chooses which data input reaches the output.",
    circuit: {
      parts: [
        P("d0", "input", 20, 40, "D0"),
        P("d1", "input", 20, 260, "D1"),
        P("sel", "input", 20, 150, "Select"),
        P("inv", "NOT", 200, 100),
        P("a0", "AND", 380, 40),
        P("a1", "AND", 380, 240),
        P("o", "OR", 560, 140),
        P("y", "output", 740, 140, "Y"),
      ],
      wires: [W("sel", "inv"), W("d0", "a0", 0), W("inv", "a0", 1), W("d1", "a1", 0), W("sel", "a1", 1), W("a0", "o", 0), W("a1", "o", 1), W("o", "y")],
    },
  },
  {
    id: "sr-latch",
    name: "SR latch (memory)",
    description: "Two cross-coupled NOR gates store one bit: Set makes Q = 1, Reset makes Q = 0, and with both at 0 it remembers.",
    circuit: {
      parts: [P("s", "input", 20, 60, "Set"), P("r", "input", 20, 240, "Reset"), P("n1", "NOR", 260, 220), P("n2", "NOR", 260, 80), P("q", "output", 480, 220, "Q"), P("qn", "output", 480, 80, "Q′")],
      wires: [W("r", "n1", 0), W("n2", "n1", 1), W("s", "n2", 0), W("n1", "n2", 1), W("n1", "q"), W("n2", "qn")],
    },
  },
  {
    id: "nand-universal",
    name: "NAND-only AND and NOT",
    description: "NAND is universal: a NAND with its inputs tied is a NOT, and NAND then NOT is an AND.",
    circuit: {
      parts: [P("a", "input", 20, 60, "A"), P("b", "input", 20, 200, "B"), P("g1", "NAND", 220, 120), P("g2", "NAND", 420, 120), P("nand", "output", 420, 260, "A NAND B"), P("and", "output", 620, 120, "A AND B")],
      wires: [W("a", "g1", 0), W("b", "g1", 1), W("g1", "g2", 0), W("g1", "g2", 1), W("g1", "nand"), W("g2", "and")],
    },
  },
  {
    id: "empty",
    name: "Empty canvas",
    description: "Start from scratch: add switches, gates and LEDs, then wire them up.",
    circuit: { parts: [], wires: [] },
  },
];

/** A copy with fresh object identity (presets stay untouched). */
export const clonePreset = (p: Preset): Circuit => ({ parts: p.circuit.parts.map((x) => ({ ...x })), wires: p.circuit.wires.map((w) => ({ ...w })) });

export function isCircuit(v: unknown): v is Circuit {
  const c = v as Circuit | null;
  return !!c && Array.isArray(c.parts) && Array.isArray(c.wires) && c.parts.every((p) => typeof p.id === "string" && typeof p.x === "number" && typeof p.kind === "string");
}
