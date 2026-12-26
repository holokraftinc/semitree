/**
 * Runs the test projects of the website's own test suites on this Mac, through the same services as the editor, and
 * compares what the engines answer with what is known to be right. Settings shows the outcome; the self-test needs all
 * of it to pass. Nothing is kept in any project.
 */
import { browserCompiler } from "@/features/chip-lab/engine/browser-compiler";
import { compileProject } from "@/features/chip-lab/engine/compile-project";
import { FIXTURES } from "@/features/chip-lab/engine/fixtures/projects";
import { CompilerService } from "@/features/chip-lab/compiler/compiler-service";
import type { EngineKind } from "@/features/chip-lab/platform/engines";
import { browserSimulator } from "@/features/chip-lab/sim-studio/browser-simulator";
import { buildSimulation } from "@/features/chip-lab/sim-studio/build-simulation";
import { COUNTER, SIM_FIXTURES, type SimFixture } from "@/features/chip-lab/sim-studio/fixtures/projects";
import { runSimulation, type SimulationHooks } from "@/features/chip-lab/sim-studio/run-simulation";
import { defaultSimulation, type SimConfig } from "@/features/chip-lab/sim-studio/sim-config";
import type { SimulatorAdapter } from "@/features/chip-lab/sim-studio/sim-types";
import { SimulationService } from "@/features/chip-lab/simulation/simulation-service";
import { parseVcd } from "@/features/chip-lab/simulation/vcd-parser";
import type { SynthesisRequest } from "@/features/chip-lab/synthesis/synthesis-types";
import { YosysService } from "@/features/chip-lab/synthesis/yosys-service";
import { DEFAULT_CONFIG } from "@/features/chip-lab/workspace/project-files";
import { takeReport, type EngineReport } from "./native-engine";

export interface CheckCase {
  id: string;
  title: string;
  engine: EngineKind;
  /** Throws with what is wrong. May answer with something worth showing. */
  run(): Promise<string | void>;
}
export interface CheckResult {
  id: string;
  title: string;
  engine: EngineKind;
  ok: boolean;
  note: string;
  ms: number;
  report: EngineReport | null;
}

const same = (what: string, got: unknown, want: unknown) => {
  const [g, w] = [JSON.stringify(got), JSON.stringify(want)];
  if (g !== w) throw new Error(`${what}: ${g}, and ${w} was expected`);
};
const matches = (what: string, got: string, want: RegExp) => {
  if (!want.test(got)) throw new Error(`${what}: "${got.slice(0, 200)}" doesn't match ${want}`);
};

