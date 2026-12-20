/**
 * Chip Lab verification (Phase 2) on the real browser engine: testbench runs, assertion results counted by the
 * engine-side counters (assertions.ts), unsupported constructs, limits, several testbenches, and the run report.
 */
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import { type ModuleFactory } from "../compiler/compile-core";
import { COMPILER_VERSION } from "../compiler/compiler-types";
import { simulateWith, type SimToolchain, type VvpFactory } from "../simulation/simulate-core";
import { DEFAULT_CONFIG, type ProjectConfig } from "./project-files";
import { buildProjectRequest, type ProjectView } from "./project-build";
import { checkProject } from "./sv-support";
import { assertionResults, assertionLog, instrumentAssertions, withAssertions } from "./assertions";
import { buildRunReport, reportMarkdown } from "./run-report";
import { testbenchText } from "./testbench-template";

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

const project = (files: Record<string, string>, config: Partial<ProjectConfig> = {}): ProjectView => ({ files, config: { ...DEFAULT_CONFIG, ...config } });

/** What the workspace does for Run testbench: support check, counters, run, results. */
async function run(p: ProjectView, opts: { instrument?: boolean } = {}) {
  const b = buildProjectRequest(p, "simulate");
  expect(b.problem).toBeUndefined();
  const issues = checkProject([...b.request.files, ...(b.request.headers ?? [])].map((f) => ({ path: f.name, text: f.text })));
  const blocked = issues.filter((i) => i.level === "block");
  const ins = instrumentAssertions(b.request.files, { instrument: opts.instrument !== false && b.request.generation === "2012" && !blocked.length });
  if (blocked.length) return { b, blocked, result: null, assertions: assertionResults(ins.sites, "", { ranToEnd: false, refused: true }), sent: ins.files };
  const out = await simulateWith(tools, { ...b.request, files: ins.files });
  const assertions = assertionResults(ins.sites, out.result.stdout, { ranToEnd: out.result.outcome === "completed", refused: false, countsAvailable: !out.result.stdoutCut });
  return { b, blocked, result: withAssertions(out.result, assertions), assertions, sent: ins.files };
}

const DUT = "module counter (input logic clk, rst, output logic [3:0] q);\n  always_ff @(posedge clk) q <= rst ? 4'd0 : q + 4'd1;\nendmodule\n";
const tb = (name: string, body: string) => `\`timescale 1ns/1ps\nmodule ${name};\n  logic clk = 0, rst = 1; logic [3:0] q;\n  counter dut (.clk, .rst, .q);\n  always #5 clk = ~clk;\n  initial begin\n    @(negedge clk) rst = 0;\n${body}\n    $finish;\n  end\nendmodule\n`;

