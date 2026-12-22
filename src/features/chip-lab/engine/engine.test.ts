/**
 * The compilation engine on the real compiler: the fixture projects, the language support matrix, compile order and
 * the results layer. Only the Web Worker is replaced (Node runs the same WebAssembly files the site serves).
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import { compileWith, type ModuleFactory } from "../compiler/compile-core";
import { CompilerService, type WorkerLike } from "../compiler/compiler-service";
import { COMPILER_VERSION, type CompileResult, type WorkerRequest } from "../compiler/compiler-types";
import { simulateWith, type SimToolchain, type VvpFactory } from "../simulation/simulate-core";
import { buildProjectRequest, orderFiles, type ProjectView } from "../workspace/project-build";
import { DEFAULT_CONFIG, type ProjectConfig } from "../workspace/project-files";
import { checkFile } from "../workspace/sv-support";
import { browserCompiler } from "./browser-compiler";
import { compileProject, sameJob } from "./compile-project";
import type { CompilePhase } from "./engine-types";
import { FIXTURES } from "./fixtures/projects";
import { compileSummary, parseCompileRecord } from "./run-record";
import { LANGUAGE_FEATURES, SUPPORT_LABEL } from "./language-support";

const dir = resolve(__dirname, `../../../../public/chip-lab/iverilog/${COMPILER_VERSION}`);
const load = (name: string): ModuleFactory => async (opts) => (await import(/* @vite-ignore */ pathToFileURL(resolve(dir, `${name}.mjs`)).href)).default(opts);
const vvpBytes = new Uint8Array(readFileSync(resolve(dir, "vvp.wasm")));
const vvp: VvpFactory = async (opts, adjust) =>
  (await import(/* @vite-ignore */ pathToFileURL(resolve(dir, "vvp.mjs")).href)).default({
    ...opts,
    instantiateWasm(imports: WebAssembly.Imports, receive: (i: WebAssembly.Instance, m: WebAssembly.Module) => void) {
      adjust?.(imports);
      WebAssembly.instantiate(vvpBytes, imports).then((r) => receive(r.instance, r.module));
      return {};
    },
  });
const tools: SimToolchain = { ivlpp: load("ivlpp"), ivl: load("ivl"), vvp };

/** The real compiler behind the real service, with the worker's message loop run in this process. */
class InlineWorker implements WorkerLike {
  onmessage: WorkerLike["onmessage"] = null;
  onerror: WorkerLike["onerror"] = null;
  onmessageerror: WorkerLike["onmessageerror"] = null;
  postMessage({ id, request }: WorkerRequest) {
    const post = (data: unknown) => this.onmessage?.({ data } as MessageEvent);
    void compileWith(tools, request, { onProgress: (phase) => post({ type: "progress", id, phase }) }).then((result) => post({ type: "result", id, result }));
  }
  terminate() {
    this.onmessage = null;
  }
}
const adapter = () => {
  const service = new CompilerService({ createWorker: () => new InlineWorker(), baseUrl: "test" });
  return browserCompiler(async () => service);
};
const view = (files: Record<string, string>, config: Partial<ProjectConfig> = {}): ProjectView => ({ files, config: { ...DEFAULT_CONFIG, ...config } });
const compile = (files: Record<string, string>, config: Partial<ProjectConfig> = {}, onPhase?: (p: CompilePhase) => void, using = adapter()) =>
  compileProject(using, { jobId: "job-1", projectId: "project-1", project: view(files, config) }, onPhase);

