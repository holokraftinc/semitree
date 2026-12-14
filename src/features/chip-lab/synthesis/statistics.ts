/**
 * Cell statistics for a synthesized netlist: which generic cells it uses, and how many are combinational gates,
 * sequential elements (flip-flops and latches) or something else.
 *
 * The cells are Yosys's built-in, technology-independent cells ($_AND_, $_DFF_P_, …). Counting them says how
 * much generic logic the RTL describes after optimisation. It is not a count of cells in any real standard cell
 * library (such as Sky130) and not a count of anything on fabricated silicon: a real flow maps to a library's own
 * cells (often complex ones like AOI22 or scan flip-flops), sizes and buffers them, and adds clock trees.
 */
import type { ParsedNetlist } from "./netlist-parser";
import { SYNTHESIS_LIMITS } from "./synthesis-limits";
import type { CellClass, CellInfo, CellTypeCount, SynthesisStatistics } from "./synthesis-types";

const GATE_LABELS: Record<string, string> = {
  $_NOT_: "NOT (inverter)",
  $_AND_: "AND",
  $_NAND_: "NAND",
  $_OR_: "OR",
  $_NOR_: "NOR",
  $_XOR_: "XOR",
  $_XNOR_: "XNOR",
  $_ANDNOT_: "AND-NOT (A & ~B)",
  $_ORNOT_: "OR-NOT (A | ~B)",
  $_MUX_: "2:1 multiplexer",
  $_NMUX_: "2:1 multiplexer, inverted",
  $_MUX4_: "4:1 multiplexer",
  $_MUX8_: "8:1 multiplexer",
  $_MUX16_: "16:1 multiplexer",
  $_AOI3_: "AND-OR-invert (3 inputs)",
  $_OAI3_: "OR-AND-invert (3 inputs)",
  $_AOI4_: "AND-OR-invert (4 inputs)",
  $_OAI4_: "OR-AND-invert (4 inputs)",
};
/** Combinational cells that are not logic gates. */
const NON_GATE_COMB: Record<string, string> = {
  $_BUF_: "Buffer",
};

const edge = (c: string) => (c === "P" ? "rising edge" : "falling edge");
const level = (c: string) => (c === "P" ? "active high" : "active low");

/** Readable label for a sequential cell type, or null if the type isn't one. */
export function sequentialLabel(type: string): string | null {
  let m: RegExpMatchArray | null;
  if ((m = type.match(/^\$_DFF_([NP])_$/))) return `D flip-flop (${edge(m[1])})`;
  if ((m = type.match(/^\$_DFF_([NP])([NP])([01])_$/))) return `D flip-flop (${edge(m[1])}, async reset to ${m[3]}, ${level(m[2])})`;
  if ((m = type.match(/^\$_DFFE_([NP])([NP])_$/))) return `D flip-flop with enable (${edge(m[1])})`;
  if ((m = type.match(/^\$_DFFE_([NP])([NP])([01])([NP])_$/))) return `D flip-flop with enable (${edge(m[1])}, async reset to ${m[3]})`;
  if ((m = type.match(/^\$_SDFF_([NP])([NP])([01])_$/))) return `D flip-flop (${edge(m[1])}, sync reset to ${m[3]})`;
  if ((m = type.match(/^\$_SDFFC?E_([NP])([NP])([01])([NP])_$/))) return `D flip-flop with enable (${edge(m[1])}, sync reset to ${m[3]})`;
  if ((m = type.match(/^\$_ALDFFE?_/))) return "D flip-flop with async load";
  if ((m = type.match(/^\$_DFFSRE?_([NP])/))) return `D flip-flop with set and reset (${edge(m[1])})`;
  if (/^\$_FF_$/.test(type)) return "Flip-flop (global clock)";
  if ((m = type.match(/^\$_DLATCH_([NP])_$/))) return `Latch (enable ${level(m[1])})`;
  if ((m = type.match(/^\$_DLATCH_([NP])([NP])([01])_$/))) return `Latch (enable ${level(m[1])}, reset to ${m[3]})`;
  if (/^\$_DLATCHSR_/.test(type)) return "Latch with set and reset";
  if (/^\$_SR_/.test(type)) return "Set-reset latch";
  return null;
}

