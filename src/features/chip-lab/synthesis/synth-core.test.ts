/**
 * Runs the real Yosys WebAssembly (the pinned @yowasp/yosys package) in Node through the same runFlow the worker
 * uses. Nothing here fakes a synthesis result.
 */
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { runFlow, type RunYosys } from "./synth-core";
import type { SynthesisRequest } from "./synthesis-types";

const pkg = resolve(__dirname, "../../../../node_modules/@yowasp/yosys/gen/bundle.js");
const have = existsSync(pkg);
let runYosys: RunYosys;

beforeAll(async () => {
  if (!have) return;
  const m = (await import(/* @vite-ignore */ pkg)) as { runYosys: RunYosys };
  runYosys = (args, files, opts) => m.runYosys(args, files, { fetchProgress: () => {}, ...opts });
}, 120_000);

const req = (top: string, text: string, systemVerilog = false): SynthesisRequest => ({ files: [{ name: "design.v", text }], top, systemVerilog });

const AND = `module and_gate(input wire a, input wire b, output wire y);\n  assign y = a & b;\nendmodule\n`;
const HALF = `module half_adder(input wire a, input wire b, output wire sum, output wire carry);\n  assign sum = a ^ b;\n  assign carry = a & b;\nendmodule\n`;
const COUNTER = `module counter(input wire clk, input wire rst, output reg [3:0] q);\n  always @(posedge clk) begin\n    if (rst) q <= 4'd0;\n    else q <= q + 4'd1;\n  end\nendmodule\n`;

describe.skipIf(!have)("synthesis with the real Yosys (YoWASP) in Node", () => {
  it("synthesizes an AND gate to one generic AND cell", async () => {
    const steps: string[] = [];
    const r = await runFlow(runYosys, req("and_gate", AND), { onStep: (s) => steps.push(s) });
    expect(r.outcome).toBe("success");
    expect(r.statistics?.byType).toEqual([{ type: "$_AND_", label: "AND", cls: "combinational", count: 1 }]);
    expect(r.statistics).toMatchObject({ gates: 1, flipFlops: 0, latches: 0, combinational: 1, sequential: 0, inputBits: 2, outputBits: 1, yosysCellCount: 1 });
    expect(r.statistics?.ports).toEqual([
      { name: "a", direction: "input", width: 1 },
      { name: "b", direction: "input", width: 1 },
      { name: "y", direction: "output", width: 1 },
    ]);
    expect(steps[0]).toBe("reading");
    expect(steps.at(-1)).toBe("reporting");
    expect(steps).toContain("gates");
    expect(JSON.parse(r.netlistJson!).modules.and_gate).toBeTruthy();
    expect(r.log).toContain("Executing ABC pass");
    expect(r.log).not.toContain("SEMITREE-STEP");
    expect(r.script).not.toContain("SEMITREE-STEP");
  }, 120_000);

  it("synthesizes a half adder to XOR + AND", async () => {
    const r = await runFlow(runYosys, req("half_adder", HALF));
    expect(r.outcome).toBe("success");
    const types = Object.fromEntries(r.statistics!.byType.map((t) => [t.type, t.count]));
    expect(types).toEqual({ $_XOR_: 1, $_AND_: 1 });
    expect(r.statistics).toMatchObject({ gates: 2, flipFlops: 0, outputBits: 2 });
  }, 120_000);

  it("synthesizes a 4-bit counter with 4 flip-flops", async () => {
    const r = await runFlow(runYosys, req("counter", COUNTER));
    expect(r.outcome).toBe("success");
    const s = r.statistics!;
    expect(s.flipFlops).toBe(4);
    expect(s.sequential).toBe(4);
    expect(s.latches).toBe(0);
    expect(s.gates).toBeGreaterThan(0);
    expect(s.totalCells).toBe(s.yosysCellCount);
    expect(s.byType.filter((t) => t.cls === "sequential").every((t) => /flip-flop/.test(t.label) && /sync reset to 0/.test(t.label))).toBe(true);
    expect(s.ports.find((p) => p.name === "q")).toEqual({ name: "q", direction: "output", width: 4 });
  }, 120_000);

  it("reports a syntax error with file and line", async () => {
    const r = await runFlow(runYosys, req("m", "module m(input a, output y)\n  assign y = a\nendmodule\n"));
    expect(r.outcome).toBe("failed");
    const e = r.diagnostics.find((d) => d.severity === "error")!;
    expect(e).toMatchObject({ file: "design.v", line: 2 });
    expect(e.raw).toMatch(/syntax error/);
    expect(r.statistics).toBeNull();
  }, 120_000);

  it("rejects testbench code ($finish) in the design", async () => {
    const r = await runFlow(runYosys, req("tb", "module tb;\n  reg a;\n  initial begin a = 0; #5 a = 1; $finish; end\nendmodule\n"));
    expect(r.outcome).toBe("failed");
    expect(r.diagnostics.some((d) => d.severity === "error" && /\$finish/.test(d.message))).toBe(true);
  }, 120_000);

  it("rejects a missing sub-module and conflicting drivers", async () => {
    const a = await runFlow(runYosys, req("top", "module top(input a, output y);\n  sub u(.a(a), .y(y));\nendmodule\n"));
    expect(a.outcome).toBe("failed");
    expect(a.diagnostics[0].raw).toMatch(/not part of the design/);
    const b = await runFlow(runYosys, req("md", "module md(input a, input b, output y);\n  assign y = a;\n  assign y = b;\nendmodule\n"));
    expect(b.outcome).toBe("failed");
    expect(b.diagnostics.some((d) => /conflicting drivers/.test(d.message))).toBe(true);
    expect(b.diagnostics.some((d) => d.severity === "error" && /check -assert/.test(d.message))).toBe(true);
  }, 120_000);

  it("warns about an inferred latch and counts it separately from flip-flops", async () => {
    const r = await runFlow(runYosys, req("l", "module l(input en, input d, output reg q);\n  always @* if (en) q = d;\nendmodule\n"));
    expect(r.outcome).toBe("success");
    expect(r.diagnostics.some((d) => d.severity === "warning" && /Latch inferred/.test(d.message))).toBe(true);
    expect(r.statistics).toMatchObject({ latches: 1, flipFlops: 0, sequential: 1 });
  }, 120_000);

  it("refuses an unsafe top-module name before Yosys starts", async () => {
    const r = await runFlow(runYosys, req("x; shell", AND));
    expect(r.outcome).toBe("rejected");
    expect(r.log).toBe("");
  });

  it("reports a missing top module", async () => {
    const r = await runFlow(runYosys, req("nope", AND));
    expect(r.outcome).toBe("failed");
    expect(r.diagnostics.some((d) => d.severity === "error")).toBe(true);
  }, 120_000);

  it("synthesizes SystemVerilog (always_ff, logic)", async () => {
    const r = await runFlow(runYosys, req("d", "module d(input logic clk, input logic x, output logic q);\n  always_ff @(posedge clk) q <= x;\nendmodule\n", true));
    expect(r.outcome).toBe("success");
    expect(r.statistics?.flipFlops).toBe(1);
  }, 120_000);
});
