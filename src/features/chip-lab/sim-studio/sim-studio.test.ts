/**
 * Simulation Studio on the real engine: fixtures A to L, the testbench feature table, configurations, stored inputs
 * and how results are decided. Only the Web Worker is replaced (Node runs the same WebAssembly files the site serves);
 * stopping a run that hangs needs a real worker, and is tested in scripts/e2e/chip-lab-simulation-studio.e2e.cjs.
 */
import { describe, expect, it } from "vitest";
import { buildProjectRequest, filesSha256, type ProjectView } from "../workspace/project-build";
import { DEFAULT_CONFIG, configAfterDelete, movedConfig, parseConfig, serializeConfig, type ProjectConfig } from "../workspace/project-files";
import type { RunListRow } from "../workspace/run-history";
import { emptyResult } from "../simulation/simulation-service";
import { buildSimulation } from "./build-simulation";
import { nodeSimulator } from "./fixtures/node-engine";
import { COUNTER, COUNTER_TB, NO_CHECKS_TB, SIM_FIXTURES } from "./fixtures/projects";
import { runSimulation, type SimulationHooks } from "./run-simulation";
import { activeSimulation, addSimulation, copyName, defaultSimulation, looksLikeSecret, parseSimulations, removeSimulation, simulationNameProblem, withSimulation, type SimConfig } from "./sim-config";
import { functionalOutcome, headline, jobOutcome } from "./sim-outcome";
import { columnsForRow, configForRow, readSimulation, recordForRow } from "./sim-record";
import { NO_CHECKS_TEXT, type OutputLine, type SimPhase } from "./sim-types";
import { packSnapshot, snapshotOf, snapshotView, unpackSnapshot } from "./snapshot";
import { featureTestbench, TESTBENCH_FEATURES } from "./testbench-support";

const engine = nodeSimulator();
const view = (files: Record<string, string>, config: Partial<ProjectConfig> = {}): ProjectView => ({ files, config: { ...DEFAULT_CONFIG, ...config } });
const build = (files: Record<string, string>, config: Partial<SimConfig> = {}, project: Partial<ProjectConfig> = {}) => {
  const p = view(files, project);
  return buildSimulation(p, { ...defaultSimulation(p.config), ...config }, engine);
};
const input = (b: ReturnType<typeof build>, runId = "run-1") => ({ runId, projectId: "project-1", projectName: "Test", userId: "user-1", revision: 3, build: b });
const simulate = (files: Record<string, string>, config: Partial<SimConfig> = {}, hooks?: SimulationHooks) => runSimulation(nodeSimulator(), input(build(files, config)), hooks);
const errors = (b: ReturnType<typeof build>) => b.issues.filter((i) => i.level === "error").map((i) => `${i.field}: ${i.text}`);

describe("fixtures A to L", () => {
  for (const f of SIM_FIXTURES.filter((x) => x.id !== "K")) {
    it(`${f.id}. ${f.title}`, async () => {
      const phases: SimPhase[] = [];
      const lines: OutputLine[] = [];
      const { record: r, result } = await simulate(f.files, f.config, { onPhase: (p) => phases.push(p), onOutput: (l) => lines.push(...l) });
      expect({ state: r.state, functional: r.functional }, `${r.stateReason} ${result.stdout}`).toEqual({ state: f.expect.state, functional: f.expect.functional });
      if (f.expect.passed !== undefined) expect(r.checks.passed).toBe(f.expect.passed);
      if (f.expect.failed !== undefined) expect(r.checks.failed).toBe(f.expect.failed);
      if (f.expect.reason) expect(r.stateReason).toMatch(f.expect.reason);
      if (f.expect.output) {
        expect(result.stdout).toMatch(f.expect.output);
        expect(lines.map((l) => l.text).join("\n")).toMatch(f.expect.output);
      }
      // Nothing is executed when preparation fails.
      if (f.expect.state === "preparation-failed") expect(phases).toEqual(["preparing"]);
      else expect(phases.filter((p, i) => p !== phases[i - 1])).toEqual(expect.arrayContaining(["preparing", "loading", "compiling", "elaborating", "executing"]));
    });
    if (f.broken)
      it(`${f.id}. its testbench catches a broken design`, async () => {
        const { record: r } = await simulate({ ...f.files, ...f.broken!.files }, f.config);
        expect(r.state).toBe("completed");
        expect(r.functional).toBe("failed");
        expect(r.checks.failed).toBe(f.broken!.failed);
      });
  }

  it("K. a cancelled run is marked cancelled, at the stage it had reached, and the simulator can be used again", async () => {
    const f = SIM_FIXTURES.find((x) => x.id === "E")!;
    const sim = nodeSimulator();
    const b = build(f.files);
    const { record: r } = await runSimulation(sim, input(b), { onPhase: (p) => p === "elaborating" && sim.cancel() });
    expect(r.state).toBe("cancelled");
    expect(r.stages).toEqual({ preparation: "succeeded", compilation: "succeeded", elaboration: "stopped", execution: "not-run" });
    expect(r.functional).toBe("not-run");
    expect((await runSimulation(sim, input(b))).record.state).toBe("completed");
  });
});

