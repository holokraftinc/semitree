/**
 * Types for the Chip Lab gate diagram (Phase 6).
 *
 * The diagram is drawn from the netlist Yosys wrote in Phase 5 (write_json), never from a hand-made picture: every
 * gate, flip-flop, port and wire on it is a cell, port or net of that netlist. Layout (ELK) and drawing run in a
 * Web Worker so the editor stays responsive.
 */

/** A source range a netlist cell came from, in one of the learner's design files (Yosys "src" attribute). */
export interface SrcRange {
  file: string;
  startLine: number;
  endLine: number;
}

/**
 * How a cell's source lines were found.
 * - exact: Yosys recorded the location on this very cell (flip-flops, and cells ABC didn't rebuild).
 * - traced: ABC rebuilt this gate and dropped its location. Semitree traced it back by comparing the netlist
 *   before ABC (which still has locations) with the final one. Gates can be shared between lines after
 *   optimisation, so this is approximate.
 * - none: no location could be found.
 */
export type MapConfidence = "exact" | "traced" | "none";

export interface CellMapping {
  confidence: MapConfidence;
  ranges: SrcRange[];
}

export interface LineCells {
  /** Cells whose own Yosys location covers the line. */
  exact: string[];
  /** Cells traced to the line through optimisation (approximate). */
  traced: string[];
}

export interface SourceMap {
  /** Cell name -> mapping, for every cell of the top module. */
  cells: Record<string, CellMapping>;
  /** "file:line" -> cells. */
  lines: Record<string, LineCells>;
  /** Whether gates rebuilt by ABC were traced (needs the pre-ABC netlist). */
  traced: boolean;
  /** Why tracing didn't run, when it didn't. */
  note: string | null;
  counts: Record<MapConfidence, number>;
}

/** What a pin does, for colours and for the inspector. */
export type PinRole = "data" | "clock" | "reset" | "set" | "enable" | "select" | "load";

/** One pin of a node, as the inspector shows it. */
export interface PinInfo {
  name: string;
  dir: "in" | "out";
  role: PinRole;
  /** Plain-language meaning, such as "clock (rising edge)" or "select: 0 picks A, 1 picks B". */
  meaning: string;
  /** Inverted input or output (drawn with a bubble). */
  inverted: boolean;
  /** Net it is connected to: a wire name from the Verilog when Yosys kept one, else null (an internal wire). */
  net: string | null;
  /** Constant value when the pin is tied to 0/1/x. */
  constant: string | null;
  /** Nodes on the other end of the wire (drivers for an input, loads for an output). */
  peers: Array<{ node: number; pin: string }>;
}

export type NodeKind = "cell" | "input" | "output" | "constant" | "group" | "bus-in" | "bus-out";

/** One drawn node: a cell, a port bit, a constant tie or (in overview) a group of cells. */
export interface NodeInfo {
  index: number;
  kind: NodeKind;
  /** Netlist cell name (kind "cell"). */
  cell?: string;
  /** Yosys cell type, such as "$_AND_" (kind "cell"). */
  type?: string;
  /** Short label, such as "AND", "D flip-flop" or "q[2]". */
  label: string;
  /** Longer explanation of what the cell does (inspector). */
  description: string;
  cls?: "combinational" | "sequential" | "other";
  /** For port nodes: "clock" or "reset" when the port drives clock or reset pins. */
  signal?: "clock" | "reset" | null;
  pins: PinInfo[];
  /** Overview groups: the cells inside. */
  members?: string[];
  /** Overview groups: cell counts by type. */
  memberTypes?: Record<string, number>;
}

export type DiagramMode = "detailed" | "overview";

export interface DiagramInput {
  netlistJson: string;
  /** Snapshot just before ABC (yosys-flow.ts PRE_ABC_FILE), for tracing gates to source lines. */
  preAbcNetlistJson: string | null;
  /** Snapshot before optimisation (PRE_OPT_FILE), tried first when tracing. */
  preOptNetlistJson: string | null;
  top: string;
  /** The learner's design file names, as Yosys saw them. Locations in other files (Yosys's own) are ignored. */
  userFiles: string[];
  /** "auto" draws every gate up to the automatic limit, else an overview. */
  mode: "auto" | DiagramMode;
}

export interface DrawnSvg {
  width: number;
  height: number;
  /** <defs> and <style>, inserted first. */
  head: string;
  /** Wires, then nodes, in chunks the page inserts over several frames (progressive rendering). */
  chunks: string[];
}

export interface DiagramStats {
  cells: number;
  nodes: number;
  edges: number;
  mapMs: number;
  layoutMs: number;
  drawMs: number;
}

export type DiagramResult =
  | {
      ok: true;
      mode: DiagramMode;
      /** Why the overview was chosen, when it was chosen automatically. */
      reason: string | null;
      /** Whether "draw every gate" is allowed for this netlist. */
      canDetail: boolean;
      svg: DrawnSvg;
      nodes: NodeInfo[];
      /** Cell name -> node index (detailed) or group index (overview). */
      cellNode: Record<string, number>;
      sourceMap: SourceMap;
      stats: DiagramStats;
    }
  | { ok: false; message: string; stats?: Partial<DiagramStats> };

export type DiagramStage = "mapping" | "layout" | "drawing";

export type DiagramWorkerRequest = { type: "build"; id: number; input: DiagramInput };
export type DiagramWorkerResponse = { type: "progress"; id: number; stage: DiagramStage } | { type: "result"; id: number; result: DiagramResult };
