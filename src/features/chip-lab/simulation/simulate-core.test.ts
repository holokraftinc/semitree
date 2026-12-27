/**
 * Runs the real Icarus Verilog toolchain (ivlpp + ivl + vvp, WebAssembly, from public/chip-lab/iverilog/<version>/)
 * through the same pipeline the simulation worker uses. Skipped, with a note, when the files are not built.
 */
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import type { ModuleFactory } from "../compiler/compile-core";
import { COMPILER_VERSION } from "../compiler/compiler-types";
import { simulateWith, type SimToolchain, type VvpFactory } from "./simulate-core";
import { BIT_X, BIT_Z } from "./simulation-types";
import { formatBits, valueAt } from "./vcd-parser";
import { EXAMPLES } from "./examples";
import { explain } from "../compiler/error-explainer";

const dir = process.env.IVL_WASM_DIR || resolve(__dirname, `../../../../public/chip-lab/iverilog/${COMPILER_VERSION}`);
const built = ["ivl", "ivlpp", "vvp"].every((n) => existsSync(resolve(dir, `${n}.wasm`)));
if (!built) console.warn(`[simulate-core.test] Icarus Verilog wasm not found in ${dir}; real-simulator tests skipped.`);

const load = (name: string): ModuleFactory => async (opts) => {
  const mod = await import(/* @vite-ignore */ pathToFileURL(resolve(dir, `${name}.mjs`)).href);
  return mod.default(opts);
};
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

const files = (design: string, tb: string) => [
  { name: "design.v", text: design },
  { name: "testbench.v", text: tb },
];
const run = (design: string, tb: string, top: string, limits = {}, more = {}) => simulateWith(tools, { files: files(design, tb), top, generation: "2005", ...more }, { limits });

