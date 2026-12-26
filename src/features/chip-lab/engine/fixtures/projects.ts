/**
 * Internal test projects for the compilation engine (the brief's Tests A to J, and a few more). Used by the
 * automated tests and by the Mac app's engine check (desktop/web/lib/engine-check.ts); the website never ships them.
 */
import type { CompileClass } from "../../workspace/project-build";
import type { ProjectConfig } from "../../workspace/project-files";
import type { StageStatus } from "../engine-types";

export interface FixtureProject {
  id: string;
  title: string;
  files: Record<string, string>;
  config?: Partial<ProjectConfig>;
  expect: {
    outcome: CompileClass;
    compilation: StageStatus;
    elaboration: StageStatus;
    /** The first error: where it must point, and what it must say. A null line means the engine gives no place. */
    error?: { path: string | null; line: number | null; message: RegExp };
  };
}

const ok = { outcome: "success", compilation: "succeeded", elaboration: "succeeded" } as const;
const elab = { outcome: "elaboration-error", compilation: "succeeded", elaboration: "failed" } as const;

const COUNTER = `module counter #(parameter WIDTH = 4) (
    input  wire clk,
    input  wire rst_n,
    output reg  [WIDTH-1:0] count
);
    always @(posedge clk or negedge rst_n)
        if (!rst_n) count <= {WIDTH{1'b0}};
        else        count <= count + 1'b1;
endmodule
`;