export const isLatch = (type: string) => /^\$_(DLATCH|DLATCHSR|SR)_/.test(type);
export const isFlipFlop = (type: string) => !isLatch(type) && sequentialLabel(type) !== null;

export function classify(type: string): { cls: CellClass; label: string; gate: boolean } {
  if (GATE_LABELS[type]) return { cls: "combinational", label: GATE_LABELS[type], gate: true };
  if (NON_GATE_COMB[type]) return { cls: "combinational", label: NON_GATE_COMB[type], gate: false };
  const seq = sequentialLabel(type);
  if (seq) return { cls: "sequential", label: seq, gate: false };
  // Anything else: word-level cells left unmapped, memories, tri-state buffers, black-box instances.
  let label = type;
  if (type === "$_TBUF_") label = "Tri-state buffer";
  else if (/^\$mem/.test(type)) label = "Memory (not mapped to gates)";
  else if (type === "$print" || type === "$check") label = "Simulation-only statement kept by synthesis";
  else if (type === "$scopeinfo") label = "Hierarchy information (no logic)";
  else if (!type.startsWith("$")) label = `Instance of module ${type} (black box)`;
  else label = `Unmapped cell ${type}`;
  return { cls: "other", label, gate: false };
}

const CLASS_ORDER: Record<CellClass, number> = { sequential: 0, combinational: 1, other: 2 };

/** Statistics for a parsed netlist. `yosysCounts` is `stat -json`'s num_cells_by_type for the top module, if read. */
export function computeStatistics(n: ParsedNetlist, yosysCellCount: number | null = null): SynthesisStatistics {
  const counts = new Map<string, number>();
  let combinational = 0;
  let sequential = 0;
  let other = 0;
  let gates = 0;
  let flipFlops = 0;
  let latches = 0;
  const cells: CellInfo[] = [];
  for (const c of n.cells) {
    if (c.type === "$scopeinfo") continue; // carries no logic
    const k = classify(c.type);
    counts.set(c.type, (counts.get(c.type) ?? 0) + 1);
    if (k.cls === "combinational") combinational++;
    else if (k.cls === "sequential") sequential++;
    else other++;
    if (k.gate) gates++;
    if (k.cls === "sequential") {
      if (isLatch(c.type)) latches++;
      else flipFlops++;
    }
    if (cells.length < SYNTHESIS_LIMITS.maxCellsListed) cells.push({ name: c.name, type: c.type, cls: k.cls, src: c.src });
  }
  const byType: CellTypeCount[] = [...counts.entries()]
    .map(([type, count]) => {
      const k = classify(type);
      return { type, label: k.label, cls: k.cls, count };
    })
    .sort((a, b) => CLASS_ORDER[a.cls] - CLASS_ORDER[b.cls] || b.count - a.count || a.type.localeCompare(b.type));
  const bits = (dir: "input" | "output") => n.ports.filter((p) => p.direction === dir || p.direction === "inout").reduce((s, p) => s + p.width, 0);
  const total = combinational + sequential + other;
  return {
    top: n.top,
    ports: n.ports,
    inputBits: bits("input"),
    outputBits: bits("output"),
    totalCells: total,
    combinational,
    sequential,
    other,
    gates,
    flipFlops,
    latches,
    byType,
    wires: n.wires,
    wireBits: n.wireBits,
    cells,
    cellsTruncated: total > cells.length,
    yosysCellCount,
  };
}

/** Reads the top module's cell count from `stat -json` output, or null. */
export function yosysCellCount(statJson: string | null | undefined, top: string): number | null {
  if (!statJson) return null;
  try {
    const s = JSON.parse(statJson) as { modules?: Record<string, { num_cells?: number; num_cells_by_type?: Record<string, number> }> };
    const m = s.modules?.[`\\${top}`] ?? s.modules?.[top];
    if (!m || typeof m.num_cells !== "number") return null;
    const scope = m.num_cells_by_type?.["$scopeinfo"] ?? 0;
    return m.num_cells - scope;
  } catch {
    return null;
  }
}
