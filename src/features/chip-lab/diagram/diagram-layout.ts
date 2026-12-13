/**
 * Turns a Yosys netlist into a diagram model and lays it out with ELK (Eclipse Layout Kernel, "layered" algorithm:
 * signals flow left to right, wires are routed orthogonally).
 *
 * Detailed mode draws every cell, every port bit and every connection of the netlist. Overview mode (large designs)
 * groups cells by the register they form or the source lines they came from, and draws one wire per group pair
 * with its bit count. Neither mode adds or drops a connection: overview edges are sums of netlist connections.
 */
import type { ElkExtendedEdge, ElkNode } from "elkjs/lib/elk-api";
import { classify } from "../synthesis/statistics";
import { DIAGRAM_LIMITS } from "./diagram-limits";
import type { DiagramMode, NodeInfo, PinInfo, PinRole, SourceMap, SrcRange } from "./diagram-types";
import { bitName, isPortBit, netLabel, type Bit, type NetlistGraph } from "./netlist-graph";
import { constantSymbol, inputPortSymbol, outputPortSymbol, symbolFor, textWidth, type SymbolSpec } from "./gate-symbols";
import { isStorageType } from "./source-map";

export interface ModelNode {
  info: NodeInfo;
  spec: SymbolSpec;
  /** Overview group extra text. */
  sub?: string;
}

export interface ModelEdge {
  from: number;
  fromPin: string;
  to: number;
  toPin: string;
  role: PinRole;
  /** Overview: number of netlist connections this edge stands for. */
  bits: number;
  /** Net label (detailed), for tooltips. */
  net: string | null;
}

export interface DiagramModel {
  mode: DiagramMode;
  nodes: ModelNode[];
  edges: ModelEdge[];
  /** Cell name -> node index. */
  cellNode: Record<string, number>;
}

export interface PlacedNode extends ModelNode {
  x: number;
  y: number;
}

export interface PlacedEdge extends ModelEdge {
  /** Polyline points of each routed section. */
  paths: Array<Array<{ x: number; y: number }>>;
  junctions: Array<{ x: number; y: number }>;
}

export interface PlacedDiagram {
  mode: DiagramMode;
  width: number;
  height: number;
  nodes: PlacedNode[];
  edges: PlacedEdge[];
  cellNode: Record<string, number>;
}

/** The part of elkjs we use (an ELK instance, or a stand-in in tests). */
export interface ElkLike {
  layout(graph: ElkNode): Promise<ElkNode>;
}

const ROLE_FOR_PIN = (spec: SymbolSpec, pin: string): PinRole => spec.pins.find((p) => p.name === pin)?.role ?? "data";

type End = { node: number; pin: string };

// --------------------------------------------------------------------------------------------------------------
// Detailed model
// --------------------------------------------------------------------------------------------------------------