describe.skipIf(!built)("verification on the real browser engine", () => {
  it("a passing testbench with several self-check cases is PASS, with the totals per case", async () => {
    const { result } = await run(project({ "rtl/counter.sv": DUT, "tb/counter_tb.sv": tb("counter_tb", "    repeat (3) @(negedge clk);\n    if (q == 3) $display(\"PASS: three\"); else $display(\"FAIL: three q=%0d\", q);\n    repeat (2) @(negedge clk);\n    if (q == 5) $display(\"PASS: five\"); else $display(\"FAIL: five q=%0d\", q);") }));
    expect(result!.outcome).toBe("completed");
    expect(result!.verdict.verdict).toBe("PASS");
    expect(result!.verdict.checks.filter((c) => c.source === "output").map((c) => c.status)).toEqual(["pass", "pass"]);
  }, 60_000);

  it("a failing case makes the testbench FAIL and is named", async () => {
    const { result } = await run(project({ "rtl/counter.sv": DUT, "tb/counter_tb.sv": tb("counter_tb", "    repeat (3) @(negedge clk);\n    if (q == 3) $display(\"PASS: three\");\n    if (q == 9) $display(\"PASS: nine\"); else $display(\"FAIL: nine q=%0d\", q);") }));
    expect(result!.verdict.verdict).toBe("FAIL");
    expect(result!.verdict.checks.find((c) => c.status === "fail")?.label).toMatch(/nine q=3/);
  }, 60_000);

  it("immediate assertions are counted: passed, failed (with counts across two instances), not executed", async () => {
    const SUB = "module chk (input logic clk, input logic [3:0] v);\n  always @(posedge clk) begin\n    v_small: assert (v < 4'd6) else $error(\"v=%0d\", v);\n  end\nendmodule\n";
    const TB = tb("counter_tb", "    a_reset: assert (q == 0);\n    repeat (8) @(negedge clk);\n    if (q == 100) assert (q == 1);\n    assert (q == 8) $display(\"eight\"); else $error(\"q=%0d\", q);").replace("  counter dut", "  chk c1 (.clk, .v(q)); chk c2 (.clk, .v(q));\n  counter dut");
    const { result, assertions } = await run(project({ "rtl/counter.sv": DUT, "rtl/chk.sv": SUB, "tb/counter_tb.sv": TB }));
    expect(result!.outcome).toBe("completed");
    const by = (label: string | null, line?: number) => assertions.find((a) => (label ? a.label === label : a.line === line))!;
    expect(by("a_reset")).toMatchObject({ status: "passed", pass_count: 1, fail_count: 0 });
    expect(by("v_small").status).toBe("failed");
    expect(by("v_small").pass_count).toBeGreaterThan(0);
    expect(by("v_small").fail_count % 2).toBe(0); // two instances, both counted
    const lineOf = (text: string) => TB.split("\n").findIndex((l) => l.includes(text)) + 1;
    expect(assertions.find((a) => a.file === "tb/counter_tb.sv" && a.line === lineOf("q == 100"))).toMatchObject({ status: "not-executed", pass_count: 0, fail_count: 0 });
    expect(assertions.find((a) => a.file === "tb/counter_tb.sv" && a.line === lineOf("assert (q == 8)"))).toMatchObject({ status: "passed", pass_count: 1 });
    expect(result!.verdict.verdict).toBe("FAIL");
    // The learner's output has no counter lines, and messages keep the learner's line numbers.
    expect(result!.stdout).not.toMatch(/@@SEMITREE_ASSERT/);
    expect(result!.stdout).toMatch(/ERROR: rtl\/chk\.sv:3: v=6/);
  }, 60_000);

  it("a testbench whose only checks are assertions that hold is PASS (each assertion really ran)", async () => {
    const { result, assertions } = await run(project({ "rtl/counter.sv": DUT, "tb/counter_tb.sv": tb("counter_tb", "    repeat (4) @(negedge clk);\n    assert (q == 4) else $error(\"q=%0d\", q);") }));
    expect(assertions[0]).toMatchObject({ status: "passed", pass_count: 1 });
    expect(result!.verdict.verdict).toBe("PASS");
  }, 60_000);

  it("concurrent assertions are refused: listed as not supported, nothing run, no test result", async () => {
    const { blocked, result, assertions } = await run(project({ "rtl/counter.sv": DUT, "tb/counter_tb.sv": tb("counter_tb", "    #50;").replace("  always #5", "  p_rst: assert property (@(posedge clk) rst |=> q == 0);\n  always #5") }));
    expect(result).toBeNull();
    expect(blocked[0].construct).toBe("concurrent assertion");
    expect(assertions).toEqual([expect.objectContaining({ label: "p_rst", kind: "concurrent", status: "unsupported" })]);
  }, 60_000);

  it("other unsupported syntax is refused before running: randomize, deferred assertions, $assertoff", async () => {
    for (const body of ["    std::randomize(q);", "    assert final (q == 0);", "    $assertoff;"]) {
      const { blocked, result } = await run(project({ "rtl/counter.sv": DUT, "tb/counter_tb.sv": tb("counter_tb", body) }));
      expect(result, body).toBeNull();
      expect(blocked.length, body).toBeGreaterThan(0);
    }
  }, 60_000);

  it("a run stopped by the simulated-time limit is INCOMPLETE and its assertion passes aren't claimed", async () => {
    const { result, assertions } = await run(
      project({ "rtl/counter.sv": DUT, "tb/counter_tb.sv": tb("counter_tb", "    assert (q == 0);\n    forever @(negedge clk);") }, { simTimeLimit: { value: 1, unit: "us" } }),
    );
    expect(result!.outcome).toBe("limit");
    expect(result!.verdict.verdict).toBe("INCOMPLETE");
    expect(assertions[0].status).toBe("unobservable");
  }, 60_000);

  it("several testbenches in one design run separately (each may define the same helper module)", async () => {
    const files = {
      "rtl/counter.sv": DUT,
      "tb/count_tb.sv": tb("count_tb", "    repeat (2) @(negedge clk);\n    if (q == 2) $display(\"PASS: count\");"),
      "tb/reset_tb.sv": tb("reset_tb", "    rst = 1; @(negedge clk);\n    assert (q == 0) else $error(\"no reset\");"),
    };
    const a = await run(project(files, { testbench: "tb/count_tb.sv" }));
    const b = await run(project(files, { testbench: "tb/reset_tb.sv" }));
    expect(a.b.request.top).toBe("count_tb");
    expect(b.b.request.top).toBe("reset_tb");
    expect(a.result!.verdict.verdict).toBe("PASS");
    expect(b.result!.verdict.verdict).toBe("PASS");
    expect(b.assertions[0].status).toBe("passed");
    expect(a.b.compiled).not.toContain("tb/reset_tb.sv");
  }, 60_000);

  it("assertions in a class or with compound actions run but are reported as not countable, never as passed", async () => {
    const TB = "module tb;\n  class C; function void f(int x); assert (x > 0); endfunction endclass\n  int x = 1;\n  initial begin\n    C c = new;\n    c.f(1);\n    assert (x == 1) if (x) $display(\"compound\");\n    $finish;\n  end\nendmodule\n";
    const { result, assertions } = await run(project({ "tb/tb.sv": TB }));
    expect(result!.outcome).toBe("completed");
    expect(assertions.map((a) => a.status)).toEqual(["unobservable", "unobservable"]);
  }, 60_000);

  it("a Verilog-2005 project gets no counters (assert isn't a keyword there)", async () => {
    const { sent, assertions } = await run(project({ "a.v": "module a; endmodule\n", "a_tb.v": "module a_tb; initial begin $display(\"PASS: ok\"); $finish; end endmodule\n" }));
    expect(assertions).toEqual([]);
    expect(sent[0].text).not.toMatch(/__sta_/);
  }, 60_000);

  it("a program that calls a task this engine lacks is reported as not started, not completed", async () => {
    const out = await simulateWith(tools, { files: [{ name: "t.sv", text: "module t; initial begin $assertkill; $finish; end endmodule\n" }], top: "t", generation: "2012" });
    expect(out.result.outcome).toBe("crashed");
    expect(out.result.verdict.verdict).toBe("INCOMPLETE");
  }, 60_000);

  it("the run report keeps totals per source and exports Markdown with every assertion", async () => {
    const { result, assertions } = await run(project({ "rtl/counter.sv": DUT, "tb/counter_tb.sv": tb("counter_tb", "    repeat (2) @(negedge clk);\n    a2: assert (q == 2);\n    if (q == 2) $display(\"PASS: two\");") }));
    const rep = buildRunReport({ project: "P", designId: "d", designTop: "counter", testbench: "tb/counter_tb.sv", testbenchTop: "counter_tb", runId: "r", at: new Date(0), engine: "E", engineVersion: "1", compileStatus: "success", result, assertions, errors: [], logPath: null });
    expect(rep.totals.selfCheck).toEqual({ passed: 1, failed: 0 });
    expect(rep.totals.assertions).toMatchObject({ total: 1, passed: 1, failed: 0 });
    expect(rep.totals.expect).toBeNull();
    expect(rep.verdict).toBe("PASS");
    const md = reportMarkdown(rep, assertions);
    expect(md).toMatch(/\| a2 tb\/counter_tb\.sv:\d+ \| immediate \| Passed \| 1 \| 0 \|/);
    expect(assertionLog(assertions)).toMatch(/1 found · 1 passed/);
  }, 60_000);

  it("a generated testbench compiles and runs as is (parameterised ports included), and is INCOMPLETE until it checks something", async () => {
    const PDUT = "module counter #(parameter int N = 4, parameter W = N * 2) (\n  input logic clk, rst,\n  output logic [N-1:0] q,\n  output logic [W-1:0] w\n);\n  always_ff @(posedge clk) q <= rst ? '0 : q + 1'b1;\n  assign w = '0;\nendmodule\n";
    const text = testbenchText("counter_tb", "counter", PDUT, true);
    expect(text).toMatch(/localparam N = 4;/);
    expect(text).toMatch(/localparam W = N \* 2;/);
    expect(text).not.toMatch(/^\s*\$display\("PASS/m);
    const { result } = await run(project({ "rtl/counter.sv": PDUT, "tb/counter_tb.sv": text }));
    expect(result!.outcome).toBe("completed");
    expect(result!.verdict.verdict).toBe("INCOMPLETE");
  }, 60_000);
});