describe("fixture projects", () => {
  for (const f of FIXTURES)
    it(`Test ${f.id}. ${f.title}: ${f.expect.outcome}`, async () => {
      const { result: r } = await compile(f.files, f.config);
      expect({ outcome: r.outcome, compilation: r.compilation, elaboration: r.elaboration }).toEqual({ outcome: f.expect.outcome, compilation: f.expect.compilation, elaboration: f.expect.elaboration });
      expect(r.readyForSimulation).toBe(f.expect.outcome === "success");
      if (f.expect.outcome === "success") {
        expect(r.diagnostics).toEqual([]);
        expect(r.artifacts).toEqual([{ kind: "program", bytes: expect.any(Number), path: null }]);
      } else {
        expect(r.errorCount).toBeGreaterThan(0);
        expect(r.artifacts).toEqual([]);
        const first = r.diagnostics.find((d) => d.severity === "error" || d.severity === "sorry")!;
        expect(first).toMatchObject({ path: f.expect.error!.path, line: f.expect.error!.line, column: null, code: null });
        expect(first.message).toMatch(f.expect.error!.message);
        if (first.path) expect(first.context).toBe(f.files[first.path].split("\n")[first.line! - 1]);
      }
    }, 60_000);
});

/** One snippet per tested feature. `out` is what the simulation must print; features without it must fail to compile. */
const top = (body: string, before = "") => `${before}module top;\n${body}\nendmodule\n`;
const SNIPPETS: Record<string, { code: string; out?: string; ext?: "v" | "sv" }> = {
  "v-modules": { ext: "v", code: top('  reg a = 1; wire y; inv u (a, y);\n  initial begin #1 $display("R %b", y); $finish; end', "module inv(input a, output reg y);\n  always @(a) y = ~a;\nendmodule\n"), out: "R 0" },
  "v-parameters": { ext: "v", code: top('  wire [7:0] y; p #(.A(3)) u (y);\n  initial begin #1 $display("R %0d", y); $finish; end', "module p #(parameter A = 1) (output [7:0] y);\n  localparam B = A * 2;\n  assign y = B;\nendmodule\n"), out: "R 6" },
  "v-generate": { ext: "v", code: top('  wire [3:0] y; genvar i;\n  generate for (i = 0; i < 4; i = i + 1) begin : g if (i % 2) assign y[i] = 1; else assign y[i] = 0; end endgenerate\n  initial begin #1 $display("R %b", y); $finish; end'), out: "R 1010" },
  "v-functions": { ext: "v", code: top('  function [7:0] dbl(input [7:0] x); dbl = x * 2; endfunction\n  task show(input [7:0] x); $display("R %0d", x); endtask\n  initial begin show(dbl(21)); $finish; end'), out: "R 42" },
  "v-memories": { ext: "v", code: top('  reg [7:0] m [0:3];\n  initial begin m[2] = 8\'h5a; $display("R %h", m[2]); $finish; end'), out: "R 5a" },
  "v-preprocessor": { ext: "v", code: `\`define N 7\n\`ifdef MISSING\n  broken\n\`endif\n${top('  initial begin $display("R %0d", `N); $finish; end')}`, out: "R 7" },
  logic: { code: top('  logic [3:0] a; logic y; assign y = ^a;\n  initial begin a = 4\'b0111; #1 $display("R %b", y); $finish; end'), out: "R 1" },
  "always-comb": { code: top('  logic [1:0] a; logic y; always_comb y = a[0];\n  initial begin a = 1; #1 $display("R %b", y); $finish; end'), out: "R 1" },
  "always-ff": { code: top('  logic clk = 0, d = 1, q; always_ff @(posedge clk) q = d;\n  initial begin #1 clk = 1; #1 $display("R %b", q); $finish; end'), out: "R 1" },
  "always-latch": { code: top('  logic en = 1, d = 1, q; always_latch if (en) q <= d;\n  initial begin #1 en = 0; #1 d = 0; #1 $display("R %b", q); $finish; end'), out: "R 1" },
  enum: { code: top('  typedef enum logic [1:0] {IDLE, RUN} s_t; s_t s;\n  initial begin s = RUN; $display("R %s %0d", s.name(), s); $finish; end'), out: "R RUN 1" },
  "struct-packed": { code: top('  typedef struct packed { logic [3:0] a; logic [3:0] b; } p_t; p_t p;\n  initial begin p.a = 3; p.b = 5; $display("R %h", p); $finish; end'), out: "R 35" },
  "union-packed": { code: top('  typedef union packed { logic [7:0] w; logic [1:0][3:0] n; } u_t; u_t u;\n  initial begin u.w = 8\'hc4; $display("R %h", u.n[1]); $finish; end'), out: "R c" },
  "struct-unpacked": { code: top("  typedef struct { int a; logic b; } p_t; p_t p;\n  initial p.a = 1;") },
  package: { code: `package k; localparam int W = 5; endpackage\npackage j; localparam int V = 6; endpackage\nmodule top import k::*; ();\n  import j::V;\n  initial begin $display("R %0d %0d %0d", W, V, j::V); $finish; end\nendmodule\n`, out: "R 5 6 6" },
  typedef: { code: top('  typedef logic [6:0] w_t; w_t x;\n  initial begin $display("R %0d", $bits(x)); $finish; end'), out: "R 7" },
  "param-type": { code: top('  logic [3:0] y; s #(.T(logic [3:0])) u (.y(y));\n  initial begin #1 $display("R %0d", y); $finish; end', "module s #(parameter type T = logic) (output T y);\n  assign y = '1;\nendmodule\n"), out: "R 15" },
  interface: { code: top('  b_if b (); drv u (b);\n  initial begin #1 $display("R %0d", b.d); $finish; end', "interface b_if; logic [3:0] d; endinterface\nmodule drv(b_if b);\n  assign b.d = 9;\nendmodule\n"), out: "R 9" },
  modport: { code: top('  b_if b (); drv u (b);\n  initial begin #1 $display("R %0d", b.d); $finish; end', "interface b_if; logic [3:0] d; modport m (output d); endinterface\nmodule drv(b_if.m b);\n  assign b.d = 9;\nendmodule\n"), out: "R 9" },
  "generate-sv": { code: top('  logic [3:0] y;\n  for (genvar i = 0; i < 4; i++) begin : g assign y[i] = i[0]; end\n  initial begin #1 $display("R %b", y); $finish; end'), out: "R 1010" },
  "array-packed": { code: top('  logic [1:0][3:0] a;\n  initial begin a = 8\'h5a; $display("R %h %h", a[1], a[0]); $finish; end'), out: "R 5 a" },
  "array-unpacked": { code: top('  logic [3:0] a [2];\n  initial begin a[0] = 1; a[1] = 6; $display("R %0d", a[0] + a[1]); $finish; end'), out: "R 7" },
  "array-port": { code: top('  logic [3:0] a [0:1]; logic [3:0] y; s u (.a(a), .y(y));\n  initial begin a[0] = 1; a[1] = 7; #1 $display("R %0d", y); $finish; end', "module s(input logic [3:0] a [0:1], output logic [3:0] y);\n  assign y = a[1];\nendmodule\n"), out: "R 7" },
  "assign-pattern": { code: top('  logic [3:0] a [0:1];\n  initial begin a = \'{4\'d3, 4\'d4}; $display("R %0d", a[1]); $finish; end'), out: "R 4" },
  "unique-case": { code: top('  logic [1:0] a = 1; logic y;\n  always_comb unique case (a) 0: y = 0; 1: y = 1; default: y = 0; endcase\n  initial begin #1 $display("R %b", y); $finish; end'), out: "R 1" },
  "implicit-ports": { code: top('  logic a = 1, y, z; s u (.a, .y); s v (.*, .y(z));\n  initial begin #1 $display("R %b%b", y, z); $finish; end', "module s(input logic a, output logic y);\n  assign y = !a;\nendmodule\n"), out: "R 00" },
  inside: { code: top("  logic [3:0] a = 5; logic y;\n  initial y = a inside {[4:6]};") },
  streaming: { code: top("  logic [3:0] a = 1, y;\n  initial y = {<<{a}};") },
  cast: { code: top('  int s = 0; logic [3:0] a [0:3];\n  initial begin foreach (a[i]) a[i] = 4\'(i + 16); foreach (a[i]) s += a[i]; $display("R %0d %0d", s, $bits(a[0])); $finish; end'), out: "R 6 4" },
  "immediate-assert": { code: top('  initial begin assert (1 == 1) $display("R ok"); else $error("no"); $finish; end'), out: "R ok" },
  "concurrent-assert": { code: top("  logic clk, a;\n  assert property (@(posedge clk) a);") },
  covergroup: { code: top("  logic clk; logic [1:0] a;\n  covergroup c @(posedge clk); coverpoint a; endgroup") },
  constraint: { code: "class c; rand int x; constraint k { x > 3; } endclass\nmodule top; endmodule\n" },
  clocking: { code: top("  logic clk, d;\n  clocking cb @(posedge clk); input d; endclocking") },
  bind: { code: "module s; endmodule\nmodule q; endmodule\nmodule top;\n  s u ();\n  bind s q z ();\nendmodule\n" },
};

