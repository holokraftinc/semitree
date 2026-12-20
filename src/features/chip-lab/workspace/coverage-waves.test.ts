/**
 * Phase 3: toggle and assertion coverage on real runs of the browser engine, and the Waveforms tab's model
 * (hierarchy, groups, time ranges, transitions).
 */
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { gunzipSync, gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { type ModuleFactory } from "../compiler/compile-core";
import { COMPILER_VERSION } from "../compiler/compiler-types";
import { simulateWith, type SimToolchain, type VvpFactory } from "../simulation/simulate-core";
import { parseVcd } from "../simulation/vcd-parser";
import { DEFAULT_CONFIG } from "./project-files";
import { buildProjectRequest } from "./project-build";
import { assertionResults, instrumentAssertions } from "./assertions";
import { assertionCoverage, compareCoverage, coverageCsv, coverageFromRows, toggleCoverage, type ToggleItem } from "./coverage";
import { addSignals, buildScopeTree, flattenTree, groupSignals, nextTransition, parseTime, removeSignal, rowsOf, searchSignals, shownSignals, signalsUnder, toggleGroup, transitionsIn, ungroup } from "./wave-explorer-model";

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

const DUT = "module counter (input logic clk, rst, output logic [3:0] q);\n  always_ff @(posedge clk) q <= rst ? 4'd0 : q + 4'd1;\nendmodule\n";
const tb = (cycles: number, extra = "") =>
  `\`timescale 1ns/1ps\nmodule counter_tb;\n  logic clk = 0, rst = 1; logic [3:0] q;\n  counter dut (.clk, .rst, .q);\n  always #5 clk = ~clk;\n  initial begin\n    $dumpfile("wave.vcd"); $dumpvars(0, counter_tb);\n    @(negedge clk) rst = 0;\n    repeat (${cycles}) @(negedge clk);\n${extra}    $finish;\n  end\nendmodule\n`;

async function run(cycles: number, extra = "") {
  const b = buildProjectRequest({ files: { "rtl/counter.sv": DUT, "tb/counter_tb.sv": tb(cycles, extra) }, config: { ...DEFAULT_CONFIG } }, "simulate");
  const ins = instrumentAssertions(b.request.files, { instrument: true });
  const out = await simulateWith(tools, { ...b.request, files: ins.files });
  return { out, sites: ins.sites };
}
const item = (items: unknown[], path: string) => (items as ToggleItem[]).find((i) => i.path === path)!;

describe.skipIf(!built)("coverage measured on real runs", () => {
  it("toggle coverage: a short run leaves the counter's top bits untoggled, and says which", async () => {
    const { out } = await run(5);
    expect(out.result.outcome).toBe("completed");
    const t = toggleCoverage(out.wave!)!;
    expect(t.category).toBe("code");
    expect(t.metric).toBe("toggle");
    const q = item(t.items, "counter_tb.q");
    expect(q).toMatchObject({ width: 4, toggled: 2 });
    expect(q.missing).toBe("3,2");
    // rst only falls (1 → 0): not toggled both ways.
    expect(item(t.items, "counter_tb.rst")).toMatchObject({ rose: 0, fell: 1, toggled: 0 });
    expect(item(t.items, "counter_tb.clk").toggled).toBe(1);
    // Each hierarchical signal is counted, as toggle coverage tools do: the testbench's q and the design's q.
    expect(item(t.items, "counter_tb.dut.q")).toMatchObject({ width: 4, toggled: 2 });
    expect(t.covered).toBe(6); // (q[1:0] + clk) in both scopes
    expect(t.total).toBe(12); // (clk, rst, q[3:0]) in both scopes
    expect(t.source).toMatch(/dumped signal/);
  }, 60_000);

  it("toggle coverage: running past the wrap toggles every counter bit", async () => {
    const { out } = await run(17);
    const t = toggleCoverage(out.wave!)!;
    expect(item(t.items, "counter_tb.q")).toMatchObject({ toggled: 4, missing: "" });
  }, 60_000);

  it("assertion coverage counts only assertions the engine can count, exercised at least once", async () => {
    const { out, sites } = await run(4, '    assert (q == 4) else $error("q");\n    if (q == 9) assert (q == 9);\n');
    const a = assertionResults(sites, out.result.stdout, { ranToEnd: true, refused: false, countsAvailable: true });
    const c = assertionCoverage(a)!;
    expect(c).toMatchObject({ category: "assertion", covered: 1, total: 2 });
    // Chip Lab's counters are dumped too (they live in the testbench), but aren't the learner's signals.
    expect(out.wave!.signals.some((x) => x.name.startsWith("__sta_"))).toBe(true);
    expect((toggleCoverage(out.wave!)!.items as ToggleItem[]).some((i) => i.path.includes("__sta_"))).toBe(false);
    expect(assertionCoverage([])).toBeNull();
    // An unsupported assertion is listed but not part of the total.
    const c2 = assertionCoverage([...a, { file: "x.sv", line: 1, label: null, kind: "concurrent", status: "unsupported", pass_count: 0, fail_count: 0 }])!;
    expect(c2.total).toBe(2);
    expect(c2.items).toHaveLength(3);
    expect(c2.source).toMatch(/1 assertion the engine can't run or count is listed but not included/);
  }, 60_000);

  it("a waveform survives the gzip round trip used for storage, with the same coverage", async () => {
    const { out } = await run(5);
    const gz = gzipSync(Buffer.from(out.vcd!.bytes));
    expect(gz.length).toBeLessThan(out.vcd!.bytes.length);
    const again = parseVcd(new Uint8Array(gunzipSync(gz)));
    expect(toggleCoverage(again)).toEqual(toggleCoverage(out.wave!));
  }, 60_000);
});

describe("coverage helpers", () => {
  const a = { category: "code" as const, metric: "toggle" as const, covered: 1, total: 4, source: "s", items: [{ path: "t.q", width: 4, rose: 1, fell: 1, toggled: 1, missing: "3,2,1" }] };
  const b = { ...a, covered: 4, items: [{ path: "t.q", width: 4, rose: 4, fell: 4, toggled: 4, missing: "" }] };
  it("compares metric by metric and names items that became covered", () => {
    const d = compareCoverage([a], [b]);
    expect(d).toHaveLength(1);
    expect(d[0].gained).toEqual(["t.q"]);
    expect(compareCoverage([a], [])[0].after).toBeNull();
  });
  it("CSV keeps the category on every line and has no combined total", () => {
    const csv = coverageCsv([b, { category: "assertion", metric: "assertion", covered: 0, total: 1, source: "x", items: [{ path: "a.sv:3", status: "not-executed", hits: 0 }] }]);
    expect(csv.split("\n")[0]).toBe("category,metric,item,covered,total,detail");
    expect(csv).toMatch(/^code,toggle,t\.q,4,4,/m);
    expect(csv).toMatch(/^assertion,assertion,a\.sv:3,0,1,/m);
    expect(csv).not.toMatch(/overall|total coverage/i);
  });
  it("reads stored rows back", () => {
    expect(coverageFromRows([{ category: "code", metric: "toggle", covered: 1, total: 2, source: "s", items: null }])[0].items).toEqual([]);
  });
});

describe("waveform explorer model", () => {
  const sig = (index: number, scope: string, name: string, track = index) => ({ index, name, scope, path: `${scope}.${name}`, width: 1, range: "", kind: "wire", track });
  const signals = [sig(0, "tb", "clk"), sig(1, "tb", "rst"), sig(2, "tb.dut", "q"), sig(3, "tb.dut.alu", "y"), sig(4, "tb.dut", "en")];
  it("builds a scope tree with counts, expands on demand, and lists signals under a scope", () => {
    const tree = buildScopeTree(signals);
    expect(tree.roots).toEqual(["tb"]);
    expect(tree.scopes.get("tb")!.count).toBe(5);
    expect(flattenTree(tree, signals, new Set()).map((n) => n.path)).toEqual(["tb"]);
    expect(flattenTree(tree, signals, new Set(["tb", "tb.dut"])).map((n) => n.path)).toEqual(["tb", "tb.dut", "tb.dut.alu", "tb.dut.q", "tb.dut.en", "tb.clk", "tb.rst"]);
    expect(signalsUnder(tree, "tb.dut")).toEqual([2, 4, 3]);
  });
  it("searches by every word", () => {
    expect(searchSignals(signals, "dut y").hits.map((h) => h.path)).toEqual(["tb.dut.alu.y"]);
    expect(searchSignals(signals, "tb", 2)).toMatchObject({ total: 5 });
    expect(searchSignals(signals, "tb", 2).hits).toHaveLength(2);
  });
  it("adds, groups, collapses, ungroups and removes rows without duplicates", () => {
    let l = addSignals([], [0, 1, 2, 2]);
    expect(shownSignals(l)).toEqual([0, 1, 2]);
    l = groupSignals(l, [1, 2], "Control", "g1");
    expect(rowsOf(l).map((r) => (r.k === "g" ? `G:${r.name}` : r.i))).toEqual([0, "G:Control", 1, 2]);
    l = toggleGroup(l, "g1");
    expect(rowsOf(l)).toHaveLength(2);
    l = removeSignal(toggleGroup(l, "g1"), 1);
    expect(shownSignals(l)).toEqual([0, 2]);
    l = ungroup(l, "g1");
    expect(l.every((e) => e.k === "s")).toBe(true);
  });
  it("parses times in any unit into ticks", () => {
    expect(parseTime("120ns", 1e-12)).toBe(120000);
    expect(parseTime("1.5 us", 1e-9)).toBe(1500);
    expect(parseTime("300", 1e-9)).toBe(300);
    expect(parseTime("soon", 1e-9)).toBeNull();
    expect(parseTime("-5ns", 1e-9)).toBeNull();
  });
  it("finds the next and previous change, and counts changes in a range", () => {
    const tr = { width: 1, times: new Float64Array([0, 10, 20, 30]), values: new Uint8Array([0, 1, 0, 1]) };
    expect(nextTransition(tr, 10, 1)).toBe(20);
    expect(nextTransition(tr, 10, -1)).toBe(0);
    expect(nextTransition(tr, 15, -1)).toBe(10);
    expect(nextTransition(tr, 30, 1)).toBeNull();
    expect(transitionsIn(tr, 0, 30)).toBe(3);
    expect(transitionsIn(tr, 5, 25)).toBe(2);
  });
});
