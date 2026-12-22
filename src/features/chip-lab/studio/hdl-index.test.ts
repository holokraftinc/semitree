import { describe, expect, it } from "vitest";
import { TEMPLATES } from "../templates/template-registry";
import { indexSource, type HdlFileIndex } from "./hdl-index";
import { definitionAt, instanceAt, parametersOf, portsOf, referencesAt, searchProject, type Project } from "./navigation";

const names = (i: HdlFileIndex, kind: string) => i.units.flatMap((u) => u.symbols).concat(i.globals).filter((s) => s.kind === kind).map((s) => s.name);
/** Marks a position with | in the text of one file. */
const at = (files: Record<string, string>, includeDirs: string[] = []): { p: Project; path: string; pos: number } => {
  const path = Object.keys(files).find((f) => files[f].includes("|>"))!;
  const pos = files[path].indexOf("|>");
  return { p: { files: { ...files, [path]: files[path].replace("|>", "") }, includeDirs }, path, pos };
};
const go = (files: Record<string, string>, dirs?: string[]) => {
  const { p, path, pos } = at(files, dirs);
  const d = definitionAt(p, path, pos);
  return { ...d, to: d.found.map((f) => `${f.path}:${p.files[f.path].slice(0, f.at).split("\n").length}`) };
};

describe("reading declarations", () => {
  it("ANSI ports, parameters, signals and instances of a Verilog module", () => {
    const i = indexSource(`
// module ghost (input x);
/* module ghost2; endmodule */
module counter #(parameter WIDTH = 8, DEPTH = 4) (
    input wire clk, rst,
    input wire [WIDTH-1:0] d,
    output reg [WIDTH-1:0] q = 0
);
    localparam MAX = {WIDTH{1'b1}};
    wire [3:0] a, b;
    reg [7:0] mem [0:DEPTH-1];
    integer n;
    (* keep *) wire kept;
    always @(*) begin : comb
        n = 0;
    end
    adder #(.W(WIDTH)) u_add (.a(a), .b(b)), u_add2 (.a(b), .b(a));
    buffer u_buf [3:0] (a, b);
    and g1 (x, y, z);
    initial $display("module fake (input z);");
endmodule
`);
    expect(i.units.map((u) => [u.kind, u.name])).toEqual([["module", "counter"]]);
    const u = i.units[0];
    expect(portsOf(u).map((s) => [s.name, s.direction, s.detail])).toEqual([
      ["clk", "input", "input wire"],
      ["rst", "input", "input wire"],
      ["d", "input", "input wire [WIDTH-1:0]"],
      ["q", "output", "output reg [WIDTH-1:0]"],
    ]);
    expect(parametersOf(u).map((s) => [s.name, s.detail])).toEqual([["WIDTH", "parameter = 8"], ["DEPTH", "parameter = 4"]]);
    expect(names(i, "localparam")).toEqual(["MAX"]);
    expect(names(i, "signal")).toEqual(["a", "b", "mem", "n", "kept"]);
    expect(names(i, "block")).toEqual(["comb"]);
    expect(u.instances.map((x) => [x.module, x.name])).toEqual([["adder", "u_add"], ["adder", "u_add2"], ["buffer", "u_buf"]]);
  });

  it("old-style ports: one entry a port, with its direction, even when declared again as reg", () => {
    const i = indexSource("module m (a, b, q);\n input a, b;\n output [3:0] q;\n reg [3:0] q;\n always @(a or b) q = a;\nendmodule\n");
    expect(portsOf(i.units[0]).map((s) => [s.name, s.direction])).toEqual([["a", "input"], ["b", "input"], ["q", "output"]]);
    expect(names(i, "signal")).toEqual([]);
  });

  it("SystemVerilog packages, interfaces, typedefs, enums, functions and imports", () => {
    const i = indexSource(`
package alu_pkg;
    typedef enum logic [1:0] { ADD, SUB = 2, AND } op_e;
    typedef struct packed { logic valid; logic [7:0] data; } word_t;
    parameter int XLEN = 32;
    function automatic logic [7:0] twice(input logic [7:0] x);
        logic [7:0] tmp;
        return x << 1;
    endfunction
endpackage
interface bus_if #(parameter W = 8) (input logic clk);
    logic valid;
    logic [W-1:0] data;
    modport master (output valid, data), slave (input valid, data);
endinterface
module top import alu_pkg::*; (input logic clk, bus_if.slave bus, input op_e op, output word_t w);
    op_e state, next;
    alu_pkg::word_t held;
    enum { IDLE, RUN } mode;
    virtual interface bus_if vif;
    logic [7:0] a = 8'hFF, b;
    for (genvar g = 0; g < 4; g++) begin : gen
        logic inner;
        cell_x u_cell (.clk, .d(a[g]));
    end
    always_ff @(posedge clk) if (op == ADD) state <= next;
    assert property (@(posedge clk) a |-> b);
    initial begin
        wait fork;
        for (int k = 0; k < 3; k++) a = k;
    end
endmodule : top
`);
    expect(i.units.map((u) => `${u.kind} ${u.name}`)).toEqual(["package alu_pkg", "interface bus_if", "module top"]);
    expect(names(i, "typedef")).toEqual(["op_e", "word_t"]);
    expect(names(i, "enum value")).toEqual(["ADD", "SUB", "AND", "IDLE", "RUN"]);
    expect(names(i, "modport")).toEqual(["master", "slave"]);
    expect(names(i, "function")).toEqual(["twice"]);
    const top = i.units[2];
    expect(portsOf(top).map((s) => [s.name, s.detail])).toEqual([["clk", "input logic"], ["bus", "bus_if.slave"], ["op", "input op_e"], ["w", "output word_t"]]);
    expect(top.symbols.filter((s) => s.kind === "signal").map((s) => s.name)).toEqual(["state", "next", "held", "mode", "vif", "a", "b", "inner", "k"]);
    expect(top.instances.map((x) => x.module)).toEqual(["cell_x"]);
    // Struct members aren't names of the package.
    expect(names(i, "signal")).not.toContain("valid_");
    expect(i.units[0].symbols.some((s) => s.name === "valid")).toBe(false);
    expect(i.imports).toHaveLength(1);
  });

  it("macros, includes and conditionals; an include guard isn't a conditional", () => {
    const i = indexSource('`ifndef D_VH\n`define D_VH\n`define XLEN 32\n`define MAX(a,b) \\\n  ((a)>(b)?(a):(b))\n`include "other.vh"\n`endif\n');
    expect(i.macros.map((m) => m.name)).toEqual(["D_VH", "XLEN", "MAX"]);
    expect(i.includes.map((x) => x.name)).toEqual(["other.vh"]);
    expect(i.conditional).toBe(false);
    expect(indexSource("module m;\n`ifdef SIM\nwire a;\n`else\nwire b;\n`endif\nendmodule").conditional).toBe(true);
  });

  it("half-typed code never throws, loops or swallows the next module", () => {
    const good = "module ok (input a, output y);\n  assign y = a;\nendmodule\n";
    for (const bad of ["module", "module m (input", "module m (input a, output [3:0", "module m; wire [", "module m; foo #(", "module m; foo u (", "`define", "`include", "begin end end", '"open', "/* open", "module m (input a;\nwire b;\nendmodule\n", "typedef enum {", "function", "a.b.c::", "(*", "module m; for ("]) {
      expect(() => indexSource(bad)).not.toThrow();
      if (/endmodule/.test(bad)) expect(indexSource(bad + good).units.map((u) => u.name)).toContain("ok");
    }
    // Every prefix of a real file.
    const src = TEMPLATES[8].design;
    for (let n = 0; n < src.length; n += 7) expect(() => indexSource(src.slice(0, n))).not.toThrow();
  });

  it("reads all ten starter templates: the top's ports are found, and each testbench instantiates its top", () => {
    expect(TEMPLATES).toHaveLength(10);
    for (const t of TEMPLATES) {
      const d = indexSource(t.design);
      const top = d.units.find((u) => u.name === t.top)!;
      expect(portsOf(top).length, t.id).toBeGreaterThan(1);
      expect(portsOf(top).every((s) => s.direction), t.id).toBe(true);
      const tb = indexSource(t.testbench);
      const inst = tb.units.flatMap((u) => u.instances);
      expect(inst.some((x) => x.module === t.top), t.id).toBe(true);
      // Every declared name is where the index says.
      for (const [src, i] of [[t.design, d], [t.testbench, tb]] as const) for (const s of i.units.flatMap((u) => u.symbols)) expect(src.substr(s.at, s.name.length)).toBe(s.name);
    }
  });
});