describe("language support matrix", () => {
  for (const f of LANGUAGE_FEATURES.filter((x) => x.level !== "untested" && x.id !== "class-virtual"))
    it(`${f.name}: ${SUPPORT_LABEL[f.level]}`, async () => {
      const s = SNIPPETS[f.id];
      expect(s, `no snippet for ${f.id}`).toBeDefined();
      const file = `t.${s.ext ?? "sv"}`;
      const { result } = await compile({ [file]: s.code }, { top: "top" });
      if (f.level === "unsupported") {
        expect(result.outcome).toBe("unsupported");
        expect(result.readyForSimulation).toBe(false);
        expect(result.diagnostics.some((d) => d.severity === "sorry" && d.line)).toBe(true);
        return;
      }
      expect(result.outcome).toBe("success");
      const { result: sim } = await simulateWith(tools, { files: [{ name: file, text: s.code }], top: "top", generation: s.ext === "v" ? "2005" : "2012" });
      expect(sim.stdout.split("\n").filter((l) => !l.includes("$finish called")).join("\n").trim()).toBe(s.out);
    }, 60_000);

  it("a class with virtual methods compiles, but is never called ready for simulation", async () => {
    const code = "class a; virtual function int f(); return 0; endfunction endclass\nmodule top; a x; endmodule\n";
    const { result: r } = await compile({ "t.sv": code });
    expect(r).toMatchObject({ outcome: "success", elaboration: "succeeded", readyForSimulation: false });
    expect(r.notReadyReason).toMatch(/virtual method/);
    expect(r.diagnostics[0]).toMatchObject({ source: "compatibility", severity: "warning", line: 1 });
  }, 60_000);

  it("features nobody tested are marked so, and have no snippet", () => {
    for (const f of LANGUAGE_FEATURES) if (f.level === "untested") expect(SNIPPETS[f.id]).toBeUndefined();
  });

  it("the table in the documentation is this one", () => {
    const doc = readFileSync(resolve(__dirname, "../../../../docs/CHIP_LAB_LANGUAGE_SUPPORT.md"), "utf8");
    for (const f of LANGUAGE_FEATURES) expect(doc).toContain(`| ${f.name} | ${SUPPORT_LABEL[f.level]} | ${f.note ?? ""} |`);
  });

  it("known limits aren't seen where there are none", () => {
    expect(checkFile("a.sv", "module m; logic [1:0] a [2]; initial a = '{2'd1, 2'd2}; localparam X = c ? 1 : 0; endmodule")).toEqual([]);
  });
});

