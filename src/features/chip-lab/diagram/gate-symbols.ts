/**
 * Educational symbols for Yosys's generic gate-level cells, with the exact pin positions the layout engine needs.
 *
 * Shapes follow the distinctive-shape convention (IEEE Std 91/ANSI): AND is a "D", OR a shield, XOR a shield with
 * a second back line, NOT a triangle, and a small circle (bubble) marks an inverted input or output. Two cells are
 * easy to get wrong and are drawn as what they compute:
 *   - $_ANDNOT_ is Y = A & ~B: an AND gate with a bubble on input B (not a NAND).
 *   - $_ORNOT_  is Y = A | ~B: an OR gate with a bubble on input B (not a NOR).
 * Multiplexers are trapezoids with each data input labelled by the select value that picks it. Flip-flops and
 * latches are boxes; a clock input has the edge triangle, and active-low pins have bubbles.
 *
 * Every pin of a symbol is a pin of the Yosys cell (same name), so a drawn wire is a netlist connection.
 */
import type { PinRole } from "./diagram-types";

export type SymbolKind = "and" | "or" | "xor" | "not" | "buf" | "mux" | "ff" | "latch" | "sr" | "box" | "input" | "output" | "constant" | "group";
export type Side = "WEST" | "EAST" | "NORTH" | "SOUTH";

export interface SymbolPin {
  name: string;
  dir: "in" | "out";
  side: Side;
  x: number;
  y: number;
  role: PinRole;
  inverted: boolean;
  /** Short text drawn next to the pin inside the symbol ("D", "Q", "0", "1", "R"). */
  tag?: string;
  meaning: string;
}

export interface SymbolSpec {
  kind: SymbolKind;
  w: number;
  h: number;
  pins: SymbolPin[];
  /** Short name: "AND", "D flip-flop". */
  label: string;
  /** Text drawn inside a box symbol (flip-flops, latches, generic boxes). */
  title?: string;
  subtitle?: string;
  description: string;
  /** Output bubble (NAND, NOR, XNOR, NOT, inverted MUX). */
  outBubble?: boolean;
  /** Bubble on input B (ANDNOT, ORNOT). */
  bBubble?: boolean;
  /** MUX: number of data inputs. */
  ways?: number;
}

const pol = (c: string) => (c === "N" ? "low" : "high");
const edgeWord = (c: string) => (c === "N" ? "falling" : "rising");

/** Text width estimate for 11px UI text, used to size port boxes before the browser can measure. */
export const textWidth = (s: string, px = 11) => Math.ceil(s.length * px * 0.6);

const two = (kind: SymbolKind, label: string, description: string, opts: Partial<SymbolSpec> = {}): SymbolSpec => ({
  kind,
  w: 56,
  h: 32,
  label,
  description,
  pins: [
    { name: "A", dir: "in", side: "WEST", x: 0, y: 10, role: "data", inverted: false, meaning: "input A" },
    { name: "B", dir: "in", side: "WEST", x: 0, y: 22, role: "data", inverted: !!opts.bBubble, meaning: opts.bBubble ? "input B, inverted before use (the bubble)" : "input B" },
    { name: "Y", dir: "out", side: "EAST", x: 56, y: 16, role: "data", inverted: !!opts.outBubble, meaning: "output Y" },
  ],
  ...opts,
});

const one = (kind: "not" | "buf", label: string, description: string): SymbolSpec => ({
  kind,
  w: 52,
  h: 28,
  label,
  description,
  outBubble: kind === "not",
  pins: [
    { name: "A", dir: "in", side: "WEST", x: 0, y: 14, role: "data", inverted: false, meaning: "input A" },
    { name: "Y", dir: "out", side: "EAST", x: 52, y: 14, role: "data", inverted: kind === "not", meaning: kind === "not" ? "output Y = NOT A" : "output Y = A" },
  ],
});

const SELECTS = ["S", "T", "U", "V"];
const DATA = "ABCDEFGHIJKLMNOP";