export const FIXTURES: FixtureProject[] = [
  { id: "A", title: "Basic Verilog: AND gate", files: { "rtl/and_gate.v": "module and_gate(input wire a, input wire b, output wire y);\n    assign y = a & b;\nendmodule\n" }, expect: ok },
  { id: "B", title: "Clocked counter with reset", files: { "rtl/counter.v": COUNTER }, expect: ok },
  {
    id: "C",
    title: "Several modules in several files",
    files: {
      "rtl/a_top.v": "module soc_top(input wire clk, input wire rst_n, output wire [3:0] led);\n    counter #(.WIDTH(4)) u_counter (.clk(clk), .rst_n(rst_n), .count(led));\nendmodule\n",
      "rtl/z_counter.v": COUNTER,
    },
    config: { top: "soc_top" },
    expect: ok,
  },
  {
    id: "D",
    title: "Header in an include folder",
    files: {
      "include/bus_defs.vh": "`ifndef BUS_DEFS\n`define BUS_DEFS\n`define BUS_WIDTH 8\n`endif\n",
      "rtl/bus_reg.v": '`include "bus_defs.vh"\nmodule bus_reg(input wire clk, input wire [`BUS_WIDTH-1:0] d, output reg [`BUS_WIDTH-1:0] q);\n    always @(posedge clk) q <= d;\nendmodule\n',
    },
    config: { includeDirs: ["include"] },
    expect: ok,
  },
  {
    id: "E",
    title: "Parameter override",
    files: { "rtl/counter.v": COUNTER, "rtl/width_check.v": "module width_check #(parameter W = 1) (output wire [W-1:0] y);\n    generate if (W != 12) not_the_override u_fail (); endgenerate\n    assign y = {W{1'b0}};\nendmodule\n" },
    // width_check only elaborates when W really is 12, so this proves the override arrived.
    config: { top: "width_check", parameters: { W: "12" } },
    expect: ok,
  },
  {
    id: "E2",
    title: "Override of a parameter that doesn't exist",
    files: { "rtl/counter.v": COUNTER },
    config: { top: "counter", parameters: { DEPTH: "8" } },
    expect: { ...elab, error: { path: null, line: null, message: /parameter `DEPTH` not found in `counter`/ } },
  },
  {
    id: "F",
    title: "Missing module",
    files: { "rtl/top.v": "module top(input wire a, output wire y);\n    wire t;\n    missing_block u_missing (.a(a), .y(t));\n    assign y = t;\nendmodule\n" },
    expect: { ...elab, error: { path: "rtl/top.v", line: 3, message: /Unknown module type: missing_block/ } },
  },
  {
    id: "F2",
    title: "Missing include file",
    files: { "rtl/top.v": 'module top;\nendmodule\n`include "nowhere.vh"\n' },
    expect: { outcome: "preprocess-error", compilation: "failed", elaboration: "not-run", error: { path: "rtl/top.v", line: 3, message: /Include file nowhere\.vh not found/ } },
  },
  {
    id: "G",
    title: "Syntax error",
    files: { "rtl/good.v": "module good(input a, output y);\n    assign y = a;\nendmodule\n", "rtl/bad.v": "module bad(input a, output y);\n    wire t\n    assign y = a;\nendmodule\n" },
    expect: { outcome: "syntax-error", compilation: "failed", elaboration: "not-run", error: { path: "rtl/bad.v", line: 3, message: /syntax error/ } },
  },
  {
    id: "H",
    title: "Top module that doesn't exist",
    files: { "rtl/counter.v": COUNTER },
    config: { top: "conter" },
    expect: { ...elab, error: { path: null, line: null, message: /Unable to find the root module "conter"/ } },
  },
  {
    id: "I",
    title: "SystemVerilog: package, enum, always_ff, always_comb",
    files: {
      "rtl/a_fsm.sv":
        "module fsm import fsm_pkg::*; (input logic clk, rst, go, output logic busy);\n    state_t state, next;\n    always_ff @(posedge clk) if (rst) state <= IDLE; else state <= next;\n    always_comb begin\n        next = state;\n        case (state)\n            IDLE: if (go) next = RUN;\n            RUN:  next = DONE;\n            default: next = IDLE;\n        endcase\n    end\n    assign busy = (state != IDLE);\nendmodule\n",
      "rtl/z_fsm_pkg.sv": "package fsm_pkg;\n    typedef enum logic [1:0] {IDLE, RUN, DONE} state_t;\nendpackage\n",
    },
    config: { top: "fsm" },
    expect: ok,
  },
  {
    id: "J",
    title: "Unsupported feature: concurrent assertion",
    files: { "rtl/req_ack.sv": "module req_ack(input logic clk, req, ack);\n    assert property (@(posedge clk) req |=> ack);\nendmodule\n" },
    expect: { outcome: "unsupported", compilation: "unsupported", elaboration: "not-run", error: { path: "rtl/req_ack.sv", line: 2, message: /Concurrent assertions .* aren't supported/ } },
  },
  {
    id: "J2",
    title: "Unsupported feature: unpacked structure",
    files: { "rtl/top.sv": "module top;\n    typedef struct { int a; logic b; } pair_t;\n    pair_t p;\nendmodule\n" },
    expect: { outcome: "unsupported", compilation: "unsupported", elaboration: "not-run", error: { path: "rtl/top.sv", line: 2, message: /Unpacked structs not supported/ } },
  },
  {
    id: "K",
    title: "Port that doesn't exist",
    files: { "rtl/sub.v": "module sub(input a, output y);\n    assign y = a;\nendmodule\n", "rtl/top.v": "module top(input a, output y);\n    sub u (.a(a), .z(y));\nendmodule\n" },
    expect: { ...elab, error: { path: "rtl/top.v", line: 2, message: /port ``z'' is not a port of u/ } },
  },
  {
    id: "L",
    title: "Module declared twice",
    files: { "rtl/a.v": "module dup; endmodule\n", "rtl/b.v": "module dup; endmodule\n" },
    expect: { outcome: "failed", compilation: "failed", elaboration: "not-run", error: { path: "rtl/b.v", line: 1, message: /already been declared/ } },
  },
  {
    id: "M",
    title: "Macros and shared types that must come first, in files named last",
    files: {
      "rtl/a_top.sv": "module top(output nibble_t y);\n    assign y = `START;\nendmodule\n",
      "rtl/z_shared.sv": "`define START 4'd9\ntypedef logic [3:0] nibble_t;\n",
    },
    config: { top: "top" },
    expect: ok,
  },
];
