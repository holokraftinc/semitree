/**
 * Unit tests for the parser, the explanations and the worker service. The compiler output below is copied verbatim
 * from Icarus Verilog 12 (native) on the same sources; the real WebAssembly build is exercised in compile-core.test.ts.
 */
import { describe, expect, it, vi } from "vitest";
import { validateRequest } from "./compile-core";
import { CompilerService, type WorkerLike } from "./compiler-service";
import type { CompileResult, WorkerRequest, WorkerResponse } from "./compiler-types";
import { countBySeverity, parseDiagnostics } from "./diagnostic-parser";
import { explain, lineMissingSemicolon, missingEndmodule, stripComments } from "./error-explainer";

const SEMI_SRC = "module and_gate(input wire a, input wire b, output wire y);\n  wire t\n  assign y = a & b;\nendmodule\n";
const SEMI_OUT = "semi.v:3: syntax error\nsemi.v:3: error: Invalid module item.\n";
const UNDECL_SRC = "module and_gate(input wire a, input wire b, output wire y);\n  assign y = a & c;\nendmodule\n";
const UNDECL_OUT = "undecl.v:2: error: Unable to bind wire/reg/memory `c' in `and_gate'\nundecl.v:2: error: Unable to elaborate r-value: (a)&(c)\n2 error(s) during elaboration.\n";
const NOEND_SRC = "module and_gate(input wire a, input wire b, output wire y);\n  assign y = a & b;\n";
const NOEND_OUT = "noend.v:3: syntax error\nI give up.\n";
const PORT_OUT = "port.v:6: error: port ``bb'' is not a port of u.\nport.v:6: warning: Instantiating module and_gate with dangling input port 2 (b) floating.\n1 error(s) during elaboration.\n";
const WIDTH_OUT = "width.v:6: warning: Port 1 (a) of w expects 4 bits, got 8.\nwidth.v:6:        : Pruning 4 high bits of the expression.\n";
const LVAL_OUT = "regassign.v:2: error: y is not a valid l-value in m.\nregassign.v:1:      : y is declared here as wire.\nElaboration failed\n";
const ROOT_OUT = 'error: Unable to find the root module "nothere" in the Verilog source.\n     : Perhaps ``-s nothere\'\' is incorrect?\n1 error(s) during elaboration.\n';
const MISSING_OUT = "notop.v:2: error: Unknown module type: foo\n2 error(s) during elaboration.\n*** These modules were missing:\n        foo referenced 1 times.\n***\n";

describe("parseDiagnostics", () => {
  it("parses file, line and severity and keeps the original text", () => {
    const ds = parseDiagnostics(SEMI_OUT, true);
    expect(ds).toHaveLength(2);
    expect(ds[0]).toMatchObject({ severity: "error", file: "semi.v", line: 3, column: null, message: "syntax error", raw: "semi.v:3: syntax error" });
    expect(ds[1]).toMatchObject({ severity: "error", line: 3, message: "Invalid module item.", raw: "semi.v:3: error: Invalid module item." });
  });

  it("drops summary lines but keeps every message", () => {
    const ds = parseDiagnostics(UNDECL_OUT, true);
    expect(ds.map((d) => d.message)).toEqual(["Unable to bind wire/reg/memory `c' in `and_gate'", "Unable to elaborate r-value: (a)&(c)"]);
    expect(parseDiagnostics(MISSING_OUT, true)).toHaveLength(1);
  });

  it("attaches continuation lines as notes, including across a different line number", () => {
    const w = parseDiagnostics(WIDTH_OUT, false);
    expect(w).toHaveLength(1);
    expect(w[0]).toMatchObject({ severity: "warning", line: 6, notes: ["Pruning 4 high bits of the expression."] });
    expect(w[0].raw).toBe(WIDTH_OUT.trimEnd());
    const l = parseDiagnostics(LVAL_OUT, true);
    expect(l).toHaveLength(1);
    expect(l[0].notes).toEqual(["y is declared here as wire."]);
  });

  it("parses unlocated errors with their continuation", () => {
    const ds = parseDiagnostics(ROOT_OUT, true);
    expect(ds).toHaveLength(1);
    expect(ds[0]).toMatchObject({ severity: "error", file: null, line: null });
    expect(ds[0].notes[0]).toMatch(/Perhaps/);
  });

  it("reads a column when one is given", () => {
    expect(parseDiagnostics("a.v:4:7: error: oops\n", true)[0]).toMatchObject({ line: 4, column: 7, message: "oops" });
  });

  it("treats a located line without a severity word as an error only when the stage failed", () => {
    expect(parseDiagnostics("pp.v:2: Include file nope.vh not found\n", true)[0].severity).toBe("error");
    expect(parseDiagnostics("x.v:2: something\n", false)[0].severity).toBe("info");
  });

  it("keeps unexplained failure text instead of dropping it", () => {
    const ds = parseDiagnostics("No top level modules, and no -s option.\n", true);
    expect(ds[0]).toMatchObject({ severity: "error", message: "No top level modules, and no -s option." });
  });

  it("counts errors and warnings", () => {
    expect(countBySeverity(parseDiagnostics(PORT_OUT, true))).toEqual({ errors: 1, warnings: 1 });
  });
});