describe("results", () => {
  const f = { "rtl/counter.v": COUNTER, "tb/counter_tb.v": COUNTER_TB };

  it("records everything the run used", async () => {
    const b = build(f, { designTop: "counter", seed: 42, name: "Counter" });
    const { record: r, log } = await runSimulation(nodeSimulator(), { ...input(b), rerunOf: "run-0" });
    expect(r).toMatchObject({ runId: "run-1", projectId: "project-1", userId: "user-1", configName: "Counter", rerunOf: "run-0", exitCode: 0, errorCount: 0, engine: { id: "icarus-wasm" } });
    expect(r.design).toEqual({ files: ["rtl/counter.v"], top: "counter", revision: 3, sha256: await filesSha256([{ name: "rtl/counter.v", text: COUNTER }]) });
    expect(r.testbench).toEqual({ files: ["tb/counter_tb.v"], top: "counter_tb", sha256: await filesSha256([{ name: "tb/counter_tb.v", text: COUNTER_TB }]) });
    expect(Date.parse(r.endedAt)).toBeGreaterThanOrEqual(Date.parse(r.startedAt));
    expect(r.stages).toEqual({ preparation: "succeeded", compilation: "succeeded", elaboration: "succeeded", execution: "succeeded" });
    for (const t of ["run-1", "Seed:            42", r.design.sha256, "PASS: rolls over to 0", "Rerun of:        run-0"]) expect(log).toContain(t);
  });

  it("a run without checks says exactly that, and is never a pass", async () => {
    const { record: r } = await simulate({ ...f, "tb/counter_tb.v": NO_CHECKS_TB });
    expect(r.functional).toBe("no-checks");
    expect(headline(r.state, r.functional)).toBe("Simulation completed – no automated functional pass/fail checks detected.");
    expect(NO_CHECKS_TEXT).toBe(headline(r.state, r.functional));
  });

  it("the words pass and fail inside other output decide nothing", async () => {
    const { record: r } = await simulate({ "rtl/a.v": "module a; endmodule\n", "tb/a_tb.v": 'module a_tb; a u(); initial begin $display("All tests passed"); $display("0 failures"); $display("no FAIL here"); $finish; end endmodule\n' });
    expect(r.functional).toBe("no-checks");
  });

  it("tells a compile failure from an elaboration failure, and neither is a simulation", async () => {
    const syntax = await simulate({ ...f, "rtl/counter.v": COUNTER.replace("endmodule", "end module") });
    expect(syntax.record).toMatchObject({ state: "compile-failed", functional: "not-run", stages: { preparation: "succeeded", compilation: "failed", elaboration: "not-run", execution: "not-run" } });
    expect(syntax.diagnostics.some((d) => d.path === "rtl/counter.v" && d.line)).toBe(true);
    const missing = await simulate({ ...f, "tb/counter_tb.v": COUNTER_TB.replace("counter #(.WIDTH(4)) dut", "countr #(.WIDTH(4)) dut") });
    expect(missing.record).toMatchObject({ state: "elaboration-failed", functional: "not-run", stages: { compilation: "succeeded", elaboration: "failed", execution: "not-run" } });
  });

  it("a testbench that runs out of events has completed; $stop ends the run", async () => {
    const quiet = await simulate({ "rtl/a.v": "module a; endmodule\n", "tb/a_tb.v": 'module a_tb; a u(); initial #5 $display("PASS: ran"); endmodule\n' });
    expect(quiet.record).toMatchObject({ state: "completed", functional: "passed" });
    expect(quiet.record.stateReason).toMatch(/nothing left to simulate/);
    const stop = await simulate({ "rtl/a.v": "module a; endmodule\n", "tb/a_tb.v": 'module a_tb; a u(); initial begin $stop; $display("PASS: no"); end endmodule\n' });
    expect(stop.record).toMatchObject({ state: "completed", functional: "no-checks" });
    expect(stop.record.stateReason).toMatch(/\$stop ends the run/);
  });

  it("a wall-clock timeout, a crash and a failed download are told apart", () => {
    const wall = jobOutcome(emptyResult("timeout", "Stopped after 5 seconds.", 5000, { limit: "wall-clock" }), "executing");
    expect(wall).toMatchObject({ state: "timed-out", stages: { compilation: "succeeded", elaboration: "succeeded", execution: "stopped" } });
    expect(functionalOutcome(emptyResult("timeout", "", 1, { limit: "wall-clock" }), wall).functional).toBe("inconclusive");
    expect(jobOutcome(emptyResult("timeout", "No download.", 1), "loading")).toMatchObject({ state: "preparation-failed", stages: { compilation: "not-run" } });
    expect(jobOutcome(emptyResult("crashed", "x", 1), "executing").state).toBe("simulation-failed");
    expect(jobOutcome(emptyResult("crashed", "x", 1), "loading").state).toBe("preparation-failed");
  });

  it("refuses constructs the simulator would run wrongly, without running them", async () => {
    const { record: r, refused } = await simulate({ "rtl/a.sv": "module a; endmodule\n", "tb/a_tb.sv": "module a_tb; bit clk; a u(); assert property (@(posedge clk) 1); endmodule\n" });
    expect(refused).toBe("unsupported");
    expect(r).toMatchObject({ state: "preparation-failed", stages: { preparation: "failed", compilation: "not-run" } });
  });
});

