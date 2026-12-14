/**
 * Reads one module of a Yosys JSON netlist into a bit-level graph: for every net bit, what drives it and what it
 * drives. Shared by the source map and the diagram layout. Only reads; never changes the netlist.
 */
import type { YosysJsonModule, YosysJsonNetlist } from "../synthesis/netlist-parser";

/** A net bit id from the netlist, or a constant ("0", "1", "x", "z"). */
export type Bit = number | string;

export interface GraphPin {
  cell: number;
  pin: string;
  /** Bit index within the pin (Yosys gate cells are single-bit, so almost always 0). */
  bit: number;
}

export interface GraphPortBit {
  port: string;
  bit: number;
}

export interface GraphCell {
  index: number;
  name: string;
  type: string;
  src: string | null;
  inputs: Array<{ pin: string; bits: Bit[] }>;
  outputs: Array<{ pin: string; bits: Bit[] }>;
}

export interface GraphPort {
  name: string;
  direction: "input" | "output" | "inout";
  bits: Bit[];
  offset: number;
  upto: boolean;
}

export interface NetlistGraph {
  top: string;
  cells: GraphCell[];
  cellByName: Map<string, number>;
  ports: GraphPort[];
  /** Net bit -> driver: a cell output pin, or an input port bit. */
  driver: Map<number, GraphPin | GraphPortBit>;
  /** Net bit -> loads: cell input pins and output port bits. */
  loads: Map<number, Array<GraphPin | GraphPortBit>>;
  /** Net bit -> the names Yosys kept for it (user wires first), as "name" or "name[i]". */
  netNames: Map<number, string[]>;
}

export const isPortBit = (p: GraphPin | GraphPortBit): p is GraphPortBit => (p as GraphPortBit).port !== undefined;

const isTop = (m: YosysJsonModule) => m.attributes?.top !== undefined && /^0*1$/.test(String(m.attributes.top));

/** Picks the top module the same way the synthesis parser does. */
export function topModule(data: YosysJsonNetlist, top?: string): [string, YosysJsonModule] | null {
  if (!data?.modules) return null;
  const names = Object.keys(data.modules);
  const name = (top && data.modules[top] ? top : undefined) ?? names.find((n) => isTop(data.modules[n])) ?? (names.length === 1 ? names[0] : undefined);
  return name ? [name, data.modules[name]] : null;
}

/** Yosys gate cells mostly omit nothing, but fall back to the conventional output pin names when port_directions is missing. */
const OUTPUT_PINS = new Set(["Y", "Q"]);

export function buildGraph(data: YosysJsonNetlist, top?: string): NetlistGraph | null {
  const t = topModule(data, top);
  if (!t) return null;
  const [name, mod] = t;
  const cells: GraphCell[] = [];
  const cellByName = new Map<string, number>();
  const driver = new Map<number, GraphPin | GraphPortBit>();
  const loads = new Map<number, Array<GraphPin | GraphPortBit>>();
  const addLoad = (b: Bit, p: GraphPin | GraphPortBit) => {
    if (typeof b !== "number") return;
    const l = loads.get(b);
    if (l) l.push(p);
    else loads.set(b, [p]);
  };

  const ports: GraphPort[] = Object.entries(mod.ports ?? {}).map(([pn, p]) => ({
    name: pn,
    direction: p.direction === "output" ? "output" : p.direction === "inout" ? "inout" : "input",
    bits: Array.isArray(p.bits) ? p.bits : [],
    offset: Number(p.offset ?? 0) || 0,
    upto: !!p.upto,
  }));
  for (const p of ports) {
    p.bits.forEach((b, i) => {
      if (typeof b !== "number") return;
      if (p.direction === "input") driver.set(b, { port: p.name, bit: i });
      else addLoad(b, { port: p.name, bit: i });
    });
  }

  for (const [cn, c] of Object.entries(mod.cells ?? {})) {
    const index = cells.length;
    const inputs: GraphCell["inputs"] = [];
    const outputs: GraphCell["outputs"] = [];
    for (const [pin, bits] of Object.entries(c.connections ?? {})) {
      const dir = c.port_directions?.[pin] ?? (OUTPUT_PINS.has(pin) ? "output" : "input");
      (dir === "output" ? outputs : inputs).push({ pin, bits: Array.isArray(bits) ? bits : [] });
    }
    const cell: GraphCell = { index, name: cn, type: String(c.type), src: c.attributes?.src ? String(c.attributes.src) : null, inputs, outputs };
    cells.push(cell);
    cellByName.set(cn, index);
    for (const o of outputs) o.bits.forEach((b, i) => typeof b === "number" && driver.set(b, { cell: index, pin: o.pin, bit: i }));
    for (const inp of inputs) inp.bits.forEach((b, i) => addLoad(b, { cell: index, pin: inp.pin, bit: i }));
  }

  // Names: user-visible (hide_name 0) first, then Yosys's internal ones.
  const netNames = new Map<number, string[]>();
  const entries = Object.entries(mod.netnames ?? {}).sort(([, a], [, b]) => (a.hide_name ?? 0) - (b.hide_name ?? 0));
  for (const [nn, n] of entries) {
    if (n.hide_name) continue;
    const bits = Array.isArray(n.bits) ? n.bits : [];
    bits.forEach((b, i) => {
      if (typeof b !== "number") return;
      const label = bitName(nn, i, bits.length, n.offset, n.upto);
      const l = netNames.get(b);
      if (l) l.push(label);
      else netNames.set(b, [label]);
    });
  }
  return { top: name, cells, cellByName, ports, driver, loads, netNames };
}

/**
 * Verilog name of bit i of a signal, honouring its declared range: bit 0 of `reg [3:0] q` is q[0], bit 0 of
 * `wire [8:1] w` is w[1], bit 0 of `wire [0:3] v` is v[3].
 */
export function bitName(name: string, i: number, width: number, offset?: number, upto?: number): string {
  if (width <= 1 && !offset) return name;
  const off = Number(offset ?? 0) || 0;
  const idx = upto ? off + (width - 1 - i) : off + i;
  return `${name}[${idx}]`;
}

/** A wire name for a net bit, from the Verilog, or null for an internal wire Yosys made. */
export function netLabel(g: NetlistGraph, b: Bit): string | null {
  if (typeof b !== "number") return null;
  return g.netNames.get(b)?.[0] ?? null;
}