describe("compile order", () => {
  it("packages in dependency order, not alphabetical", () => {
    const files = { "a_pkg.sv": "package a_pkg; import z_pkg::*; endpackage", "z_pkg.sv": "package z_pkg; endpackage", "top.sv": "module top; import a_pkg::*; endmodule" };
    expect(orderFiles(files, Object.keys(files)).order).toEqual(["z_pkg.sv", "a_pkg.sv", "top.sv"]);
  });

  it("macros and shared types come before their users; include guards and settings don't force an order", () => {
    const files = { "a.sv": "module a(output n_t y); assign y = `V; endmodule", "z.sv": "`define V 1\ntypedef struct packed { logic a; } n_t;" };
    const o = orderFiles(files, Object.keys(files));
    expect(o.order).toEqual(["z.sv", "a.sv"]);
    expect(o.reasons).toEqual([{ file: "a.sv", after: "z.sv", because: "macro V" }]);
    const guarded = { "a.v": "`ifndef W\n`define W 4\n`endif\nmodule a(output [`W-1:0] y); endmodule", "b.v": "`ifndef W\n`define W 4\n`endif\nmodule b; endmodule" };
    expect(orderFiles(guarded, Object.keys(guarded)).order).toEqual(["a.v", "b.v"]);
    const set = { "a.v": "module a(output [`W-1:0] y); endmodule", "b.v": "`define W 4\nmodule b; endmodule" };
    expect(orderFiles(set, Object.keys(set), { defines: { W: "8" } }).order).toEqual(["a.v", "b.v"]);
  });

  it("files that need each other are named, and still compiled in a fixed order", () => {
    const files = { "a.sv": "package a; import b::*; endpackage", "b.sv": "package b; import a::*; endpackage" };
    const o = orderFiles(files, Object.keys(files));
    expect(o.order).toEqual(["a.sv", "b.sv"]);
    expect(o.cycle).toEqual(["a.sv"]);
  });
});

