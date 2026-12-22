/** The RTL analysis on the real engine (the pinned Yosys WebAssembly, run in Node). Nothing is mocked but the worker. */
import { resolve } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import type { RunYosys } from "../../synthesis/synth-core";
import { TEMPLATES } from "../../templates/template-registry";
import { analyseWith, buildAnalysisScript } from "./analysis-core";
import type { RuleId } from "./analysis-rules";
import { AnalysisService, type AnalysisWorkerLike } from "./analysis-service";
import type { AnalysisRequest } from "./analysis-types";

let run: RunYosys;
beforeAll(async () => {
  const m = (await import(/* @vite-ignore */ resolve(__dirname, "../../../../../node_modules/@yowasp/yosys/gen/bundle.js"))) as { runYosys: RunYosys };
  run = (args, files, opts) => m.runYosys(args, files, { fetchProgress: () => {}, ...opts });
}, 120_000);

const req = (text: string, extra: Partial<AnalysisRequest> = {}): AnalysisRequest => ({ files: [{ name: "rtl/top.sv", text }], top: "top", generation: "2012", ...extra });
const find = async (text: string, extra: Partial<AnalysisRequest> = {}) => {
  const r = await analyseWith(run, req(text, extra));
  return { ...r, of: (rule: RuleId) => r.findings.filter((f) => f.rule === rule) };
};

describe("RTL analysis rules (real engine)", () => {
  it("reports nothing on the ten starter templates", async () => {
    for (const t of TEMPLATES) {
      const r = await analyseWith(run, { files: [{ name: "design.v", text: t.design }], top: t.top, generation: "2005" });
      expect({ id: t.id, outcome: r.outcome, findings: r.findings }).toEqual({ id: t.id, outcome: "completed", findings: [] });
    }
  }, 120_000);

  it("undeclared signals and width mismatches, with the engine's line, column and name", async () => {
    const r = await find("module top(input logic [7:0] d, output logic [3:0] y, output logic z);\n  assign y = d;\n  assign undecl = d[1];\n  assign z = undecl;\nendmodule\n");
    expect(r.of("implicit-signal")).toEqual([expect.objectContaining({ file: "rtl/top.sv", line: 3, column: 10, code: "implicit-net" })]);
    expect(r.of("width-mismatch")).toEqual([expect.objectContaining({ line: 2, code: "width-trunc" })]);
  }, 60_000);

  it("port connections: width and unconnected output", async () => {
    const r = await find("module sub(input logic [3:0] a, output logic [3:0] y); assign y = a; endmodule\nmodule top(input logic [7:0] d, output logic q);\n  sub u(.a(d), .y());\n  assign q = d[0];\nendmodule\n");
    expect(r.of("width-mismatch")).toHaveLength(1);
    expect(r.of("port-connection")).toEqual([expect.objectContaining({ line: 3 })]);
  }, 60_000);

  it("incomplete assignments: always @*, always_comb with if, and with case; never for always_latch", async () => {
    const r = await find("module top(input logic en, d, input logic [1:0] s, output logic a, b, c, e);\n  always @* if (en) a = d;\n  always_comb if (en) b = d;\n  always_comb case (s) 2'd0: c = d; 2'd1: c = en; endcase\n  always_latch if (en) e = d;\nendmodule\n");
    expect(r.of("incomplete-assignment").map((f) => f.line)).toEqual([2, 3, 4]);
    expect(r.of("case-coverage").map((f) => f.line)).toEqual([4]);
    expect(r.of("comb-loop")).toEqual([]);
  }, 60_000);

  it("combinational loops, multiple drivers and undriven signals", async () => {
    const r = await find("module top(input logic a, b, output logic y, output wire z, output logic w);\n  wire p, q;\n  assign p = q ^ a;\n  assign q = p & a;\n  assign y = q;\n  assign z = a;\n  assign z = b;\n  wire none;\n  assign w = none;\nendmodule\n");
    expect(r.of("comb-loop")).toHaveLength(1);
    expect(r.of("multiple-drivers")).toEqual([expect.objectContaining({ message: "z is driven from more than one place.", line: 1 })]);
    expect(r.of("undriven-signal")).toEqual([expect.objectContaining({ message: "none is read, but nothing drives it.", line: 8 })]);
  }, 60_000);

  it("a tri-state bus is not a driver conflict", async () => {
    const r = await find("module top(input a, b, ea, eb, inout y);\n  assign y = ea ? a : 1'bz;\n  assign y = eb ? b : 1'bz;\nendmodule\n");
    expect(r.of("multiple-drivers")).toEqual([]);
  }, 60_000);

  it("unused signals and inputs, but not ones used in only some instances", async () => {
    const r = await find("module sub #(parameter U = 0)(input logic a, x, output logic y);\n  generate if (U) assign y = a ^ x; else assign y = a; endgenerate\nendmodule\nmodule top(input logic a, spare, output logic y, z);\n  logic never;\n  sub u0(.a(a), .x(a), .y(y));\n  sub #(.U(1)) u1(.a(a), .x(a), .y(z));\nendmodule\n");
    expect(r.of("unused-signal").map((f) => f.message).sort()).toEqual(["Input spare is never read by the design.", "Signal never is never read by the design."]);
  }, 60_000);

  it("uses include files, include folders, macros and parameters as the compile does", async () => {
    const r = await analyseWith(run, {
      files: [{ name: "rtl/top.v", text: '`include "defs.vh"\nmodule top #(parameter W = 2)(output [W-1:0] y);\n  assign y = `VALUE;\nendmodule\n' }],
      headers: [{ name: "include/defs.vh", text: "`define VALUE `WIDTH'd0\n" }],
      includeDirs: ["include"],
      defines: { WIDTH: "8" },
      parameters: { W: "8" },
      top: "top",
      generation: "2005",
    });
    expect(r).toMatchObject({ outcome: "completed", findings: [] });
  }, 60_000);

  it("says so when it can't build the design, and lists what stopped it", async () => {
    const r = await find("module top(input logic [3:0] a, output logic y);\n  assign y = a[5];\nendmodule\n");
    expect(r.outcome).toBe("incomplete");
    expect(r.of("out-of-range")).toEqual([expect.objectContaining({ severity: "error", line: 2 })]);
    const missing = await find("module top; nope u(); endmodule\n");
    expect(missing.outcome).toBe("incomplete");
    expect(missing.findings[0]).toMatchObject({ severity: "error", line: 1 });
  }, 60_000);

  it("settings can't add commands: unsafe parameters are refused, macros go in a file", async () => {
    expect((await find("module top; endmodule\n", { parameters: { W: "1;shell" } })).outcome).toBe("rejected");
    const script = buildAnalysisScript(req("module top; endmodule\n", { defines: { X: "1; exec -- ls" } }));
    expect(script).not.toContain("exec");
    expect((await find("module top; endmodule\n", { defines: { X: "1; exec -- ls" } })).outcome).toBe("completed");
  }, 60_000);
});