describe("explain", () => {
  const ex = (out: string, src?: string, failed = true) => {
    const ds = parseDiagnostics(out, failed);
    return ds.map((d) => explain(d, src, ds));
  };

  it("missing semicolon: points at the line before the reported one", () => {
    const [first, second] = ex(SEMI_OUT, SEMI_SRC);
    expect(first).toMatchObject({ kind: "missing-semicolon", likelyLine: 2 });
    expect(second?.title).toMatch(/Same problem/);
  });

  it("missing endmodule", () => {
    expect(ex(NOEND_OUT, NOEND_SRC)[0]?.kind).toBe("missing-endmodule");
  });

  it("undeclared signal names the signal and module", () => {
    const [a, b] = ex(UNDECL_OUT, UNDECL_SRC);
    expect(a).toMatchObject({ kind: "undeclared-signal" });
    expect(a?.title).toContain('"c"');
    expect(a?.text).toContain("and_gate");
    expect(b?.kind).toBe("undeclared-signal");
  });

  it("incorrect port connections", () => {
    const [notPort, dangling] = ex(PORT_OUT);
    expect(notPort?.kind).toBe("port-connection");
    expect(notPort?.title).toContain('"bb"');
    expect(dangling?.kind).toBe("port-connection");
    expect(ex("p.v:6: error: Wrong number of ports. Expecting 3, got 4.\n")[0]?.text).toContain("3 ports");
    expect(ex(MISSING_OUT)[0]?.kind).toBe("unknown-module");
  });

  it("width mismatch", () => {
    const [w] = ex(WIDTH_OUT, undefined, false);
    expect(w?.kind).toBe("width-mismatch");
    expect(w?.text).toMatch(/4 bits wide.*8 bits/);
  });

  it("invalid syntax falls back to a general explanation", () => {
    const src = "module m(input a, output y);\n  assign y = a +* 1;\nendmodule\n";
    expect(ex("syntax.v:2: syntax error\nsyntax.v:2: error: Syntax error in continuous assignment\n", src)[0]?.kind).toBe("invalid-syntax");
  });

  it("wire assigned in an always block", () => {
    expect(ex(LVAL_OUT)[0]?.fix).toMatch(/reg/);
    // Wording of the shipped snapshot build.
    const snap = ex("d.v:2: error: 'y' is not a valid l-value for a procedural assignment.\nd.v:1:      : 'y' is declared here as a wire.\n")[0];
    expect(snap?.kind).toBe("not-assignable");
    expect(snap?.title).toContain('"y"');
    expect(snap?.fix).toMatch(/output reg y/);
  });

  it("snapshot build wordings for ports and widths", () => {
    expect(ex("d.v:6: error: Wrong number of ports. Expecting at most 3, got 4.\n")[0]?.kind).toBe("port-connection");
    const [w] = ex("d.v:6: warning: Port 1 (a) of module w expects 4 bit(s), given 8.\nd.v:6:        : Pruning 4 high bits of the expression.\n", undefined, false);
    expect(w?.kind).toBe("width-mismatch");
    expect(w?.text).toMatch(/4 bits wide.*8 bits/);
  });

  it("root module not found", () => {
    expect(ex(ROOT_OUT)[0]?.kind).toBe("root-not-found");
  });

  it("leaves unknown messages unexplained", () => {
    expect(ex("a.v:1: error: Something rare happened.\n")[0]).toBeNull();
  });
});

describe("source helpers", () => {
  it("ignores comments and strings", () => {
    expect(missingEndmodule("// module x\nmodule m;\nendmodule\n")).toBe(false);
    expect(missingEndmodule('module m;\n initial $display("endmodule");\n')).toBe(true);
    expect(stripComments("a /* x\ny */ b").split("\n")).toHaveLength(2);
  });

  it("finds a statement missing its semicolon, not a block opener", () => {
    expect(lineMissingSemicolon("module m;\n  reg r\n  initial r = 0;\nendmodule\n", 3)).toBe(2);
    expect(lineMissingSemicolon("module m;\n  always @(*) begin\n  x\nend\n", 3)).toBeUndefined();
    expect(lineMissingSemicolon("module m (\n  input a,\n  output y\n);\n", 4)).toBeUndefined();
  });
});