function mux(ways: number, inverted: boolean): SymbolSpec {
  const nSel = Math.round(Math.log2(ways));
  const h = ways * 16 + 20;
  const pins: SymbolPin[] = [];
  for (let i = 0; i < ways; i++) {
    const sel = SELECTS.slice(0, nSel);
    const bits = sel.map((s, k) => `${s}=${(i >> k) & 1}`).join(", ");
    pins.push({ name: DATA[i], dir: "in", side: "WEST", x: 0, y: 18 + i * 16, role: "data", inverted: false, tag: String(i), meaning: `data input ${DATA[i]}: passed to Y when ${bits}` });
  }
  const selX = (k: number) => (nSel === 1 ? 28 : 18 + k * (20 / Math.max(1, nSel - 1)));
  for (let k = 0; k < nSel; k++)
    pins.push({ name: SELECTS[k], dir: "in", side: "SOUTH", x: Math.round(selX(k)), y: h, role: "select", inverted: false, meaning: nSel === 1 ? "select: 0 picks A, 1 picks B" : `select bit ${k} (${k === 0 ? "least" : k === nSel - 1 ? "most" : "middle"} significant) of the input number` });
  pins.push({ name: "Y", dir: "out", side: "EAST", x: 56, y: Math.round(h / 2), role: "data", inverted, meaning: inverted ? "output: the selected input, inverted" : "output: the selected input" });
  const label = ways === 2 ? (inverted ? "2:1 multiplexer, inverted" : "2:1 multiplexer") : `${ways}:1 multiplexer`;
  const description =
    ways === 2
      ? `A multiplexer is a switch controlled by S: when S is 0, Y copies A; when S is 1, Y copies B.${inverted ? " This one inverts the result." : ""} Synthesis makes multiplexers from if/else, the ?: operator and case statements.`
      : `Picks one of ${ways} inputs. The select inputs (${SELECTS.slice(0, nSel).join(", ")}) form a binary number, S being the least significant bit; the input with that number goes to Y.`;
  return { kind: "mux", w: 56, h, pins, label, description, outBubble: inverted, ways };
}

function complexGate(type: string, expr: string, inputs: string[]): SymbolSpec {
  const h = Math.max(32, inputs.length * 14 + 8);
  return {
    kind: "box",
    w: 84,
    h,
    label: type.replace(/^\$_|_$/g, ""),
    title: type.replace(/^\$_|_$/g, ""),
    subtitle: expr,
    description: `A compound gate: Y = ${expr}. Real cell libraries have gates like this because one compound gate is smaller and faster than the separate AND, OR and NOT gates.`,
    pins: [
      ...inputs.map((n, i) => ({ name: n, dir: "in" as const, side: "WEST" as const, x: 0, y: 11 + i * 14, role: "data" as const, inverted: false, tag: n, meaning: `input ${n}` })),
      { name: "Y", dir: "out", side: "EAST", x: 84, y: Math.round(h / 2), role: "data", inverted: false, meaning: `output Y = ${expr}` },
    ],
  };
}

interface FfParts {
  kind: "ff" | "latch" | "sr";
  clk?: string; // P/N
  en?: string;
  rst?: string;
  set?: string;
  rstVal?: string;
  sync?: boolean;
  ceOnly?: boolean;
  load?: string;
  formal?: boolean;
}