export function detailedModel(g: NetlistGraph): DiagramModel {
  const nodes: ModelNode[] = [];
  const edges: ModelEdge[] = [];
  const cellNode: Record<string, number> = {};
  /** Net bit -> where it is driven from in the diagram. */
  const source = new Map<number, End>();

  // Which nets drive clock / reset pins (to mark input ports and colour wires).
  const netRole = new Map<number, "clock" | "reset">();
  const specs = g.cells.map((c) => symbolFor(c.type, c.inputs.map((i) => i.pin), c.outputs.map((o) => o.pin)));
  g.cells.forEach((c, ci) => {
    for (const inp of c.inputs) {
      const role = ROLE_FOR_PIN(specs[ci], inp.pin);
      if (role !== "clock" && role !== "reset" && role !== "set") continue;
      for (const b of inp.bits) if (typeof b === "number" && netRole.get(b) !== "clock") netRole.set(b, role === "clock" ? "clock" : "reset");
    }
  });

  const pushNode = (n: Omit<NodeInfo, "index">, spec: SymbolSpec): number => {
    const index = nodes.length;
    nodes.push({ info: { ...n, index }, spec });
    return index;
  };

  // Input port bits.
  for (const p of g.ports) {
    if (p.direction !== "input") continue;
    p.bits.forEach((b, i) => {
      const label = bitName(p.name, i, p.bits.length, p.offset, p.upto ? 1 : 0);
      const signal = typeof b === "number" ? (netRole.get(b) ?? null) : null;
      const spec = inputPortSymbol(label, signal);
      const idx = pushNode({ kind: "input", label, description: spec.description, signal, pins: [] }, spec);
      if (typeof b === "number") source.set(b, { node: idx, pin: "IN" });
    });
  }
  // Cells.
  g.cells.forEach((c, ci) => {
    const spec = specs[ci];
    const idx = pushNode({ kind: "cell", cell: c.name, type: c.type, label: spec.label || classify(c.type).label, description: spec.description, cls: classify(c.type).cls, pins: [] }, spec);
    cellNode[c.name] = idx;
    for (const o of c.outputs) for (const b of o.bits) if (typeof b === "number") source.set(b, { node: idx, pin: o.pin });
  });
  // Output port bits.
  const outNodes: Array<{ idx: number; bit: Bit }> = [];
  for (const p of g.ports) {
    if (p.direction === "input") continue;
    p.bits.forEach((b, i) => {
      const label = bitName(p.name, i, p.bits.length, p.offset, p.upto ? 1 : 0);
      const spec = outputPortSymbol(label);
      outNodes.push({ idx: pushNode({ kind: "output", label, description: spec.description, pins: [] }, spec), bit: b });
    });
  }

  const connect = (b: Bit, to: End, role: PinRole) => {
    let from: End | undefined;
    if (typeof b === "number") from = source.get(b);
    if (!from) {
      // Constant (or undriven) bit: a small tie-off node next to its load.
      const v = typeof b === "number" ? "x" : String(b);
      const spec = constantSymbol(v);
      const k = pushNode({ kind: "constant", label: spec.label, description: typeof b === "number" ? "This input isn't driven by anything (undriven wire)." : spec.description, pins: [] }, spec);
      from = { node: k, pin: "K" };
    }
    const fromRole = nodes[from.node].info.signal;
    edges.push({ from: from.node, fromPin: from.pin, to: to.node, toPin: to.pin, role: role !== "data" ? role : fromRole === "clock" ? "clock" : "data", bits: 1, net: netLabel(g, b) });
  };
  g.cells.forEach((c, ci) => {
    const idx = cellNode[c.name];
    for (const inp of c.inputs) for (const b of inp.bits) connect(b, { node: idx, pin: inp.pin }, ROLE_FOR_PIN(specs[ci], inp.pin));
  });
  for (const o of outNodes) connect(o.bit, { node: o.idx, pin: "OUT" }, "data");

  // Pin info for the inspector.
  const peersIn = new Map<string, End[]>();
  const peersOut = new Map<string, End[]>();
  for (const e of edges) {
    const kIn = `${e.to}.${e.toPin}`;
    const kOut = `${e.from}.${e.fromPin}`;
    (peersIn.get(kIn) ?? peersIn.set(kIn, []).get(kIn)!).push({ node: e.from, pin: e.fromPin });
    (peersOut.get(kOut) ?? peersOut.set(kOut, []).get(kOut)!).push({ node: e.to, pin: e.toPin });
  }
  const bitsOfPin = (ni: number, pin: string): Bit[] => {
    const cname = nodes[ni].info.cell;
    if (!cname) return [];
    const c = g.cells[g.cellByName.get(cname)!];
    return [...c.inputs, ...c.outputs].find((x) => x.pin === pin)?.bits ?? [];
  };
  nodes.forEach((n, ni) => {
    n.info.pins = n.spec.pins.map((p): PinInfo => {
      const bits = bitsOfPin(ni, p.name);
      const b = bits[0];
      const key = `${ni}.${p.name}`;
      return {
        name: p.name,
        dir: p.dir,
        role: p.role,
        meaning: p.meaning,
        inverted: p.inverted,
        net: b !== undefined ? netLabel(g, b) : null,
        constant: b !== undefined && typeof b !== "number" ? String(b) : null,
        peers: (p.dir === "in" ? peersIn.get(key) : peersOut.get(key)) ?? [],
      };
    });
  });
  return { mode: "detailed", nodes, edges, cellNode };
}

// --------------------------------------------------------------------------------------------------------------
// Overview model
// --------------------------------------------------------------------------------------------------------------

const baseName = (s: string) => s.replace(/\[\d+\]$/, "");

