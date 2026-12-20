/**
 * The HDL workspace's engine path, end to end with the real browser engine (Icarus Verilog WebAssembly, the same
 * files the site serves): project -> request -> compile/simulate -> classification. Covers the Phase 1 brief's
 * engine scenarios (basic module, dependent files, SystemVerilog, missing module, syntax error, missing include,
 * success, failure, passing and failing simulation, large file) plus includes, macros, parameters, plusargs,
 * separate stdout/stderr and the simulated-time limit. The UI scenarios (cancel, autosave, reopen) are in
 * scripts/e2e/chip-lab-workspace.e2e.cjs.
 */
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import { compileWith, type ModuleFactory } from "../compiler/compile-core";
import { COMPILER_VERSION } from "../compiler/compiler-types";
import { simulateWith, validateSimRequest, type SimToolchain, type VvpFactory } from "../simulation/simulate-core";
import { DEFAULT_CONFIG, type ProjectConfig } from "./project-files";
import { buildProjectRequest, classifyCompile, designTop, projectDiagnostics, runLogText, testbenchTop, type ProjectView } from "./project-build";
import { checkProject } from "./sv-support";

const dir = resolve(__dirname, `../../../../public/chip-lab/iverilog/${COMPILER_VERSION}`);
const built = ["ivl", "ivlpp", "vvp"].every((n) => existsSync(resolve(dir, `${n}.wasm`)));
const load = (name: string): ModuleFactory => async (opts) => (await import(/* @vite-ignore */ pathToFileURL(resolve(dir, `${name}.mjs`)).href)).default(opts);
let vvpBytes: Uint8Array<ArrayBuffer> | null = null;
const vvp: VvpFactory = async (opts, adjust) => {
  const mod = await import(/* @vite-ignore */ pathToFileURL(resolve(dir, "vvp.mjs")).href);
  vvpBytes ??= new Uint8Array(readFileSync(resolve(dir, "vvp.wasm")));
  return mod.default({
    ...opts,
    instantiateWasm(imports: WebAssembly.Imports, receive: (i: WebAssembly.Instance, m: WebAssembly.Module) => void) {
      adjust?.(imports);
      WebAssembly.instantiate(vvpBytes!, imports).then((r) => receive(r.instance, r.module));
      return {};
    },
  });
};
const tools: SimToolchain = { ivlpp: load("ivlpp"), ivl: load("ivl"), vvp };

const project = (files: Record<string, string>, config: Partial<ProjectConfig> = {}, extra: Partial<ProjectView> = {}): ProjectView => ({ files, config: { ...DEFAULT_CONFIG, ...config }, ...extra });
const compile = async (p: ProjectView) => {
  const b = buildProjectRequest(p, "compile");
  expect(b.problem).toBeUndefined();
  const r = await compileWith(tools, b.request);
  return { b, r, cls: classifyCompile(r), diags: projectDiagnostics(r, p.files) };
};
const simulate = async (p: ProjectView) => {
  const b = buildProjectRequest(p, "simulate");
  expect(b.problem).toBeUndefined();
  return { b, ...(await simulateWith(tools, b.request)) };
};

const ADDER = `module adder #(parameter W = 4) (input [W-1:0] a, b, output [W:0] s);\n  assign s = a + b;\nendmodule\n`;
const ALU = `module alu (input [3:0] a, b, input op, output [4:0] y);\n  wire [4:0] s;\n  adder #(.W(4)) u_add (.a(a), .b(b), .s(s));\n  assign y = op ? {1'b0, a & b} : s;\nendmodule\n`;
const ALU_TB = `\`timescale 1ns/1ps\nmodule alu_tb;\n  reg [3:0] a, b; reg op; wire [4:0] y;\n  alu dut (.a(a), .b(b), .op(op), .y(y));\n  initial begin\n    a = 3; b = 4; op = 0; #1;\n    if (y == 7) $display("PASS: 3+4=%0d", y); else $display("FAIL: 3+4=%0d", y);\n    op = 1; #1;\n    if (y == 0) $display("PASS: 3&4=%0d", y); else $display("FAIL: 3&4=%0d", y);\n    $finish;\n  end\nendmodule\n`;

