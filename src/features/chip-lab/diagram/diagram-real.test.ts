/**
 * The gate diagram end to end with the real tools: the pinned Yosys WebAssembly synthesizes each design (same
 * runFlow as the browser worker), then the real ELK lays it out. Nothing here is a hand-made netlist.
 */
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import ELK from "elkjs/lib/elk.bundled.js";
import { beforeAll, describe, expect, it } from "vitest";
import { runFlow, type RunYosys } from "../synthesis/synth-core";
import type { SynthesisResult } from "../synthesis/synthesis-types";
import { buildDiagram } from "./diagram-build";
import type { DiagramResult, NodeInfo } from "./diagram-types";
import { buildGraph } from "./netlist-graph";
import { cellsForLine, linesForCell, sourceMapFromJson } from "./source-map";

const pkg = resolve(__dirname, "../../../../node_modules/@yowasp/yosys/gen/bundle.js");
const have = existsSync(pkg);
let runYosys: RunYosys;
const elk = new ELK();

beforeAll(async () => {
  if (!have) return;
  const m = (await import(/* @vite-ignore */ pkg)) as { runYosys: RunYosys };
  runYosys = (args, files, opts) => m.runYosys(args, files, { fetchProgress: () => {}, ...opts });
}, 120_000);

const FILE = "design.v";
async function synth(top: string, text: string): Promise<SynthesisResult> {
  const r = await runFlow(runYosys, { files: [{ name: FILE, text }], top, systemVerilog: false });
  expect(r.outcome).toBe("success");
  return r;
}
async function diagram(r: SynthesisResult, top: string, mode: "auto" | "detailed" | "overview" = "auto") {
  const d = await buildDiagram({ netlistJson: r.netlistJson!, preAbcNetlistJson: r.preAbcNetlistJson ?? null, preOptNetlistJson: r.preOptNetlistJson ?? null, top, userFiles: [FILE], mode }, elk);
  if (!d.ok) throw new Error(d.message);
  return d as Extract<DiagramResult, { ok: true }>;
}
const byLabel = (d: { nodes: NodeInfo[] }, label: string) => d.nodes.find((n) => n.label === label)!;
const peerLabels = (d: { nodes: NodeInfo[] }, n: NodeInfo, pin: string) => n.pins.find((p) => p.name === pin)!.peers.map((p) => d.nodes[p.node].label);
const svgText = (d: { svg: { chunks: string[] } }) => d.svg.chunks.join("");

const AND = `module and_gate(input wire a, input wire b, output wire y);\n  assign y = a & b;\nendmodule\n`;
const HALF = `module half_adder(input wire a, input wire b, output wire sum, output wire carry);\n  assign sum = a ^ b;\n  assign carry = a & b;\nendmodule\n`;
const COUNTER = `module counter(input wire clk, input wire rst, output reg [3:0] q);\n  always @(posedge clk) begin\n    if (rst) q <= 4'd0;\n    else q <= q + 4'd1;\n  end\nendmodule\n`;
const GATES = `module gates(input a, input b, output y_and, output y_or, output y_not, output y_nand, output y_nor, output y_xor, output y_xnor);
  assign y_and = a & b;
  assign y_or = a | b;
  assign y_not = ~a;
  assign y_nand = ~(a & b);
  assign y_nor = ~(a | b);
  assign y_xor = a ^ b;
  assign y_xnor = ~(a ^ b);
endmodule
`;
const MUX = `module mux2(input wire a, input wire b, input wire s, output wire y);\n  assign y = s ? b : a;\nendmodule\n`;
const DFFE = `module dffe(input clk, input rst_n, input en, input [1:0] d, output reg [1:0] q);\n  always @(posedge clk or negedge rst_n)\n    if (!rst_n) q <= 2'b0;\n    else if (en) q <= d;\nendmodule\n`;
const FSM = `module fsm(input clk, input rst, input go, output reg busy, output done);
  reg [1:0] state;
  localparam IDLE = 2'd0, RUN = 2'd1, FIN = 2'd2;
  always @(posedge clk) begin
    if (rst) state <= IDLE;
    else case (state)
      IDLE: if (go) state <= RUN;
      RUN: state <= FIN;
      FIN: state <= IDLE;
      default: state <= IDLE;
    endcase
  end
  always @(*) busy = (state == RUN);
  assign done = (state == FIN);
endmodule
`;
const MULT8 = `module mult8(input [7:0] a, input [7:0] b, output [15:0] p);\n  assign p = a * b;\nendmodule\n`;