describe("validateRequest", () => {
  const ok = { files: [{ name: "and_gate.v", text: "module m; endmodule" }], generation: "2012" as const };
  it("accepts a normal request", () => expect(validateRequest(ok)).toBeNull());
  it("refuses unsafe file names", () => {
    for (const name of ["../x.v", "/etc/passwd", "a/../b.v", "a/./b.v", "a//b.v", "a/.hidden", ".hidden", "", "x".repeat(129)]) expect(validateRequest({ ...ok, files: [{ name, text: "" }] })).not.toBeNull();
  });
  it("accepts project paths in folders (HDL workspace), and refuses a file that is also a folder", () => {
    expect(validateRequest({ ...ok, files: [{ name: "rtl/core/alu.v", text: "" }], headers: [{ name: "inc/defs.vh", text: "" }], includeDirs: ["inc"] })).toBeNull();
    expect(validateRequest({ ...ok, files: [{ name: "rtl", text: "" }, { name: "rtl/a.v", text: "" }] })).toMatch(/both a file and a folder/);
  });
  it("refuses unsafe macros, parameters and include folders", () => {
    expect(validateRequest({ ...ok, defines: { "A B": "1" } })).toMatch(/macro name/);
    expect(validateRequest({ ...ok, defines: { A: "1\nD:EVIL=1" } })).toMatch(/one line/);
    expect(validateRequest({ ...ok, parameters: { "a..c": "1" } })).toMatch(/parameter name/);
    expect(validateRequest({ ...ok, top: "tb", parameters: { "dut.core.N": "8'hff" } })).toBeNull();
    expect(validateRequest({ ...ok, top: undefined, parameters: { "dut.N": "1" } })).toMatch(/top module first/);
    expect(validateRequest({ ...ok, top: "tb", parameters: { "dut.N": "1;endmodule" } })).toMatch(/must be a number/);
    expect(validateRequest({ ...ok, parameters: { N: "1 2" } })).toMatch(/one word/);
    expect(validateRequest({ ...ok, includeDirs: ["../etc"] })).toMatch(/folder name/);
  });
  it("refuses oversized source", () => {
    expect(validateRequest({ ...ok, files: [{ name: "a.v", text: "x".repeat(500_001) }] })).toMatch(/too long/);
    const big = "x".repeat(400_000);
    expect(validateRequest({ ...ok, files: ["a.v", "b.v", "c.v", "d.v"].map((name) => ({ name, text: big })) })).toMatch(/together/);
  });
  it("refuses a bad top module name", () => expect(validateRequest({ ...ok, top: "x; rm -rf" })).not.toBeNull());
});

class FakeWorker implements WorkerLike {
  onmessage: ((e: MessageEvent<WorkerResponse>) => void) | null = null;
  onerror: ((e: ErrorEvent) => void) | null = null;
  onmessageerror: ((e: MessageEvent) => void) | null = null;
  sent: WorkerRequest[] = [];
  terminated = false;
  postMessage(msg: WorkerRequest) {
    this.sent.push(msg);
  }
  terminate() {
    this.terminated = true;
  }
  reply(msg: WorkerResponse) {
    this.onmessage?.({ data: msg } as MessageEvent<WorkerResponse>);
  }
}

const success = (): CompileResult => ({ outcome: "success", stage: "compile", exitCode: 0, stdout: "", stderr: "", diagnostics: [], durationMs: 5, compiler: "Icarus Verilog" });
const request = { files: [{ name: "and_gate.v", text: "module and_gate; endmodule\n" }], generation: "2012" as const };