describe.skipIf(!built)("HDL workspace engine (real browser engine)", () => {
  it("1/7. a basic Verilog module compiles: success, no errors", async () => {
    const { r, cls, b } = await compile(project({ "and_gate.v": "module and_gate(input a, b, output y);\n  assign y = a & b;\nendmodule\n" }));
    expect(cls).toBe("success");
    expect(b.request.generation).toBe("2005");
    expect(r.diagnostics.filter((d) => d.severity === "error")).toHaveLength(0);
  }, 60_000);

  it("2/9. multiple dependent files in folders compile, and the testbench passes", async () => {
    const p = project({ "rtl/adder.v": ADDER, "rtl/alu.v": ALU, "tb/alu_tb.v": ALU_TB }, { top: "alu" });
    expect(designTop(p)).toBe("alu");
    expect(testbenchTop(p)).toBe("alu_tb");
    const { cls } = await compile(p);
    expect(cls).toBe("success");
    const { result } = await simulate(p);
    expect(result.outcome).toBe("completed");
    expect(result.exitCode).toBe(0);
    expect(result.verdict.verdict).toBe("PASS");
    expect(result.verdict.passed).toBe(2);
    expect(result.streams?.stdout).toContain("PASS: 3+4=7");
  }, 60_000);

  it("3. a SystemVerilog project (package in its own file, enum, struct, always_ff) compiles as SystemVerilog and runs", async () => {
    const p = project({
      "rtl/types_pkg.sv": "package types_pkg;\n  typedef enum logic [1:0] {IDLE, RUN, DONE} state_t;\nendpackage\n",
      "rtl/fsm.sv": "module fsm import types_pkg::*; (input logic clk, rst, go, output state_t st);\n  always_ff @(posedge clk) begin\n    if (rst) st <= IDLE;\n    else unique case (st)\n      IDLE: if (go) st <= RUN;\n      RUN: st <= DONE;\n      DONE: st <= IDLE;\n    endcase\n  end\nendmodule\n",
      "tb/fsm_tb.sv": "`timescale 1ns/1ps\nmodule fsm_tb;\n  import types_pkg::*;\n  logic clk = 0, rst = 1, go = 0; state_t st;\n  fsm dut (.*);\n  always #5 clk = ~clk;\n  initial begin\n    @(negedge clk) rst = 0; go = 1;\n    @(negedge clk) assert (st == RUN) $display(\"PASS: RUN\"); else $error(\"state %0d\", st);\n    @(negedge clk) assert (st == DONE) $display(\"PASS: DONE\"); else $error(\"state %0d\", st);\n    $finish;\n  end\nendmodule\n",
    });
    const { b, cls } = await compile(p);
    expect(b.request.generation).toBe("2012");
    expect(b.compiled[0]).toBe("rtl/types_pkg.sv"); // packages first
    expect(cls).toBe("success");
    const { result } = await simulate(p);
    expect(result.verdict.verdict).toBe("PASS");
  }, 60_000);

  it("4. a missing module is an elaboration error that names the file and line", async () => {
    const { cls, diags } = await compile(project({ "rtl/top.v": "module top;\n  wire w;\n  sub u (.a(w));\nendmodule\n" }));
    expect(cls).toBe("elaboration-error");
    expect(diags.some((d) => d.severity === "error" && d.path === "rtl/top.v" && d.line === 3 && /Unknown module type: sub/.test(d.message))).toBe(true);
  }, 60_000);

  it("5/8. a syntax error is a syntax error (not an elaboration error), at the right file and line", async () => {
    const { cls, diags, r } = await compile(project({ "rtl/a.v": "module a(input x, output y)\n  assign y = x\nendmodule\n" }));
    expect(r.outcome).toBe("failed");
    expect(cls).toBe("syntax-error");
    expect(diags[0]).toMatchObject({ path: "rtl/a.v", line: 2, severity: "error" });
  }, 60_000);

  it("6. a missing include file is a preprocessor error naming the line of the `include", async () => {
    const { cls, diags } = await compile(project({ "rtl/top.v": "// header\n`include \"defs.vh\"\nmodule top; endmodule\n" }));
    expect(cls).toBe("preprocess-error");
    expect(diags[0]).toMatchObject({ path: "rtl/top.v", line: 2 });
    expect(diags[0].message).toMatch(/defs\.vh not found/);
  }, 60_000);

  it("resolves includes next to the file and in include folders, with macros and parameter overrides", async () => {
    const p = project(
      {
        "rtl/defs.vh": "`define WIDTH 8\n",
        "inc/common.vh": "`define GREETING \"hello\"\n",
        "tb/top_tb.v": "`include \"../rtl/defs.vh\"\n`include \"common.vh\"\nmodule top_tb #(parameter N = 1);\n  initial begin\n    $display(\"W=%0d N=%0d M=%0d G=%s\", `WIDTH, N, `MODE, `GREETING);\n    if (N == 7) $display(\"PASS: parameter override\"); else $display(\"FAIL: N=%0d\", N);\n    $finish;\n  end\nendmodule\n",
      },
      { includeDirs: ["inc"], defines: { MODE: "3" }, simParameters: { N: "7" }, parameters: { N: "99" } },
    );
    const { result } = await simulate(p);
    expect(result.outcome).toBe("completed");
    expect(result.streams?.stdout).toContain("W=8 N=7 M=3 G=hello");
    expect(result.verdict.verdict).toBe("PASS");
  }, 60_000);

  it("10. a failing testbench completes but is FAIL (completion is never reported as a pass)", async () => {
    const bad = ALU.replace("a & b", "a | b");
    const { result } = await simulate(project({ "rtl/adder.v": ADDER, "rtl/alu.v": bad, "tb/alu_tb.v": ALU_TB }));
    expect(result.outcome).toBe("completed");
    expect(result.verdict.verdict).toBe("FAIL");
    expect(result.verdict.failed).toBe(1);
  }, 60_000);

  it("a testbench with no checks that finishes is INCOMPLETE, not PASS", async () => {
    const { result } = await simulate(project({ "t_tb.v": "module t_tb; initial begin $display(\"hi\"); $finish; end endmodule\n" }));
    expect(result.outcome).toBe("completed");
    expect(result.verdict.verdict).toBe("INCOMPLETE");
  }, 60_000);

  it("keeps stderr apart from stdout, reads plusargs, and reports the exit code of $finish(n)/$fatal", async () => {
    const tb = "module p_tb;\n  integer seed;\n  initial begin\n    if ($value$plusargs(\"SEED=%d\", seed)) $display(\"PASS: seed %0d\", seed); else $display(\"FAIL: no seed\");\n    $fatal(1, \"stop here\");\n  end\nendmodule\n";
    const { result } = await simulate(project({ "p_tb.sv": tb }, { plusargs: ["+SEED=42"] }));
    expect(result.streams?.stdout).toContain("PASS: seed 42");
    expect(result.endReason).toBe("fatal");
    expect(`${result.streams?.stdout}${result.streams?.stderr}`).toMatch(/stop here/);
  }, 60_000);

  it("stops at the project's simulated-time limit and says so", async () => {
    const tb = "`timescale 1ns/1ps\nmodule clk_tb; reg clk = 0; always #5 clk = ~clk; initial begin #1000000; $display(\"PASS: late\"); $finish; end endmodule\n";
    const { result } = await simulate(project({ "clk_tb.v": tb }, { simTimeLimit: { value: 200, unit: "ns" } }));
    expect(result.outcome).toBe("limit");
    expect(result.limit).toBe("sim-time");
    expect(result.verdict.verdict).not.toBe("PASS");
    expect(result.streams?.stdout).not.toContain("__SEMITREE");
  }, 60_000);

  it("12. a large source file (about 275,000 characters) compiles; one over the limit is refused cleanly", async () => {
    const body = Array.from({ length: 6000 }, (_, i) => `  assign w[${i}] = a[${i % 32}] ^ b[${(i * 7) % 32}]; // line ${i}`).join("\n");
    const big = `module big(input [31:0] a, b, output [5999:0] w);\n${body}\nendmodule\n`;
    expect(big.length).toBeGreaterThan(270_000);
    const { cls } = await compile(project({ "big.v": big }));
    expect(cls).toBe("success");
    const tooBig = `${big}${"// pad\n".repeat(40_000)}`;
    const refused = validateSimRequest(buildProjectRequest(project({ "big.v": tooBig }), "compile").request);
    expect(refused).toMatch(/too long/);
  }, 120_000);

  it("compile and simulate take the sources and only the selected testbench (two testbenches may share a module name)", async () => {
    const files = { "rtl/adder.v": ADDER, "rtl/alu.v": ALU, "tb/alu_tb.v": ALU_TB, "tb/alu2_tb.v": ALU_TB };
    const c = buildProjectRequest(project(files), "compile");
    expect(c.compiled).toEqual(["rtl/adder.v", "rtl/alu.v", "tb/alu2_tb.v"]); // the first testbench by default
    const s = buildProjectRequest(project(files, { testbench: "tb/alu_tb.v" }), "simulate");
    expect(s.compiled).toEqual(["rtl/adder.v", "rtl/alu.v", "tb/alu_tb.v"]);
    const { result } = await simulateWith(tools, s.request);
    expect(result.verdict.verdict).toBe("PASS");
  }, 60_000);

  it("blocks SystemVerilog the browser engine can't run correctly, naming the line", () => {
    const issues = checkProject([
      { path: "tb/a_tb.sv", text: "module a_tb;\n  logic clk, req, ack;\n  a1: assert property (@(posedge clk) req |-> ##1 ack);\nendmodule\n" },
      { path: "tb/c_tb.sv", text: "class Base;\n  virtual function int f(); return 0; endfunction\nendclass\n" },
      { path: "rtl/v.v", text: "module v(input logic a); endmodule\n" },
      { path: "rtl/ok.sv", text: "// assert property in a comment is fine\nmodule ok(input logic a); always_comb assert (a == a); endmodule\n" },
    ]);
    expect(issues.find((i) => i.file === "tb/a_tb.sv")).toMatchObject({ line: 3, construct: "concurrent assertion", level: "block" });
    expect(issues.find((i) => i.file === "tb/c_tb.sv")).toMatchObject({ line: 2, construct: "virtual method", level: "block" });
    expect(issues.find((i) => i.file === "rtl/v.v")).toMatchObject({ level: "warn", construct: "SystemVerilog keyword in a Verilog file" });
    expect(issues.some((i) => i.file === "rtl/ok.sv")).toBe(false);
  });

  it("the run log holds the settings, both streams and the verdict", async () => {
    const p = project({ "rtl/adder.v": ADDER, "rtl/alu.v": ALU, "tb/alu_tb.v": ALU_TB }, { plusargs: ["+V=1"] });
    const { b, result } = await simulate(p);
    const log = runLogText({ kind: "simulate", project: "ALU", when: new Date(0), engine: "Semitree simulator", engineVersion: COMPILER_VERSION, request: b.request, compile: result.compile, compileClass: result.compile ? classifyCompile(result.compile) : null, sim: result });
    expect(log).toContain("Files:     rtl/adder.v, rtl/alu.v, tb/alu_tb.v");
    expect(log).toContain("Plusargs:  +V=1");
    expect(log).toContain("[stdout]");
    expect(log).toContain("[stderr]");
    expect(log).toContain("TEST RESULT: PASS");
  }, 60_000);
});