function parseStorage(type: string): FfParts | null {
  let m: RegExpMatchArray | null;
  if ((m = type.match(/^\$_DFF_([NP])_$/))) return { kind: "ff", clk: m[1] };
  if ((m = type.match(/^\$_DFF_([NP])([NP])([01])_$/))) return { kind: "ff", clk: m[1], rst: m[2], rstVal: m[3] };
  if ((m = type.match(/^\$_DFFE_([NP])([NP])_$/))) return { kind: "ff", clk: m[1], en: m[2] };
  if ((m = type.match(/^\$_DFFE_([NP])([NP])([01])([NP])_$/))) return { kind: "ff", clk: m[1], rst: m[2], rstVal: m[3], en: m[4] };
  if ((m = type.match(/^\$_SDFF_([NP])([NP])([01])_$/))) return { kind: "ff", clk: m[1], rst: m[2], rstVal: m[3], sync: true };
  if ((m = type.match(/^\$_SDFFE_([NP])([NP])([01])([NP])_$/))) return { kind: "ff", clk: m[1], rst: m[2], rstVal: m[3], en: m[4], sync: true };
  if ((m = type.match(/^\$_SDFFCE_([NP])([NP])([01])([NP])_$/))) return { kind: "ff", clk: m[1], rst: m[2], rstVal: m[3], en: m[4], sync: true, ceOnly: true };
  if ((m = type.match(/^\$_DFFSR_([NP])([NP])([NP])_$/))) return { kind: "ff", clk: m[1], set: m[2], rst: m[3] };
  if ((m = type.match(/^\$_DFFSRE_([NP])([NP])([NP])([NP])_$/))) return { kind: "ff", clk: m[1], set: m[2], rst: m[3], en: m[4] };
  if ((m = type.match(/^\$_ALDFF_([NP])([NP])_$/))) return { kind: "ff", clk: m[1], load: m[2] };
  if ((m = type.match(/^\$_ALDFFE_([NP])([NP])([NP])_$/))) return { kind: "ff", clk: m[1], load: m[2], en: m[3] };
  if ((m = type.match(/^\$_DLATCH_([NP])_$/))) return { kind: "latch", en: m[1] };
  if ((m = type.match(/^\$_DLATCH_([NP])([NP])([01])_$/))) return { kind: "latch", en: m[1], rst: m[2], rstVal: m[3] };
  if ((m = type.match(/^\$_DLATCHSR_([NP])([NP])([NP])_$/))) return { kind: "latch", en: m[1], set: m[2], rst: m[3] };
  if ((m = type.match(/^\$_SR_([NP])([NP])_$/))) return { kind: "sr", set: m[1], rst: m[2] };
  if (type === "$_FF_") return { kind: "ff", formal: true };
  return null;
}