describe("analysis service", () => {
  class FakeWorker implements AnalysisWorkerLike {
    onmessage: AnalysisWorkerLike["onmessage"] = null;
    onerror: AnalysisWorkerLike["onerror"] = null;
    ended = false;
    constructor(private readonly phase: "loading" | "analysing" | "crash") {}
    postMessage(msg: { id: number }) {
      queueMicrotask(() => (this.phase === "crash" ? this.onerror?.({ message: "out of memory" } as ErrorEvent) : this.onmessage?.({ data: { type: "progress", id: msg.id, phase: this.phase } } as MessageEvent)));
    }
    terminate() {
      this.ended = true;
    }
  }
  const service = (phase: "loading" | "analysing" | "crash", opts = {}) => {
    const w = new FakeWorker(phase);
    return { w, s: new AnalysisService({ createWorker: () => w, baseUrl: "x", ...opts }) };
  };
  const r = req("module top; endmodule\n");

  it("stop, time limits and crashes all end the worker and resolve; a second job is refused while one runs", async () => {
    const a = service("analysing");
    const p = a.s.analyse(r);
    expect((await a.s.analyse(r)).outcome).toBe("rejected");
    a.s.cancel();
    expect((await p).outcome).toBe("cancelled");
    expect(a.w.ended).toBe(true);
    const b = service("analysing", { runTimeoutMs: 20 });
    expect((await b.s.analyse(r)).outcome).toBe("timeout");
    expect(b.w.ended).toBe(true);
    const c = service("crash");
    expect((await c.s.analyse(r)).outcome).toBe("crashed");
    expect(c.w.ended).toBe(true);
    expect(c.s.busy).toBe(false);
  });
});
