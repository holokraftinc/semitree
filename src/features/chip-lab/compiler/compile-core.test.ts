/**
 * Runs the real Icarus Verilog WebAssembly compiler (the files in public/chip-lab/iverilog/<version>/) through the
 * same pipeline the worker uses. Skipped, with a note, when those files are not built yet
 * (bash scripts/chip-lab/iverilog-wasm/build.sh). IVL_WASM_DIR points it at another build folder.
 */
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import { compileWith, type ModuleFactory, type Toolchain } from "./compile-core";
import { COMPILER_VERSION, type CompileRequest } from "./compiler-types";
import { explain } from "./error-explainer";

const dir = process.env.IVL_WASM_DIR || resolve(__dirname, `../../../../public/chip-lab/iverilog/${COMPILER_VERSION}`);
const built = existsSync(resolve(dir, "ivl.wasm")) && existsSync(resolve(dir, "ivlpp.wasm"));
if (!built) console.warn(`[compile-core.test] Icarus Verilog wasm not found in ${dir}; real-compiler tests skipped.`);

const load = (name: string): ModuleFactory => async (opts) => {
  const mod = await import(/* @vite-ignore */ pathToFileURL(resolve(dir, `${name}.mjs`)).href);
  return mod.default(opts);
};
const tools: Toolchain = { ivlpp: load("ivlpp"), ivl: load("ivl") };
const req = (text: string, top?: string, extra: { name: string; text: string }[] = []): CompileRequest => ({
  files: [{ name: "design.v", text }, ...extra],
  top,
  generation: "2012",
});

const AND = `module and_gate(input wire a, input wire b, output wire y);\n  assign y = a & b;\nendmodule\n`;
const HALF = `module half_adder(\n  input  wire a,\n  input  wire b,\n  output wire sum,\n  output wire carry\n);\n  assign sum   = a ^ b;\n  assign carry = a & b;\nendmodule\n`;
const HALF_TB = `\`timescale 1ns/1ps\nmodule half_adder_tb;\n  reg a, b;\n  wire s, c;\n  half_adder dut(.a(a), .b(b), .sum(s), .carry(c));\n  initial begin\n    a = 0; b = 0; #1;\n    $display("%b %b", s, c);\n    $finish;\n  end\nendmodule\n`;

describe.skipIf(!built)("real Icarus Verilog compile (WebAssembly)", () => {
  it("compiles a working AND gate", async () => {
    const r = await compileWith(tools, req(AND, "and_gate"));
    expect(r.outcome).toBe("success");
    expect(r.exitCode).toBe(0);
    expect(r.diagnostics.filter((d) => d.severity === "error")).toHaveLength(0);
  }, 60_000);

  it("compiles a half adder with its testbench", async () => {
    const r = await compileWith(tools, req(HALF, "half_adder_tb", [{ name: "half_adder_tb.v", text: HALF_TB }]));
    expect(r.outcome).toBe("success");
  }, 60_000);

  it("detects a missing semicolon and points at the line before", async () => {
    const src = `module and_gate(input wire a, input wire b, output wire y);\n  wire t\n  assign y = a & b;\nendmodule\n`;
    const r = await compileWith(tools, req(src, "and_gate"));
    expect(r.outcome).toBe("failed");
    const first = r.diagnostics.find((d) => d.severity === "error")!;
    expect(first.file).toBe("design.v");
    expect(first.line).toBe(3);
    expect(r.stderr).toContain("design.v:3:");
    const ex = explain(first, src, r.diagnostics)!;
    expect(ex.kind).toBe("missing-semicolon");
    expect(ex.likelyLine).toBe(2);
  }, 60_000);

  it("detects an undeclared signal", async () => {
    const src = `module and_gate(input wire a, input wire b, output wire y);\n  assign y = a & c;\nendmodule\n`;
    const r = await compileWith(tools, req(src, "and_gate"));
    expect(r.outcome).toBe("failed");
    const d = r.diagnostics.find((x) => /Unable to bind/.test(x.message))!;
    expect(d.line).toBe(2);
    expect(explain(d, src, r.diagnostics)!.kind).toBe("undeclared-signal");
  }, 60_000);

  it("detects a missing endmodule", async () => {
    const src = `module and_gate(input wire a, input wire b, output wire y);\n  assign y = a & b;\n`;
    const r = await compileWith(tools, req(src, "and_gate"));
    expect(r.outcome).toBe("failed");
    const d = r.diagnostics.find((x) => x.severity === "error")!;
    expect(explain(d, src, r.diagnostics)!.kind).toBe("missing-endmodule");
  }, 60_000);

  it("reports a wrong port name on the instance line, in the testbench file", async () => {
    const tb = HALF_TB.replace(".carry(c)", ".cary(c)");
    const r = await compileWith(tools, req(HALF, "half_adder_tb", [{ name: "half_adder_tb.v", text: tb }]));
    expect(r.outcome).toBe("failed");
    const d = r.diagnostics.find((x) => /not a port/.test(x.message))!;
    expect(d.file).toBe("half_adder_tb.v");
    expect(d.line).toBe(5);
    expect(explain(d, tb, r.diagnostics)!.kind).toBe("port-connection");
  }, 60_000);

  it("warns about a port width mismatch without failing", async () => {
    const src = `module w(input wire [3:0] a, output wire [3:0] y);\n  assign y = a;\nendmodule\nmodule top;\n  wire [7:0] x; wire [3:0] y;\n  w u(.a(x), .y(y));\nendmodule\n`;
    const r = await compileWith(tools, req(src, "top"));
    expect(r.outcome).toBe("success");
    const d = r.diagnostics.find((x) => x.severity === "warning")!;
    expect(d.line).toBe(6);
    expect(explain(d, src, r.diagnostics)!.kind).toBe("width-mismatch");
  }, 60_000);

  it("fails, and says why, when the top-level module doesn't exist", async () => {
    const r = await compileWith(tools, req(AND, "nothere"));
    expect(r.outcome).toBe("failed");
    expect(r.stderr).toMatch(/root module "nothere"/);
  }, 60_000);
});