function storage(type: string, p: FfParts): SymbolSpec {
  const west: SymbolPin[] = [];
  const pins: SymbolPin[] = [];
  const w = 100;
  const add = (name: string, role: PinRole, inv: boolean, tag: string, meaning: string) => west.push({ name, dir: "in", side: "WEST", x: 0, y: 0, role, inverted: inv, tag, meaning });
  if (p.kind !== "sr") add("D", "data", false, "D", p.kind === "latch" ? "data input D: copied to Q while the latch is enabled" : "data input D: its value is stored at the clock edge");
  if (p.load) add("AD", "data", false, "AD", "asynchronous load data: copied to Q immediately while L is active");
  if (p.kind === "sr") {
    add("S", "set", p.set === "N", "S", `set (active ${pol(p.set!)}): makes Q 1`);
    add("R", "reset", p.rst === "N", "R", `reset (active ${pol(p.rst!)}): makes Q 0`);
  }
  if (p.kind === "ff" && p.en) add("E", "enable", p.en === "N", "EN", `enable (active ${pol(p.en)}): Q only changes at a clock edge when enabled; otherwise it keeps its value`);
  if (p.kind === "latch") add("E", "enable", p.en === "N", "EN", `enable (active ${pol(p.en!)}): while enabled, Q follows D (the latch is transparent); otherwise Q holds`);
  if (p.kind === "ff" && p.clk) add("C", "clock", p.clk === "N", "", `clock (${edgeWord(p.clk)} edge): Q takes the value of D on each ${edgeWord(p.clk)} edge`);
  const h = Math.max(48, west.length * 16 + 24);
  west.forEach((pin, i) => (pin.y = 16 + i * 16));
  pins.push(...west);
  if (p.kind !== "sr" && p.rst)
    pins.push({ name: "R", dir: "in", side: "SOUTH", x: w / 2, y: h, role: "reset", inverted: p.rst === "N", tag: "R", meaning: `${p.sync ? "synchronous" : "asynchronous"} reset (active ${pol(p.rst)}): ${p.sync ? `at the clock edge, sets Q to ${p.rstVal ?? 0}${p.ceOnly ? " (only when enabled)" : ""}` : `sets Q to ${p.rstVal ?? 0} immediately, without waiting for the clock`}` });
  if (p.kind !== "sr" && p.set) pins.push({ name: "S", dir: "in", side: "NORTH", x: w / 2, y: 0, role: "set", inverted: p.set === "N", tag: "S", meaning: `asynchronous set (active ${pol(p.set)}): sets Q to 1 immediately` });
  if (p.load) pins.push({ name: "L", dir: "in", side: "SOUTH", x: w / 2 - 20, y: h, role: "load", inverted: p.load === "N", tag: "L", meaning: `asynchronous load (active ${pol(p.load)}): copies AD to Q immediately` });
  pins.push({ name: "Q", dir: "out", side: "EAST", x: w, y: 16, role: "data", inverted: false, tag: "Q", meaning: "output Q: the stored bit" });

  let label: string;
  let subtitle = "";
  let description: string;
  if (p.kind === "ff") {
    label = p.formal ? "Flip-flop (global clock)" : p.en ? "D flip-flop with enable" : "D flip-flop";
    if (p.rst) subtitle = `${p.sync ? "sync" : "async"} reset → ${p.rstVal ?? 0}`;
    else if (p.set) subtitle = "async set/reset";
    else if (p.load) subtitle = "async load";
    description = p.formal
      ? "A flip-flop on the implicit global clock (used in formal verification)."
      : `A D flip-flop stores one bit. On each ${edgeWord(p.clk!)} edge of the clock C, Q takes the value D had just before the edge, and holds it until the next edge.` +
        (p.en ? " The enable input lets it keep its value instead." : "") +
        (p.rst ? (p.sync ? ` The reset R is synchronous: it only acts at a clock edge, setting Q to ${p.rstVal}.` : ` The reset R is asynchronous: it sets Q to ${p.rstVal ?? 0} at once, without waiting for the clock.`) : "") +
        " Synthesis makes flip-flops from always @(posedge …) blocks; each register bit becomes one flip-flop.";
  } else if (p.kind === "latch") {
    label = "D latch";
    if (p.rst) subtitle = `async reset → ${p.rstVal}`;
    description =
      "A latch stores one bit but is level-sensitive: while enabled, Q follows D; when disabled, Q holds. In RTL meant to be combinational, a latch usually means a signal isn't assigned in every branch of an always @(*) block.";
  } else {
    label = "SR latch";
    description = "A set-reset latch: S makes Q 1, R makes Q 0, and Q holds when neither is active.";
  }
  return { kind: p.kind, w, h, pins, label, title: p.kind === "ff" ? (p.formal ? "FF" : "DFF") : p.kind === "latch" ? "LATCH" : "SR", subtitle, description };
}

const GATES: Record<string, () => SymbolSpec> = {
  $_AND_: () => two("and", "AND", "AND gate: Y is 1 only when both A and B are 1."),
  $_NAND_: () => two("and", "NAND", "NAND gate (NOT AND): Y is 0 only when both A and B are 1. The bubble on the output means inverted.", { outBubble: true }),
  $_OR_: () => two("or", "OR", "OR gate: Y is 1 when A or B (or both) is 1."),
  $_NOR_: () => two("or", "NOR", "NOR gate (NOT OR): Y is 1 only when both A and B are 0. The bubble on the output means inverted.", { outBubble: true }),
  $_XOR_: () => two("xor", "XOR", "XOR gate (exclusive OR): Y is 1 when A and B are different. Used for sums and parity."),
  $_XNOR_: () => two("xor", "XNOR", "XNOR gate: Y is 1 when A and B are equal. Used in equality comparisons.", { outBubble: true }),
  $_ANDNOT_: () => two("and", "AND-NOT", "AND-NOT gate: Y = A AND (NOT B). The bubble on input B inverts it first, so Y is 1 only when A is 1 and B is 0. (It is not a NAND.)", { bBubble: true }),
  $_ORNOT_: () => two("or", "OR-NOT", "OR-NOT gate: Y = A OR (NOT B). The bubble on input B inverts it first, so Y is 1 when A is 1 or B is 0. (It is not a NOR.)", { bBubble: true }),
  $_NOT_: () => one("not", "NOT (inverter)", "NOT gate (inverter): Y is the opposite of A."),
  $_BUF_: () => one("buf", "Buffer", "Buffer: Y copies A. In a generic netlist it only joins two wires."),
  $_MUX_: () => mux(2, false),
  $_NMUX_: () => mux(2, true),
  $_MUX4_: () => mux(4, false),
  $_MUX8_: () => mux(8, false),
  $_MUX16_: () => mux(16, false),
  $_AOI3_: () => complexGate("$_AOI3_", "NOT((A AND B) OR C)", ["A", "B", "C"]),
  $_OAI3_: () => complexGate("$_OAI3_", "NOT((A OR B) AND C)", ["A", "B", "C"]),
  $_AOI4_: () => complexGate("$_AOI4_", "NOT((A AND B) OR (C AND D))", ["A", "B", "C", "D"]),
  $_OAI4_: () => complexGate("$_OAI4_", "NOT((A OR B) AND (C OR D))", ["A", "B", "C", "D"]),
};

