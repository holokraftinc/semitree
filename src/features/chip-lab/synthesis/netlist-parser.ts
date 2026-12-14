/**
 * Reads the JSON netlist Yosys writes (`write_json`) into ports and cells for the top module.
 * Only reads; never changes the netlist. The JSON shown or downloaded is always Yosys's own text.
 */
import type { PortInfo } from "./synthesis-types";

export interface YosysJsonCell {
  type: string;
  hide_name?: 0 | 1;
  attributes?: Record<string, string>;
  port_directions?: Record<string, string>;
  connections?: Record<string, Array<number | string>>;
}

export interface YosysJsonModule {
  attributes?: Record<string, string>;
  ports?: Record<string, { direction: string; bits: Array<number | string>; offset?: number; upto?: 0 | 1 }>;
  cells?: Record<string, YosysJsonCell>;
  netnames?: Record<string, { hide_name?: 0 | 1; bits: Array<number | string>; offset?: number; upto?: 0 | 1; attributes?: Record<string, string> }>;
}

export interface YosysJsonNetlist {
  creator?: string;
  modules: Record<string, YosysJsonModule>;
}

export interface ParsedCell {
  name: string;
  type: string;
  src: string | null;
}

export interface ParsedNetlist {
  creator: string | null;
  top: string;
  ports: PortInfo[];
  cells: ParsedCell[];
  wires: number;
  wireBits: number;
  /** Other modules left in the netlist (black boxes), if any. */
  otherModules: string[];
}

export class NetlistError extends Error {}

const isTop = (m: YosysJsonModule) => m.attributes?.top !== undefined && /^0*1$/.test(String(m.attributes.top));

/** Parses Yosys JSON text. Throws NetlistError when it isn't a Yosys netlist or the top module is missing. */
export function parseNetlist(json: string, top?: string): ParsedNetlist {
  let data: YosysJsonNetlist;
  try {
    data = JSON.parse(json) as YosysJsonNetlist;
  } catch {
    throw new NetlistError("The netlist synthesis wrote isn't valid JSON.");
  }
  if (!data || typeof data !== "object" || !data.modules || typeof data.modules !== "object") throw new NetlistError("The netlist has no modules.");
  const names = Object.keys(data.modules);
  const topName = (top && data.modules[top] ? top : undefined) ?? names.find((n) => isTop(data.modules[n])) ?? (names.length === 1 ? names[0] : undefined);
  if (!topName) throw new NetlistError(`The netlist doesn't contain the top module${top ? ` ${top}` : ""}.`);
  const mod = data.modules[topName];

  const ports: PortInfo[] = Object.entries(mod.ports ?? {}).map(([name, p]) => ({
    name,
    direction: p.direction === "output" ? "output" : p.direction === "inout" ? "inout" : "input",
    width: Array.isArray(p.bits) ? p.bits.length : 0,
  }));
  const cells: ParsedCell[] = Object.entries(mod.cells ?? {}).map(([name, c]) => ({
    name,
    type: String(c.type),
    src: c.attributes?.src ? String(c.attributes.src) : null,
  }));
  let wires = 0;
  let wireBits = 0;
  for (const n of Object.values(mod.netnames ?? {})) {
    wires += 1;
    wireBits += Array.isArray(n.bits) ? n.bits.length : 0;
  }
  return { creator: data.creator ?? null, top: topName, ports, cells, wires, wireBits, otherModules: names.filter((n) => n !== topName) };
}