/** The waveform of the counter fixture, without the lines that say when and by what it was written. Checked in Node too. */
export const COUNTER_VCD_SHA256 = "c3c324be8d703f29e8c893ab8fc31a6909c6342be0fa4ad128186b8a5f8f51ba";
export async function vcdFingerprint(bytes: Uint8Array): Promise<string> {
  const text = new TextDecoder().decode(bytes).replace(/\$(date|version)[\s\S]*?\$end\s*/g, "");
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

const STAGES = 400;
/** 400 modules in 400 files, about 2 MB of source, and a testbench that knows the answer. */
export const LARGE: Record<string, string> = {
  ...Object.fromEntries(
    Array.from({ length: STAGES }, (_, i) => [
      `rtl/stage${i}.v`,
      `module stage${i}(input wire clk, input wire [31:0] d, output reg [31:0] q);\n${`    // Stage ${i} adds its own number to what the stage before it gave.\n`.repeat(70)}    always @(posedge clk) q <= d + 32'd${i};\nendmodule\n`,
    ]),
  ),
  "rtl/pipeline.v": `module pipeline(input wire clk, input wire [31:0] d, output wire [31:0] q);\n    wire [31:0] w [0:${STAGES}];\n    assign w[0] = d;\n    assign q = w[${STAGES}];\n${Array.from({ length: STAGES }, (_, i) => `    stage${i} s${i} (.clk(clk), .d(w[${i}]), .q(w[${i + 1}]));`).join("\n")}\nendmodule\n`,
  "tb/pipeline_tb.v": `\`timescale 1ns/1ps\nmodule pipeline_tb;\n    reg clk = 0;\n    reg [31:0] d = 7;\n    wire [31:0] q;\n    pipeline dut (.clk(clk), .d(d), .q(q));\n    always #5 clk = ~clk;\n    initial begin\n        repeat (${STAGES + 1}) @(negedge clk);\n        if (q === 32'd${7 + (STAGES * (STAGES - 1)) / 2}) $display("PASS: the sum of all stages");\n        else $display("FAIL: the sum of all stages is %0d", q);\n        $finish;\n    end\nendmodule\n`,
};

interface SynthCase {
  id: string;
  title: string;
  request: SynthesisRequest;
  cells?: Record<string, number>;
  flipFlops?: number;
  error?: RegExp;
}
const design = (top: string, text: string, systemVerilog = false): SynthesisRequest => ({ files: [{ name: `${top}.${systemVerilog ? "sv" : "v"}`, text }], top, systemVerilog });
const fixture = (id: string) => SIM_FIXTURES.find((f) => f.id === id)!;
/** The cell counts are those the website's tests expect of the same engine. */
export const SYNTHESIS: SynthCase[] = [
  { id: "and", title: "AND gate: one AND cell", request: design("and_gate", fixture("A").files["rtl/and_gate.v"]), cells: { $_AND_: 1 } },
  { id: "or", title: "OR gate: one OR cell", request: design("or_gate", fixture("B").files["rtl/or_gate.v"]), cells: { $_OR_: 1 } },
  { id: "half", title: "Half adder: one XOR and one AND", request: design("half_adder", fixture("C").files["rtl/half_adder.v"]), cells: { $_XOR_: 1, $_AND_: 1 } },
  { id: "counter", title: "Counter: four flip-flops with reset", request: design("counter", COUNTER), flipFlops: 4 },
  { id: "sv", title: "SystemVerilog state machine: two flip-flops", request: design("traffic", fixture("G").files["rtl/traffic.sv"], true), flipFlops: 2 },
  { id: "missing", title: "A missing module is an error", request: design("top", "module top(input a, output y);\n  sub u(.a(a), .y(y));\nendmodule\n"), error: /not part of the design/ },
  { id: "syntax", title: "A syntax error is an error", request: design("m", "module m(input a, output y)\n  assign y = a\nendmodule\n"), error: /syntax error/ },
];

export interface Engines {
  compiler: CompilerService;
  simulator: SimulatorAdapter;
  synthesis: YosysService;
}

export function checkCases({ compiler, simulator, synthesis }: Engines): CheckCase[] {
  const compile = (files: Record<string, string>, config = {}) => compileProject(browserCompiler(async () => compiler), { jobId: "check", projectId: "check", project: { files, config: { ...DEFAULT_CONFIG, ...config }, rowTop: null, language: "verilog" } });
  const simulate = (files: Record<string, string>, config: Partial<SimConfig> = {}, hooks?: SimulationHooks) => {
    const project = { files, config: DEFAULT_CONFIG };
    return runSimulation(simulator, { runId: "check", projectId: "check", projectName: "Engine check", userId: "local", revision: 0, build: buildSimulation(project, { ...defaultSimulation(project.config), ...config }, simulator) }, hooks);
  };
  const expectRun = async (f: SimFixture, files = f.files, broken = f.broken) => {
    const { record: r, result } = await simulate(files, f.config);
    same("the run", [r.state, r.functional], broken && files !== f.files ? ["completed", "failed"] : [f.expect.state, f.expect.functional]);
    if (broken && files !== f.files) return same("failed checks", r.checks.failed, broken.failed);
    if (f.expect.passed !== undefined) same("passed checks", r.checks.passed, f.expect.passed);
    if (f.expect.failed !== undefined) same("failed checks", r.checks.failed, f.expect.failed);
    if (f.expect.reason) matches("the reason", r.stateReason, f.expect.reason);
    if (f.expect.output) matches("the output", result.stdout, f.expect.output);
  };
  const endless = fixture("K");

  return [
    ...FIXTURES.map((f): CheckCase => ({
      id: `compile-${f.id}`,
      title: f.title,
      engine: "compiler",
      async run() {
        const { result: r } = await compile(f.files, f.config);
        same("the compile", [r.outcome, r.compilation, r.elaboration], [f.expect.outcome, f.expect.compilation, f.expect.elaboration]);
        const first = r.diagnostics.find((d) => d.severity === "error" || d.severity === "sorry");
        if (!f.expect.error) return same("messages", r.diagnostics.length, 0);
        same("where the error is", [first?.path ?? null, first?.line ?? null], [f.expect.error.path, f.expect.error.line]);
        matches("the error", first!.message, f.expect.error.message);
      },
    })),
    {
      id: "compile-large",
      title: `Large design: ${STAGES} modules in ${STAGES + 1} files`,
      engine: "compiler",
      async run() {
        const files = Object.fromEntries(Object.entries(LARGE).filter(([p]) => p.startsWith("rtl/")));
        const { result: r } = await compile(files, { top: "pipeline" });
        same("the compile", [r.outcome, r.message], ["success", null]);
        return `${(Object.values(files).join("").length / 1e6).toFixed(1)} MB of source`;
      },
    },
    ...SIM_FIXTURES.filter((f) => f !== endless).flatMap((f): CheckCase[] => [
      { id: `simulate-${f.id}`, title: f.title, engine: "simulator", run: () => expectRun(f) },
      ...(f.broken ? [{ id: `simulate-${f.id}-broken`, title: `The same testbench finds a broken design (${f.title.split(/[:,]/)[0]})`, engine: "simulator" as const, run: () => expectRun(f, { ...f.files, ...f.broken!.files }) }] : []),
    ]),
    {
      id: "simulate-large",
      title: `Large design: ${STAGES} modules simulated for ${STAGES + 1} clock cycles`,
      engine: "simulator",
      async run() {
        const { record: r } = await simulate(LARGE);
        same("the run", [r.state, r.functional], ["completed", "passed"]);
      },
    },
    {
      id: "waveform",
      title: "Waveform of the counter: the same as the website's, value for value",
      engine: "simulator",
      async run() {
        await expectRun(fixture("E"));
        const vcd = await simulator.waveform();
        if (!vcd) throw new Error("there is no waveform");
        const wave = parseVcd(vcd.bytes);
        const count = wave.signals.find((s) => s.path === "counter_tb.dut.count");
        same("the counter's width", count?.width, 4);
        if (COUNTER_VCD_SHA256 !== (await vcdFingerprint(vcd.bytes))) throw new Error("the waveform is not the expected one");
        return `${wave.signals.length} signals, ${wave.changeCount} changes`;
      },
    },
    {
      id: "time-limit",
      title: "A loop that never ends is stopped at its real-time limit",
      engine: "simulator",
      async run() {
        const { record: r } = await simulate(endless.files, { runTimeoutSec: 2 });
        same("the run", [r.state, r.functional], ["timed-out", "inconclusive"]);
      },
    },
    {
      id: "cancel",
      title: "Cancel stops a loop that never ends, and the simulator works again after it",
      engine: "simulator",
      async run() {
        let asked = 0;
        const { record: r } = await simulate(endless.files, endless.config, {
          onOutput() {
            asked ||= Date.now();
            simulator.cancel();
          },
        });
        const took = Date.now() - asked;
        same("the run", [r.state, r.functional], ["cancelled", "inconclusive"]);
        if (took > 2000) throw new Error(`it took ${took} ms to stop`);
        await expectRun(fixture("A"));
        return `stopped after ${took} ms`;
      },
    },
    ...SYNTHESIS.map((c): CheckCase => ({
      id: `synthesis-${c.id}`,
      title: c.title,
      engine: "synthesis",
      async run() {
        const r = await synthesis.synthesize(c.request);
        same("the synthesis", r.outcome, c.error ? "failed" : "success");
        if (c.error) {
          same("a netlist", r.netlistJson, null);
          return matches("the error", r.diagnostics.map((d) => d.raw).join("\n"), c.error);
        }
        const s = r.statistics!;
        same("the engine's own count", s.yosysCellCount, s.totalCells);
        if (c.cells) same("cells", s.byType.map((t) => `${t.type} ${t.count}`).sort(), Object.entries(c.cells).map((e) => e.join(" ")).sort());
        if (c.flipFlops) same("flip-flops", s.flipFlops, c.flipFlops);
        return `${s.totalCells} cells`;
      },
    })),
  ];
}

/** Runs every case, one after the other. */
export async function runChecks(onResult: (r: CheckResult, of: number) => void, stop: AbortSignal): Promise<CheckResult[]> {
  const compiler = new CompilerService();
  const simulation = new SimulationService();
  const synthesis = new YosysService();
  const simulator = browserSimulator(async () => simulation);
  stop.addEventListener("abort", () => [compiler, simulation, synthesis].forEach((s) => s.cancel()));
  const cases = checkCases({ compiler, simulator, synthesis });
  const results: CheckResult[] = [];
  try {
    for (const c of cases) {
      if (stop.aborted) break;
      const started = performance.now();
      let [ok, note] = [true, ""];
      try {
        note = (await c.run()) ?? "";
      } catch (e) {
        [ok, note] = [false, e instanceof Error ? e.message : String(e)];
      }
      if (stop.aborted) break;
      const r = { id: c.id, title: c.title, engine: c.engine, ok, note, ms: Math.round(performance.now() - started), report: await takeReport(c.engine) };
      results.push(r);
      onResult(r, cases.length);
    }
  } finally {
    [compiler, simulation, synthesis].forEach((s) => s.dispose());
  }
  return results;
}