describe.skipIf(!built)("real Icarus Verilog simulation (WebAssembly)", () => {
  it("AND gate: all four input combinations pass", async () => {
    const ex = EXAMPLES.and_gate;
    const { result, wave } = await run(ex.design, ex.testbench, ex.top);
    expect(result.outcome).toBe("completed");
    expect(result.endReason).toBe("finish");
    expect(result.verdict.verdict).toBe("PASS");
    expect(result.verdict.passed).toBeGreaterThanOrEqual(4);
    expect(result.stdout).toContain("a=1 b=1 y=1");
    const y = wave!.signals.find((s) => s.path === "and_gate_tb.y")!;
    const tr = wave!.tracks[y.track];
    expect(valueAt(tr, 5000)).toBe("0");
    expect(valueAt(tr, 35000)).toBe("1");
  }, 60_000);

  it("half adder passes, with @expect checks evaluated on the waveform", async () => {
    const ex = EXAMPLES.half_adder;
    const { result } = await run(ex.design, ex.testbench, ex.top);
    expect(result.verdict.verdict).toBe("PASS");
    expect(result.verdict.checks.some((c) => c.source === "expect" && c.status === "pass")).toBe(true);
  }, 60_000);

  it("4-bit counter: clock and count transitions are in the waveform", async () => {
    const ex = EXAMPLES.counter;
    const { result, wave } = await run(ex.design, ex.testbench, ex.top);
    expect(result.verdict.verdict).toBe("PASS");
    const clk = wave!.signals.find((s) => s.path === "counter_tb.clk")!;
    const count = wave!.signals.find((s) => s.path === "counter_tb.count")!;
    expect(count.width).toBe(4);
    const ct = wave!.tracks[clk.track];
    // A 10 ns clock in 1 ps ticks: rising edges every 10,000 ticks.
    expect(Array.from(ct.times.slice(0, 4))).toEqual([0, 5000, 10000, 15000]);
    const cnt = wave!.tracks[count.track];
    // Wraps after 15.
    const seen = new Set<string>();
    for (let i = 0; i < cnt.times.length; i++) seen.add(formatBits(cnt.values.subarray(i * 4, i * 4 + 4), "hex"));
    for (const h of ["0", "1", "9", "f"]) expect(seen.has(h)).toBe(true);
  }, 60_000);

  it("detects a failed expected output (FAIL, never PASS)", async () => {
    const ex = EXAMPLES.and_gate;
    const broken = ex.design.replace("a & b", "a | b");
    const { result } = await run(broken, ex.testbench, ex.top);
    expect(result.outcome).toBe("completed");
    expect(result.endReason).toBe("finish");
    expect(result.verdict.verdict).toBe("FAIL");
    expect(result.verdict.failed).toBeGreaterThan(0);
  }, 60_000);

  it("a failing @expect is a FAIL with the actual value", async () => {
    const ex = EXAMPLES.half_adder;
    const tb = ex.testbench.replace("// @expect 35ns carry == 1", "// @expect 35ns carry == 0");
    const { result } = await run(ex.design, tb, ex.top);
    expect(result.verdict.verdict).toBe("FAIL");
    const c = result.verdict.checks.find((k) => k.label.includes("carry == 0"))!;
    expect(c.status).toBe("fail");
    expect(c.detail).toContain("was 1");
  }, 60_000);

  it("shows X and Z values", async () => {
    const ex = EXAMPLES.x_and_z;
    const { result, wave } = await run(ex.design, ex.testbench, ex.top);
    expect(result.verdict.checks.filter((c) => c.status !== "pass")).toEqual([]);
    expect(result.verdict.verdict).toBe("PASS");
    const bus = wave!.signals.find((s) => s.path === "tristate_tb.bus")!;
    const tr = wave!.tracks[bus.track];
    expect(tr.values.slice(0, 4)).toEqual(new Uint8Array([BIT_Z, BIT_Z, BIT_Z, BIT_Z]));
    const un = wave!.signals.find((s) => s.path === "tristate_tb.unset")!;
    expect(wave!.tracks[un.track].values[0]).toBe(BIT_X);
  }, 60_000);

  it("$finish with no checks is INCOMPLETE, not PASS", async () => {
    const tb = "`timescale 1ns/1ps\nmodule t; reg a; initial begin a = 0; #5 a = 1; #5 $finish; end endmodule\n";
    const { result } = await run("module d; endmodule\n", tb, "t");
    expect(result.endReason).toBe("finish");
    expect(result.verdict.verdict).toBe("INCOMPLETE");
    expect(result.notes.some((n) => n.title === "No checks")).toBe(true);
  }, 60_000);

  it("$error and $fatal are failures", async () => {
    const tb = "module t; initial begin #1 $error(\"wrong\"); #1 $fatal(1, \"stop\"); end endmodule\n";
    const { result } = await run("module d; endmodule\n", tb, "t");
    expect(result.endReason).toBe("fatal");
    expect(result.verdict.verdict).toBe("FAIL");
    expect(result.notes.some((n) => n.title.startsWith("$fatal"))).toBe(true);
  }, 60_000);

  it("a free-running clock without $finish stops at the simulated-time limit (INCOMPLETE)", async () => {
    const tb = "`timescale 1ns/1ps\nmodule t; reg clk = 0; always #5 clk = ~clk; initial begin $dumpfile(\"w.vcd\"); $dumpvars; $display(\"PASS: started\"); end endmodule\n";
    const { result, wave } = await run("module d; endmodule\n", tb, "t", { maxSimSteps: 1_000_000n });
    expect(result.outcome).toBe("limit");
    expect(result.limit).toBe("sim-time");
    expect(result.verdict.verdict).toBe("INCOMPLETE");
    expect(result.stdout).not.toContain("__SEMITREE");
    expect(wave!.signals.map((s) => s.path)).toEqual(["t.clk"]);
    expect(wave!.endTime).toBe(1_000_000);
  }, 60_000);

  it("a longer simulated time is allowed when it is asked for, up to its own limit", async () => {
    const tb = "`timescale 1ns/1ps\nmodule t; initial begin #5_000_000 $display(\"PASS\"); $finish; end endmodule\n";
    const at = async (limits: Parameters<typeof run>[3], maxSimSeconds?: number) => (await run("module d; endmodule\n", tb, "t", limits, { maxSimSeconds })).result;
    expect((await at({})).limit).toBe("sim-time");
    expect((await at({ maxChosenSimSteps: 1_000_000_000_000n }, 0.01)).verdict.verdict).toBe("PASS");
    expect((await at({ maxChosenSimSteps: 1_000_000_000n }, 0.01)).limit).toBe("sim-time");
  }, 60_000);

  it("stops at the value-change limit", async () => {
    const tb = "`timescale 1ns/1ps\nmodule t; reg clk = 0; always #1 clk = ~clk; initial begin $dumpfile(\"w.vcd\"); $dumpvars; end endmodule\n";
    const { result } = await run("module d; endmodule\n", tb, "t", { maxValueChanges: 5000 });
    expect(result.limit).toBe("events");
    expect(result.verdict.verdict).toBe("INCOMPLETE");
  }, 60_000);

  it("stops a runaway $display", async () => {
    const tb = "module t; reg clk = 0; always #1 clk = ~clk; always @(clk) $display(\"tick %0t\", $time); endmodule\n";
    const { result } = await run("module d; endmodule\n", tb, "t", { maxStdoutChars: 20_000, keptStdoutChars: 2_000 });
    expect(result.limit).toBe("output");
    expect(result.stdoutCut).toBe(true);
    expect(result.stdout.length).toBeLessThanOrEqual(2_000);
  }, 60_000);

  it("stops at the memory limit", async () => {
    const tb = "module t; reg [31:0] mem [0:16777215]; integer i; initial begin for (i = 0; i < 16777216; i = i + 1) mem[i] = i; $display(\"PASS: filled\"); $finish; end endmodule\n";
    const { result } = await run("module d; endmodule\n", tb, "t", { maxMemoryBytes: 64 * 1024 * 1024 });
    expect(result.limit).toBe("memory");
    expect(result.verdict.verdict).not.toBe("PASS");
  }, 120_000);

  it("an always block with no delay is refused at compile time, with an explanation", async () => {
    const { result } = await run("module d; endmodule\n", "module t; reg y = 0; always y = ~y; endmodule\n", "t");
    expect(result.outcome).toBe("compile-failed");
    const d = result.compile!.diagnostics.find((x) => x.severity === "error")!;
    expect(explain(d, undefined, result.compile!.diagnostics)?.kind).toBe("no-delay-loop");
  }, 60_000);

  it("a compile error is reported and not simulated", async () => {
    const { result } = await run("module d(input a, output y); assign y = a\nendmodule\n", "module t; endmodule\n", "t");
    expect(result.outcome).toBe("compile-failed");
    expect(result.compile?.diagnostics.length).toBeGreaterThan(0);
    expect(result.verdict.verdict).toBe("INCOMPLETE");
  }, 60_000);
});