describe("configuration", () => {
  const f = { "rtl/counter.v": COUNTER, "tb/counter_tb.v": COUNTER_TB, "tb/other_tb.v": "module other_tb; endmodule\n" };

  it("the Default Simulation sends exactly what Run testbench always sent", () => {
    for (const c of [{}, { testbench: "tb/other_tb.v" }, { includeDirs: ["rtl"], defines: { A: "1" }, simParameters: { "dut.WIDTH": "6" }, plusargs: ["+V"], simTimeLimit: { value: 3, unit: "us" as const }, warnings: "detailed" as const }]) {
      const p = view(f, c);
      expect(buildSimulation(p, defaultSimulation(p.config), engine).request).toEqual(buildProjectRequest(p, "simulate").request);
    }
  });

  it("parameters, macros, include folders, plusargs and the seed reach the simulation", async () => {
    const files = {
      "rtl/w.v": '`include "w.vh"\nmodule w #(parameter N = 1) (output [7:0] y); assign y = N + `STEP + `FROM_HEADER; endmodule\n',
      "inc/w.vh": "`define FROM_HEADER 100\n",
      "tb/w_tb.v": 'module w_tb; wire [7:0] y; integer s; w dut(y); initial begin s = 0; if (!$value$plusargs("SEED=%d", s)) s = -1; #1 $display("y=%0d seed=%0d v=%0d", y, s, $test$plusargs("VERBOSE")); $finish; end endmodule\n',
    };
    const { result, record, log } = await simulate(files, { includeDirs: ["inc"], defines: { STEP: "20" }, parameters: { "dut.N": "3" }, plusargs: ["+VERBOSE"], seed: 42 });
    expect(result.stdout).toContain("y=123 seed=42 v=1");
    expect(record.warningCount, log).toBe(0);
  });

  it("an override that reaches nothing is an error, never a run with the old value", async () => {
    const wrong = await simulate(f, { parameters: { "nodut.WIDTH": "6" } });
    expect(wrong.record).toMatchObject({ state: "elaboration-failed", stages: { compilation: "succeeded", elaboration: "failed", execution: "not-run" } });
    expect(wrong.diagnostics.map((d) => d.message).join()).toMatch(/counter_tb\.nodut\.WIDTH was not applied/);
    expect((await simulate(f, { parameters: { "dut.NOPE": "6" } })).record.state).toBe("elaboration-failed");
    // An override wins over the value the testbench gives: the counter then rolls over at 8, so checks fail.
    expect((await simulate(f, { parameters: { "dut.WIDTH": "3" } })).record).toMatchObject({ state: "completed", functional: "failed" });
  });

  it("validates field by field", () => {
    expect(errors(build(f))).toEqual([]);
    expect(errors(build(f, { simTop: "counter" }))[0]).toMatch(/^simTop: counter is a design module/);
    expect(errors(build(f, { simTop: "nope" }))[0]).toMatch(/^simTop: .*nope/);
    expect(errors(build(f, { designTop: "nope" }))[0]).toMatch(/^designTop: /);
    expect(errors(build(f, { testbenches: ["tb/gone_tb.v"] }))[0]).toMatch(/^testbenches: tb\/gone_tb.v is chosen/);
    expect(errors(build(f, { sources: ["rtl/gone.v"] }))[0]).toMatch(/^sources: rtl\/gone.v is chosen/);
    expect(errors(build(f, { sources: [] }))[0]).toMatch(/^sources: There are no design files/);
    expect(errors(build(f, { engine: "other" }))[0]).toMatch(/^engine: /);
    expect(errors(build(f, { seed: 1, plusargs: ["+SEED=2"] }))[0]).toMatch(/^seed: The seed is set twice/);
    expect(errors(build(f, { plusargs: ["; rm -rf"] }))[0]).toMatch(/^general: /);
    expect(errors(build(f, { defines: { TOKEN: "ghp_abcdefghijklmnopqrstuvwxyz0123" } }))[0]).toMatch(/^general: Macro TOKEN looks like a real access key/);
    const warned = build(f, { testbenches: ["tb/other_tb.v"], seed: 4, includeDirs: ["nope"] }).issues.map((i) => i.field);
    expect(warned).toEqual(expect.arrayContaining(["designTop", "seed", "includeDirs"]));
  });

  it("uses only the chosen design files, and several testbench files together", async () => {
    const files = { ...f, "rtl/broken.v": "module broken(; endmodule\n", "tb/lib_tb.v": 'module lib_tb; initial $display("helper"); endmodule\n', "tb/two_tb.v": 'module two_tb; lib_tb h(); initial #1 $display("PASS: two"); endmodule\n' };
    expect((await simulate(files, { testbenches: ["tb/two_tb.v", "tb/lib_tb.v"], sources: ["rtl/counter.v"] })).result.stdout).toMatch(/helper[\s\S]*PASS: two/);
  });

  it("switching the waveform off writes none, and changes nothing else", async () => {
    const [on, off] = [await simulate(f), await simulate(f, { waveform: false })];
    expect(on.result.vcdBytes).toBeGreaterThan(0);
    expect(off.result.vcdBytes).toBe(0);
    expect(off.record).toMatchObject({ state: "completed", functional: "passed", checks: on.record.checks });
  });

  it("named configurations: add, copy, edit, delete, and they follow renamed files", () => {
    let c = DEFAULT_CONFIG;
    c = addSimulation(c, { ...defaultSimulation(c), testbenches: ["tb/counter_tb.v"] }, "Counter Reset Test", "s1");
    expect(activeSimulation(c).name).toBe("Counter Reset Test");
    expect(simulationNameProblem(c, "counter reset test", null)).toMatch(/already has that name/);
    expect(simulationNameProblem(c, "Default Simulation", null)).toMatch(/already has that name/);
    c = addSimulation(c, activeSimulation(c), copyName(c, "Counter Reset Test"), "s2");
    expect(c.simulations.map((s) => s.name)).toEqual(["Counter Reset Test", "Counter Reset Test (copy)"]);
    c = withSimulation(c, { ...activeSimulation(c), seed: 5 }, []);
    expect(c.simulations.map((s) => s.seed)).toEqual([null, 5]);
    c = parseConfig(serializeConfig(c));
    expect(c.simulations[1].seed).toBe(5);
    expect(movedConfig(c, "tb/counter_tb.v", "tb/count_tb.v", "file", []).simulations[0].testbenches).toEqual(["tb/count_tb.v"]);
    // A deleted file stays named, so the next run says what is missing instead of quietly running something else.
    expect(configAfterDelete(c, "tb/counter_tb.v", "file").simulations[0].testbenches).toEqual(["tb/counter_tb.v"]);
    c = removeSimulation(c, "s2");
    expect(activeSimulation(c).name).toBe("Default Simulation");
    expect(parseSimulations([{ name: "" }, 4, { id: "a", name: "A" }, { id: "a", name: "B" }]).map((s) => s.name)).toEqual(["A"]);
  });

  it("editing the Default Simulation edits the project's own settings", () => {
    const c = withSimulation(DEFAULT_CONFIG, { ...defaultSimulation(DEFAULT_CONFIG), sources: ["rtl/a.v"], designTop: "a", testbenches: ["tb/a_tb.v", "tb/b_tb.v"], seed: 3 }, ["rtl/a.v", "rtl/b.v"]);
    expect(c).toMatchObject({ top: "a", testbench: "tb/a_tb.v", exclude: ["rtl/b.v"], defaultSimulation: { testbenches: ["tb/b_tb.v"], seed: 3 } });
  });

  it("spots real access keys, not ordinary values", () => {
    const s = defaultSimulation(DEFAULT_CONFIG);
    expect(looksLikeSecret({ ...s, plusargs: ["+KEY=AKIAABCDEFGHIJKLMNOP"] })).toBe("A plusarg");
    expect(looksLikeSecret({ ...s, defines: { WIDTH: "32", MSG: "\"hello world\"" }, plusargs: ["+SEED=12345678901234567890"] })).toBeNull();
  });
});