describe("compiling a project", () => {
  const C = FIXTURES.find((f) => f.id === "C")!;
  const D = FIXTURES.find((f) => f.id === "D")!;

  it("reports the steps as they happen, and returns a complete record", async () => {
    const phases: CompilePhase[] = [];
    const { result: r } = await compile(C.files, C.config, (p) => phases.at(-1) !== p && phases.push(p));
    expect(phases).toEqual(["preparing", "resolving", "validating", "loading", "compiling", "elaborating", "finishing"]);
    expect(r).toMatchObject({ jobId: "job-1", projectId: "project-1", top: "soc_top", language: "2005", compiler: { id: "icarus-wasm", label: "Semitree RTL Compiler", version: COMPILER_VERSION }, errorCount: 0, warningCount: 0 });
    expect(r.sourceHash).toMatch(/^[0-9a-f]{64}$/);
    expect(new Date(r.endedAt).getTime()).toBeGreaterThanOrEqual(new Date(r.startedAt).getTime());
    expect(r.configuration).not.toHaveProperty("files");
  }, 60_000);

  it("with no top chosen, the compiler's own progress lines aren't reported as messages", async () => {
    const r = await compileWith(tools, { files: [{ name: "a.v", text: "module one; endmodule\nmodule two; endmodule\n" }], generation: "2005" });
    expect(r).toMatchObject({ outcome: "success", stdout: "", stderr: "", diagnostics: [] });
  }, 60_000);

  it("the source hash and sameJob follow every file, header and setting", async () => {
    const a = await compile(D.files, D.config);
    const b = await compile({ ...D.files, "include/bus_defs.vh": D.files["include/bus_defs.vh"].replace("8", "9") }, D.config);
    expect(a.result.sourceHash).not.toBe(b.result.sourceHash);
    const again = buildProjectRequest(view(D.files, D.config), "compile").request;
    expect(sameJob(a.request, again)).toBe(true);
    expect(sameJob(a.request, buildProjectRequest(view(D.files, { ...D.config, defines: { X: "1" } }), "compile").request)).toBe(false);
  }, 60_000);

  it("shows which file needs which, and what is missing", async () => {
    const { result: c } = await compile(C.files, C.config);
    expect(c.dependencies.files.find((f) => f.path === "rtl/a_top.v")!.uses).toEqual([{ name: "counter", kind: "module", path: "rtl/z_counter.v", line: 2 }]);
    const { result: d } = await compile({ ...D.files, "include/extra.vh": "" }, D.config);
    expect(d.dependencies.files.map((f) => f.path)).toEqual(["rtl/bus_reg.v", "include/bus_defs.vh"]);
    expect(d.dependencies.unusedHeaders).toEqual(["include/extra.vh"]);
    const { result: m } = await compile(D.files, {});
    expect(m.dependencies.missingIncludes).toEqual([{ file: "rtl/bus_reg.v", line: 1, name: "bus_defs.vh" }]);
    expect(m.outcome).toBe("preprocess-error");
  }, 60_000);

  it("documents, scripts and left-out files are never compiled", async () => {
    const { result: r } = await compile({ ...C.files, "docs/spec.md": "module x", "run.tcl": "exit", "old.v": "broken" }, { ...C.config, exclude: ["old.v"] });
    expect(r.sourceFiles).toEqual(["rtl/a_top.v", "rtl/z_counter.v"]);
    expect(r.outcome).toBe("success");
  }, 60_000);

  it("a bad setting or an empty project is refused with a reason, before the compiler starts", async () => {
    const { result: r } = await compile(C.files, { ...C.config, defines: { "2BAD": "1" } });
    expect(r).toMatchObject({ outcome: "rejected", compilation: "not-run", elaboration: "not-run", readyForSimulation: false });
    expect(r.message).toMatch(/not a valid macro name/);
    expect((await compile({ "notes.md": "" })).result).toMatchObject({ outcome: "rejected", message: expect.stringMatching(/no Verilog/) });
  }, 60_000);

  it("the history record keeps both stages and the real engine, and fits the database's limit", async () => {
    const { result: r } = await compile(C.files, C.config);
    expect(parseCompileRecord(JSON.parse(JSON.stringify(compileSummary(r))))).toEqual({ compilation: "Succeeded", elaboration: "Succeeded", language: "Verilog (2005)", files: r.sourceFiles, startedAt: r.startedAt, endedAt: r.endedAt, engineId: "icarus-wasm", readyForSimulation: true, diagnostics: [] });
    const bad = { severity: "error" as const, source: "compiler" as const, code: null, file: "a.v", path: "a.v", line: 1, column: null, message: "\u0928".repeat(5000), raw: "", notes: [], context: null };
    const big = compileSummary({ ...r, diagnostics: Array(500).fill(bad) });
    expect(new TextEncoder().encode(JSON.stringify(big)).length).toBeLessThan(16_384);
    expect((big.diagnostics as unknown[]).length).toBeGreaterThan(5);
    expect(parseCompileRecord({ stage: "done" })).toBeNull();
  }, 60_000);

  it("stop, time limit and crash never look like a compile", async () => {
    const silent = (kind: "hang" | "crash") => {
      const w: WorkerLike = { onmessage: null, onerror: null, onmessageerror: null, terminate() {}, postMessage: (m: WorkerRequest) => queueMicrotask(() => (kind === "crash" ? w.onerror?.({ message: "memory" } as ErrorEvent) : w.onmessage?.({ data: { type: "progress", id: m.id, phase: "preprocessing" } } as MessageEvent))) };
      const s = new CompilerService({ createWorker: () => w, baseUrl: "x", compileTimeoutMs: 30 });
      return browserCompiler(async () => s);
    };
    const states: Partial<CompileResult>[] = [];
    const stopped = silent("hang");
    const p = compile(C.files, C.config, (ph) => ph === "compiling" && stopped.cancel(), stopped);
    for (const { result: r } of [await p, await compile(C.files, C.config, undefined, silent("hang")), await compile(C.files, C.config, undefined, silent("crash"))]) {
      states.push(r.raw);
      expect(r).toMatchObject({ compilation: "not-run", elaboration: "not-run", readyForSimulation: false });
    }
    expect(states.map((s) => s.outcome)).toEqual(["cancelled", "timeout", "crashed"]);
  }, 60_000);
});