function linesText(ranges: SrcRange[]): string {
  const lines = new Set<number>();
  for (const r of ranges) for (let l = r.startLine; l <= Math.min(r.endLine, r.startLine + 50); l++) lines.add(l);
  const sorted = [...lines].sort((a, b) => a - b);
  if (!sorted.length) return "";
  // Compress into runs: 3–8, 12
  const runs: string[] = [];
  let a = sorted[0];
  let prev = a;
  for (const l of [...sorted.slice(1), Infinity]) {
    if (l === prev + 1) {
      prev = l;
      continue;
    }
    runs.push(a === prev ? `${a}` : `${a}–${prev}`);
    a = prev = l;
  }
  return (sorted.length === 1 ? "line " : "lines ") + runs.join(", ");
}

export function overviewModel(g: NetlistGraph, map: SourceMap): DiagramModel {
  // 1. Group key per cell.
  const keyOf: string[] = [];
  const labelOf = new Map<string, { label: string; sub: string; storage: boolean }>();
  for (const c of g.cells) {
    let key: string;
    if (isStorageType(c.type)) {
      const q = c.outputs[0]?.bits[0];
      const name = q !== undefined ? netLabel(g, q) : null;
      const reg = name ? baseName(name) : "(unnamed)";
      key = `reg:${reg}`;
      if (!labelOf.has(key)) labelOf.set(key, { label: `Register ${reg}`, sub: "", storage: true });
    } else {
      const m = map.cells[c.name];
      const t = m && m.ranges.length ? linesText(m.ranges) : "";
      key = t ? `src:${t}` : "logic:none";
      if (!labelOf.has(key)) labelOf.set(key, { label: t ? `Logic from ${t}` : "Logic (no source line)", sub: "", storage: false });
    }
    keyOf.push(key);
  }
  // 2. Merge the smallest logic groups when there are too many.
  const sizes = new Map<string, number>();
  for (const k of keyOf) sizes.set(k, (sizes.get(k) ?? 0) + 1);
  if (sizes.size > DIAGRAM_LIMITS.maxGroups) {
    const logic = [...sizes.entries()].filter(([k]) => !k.startsWith("reg:")).sort((a, b) => a[1] - b[1]);
    let excess = sizes.size - DIAGRAM_LIMITS.maxGroups + 1;
    const merge = new Set<string>();
    for (const [k] of logic) {
      if (excess <= 0) break;
      merge.add(k);
      excess--;
    }
    labelOf.set("logic:other", { label: "Other logic (several lines)", sub: "", storage: false });
    for (let i = 0; i < keyOf.length; i++) if (merge.has(keyOf[i])) keyOf[i] = "logic:other";
  }

  const nodes: ModelNode[] = [];
  const cellNode: Record<string, number> = {};
  const groupIdx = new Map<string, number>();
  const portIdx = new Map<string, number>();
  const groupSpec = (label: string, sub: string, storage: boolean): SymbolSpec => {
    const w = Math.max(150, textWidth(label, 12) + 28);
    return {
      kind: "group",
      w,
      h: 58,
      label,
      subtitle: sub,
      description: storage ? "A register: a group of flip-flops that store the bits of one reg in the Verilog." : "A group of logic gates that come from the same source lines.",
      pins: [
        { name: "in", dir: "in", side: "WEST", x: 0, y: 29, role: "data", inverted: false, meaning: "signals in" },
        { name: "out", dir: "out", side: "EAST", x: w, y: 29, role: "data", inverted: false, meaning: "signals out" },
      ],
    };
  };
  for (const p of g.ports) {
    if (p.direction !== "input") continue;
    const label = p.bits.length > 1 ? `${p.name}[${p.upto ? p.offset : p.offset + p.bits.length - 1}:${p.upto ? p.offset + p.bits.length - 1 : p.offset}]` : p.name;
    const spec = inputPortSymbol(label, null);
    portIdx.set(`in:${p.name}`, nodes.length);
    nodes.push({ info: { index: nodes.length, kind: "bus-in", label, description: `Input port ${p.name} (${p.bits.length} bit${p.bits.length === 1 ? "" : "s"}).`, pins: [] }, spec });
  }
  g.cells.forEach((c, i) => {
    const k = keyOf[i];
    let gi = groupIdx.get(k);
    if (gi === undefined) {
      gi = nodes.length;
      groupIdx.set(k, gi);
      const l = labelOf.get(k)!;
      nodes.push({ info: { index: gi, kind: "group", label: l.label, description: "", pins: [], members: [], memberTypes: {} }, spec: groupSpec(l.label, "", l.storage) });
    }
    const info = nodes[gi].info;
    info.members!.push(c.name);
    info.memberTypes![c.type] = (info.memberTypes![c.type] ?? 0) + 1;
    cellNode[c.name] = gi;
  });
  for (const p of g.ports) {
    if (p.direction === "input") continue;
    const label = p.bits.length > 1 ? `${p.name}[${p.upto ? p.offset : p.offset + p.bits.length - 1}:${p.upto ? p.offset + p.bits.length - 1 : p.offset}]` : p.name;
    const spec = outputPortSymbol(label);
    portIdx.set(`out:${p.name}`, nodes.length);
    nodes.push({ info: { index: nodes.length, kind: "bus-out", label, description: `Output port ${p.name} (${p.bits.length} bit${p.bits.length === 1 ? "" : "s"}).`, pins: [] }, spec });
  }
  // Group subtitles and descriptions.
  for (const n of nodes) {
    if (n.info.kind !== "group") continue;
    const count = n.info.members!.length;
    const ffs = n.info.members!.filter((m) => isStorageType(g.cells[g.cellByName.get(m)!].type)).length;
    const sub = ffs === count ? `${count} flip-flop${count === 1 ? "" : "s"}` : ffs ? `${count - ffs} gates, ${ffs} flip-flops` : `${count} gate${count === 1 ? "" : "s"}`;
    n.spec.subtitle = sub;
    n.sub = sub;
    n.info.description = `${n.spec.description} ${sub}.`;
  }

  // 3. Aggregate connections.
  const endOf = (p: ReturnType<NetlistGraph["driver"]["get"]>): number | null => {
    if (!p) return null;
    if (isPortBit(p)) return portIdx.get(`in:${p.port}`) ?? portIdx.get(`out:${p.port}`) ?? null;
    return cellNode[g.cells[p.cell].name] ?? null;
  };
  // One edge per pair of groups; `bits` counts distinct signal bits (a bit feeding 8 gates in a group counts once).
  const agg = new Map<string, ModelEdge & { seen: Set<number> }>();
  const addAgg = (from: number, to: number, role: PinRole, bit: number) => {
    if (from === to) return;
    const k = `${from}>${to}`;
    let e = agg.get(k);
    if (!e) {
      e = { from, fromPin: nodes[from].info.kind === "bus-in" ? "IN" : "out", to, toPin: nodes[to].info.kind === "bus-out" ? "OUT" : "in", role, bits: 0, net: null, seen: new Set() };
      agg.set(k, e);
    } else if (e.role !== role) e.role = "data";
    if (!e.seen.has(bit)) {
      e.seen.add(bit);
      e.bits++;
    }
  };
  g.cells.forEach((c) => {
    const to = cellNode[c.name];
    const spec = symbolFor(c.type, c.inputs.map((i) => i.pin), c.outputs.map((o) => o.pin));
    for (const inp of c.inputs) {
      const r = ROLE_FOR_PIN(spec, inp.pin);
      const role: PinRole = r === "clock" ? "clock" : r === "reset" || r === "set" ? "reset" : "data";
      for (const b of inp.bits) {
        if (typeof b !== "number") continue;
        const from = endOf(g.driver.get(b));
        if (from !== null) addAgg(from, to, role, b);
      }
    }
  });
  for (const p of g.ports) {
    if (p.direction === "input") continue;
    const to = portIdx.get(`out:${p.name}`)!;
    for (const b of p.bits) {
      if (typeof b !== "number") continue;
      const from = endOf(g.driver.get(b));
      if (from !== null) addAgg(from, to, "data", b);
    }
  }
  const edges: ModelEdge[] = [...agg.values()].map((e) => ({ from: e.from, fromPin: e.fromPin, to: e.to, toPin: e.toPin, role: e.role, bits: e.bits, net: e.net }));
  for (const n of nodes) {
    if (n.info.kind === "bus-in") {
      const role = edges.filter((e) => e.from === n.info.index).every((e) => e.role === "clock") && edges.some((e) => e.from === n.info.index) ? "clock" : null;
      if (role) {
        n.info.signal = "clock";
        n.spec = inputPortSymbol(n.info.label, "clock");
      }
    }
  }
  return { mode: "overview", nodes, edges, cellNode };
}