const COUNTER = "module counter #(parameter W = 4) (\n  input clk,\n  output reg [W-1:0] count\n);\n  always @(posedge clk) count <= count + 1;\nendmodule\n";

describe("go to declaration", () => {
  it("a module, its ports and its parameters, from an instance in another file", () => {
    const top = (x: string) => ({ "rtl/counter.v": COUNTER, "top.v": x });
    expect(go(top("module top(input clk);\n wire [3:0] c;\n coun|>ter #(.W(4)) u (.clk(clk), .count(c));\nendmodule")).to).toEqual(["rtl/counter.v:1"]);
    expect(go(top("module top(input clk);\n wire [3:0] c;\n counter #(.W|>(4)) u (.clk(clk), .count(c));\nendmodule")).to).toEqual(["rtl/counter.v:1"]);
    expect(go(top("module top(input clk);\n wire [3:0] c;\n counter #(.W(4)) u (.clk(clk), .cou|>nt(c));\nendmodule")).to).toEqual(["rtl/counter.v:3"]);
    // The signal inside the brackets is the local one, not the port.
    expect(go(top("module top(input clk);\n wire [3:0] c;\n counter #(.W(4)) u (.clk(cl|>k), .count(c));\nendmodule")).to).toEqual(["top.v:1"]);
    const none = go(top("module top(input clk);\n counter u (.nop|>e(clk));\nendmodule"));
    expect(none.to).toEqual([]);
    expect(none.why).toBe("counter has no port called nope.");
  });

  it("the nearest scope wins, and another module's signal of the same name is never offered", () => {
    const two = "module a;\n wire s;\nendmodule\nmodule b;\n wire x;\n assign x = s|>;\nendmodule\n";
    expect(go({ "m.v": two }).to).toEqual([]);
    expect(go({ "m.sv": "module m;\n logic t;\n function f(input t);\n  f = t|>;\n endfunction\nendmodule" }).to).toEqual(["m.sv:3"]);
    expect(go({ "m.sv": "module m;\n logic t;\n function f(input t);\n  f = t;\n endfunction\n assign y = t|>;\nendmodule" }).to).toEqual(["m.sv:2"]);
  });

  it("macros, includes, packages, imports and interface members", () => {
    const files = {
      "include/defs.vh": "`define XLEN 8\n",
      "pkg.sv": "package p;\n typedef enum logic {A, B} st_t;\n localparam N = 2;\nendpackage\n",
      "bus.sv": "interface bus_if;\n logic valid;\nendinterface\n",
    };
    expect(go({ ...files, "m.v": "module m; wire [`XL|>EN-1:0] a; endmodule" }).to).toEqual(["include/defs.vh:1"]);
    expect(go({ ...files, "m.v": '`include "de|>fs.vh"\n' }, ["include"]).to).toEqual(["include/defs.vh:1"]);
    expect(go({ ...files, "m.v": '`include "de|>fs.vh"\n' }).why).toMatch(/isn't in the project/);
    expect(go({ ...files, "m.sv": "module m; import p::*; st|>_t s; endmodule" }).to).toEqual(["pkg.sv:2"]);
    expect(go({ ...files, "m.sv": "module m; logic x = p::N|>; endmodule" }).to).toEqual(["pkg.sv:3"]);
    // Without the import the name isn't visible.
    expect(go({ ...files, "m.sv": "module m; assign x = N|>; endmodule" }).to).toEqual([]);
    expect(go({ ...files, "m.sv": "module m (bus_if bus); assign x = bus.val|>id; endmodule" }).to).toEqual(["bus.sv:2"]);
  });

  it("gives every candidate when a name is declared twice, and no answer for struct members", () => {
    expect(go({ "a.v": COUNTER, "b.v": COUNTER, "t.v": "module t; coun|>ter u (); endmodule" }).to).toEqual(["a.v:1", "b.v:1"]);
    expect(go({ "m.v": "module m;\n`ifdef S\nwire a;\n`else\nreg a;\n`endif\nassign b = a|>;\nendmodule" }).to).toEqual(["m.v:3", "m.v:5"]);
    const s = go({ "m.sv": "module m; struct packed {logic v;} s; logic v; assign x = s.v|>; endmodule" });
    expect(s.to).toEqual([]);
    expect(s.why).toMatch(/struct/);
  });

  it("finds uses across files, and only those of that declaration", () => {
    const files = { "counter.v": COUNTER.replace("output reg [W-1:0] count", "output reg [W-1:0] |>count"), "top.v": "module top(input clk);\n wire [3:0] count;\n counter u (.clk(clk), .count(count));\nendmodule" };
    const { p, path, pos } = at(files);
    const r = referencesAt(p, path, pos);
    expect(r.places.map((x) => `${x.path}:${p.files[x.path].slice(0, x.at).split("\n").length}`)).toEqual(["counter.v:3", "counter.v:5", "counter.v:5", "top.v:3"]);
  });

  it("knows which instance list the cursor is in", () => {
    const src = "module t; c #(.W(4)) u (.clk(x), ); endmodule";
    const i = indexSource(src);
    expect(instanceAt(i, src.indexOf(".W") + 1)?.list).toBe("params");
    expect(instanceAt(i, src.indexOf(", )") + 2)?.list).toBe("ports");
    expect(instanceAt(i, 5)).toBeNull();
  });
});

describe("project search", () => {
  const files = { "a.v": "wire Clk;\nassign clk_en = clk;\n", "b.md": "the clk\n" };
  it("matches in every file, with case and whole-word options", () => {
    expect(searchProject(files, "clk", { matchCase: false, wholeWord: false }).hits.map((h) => `${h.path}:${h.line}`)).toEqual(["a.v:1", "a.v:2", "a.v:2", "b.md:1"]);
    expect(searchProject(files, "clk", { matchCase: true, wholeWord: true }).hits.map((h) => `${h.path}:${h.line}:${h.text.slice(h.from, h.to)}`)).toEqual(["a.v:2:clk", "b.md:1:clk"]);
  });
  it("treats symbols as text and stops at the limit", () => {
    expect(searchProject({ "a.v": "a [3:0] (b.*c)" }, "(b.*", { matchCase: false, wholeWord: false }).hits).toHaveLength(1);
    const r = searchProject({ "a.v": "x\n".repeat(1000) }, "x", { matchCase: false, wholeWord: false }, 100);
    expect(r.hits).toHaveLength(100);
    expect(r.more).toBe(true);
  });
  it("keeps a match on a very long line in view", () => {
    const h = searchProject({ "a.v": `${"q".repeat(5000)}needle` }, "needle", { matchCase: true, wholeWord: false }).hits[0];
    expect(h.text.slice(h.from, h.to)).toBe("needle");
  });
});