describe("stored inputs and history", () => {
  const files = { "rtl/top.v": '`include "d.vh"\nmodule top(output [7:0] y); assign y = `V; endmodule\n', "inc/d.vh": "`define V 7\n", "inc/tbonly.vh": "`define WANT 7\n", "tb/top_tb.v": '`include "tbonly.vh"\nmodule top_tb; wire [7:0] y; top dut(y); initial begin #1 if (y == `WANT) $display("PASS: y"); else $display("FAIL: y=%0d", y); $finish; end endmodule\n' };
  const conf = { includeDirs: ["inc"], seed: 9 };

  it("a rerun from the stored inputs gives the simulator the identical job, whatever the project is now", async () => {
    const b = build(files, conf, { warnings: "detailed" });
    expect(b.testbenchFiles.map((f) => f.name)).toEqual(["inc/tbonly.vh", "tb/top_tb.v"]);
    const { record } = await runSimulation(nodeSimulator(), input(b));
    const gz = await packSnapshot(snapshotOf("run-1", "project-1", b));
    const s = await unpackSnapshot(gz, { runId: "run-1", designSha256: record.design.sha256, testbenchSha256: record.testbench.sha256 });
    const again = buildSimulation(snapshotView(s), s.config, engine);
    expect(again.request).toEqual(b.request);
    const r2 = (await runSimulation(nodeSimulator(), input(again, "run-2"))).record;
    expect(r2).toMatchObject({ state: "completed", functional: "passed", sourceHash: record.sourceHash, design: { sha256: record.design.sha256 }, testbench: { sha256: record.testbench.sha256 } });
  });

  it("stored inputs that don't match the run are refused", async () => {
    const b = build(files, conf);
    const gz = await packSnapshot(snapshotOf("run-1", "project-1", b));
    await expect(unpackSnapshot(gz, { runId: "run-2" })).rejects.toThrow(/fingerprint/);
    await expect(unpackSnapshot(gz, { runId: "run-1", designSha256: "0".repeat(64) })).rejects.toThrow(/fingerprint/);
    await expect(unpackSnapshot(new Uint8Array([1, 2, 3]), { runId: "run-1" })).rejects.toThrow(/can't be read/);
  });

  it("changing the design or the testbench changes only its own hash", async () => {
    const a = (await simulate(files, conf)).record;
    const d = (await simulate({ ...files, "rtl/top.v": files["rtl/top.v"].replace("`V;", "`V + 1;") }, conf)).record;
    const t = (await simulate({ ...files, "inc/tbonly.vh": "`define WANT 8\n" }, conf)).record;
    expect([d.design.sha256 === a.design.sha256, d.testbench.sha256 === a.testbench.sha256, d.functional]).toEqual([false, true, "failed"]);
    expect([t.design.sha256 === a.design.sha256, t.testbench.sha256 === a.testbench.sha256, t.functional]).toEqual([true, false, "failed"]);
  });

  const row = (over: Partial<RunListRow>) => ({ kind: "simulate", status: "completed", verdict: null, exit_code: 0, summary: {}, config: {}, top_module: "top_tb", ...over }) as RunListRow;

  it("a stored run reads back as it was recorded", async () => {
    const { record: r } = await simulate(files, conf);
    const back = readSimulation(row({ summary: { simulation: recordForRow(r) } as never, config: { simulation: configForRow(r.config) } as never }))!;
    expect(back).toMatchObject({ state: r.state, functional: r.functional, stages: r.stages, checks: r.checks, config: r.config, designSha256: r.design.sha256, listsCut: false });
    expect(columnsForRow(r)).toMatchObject({ sim_state: "completed", functional_status: "passed", design_top: "top" });
    const many = { ...r.config, sources: Array.from({ length: 64 }, (_, i) => `${"rtl/long_folder_name/".repeat(5)}m${i}.v`) };
    expect(JSON.stringify(configForRow(many)).length).toBeLessThan(6100);
  });

  it("runs from before Simulation Studio are read honestly", () => {
    expect(readSimulation(row({ verdict: "PASS", summary: { verdict: { passed: 2, failed: 0 } } as never }))).toMatchObject({ state: "completed", functional: "passed", stages: null });
    expect(readSimulation(row({ verdict: "INCOMPLETE", summary: { verdict: { passed: 0, failed: 0 } } as never }))).toMatchObject({ functional: "no-checks" });
    expect(readSimulation(row({ verdict: "FAIL", exit_code: 1, summary: { endReason: "fatal" } as never }))).toMatchObject({ state: "simulation-failed", functional: "failed" });
    expect(readSimulation(row({ status: "limit", verdict: "INCOMPLETE", summary: { limit: "sim-time" } as never }))).toMatchObject({ state: "timed-out", functional: "inconclusive" });
    expect(readSimulation(row({ kind: "compile" }))).toBeNull();
  });
});

describe("testbench feature table", () => {
  for (const f of TESTBENCH_FEATURES)
    it(`${f.name}: ${f.level}`, async () => {
      const ext = f.sv ? "sv" : "v";
      const { record: r, result, blocked } = await simulate({ [`rtl/dut.${ext}`]: "module dut; endmodule\n", [`tb/feature_tb.${ext}`]: featureTestbench(f) }, { simTop: "feature_tb" });
      const said = `${r.state}: ${r.stateReason}\n${result.stdout}\n${result.compile?.stderr ?? ""}`;
      if (f.level === "unsupported") expect(blocked.length > 0 || r.state === "compile-failed" || r.state === "elaboration-failed", said).toBe(true);
      else {
        expect(["completed", ...(f.id === "fatal" ? ["simulation-failed"] : [])], said).toContain(r.state);
        expect(result.stdout, said).toMatch(f.prints!);
      }
    });
});