// --------------------------------------------------------------------------------------------------------------
// ELK
// --------------------------------------------------------------------------------------------------------------

export function elkGraph(model: DiagramModel): ElkNode {
  // Measured on an 8x8 multiplier (376 nodes): NETWORK_SIMPLEX placement took 11 s, BRANDES_KOEPF 0.4 s at
  // thoroughness 1. Small diagrams get the tidier, slower settings.
  const small = model.nodes.length <= 60;
  const big = model.nodes.length > 150;
  const children: ElkNode[] = model.nodes.map((n, i) => ({
    id: `n${i}`,
    width: n.spec.w,
    height: n.spec.h,
    layoutOptions: {
      "elk.portConstraints": "FIXED_POS",
      ...(n.info.kind === "input" || n.info.kind === "bus-in" ? { "elk.layered.layering.layerConstraint": "FIRST" } : {}),
      ...(n.info.kind === "output" || n.info.kind === "bus-out" ? { "elk.layered.layering.layerConstraint": "LAST" } : {}),
    },
    ports: n.spec.pins.map((p) => ({ id: `n${i}.${p.name}`, x: p.x, y: p.y, width: 0, height: 0, layoutOptions: { "elk.port.side": p.side } })),
  }));
  const edges: ElkExtendedEdge[] = model.edges.map((e, k) => ({ id: `e${k}`, sources: [`n${e.from}.${e.fromPin}`], targets: [`n${e.to}.${e.toPin}`] }));
  return {
    id: "root",
    layoutOptions: {
      "elk.algorithm": "layered",
      "elk.direction": "RIGHT",
      "elk.edgeRouting": "ORTHOGONAL",
      "elk.layered.considerModelOrder.strategy": "NODES_AND_EDGES",
      "elk.layered.nodePlacement.strategy": small ? "NETWORK_SIMPLEX" : "BRANDES_KOEPF",
      "elk.layered.thoroughness": big ? "1" : "7",
      "elk.spacing.nodeNode": model.mode === "overview" ? "36" : "22",
      "elk.layered.spacing.nodeNodeBetweenLayers": model.mode === "overview" ? "70" : "40",
      "elk.spacing.edgeEdge": "8",
      "elk.layered.spacing.edgeNodeBetweenLayers": "14",
      "elk.layered.spacing.edgeEdgeBetweenLayers": "8",
      "elk.padding": "[top=24,left=24,bottom=24,right=24]",
      "elk.separateConnectedComponents": "true",
      "elk.spacing.componentComponent": "40",
    },
    children,
    edges,
  };
}