describe.skipIf(!have)("gate diagram from real Yosys netlists, laid out by real ELK", () => {
  it("draws a correct AND gate diagram", async () => {
    const d = await diagram(await synth("and_gate", AND), "and_gate");
    expect(d.mode).toBe("detailed");
    expect(d.nodes.map((n) => [n.kind, n.label])).toEqual([
      ["input", "a"],
      ["input", "b"],
      ["cell", "AND"],
      ["output", "y"],
    ]);
    const and = byLabel(d, "AND");
    expect(and.type).toBe("$_AND_");
    expect(peerLabels(d, and, "A")).toEqual(["a"]);
    expect(peerLabels(d, and, "B")).toEqual(["b"]);
    expect(peerLabels(d, and, "Y")).toEqual(["y"]);
    expect(d.stats.edges).toBe(3);
    // The drawing: one AND body, three wires, every node selectable.
    const svg = svgText(d);
    expect(svg.match(/data-node="/g)).toHaveLength(4);
    expect(svg.match(/class="gd-wire/g)).toHaveLength(3);
    expect(svg).toContain('d="M10 0H28A16 16 0 0 1 28 32H10Z"');
    expect(d.svg.width).toBeGreaterThan(100);
    // Source link: the gate was rebuilt by ABC, so it is traced (approximate) to line 2.
    const m = d.sourceMap.cells[and.cell!];
    expect(m).toEqual({ confidence: "traced", ranges: [{ file: FILE, startLine: 2, endLine: 2 }] });
    expect(cellsForLine(d.sourceMap, FILE, 2).traced).toHaveLength(1);
    expect(cellsForLine(d.sourceMap, FILE, 1)).toEqual({ exact: [], traced: [] });
  }, 120_000);

  it("draws a half adder: XOR to sum, AND to carry, each linked to its own line", async () => {
    const d = await diagram(await synth("half_adder", HALF), "half_adder");
    const xor = byLabel(d, "XOR");
    const and = byLabel(d, "AND");
    expect(peerLabels(d, xor, "Y")).toEqual(["sum"]);
    expect(peerLabels(d, and, "Y")).toEqual(["carry"]);
    for (const g of [xor, and]) expect([...peerLabels(d, g, "A"), ...peerLabels(d, g, "B")].sort()).toEqual(["a", "b"]);
    expect(linesForCell(d.sourceMap, xor.cell!, FILE)).toEqual([2]);
    expect(linesForCell(d.sourceMap, and.cell!, FILE)).toEqual([3]);
    expect(cellsForLine(d.sourceMap, FILE, 2).traced).toEqual([xor.cell]);
    expect(cellsForLine(d.sourceMap, FILE, 3).traced).toEqual([and.cell]);
  }, 120_000);

  it("shows the sequential elements of a counter: 4 flip-flops on the clock, with sync reset", async () => {
    const d = await diagram(await synth("counter", COUNTER), "counter");
    const ffs = d.nodes.filter((n) => n.kind === "cell" && n.cls === "sequential");
    expect(ffs).toHaveLength(4);
    for (const ff of ffs) {
      expect(ff.type).toBe("$_SDFF_PP0_");
      expect(ff.label).toBe("D flip-flop");
      const c = ff.pins.find((p) => p.name === "C")!;
      expect(c.role).toBe("clock");
      expect(c.meaning).toMatch(/rising edge/);
      expect(peerLabels(d, ff, "C")).toEqual(["clk"]);
      const r = ff.pins.find((p) => p.name === "R")!;
      expect(r.role).toBe("reset");
      expect(r.meaning).toMatch(/synchronous reset.*sets Q to 0/);
      expect(peerLabels(d, ff, "R")).toEqual(["rst"]);
      // Exact: Yosys recorded the always block on every flip-flop.
      expect(d.sourceMap.cells[ff.cell!]).toEqual({ confidence: "exact", ranges: [{ file: FILE, startLine: 2, endLine: 5 }] });
    }
    expect(byLabel(d, "clk").signal).toBe("clock");
    expect(byLabel(d, "rst").signal).toBe("reset");
    // Clock and reset wires are drawn in their own styles; flip-flops get the clock triangle.
    const svg = svgText(d);
    expect(svg.match(/gd-wire gd-r-clock/g)).toHaveLength(4);
    expect(svg.match(/gd-wire gd-r-reset/g)).toHaveLength(4);
    expect(svg.match(/gd-k-ff/g)).toHaveLength(4);
    // q + 1 is on line 4: the incrementer's gates are traced there, the flip-flops are exact.
    const l4 = cellsForLine(d.sourceMap, FILE, 4);
    expect(l4.exact).toHaveLength(4);
    expect(l4.traced).toHaveLength(6);
    expect(d.sourceMap.counts).toEqual({ exact: 4, traced: 6, none: 0 });
    // Output ports are q[0]..q[3].
    expect(d.nodes.filter((n) => n.kind === "output").map((n) => n.label).sort()).toEqual(["q[0]", "q[1]", "q[2]", "q[3]"]);
  }, 120_000);

  it("draws every basic gate with the right symbol, and links each to its own line despite logic sharing", async () => {
    const r = await synth("gates", GATES);
    const d = await diagram(r, "gates");
    const want: Record<string, [string, number]> = { y_and: ["AND", 2], y_or: ["OR", 3], y_not: ["NOT (inverter)", 4], y_nand: ["NAND", 5], y_nor: ["NOR", 6], y_xor: ["XOR", 7], y_xnor: ["XNOR", 8] };
    for (const [port, [label, line]] of Object.entries(want)) {
      const out = byLabel(d, port);
      const driver = d.nodes[out.pins[0].peers[0].node];
      expect(driver.label, port).toBe(label);
      expect(linesForCell(d.sourceMap, driver.cell!, FILE), port).toEqual([line]);
    }
    // Bubbles: NAND, NOR, XNOR and NOT have output bubbles; AND, OR, XOR don't.
    expect(byLabel(d, "NAND").pins.find((p) => p.name === "Y")!.inverted).toBe(true);
    expect(byLabel(d, "AND").pins.find((p) => p.name === "Y")!.inverted).toBe(false);
  }, 120_000);

  it("draws a 2:1 multiplexer with the select on S, A as input 0 and B as input 1", async () => {
    const d = await diagram(await synth("mux2", MUX), "mux2");
    const mux = byLabel(d, "2:1 multiplexer");
    expect(mux.type).toBe("$_MUX_");
    expect(peerLabels(d, mux, "A")).toEqual(["a"]);
    expect(peerLabels(d, mux, "B")).toEqual(["b"]);
    expect(peerLabels(d, mux, "S")).toEqual(["s"]);
    expect(mux.pins.find((p) => p.name === "S")!.role).toBe("select");
    expect(svgText(d)).toMatch(/gd-wire gd-r-select/);
  }, 120_000);

  it("draws enable flip-flops with an active-low asynchronous reset", async () => {
    const d = await diagram(await synth("dffe", DFFE), "dffe");
    const ffs = d.nodes.filter((n) => n.cls === "sequential");
    expect(ffs).toHaveLength(2);
    for (const ff of ffs) {
      expect(ff.type).toBe("$_DFFE_PN0P_");
      const r = ff.pins.find((p) => p.name === "R")!;
      expect(r.inverted).toBe(true);
      expect(r.meaning).toMatch(/asynchronous reset \(active low\)/);
      expect(peerLabels(d, ff, "R")).toEqual(["rst_n"]);
      expect(peerLabels(d, ff, "E")).toEqual(["en"]);
    }
  }, 120_000);

  it("says honestly when logic has no source line (state machine re-encoded by the fsm pass)", async () => {
    const d = await diagram(await synth("fsm", FSM), "fsm");
    // Yosys's fsm pass rebuilds the state register and its logic without locations: nothing is claimed.
    for (const m of Object.values(d.sourceMap.cells)) expect(m.confidence).toBe("none");
    expect(d.sourceMap.counts.none).toBe(Object.keys(d.sourceMap.cells).length);
  }, 120_000);

  it("draws a large design as an overview first, and every gate on request", async () => {
    const r = await synth("mult8", MULT8);
    const g = buildGraph(JSON.parse(r.netlistJson!), "mult8")!;
    expect(g.cells.length).toBeGreaterThan(300);
    const o = await diagram(r, "mult8");
    expect(o.mode).toBe("overview");
    expect(o.reason).toMatch(/overview is drawn first/);
    expect(o.canDetail).toBe(true);
    const groups = o.nodes.filter((n) => n.kind === "group");
    expect(groups).toHaveLength(1);
    expect(groups[0].label).toBe("Logic from line 2");
    expect(groups[0].members).toHaveLength(g.cells.length);
    // Overview wires count distinct bits: a and b are 8 bits each, p is 16.
    const svg = svgText(o);
    expect(svg).toContain(">8 bits<");
    expect(svg).toContain(">16 bits<");
    const full = await diagram(r, "mult8", "detailed");
    expect(full.mode).toBe("detailed");
    expect(full.nodes.filter((n) => n.kind === "cell")).toHaveLength(g.cells.length);
    expect(full.svg.chunks.length).toBeGreaterThan(2); // inserted progressively
  }, 180_000);

  it("keeps a source map from JSON alone, and tracing off without snapshots", async () => {
    const r = await synth("half_adder", HALF);
    const none = sourceMapFromJson(r.netlistJson!, { preOpt: null, preAbc: null }, "half_adder", [FILE])!;
    expect(none.traced).toBe(false);
    expect(none.note).toMatch(/aren't linked/);
    expect(none.counts).toEqual({ exact: 0, traced: 0, none: 2 });
    const onlyAbc = sourceMapFromJson(r.netlistJson!, { preOpt: null, preAbc: r.preAbcNetlistJson! }, "half_adder", [FILE])!;
    expect(onlyAbc.counts.traced).toBe(2);
  }, 120_000);
});