describe("CompilerService", () => {
  it("creates the worker only on the first compile, and passes the result through", async () => {
    const workers: FakeWorker[] = [];
    const svc = new CompilerService({ createWorker: () => (workers.push(new FakeWorker()), workers[workers.length - 1]), baseUrl: "/x" });
    expect(workers).toHaveLength(0);
    const phases: string[] = [];
    const p = svc.compile(request, { onPhase: (ph) => phases.push(ph) });
    expect(workers).toHaveLength(1);
    const id = workers[0].sent[0].id;
    workers[0].reply({ type: "progress", id, phase: "preprocessing" });
    workers[0].reply({ type: "result", id, result: success() });
    expect((await p).outcome).toBe("success");
    expect(phases).toEqual(["loading", "preprocessing", "idle"]);
    // The worker is kept for the next compile.
    void svc.compile(request);
    expect(workers).toHaveLength(1);
  });

  it("cancel terminates the worker and the next compile gets a new one", async () => {
    const workers: FakeWorker[] = [];
    const svc = new CompilerService({ createWorker: () => (workers.push(new FakeWorker()), workers[workers.length - 1]), baseUrl: "/x" });
    const p = svc.compile(request);
    expect(svc.busy).toBe(true);
    svc.cancel();
    const r = await p;
    expect(r.outcome).toBe("cancelled");
    expect(workers[0].terminated).toBe(true);
    expect(svc.busy).toBe(false);
    void svc.compile(request);
    expect(workers).toHaveLength(2);
  });

  it("times out a compile that runs too long", async () => {
    vi.useFakeTimers();
    try {
      const w = new FakeWorker();
      const svc = new CompilerService({ createWorker: () => w, baseUrl: "/x", compileTimeoutMs: 1000, loadTimeoutMs: 5000 });
      const p = svc.compile(request);
      w.reply({ type: "progress", id: w.sent[0].id, phase: "preprocessing" });
      vi.advanceTimersByTime(1001);
      const r = await p;
      expect(r.outcome).toBe("timeout");
      expect(r.stage).toBe("compile");
      expect(w.terminated).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("a worker crash resolves as crashed, never as success", async () => {
    const w = new FakeWorker();
    const svc = new CompilerService({ createWorker: () => w, baseUrl: "/x" });
    const p = svc.compile(request);
    w.onerror?.({ message: "RuntimeError: memory access out of bounds", preventDefault() {} } as ErrorEvent);
    const r = await p;
    expect(r.outcome).toBe("crashed");
    expect(r.stderr).toContain("out of bounds");
    expect(w.terminated).toBe(true);
  });

  it("a worker that can't be created resolves as crashed", async () => {
    const svc = new CompilerService({
      createWorker: () => {
        throw new Error("no workers");
      },
      baseUrl: "/x",
    });
    expect((await svc.compile(request)).outcome).toBe("crashed");
  });

  it("refuses an invalid request without starting a worker, and refuses a second compile while busy", async () => {
    const create = vi.fn(() => new FakeWorker());
    const svc = new CompilerService({ createWorker: create, baseUrl: "/x" });
    expect((await svc.compile({ ...request, files: [] })).outcome).toBe("rejected");
    expect(create).not.toHaveBeenCalled();
    void svc.compile(request);
    expect((await svc.compile(request)).message).toMatch(/already running/);
  });

  it("ignores replies for an older compile", async () => {
    const w = new FakeWorker();
    const svc = new CompilerService({ createWorker: () => w, baseUrl: "/x" });
    const p = svc.compile(request);
    w.reply({ type: "result", id: 999, result: success() });
    expect(svc.busy).toBe(true);
    w.reply({ type: "result", id: w.sent[0].id, result: { ...success(), outcome: "failed" } });
    expect((await p).outcome).toBe("failed");
  });
});

import { buildRequest, compileFileName, moduleNames } from "./compile-files";

describe("compile request from the editor tabs", () => {
  it("makes safe file names", () => {
    expect(compileFileName("rtl/And Gate.v", "design", ".v")).toBe("And_Gate.v");
    expect(compileFileName("../../etc/passwd", "design", ".v")).toBe("passwd.v");
    expect(compileFileName("", "testbench", ".sv")).toBe("testbench.sv");
  });
  it("lists module names, ignoring comments", () => {
    expect(moduleNames("// module fake\nmodule a(); endmodule\nmodule b; endmodule")).toEqual(["a", "b"]);
  });
  it("design only starts from the design top; with the testbench, from the testbench module", () => {
    const files = [
      { kind: "design" as const, path: "half_adder.v", text: "module half_adder; endmodule" },
      { kind: "testbench" as const, path: "half_adder.v", text: "module half_adder_tb; endmodule" },
    ];
    const d = buildRequest(files, "design", "half_adder", false);
    expect(d.request).toMatchObject({ top: "half_adder", generation: "2005" });
    expect(d.request.files.map((f) => f.name)).toEqual(["half_adder.v"]);
    const t = buildRequest(files, "testbench", "half_adder", true);
    expect(t.request.top).toBe("half_adder_tb");
    expect(t.request.generation).toBe("2012");
    expect(Object.values(t.tabs)).toEqual(["design", "testbench"]);
    expect(new Set(t.request.files.map((f) => f.name)).size).toBe(2);
  });
});