export async function placeDiagram(model: DiagramModel, elk: ElkLike): Promise<PlacedDiagram> {
  const out = await elk.layout(elkGraph(model));
  const pos = new Map<string, { x: number; y: number }>();
  for (const c of out.children ?? []) pos.set(c.id, { x: c.x ?? 0, y: c.y ?? 0 });
  const nodes: PlacedNode[] = model.nodes.map((n, i) => ({ ...n, ...(pos.get(`n${i}`) ?? { x: 0, y: 0 }) }));
  const byId = new Map<string, ElkExtendedEdge>();
  for (const e of (out.edges ?? []) as ElkExtendedEdge[]) byId.set(e.id, e);
  const edges: PlacedEdge[] = model.edges.map((e, k) => {
    const le = byId.get(`e${k}`);
    const paths = (le?.sections ?? []).map((s) => [s.startPoint, ...(s.bendPoints ?? []), s.endPoint]);
    if (!paths.length) {
      // ELK always routes; this fallback only keeps a malformed result drawable.
      const a = nodes[e.from];
      const b = nodes[e.to];
      const pa = a.spec.pins.find((p) => p.name === e.fromPin)!;
      const pb = b.spec.pins.find((p) => p.name === e.toPin)!;
      paths.push([{ x: a.x + pa.x, y: a.y + pa.y }, { x: b.x + pb.x, y: b.y + pb.y }]);
    }
    return { ...e, paths, junctions: le?.junctionPoints ?? [] };
  });
  return { mode: model.mode, width: Math.ceil(out.width ?? 0), height: Math.ceil(out.height ?? 0), nodes, edges, cellNode: model.cellNode };
}