/** A box for any other cell, with its real pins (inputs left, outputs right). */
function genericBox(type: string, inputs: string[], outputs: string[]): SymbolSpec {
  const name = type.replace(/^\$_?|_$/g, "") || type;
  const rows = Math.max(inputs.length, outputs.length, 1);
  const w = Math.max(84, textWidth(name) + 36);
  const h = rows * 16 + 20;
  return {
    kind: "box",
    w,
    h,
    label: name,
    title: name,
    description: `A ${type} cell. Semitree has no special symbol for this cell type, so it is drawn as a box with its real pins.`,
    pins: [
      ...inputs.map((n, i) => ({ name: n, dir: "in" as const, side: "WEST" as const, x: 0, y: 18 + i * 16, role: "data" as const, inverted: false, tag: n, meaning: `input ${n}` })),
      ...outputs.map((n, i) => ({ name: n, dir: "out" as const, side: "EAST" as const, x: w, y: 18 + i * 16, role: "data" as const, inverted: false, tag: n, meaning: `output ${n}` })),
    ],
  };
}

/** Symbol for a netlist cell. `inputs`/`outputs` are the cell's pin names (used for unknown cell types). */
export function symbolFor(type: string, inputs: string[], outputs: string[]): SymbolSpec {
  const g = GATES[type];
  if (g) return g();
  const st = parseStorage(type);
  if (st) return storage(type, st);
  return genericBox(type, inputs, outputs);
}

export function inputPortSymbol(label: string, signal: "clock" | "reset" | null): SymbolSpec {
  const w = textWidth(label) + (signal ? 34 : 24);
  return {
    kind: "input",
    w,
    h: 22,
    label,
    description: signal === "clock" ? "Input port used as a clock: it drives the clock pins of flip-flops." : signal === "reset" ? "Input port used as a reset: it drives reset pins of flip-flops." : "Input port of the top module.",
    pins: [{ name: "IN", dir: "out", side: "EAST", x: w, y: 11, role: signal ?? "data", inverted: false, meaning: "the value coming into the module" }],
  };
}

export function outputPortSymbol(label: string): SymbolSpec {
  const w = textWidth(label) + 24;
  return {
    kind: "output",
    w,
    h: 22,
    label,
    description: "Output port of the top module.",
    pins: [{ name: "OUT", dir: "in", side: "WEST", x: 0, y: 11, role: "data", inverted: false, meaning: "the value leaving the module" }],
  };
}

export function constantSymbol(value: string): SymbolSpec {
  return {
    kind: "constant",
    w: 26,
    h: 18,
    label: value === "0" ? "Constant 0" : value === "1" ? "Constant 1" : `Constant ${value}`,
    description: value === "x" ? "An undefined value (x): synthesis may pick 0 or 1." : `A pin tied to logic ${value}.`,
    pins: [{ name: "K", dir: "out", side: "EAST", x: 26, y: 9, role: "data", inverted: false, meaning: `constant ${value}` }],
  };
}
