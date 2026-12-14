import { describe, expect, it, vi } from "vitest";
import { addWatchdog, capMemory, programPrecision, TIME_LIMIT_MARKER } from "./simulation-limits";
import { SimulationService, type SimWorkerLike } from "./simulation-service";
import type { SimWorkerRequest, SimWorkerResponse } from "./simulation-types";
import { BIT_X, BIT_Z } from "./simulation-types";
import { checksFromOutput, decideVerdict, evaluateExpectations, parseExpectations, parseVerilogValue } from "./test-result";
import { bitsToString, formatBits, parseVcd, valueAt } from "./vcd-parser";
import { clampView, fitView, formatFrequency, formatSeconds, niceStep, panView, zoomView } from "./waveform-math";

const VCD = `$date today $end
$version Icarus Verilog $end
$timescale 1ps $end
$scope module tb $end
$var reg 1 ! clk $end
$var wire 4 " bus [3:0] $end
$var reg 8 # count $end
$var real 1 $ volts $end
$scope module dut $end
$var wire 4 " q [3:0] $end
$upscope $end
$upscope $end
$scope module __semitree_limit $end
$upscope $end
$enddefinitions $end
#0
$dumpvars
0!
bz "
b1 #
r0.5 $
$end
#5000
1!
b1x01 "
b1010 #
#10000
0!
b11111111 #
r1.25 $
#15000
x!
`;

describe("VCD parser", () => {
  const w = parseVcd(VCD);
  const sig = (p: string) => w.signals.find((s) => s.path === p)!;
  it("reads scopes, widths, ranges and timescale; hides the watchdog scope", () => {
    expect(w.tickSeconds).toBeCloseTo(1e-12);
    expect(w.signals.map((s) => s.path)).toEqual(["tb.clk", "tb.bus", "tb.count", "tb.volts", "tb.dut.q"]);
    expect(sig("tb.bus").width).toBe(4);
    expect(sig("tb.bus").range).toBe("[3:0]");
    expect(w.endTime).toBe(15000);
  });
  it("shares a track between aliases", () => {
    expect(sig("tb.dut.q").track).toBe(sig("tb.bus").track);
  });
  it("left-extends vectors as the standard says (0/1 pad with 0, x/z pad with x/z)", () => {
    const bus = w.tracks[sig("tb.bus").track];
    expect(valueAt(bus, 0)).toBe("zzzz");
    expect(valueAt(bus, 5000)).toBe("1x01");
    const count = w.tracks[sig("tb.count").track];
    expect(valueAt(count, 0)).toBe("00000001");
    expect(valueAt(count, 7000)).toBe("00001010");
    expect(valueAt(count, 10000)).toBe("11111111");
  });
  it("reads scalars including x, and reals", () => {
    const clk = w.tracks[sig("tb.clk").track];
    expect(Array.from(clk.times)).toEqual([0, 5000, 10000, 15000]);
    expect(clk.values[3]).toBe(BIT_X);
    expect(valueAt(w.tracks[sig("tb.volts").track], 12000)).toBe("1.25");
  });
  it("tolerates a file cut off mid-way", () => {
    const cut = parseVcd(VCD.slice(0, VCD.indexOf("b11111111") + 4), { cutShort: true });
    expect(cut.truncated).toBe(true);
    expect(valueAt(cut.tracks[cut.signals[2].track], 12000)).toBe("00001010");
  });
  it("keeps only the last value when a signal changes twice at one time", () => {
    const v = parseVcd(`$timescale 1ns $end $scope module t $end $var reg 1 ! a $end $upscope $end $enddefinitions $end #0 0! #5 1! 0! 1!`);
    expect(Array.from(v.tracks[0].times)).toEqual([0, 5]);
    expect(valueAt(v.tracks[0], 5)).toBe("1");
  });
  it("caps the number of signals", () => {
    const v = parseVcd(VCD, { maxSignals: 2 });
    expect(v.signals).toHaveLength(2);
    expect(v.droppedSignals).toBe(3);
    expect(v.truncated).toBe(true);
  });
  it("rejects something that isn't a VCD", () => {
    expect(() => parseVcd("hello world")).toThrow();
  });
  it("formats values", () => {
    const b = (s: string) => new Uint8Array(Array.from(s, (c) => "01xz".indexOf(c)));
    expect(formatBits(b("1010"), "hex")).toBe("a");
    expect(formatBits(b("000011111111"), "hex")).toBe("0ff");
    expect(formatBits(b("1x01"), "hex")).toBe("X");
    expect(formatBits(b("zzzz0001"), "hex")).toBe("z1");
    expect(formatBits(b("xxxx"), "dec")).toBe("x");
    expect(formatBits(b("1111"), "dec")).toBe("15");
    expect(formatBits(b("z"), "bin")).toBe("z");
    expect(bitsToString(new Uint8Array([BIT_Z, BIT_X, 1, 0]))).toBe("zx10");
  });
});

describe("test result", () => {
  it("reads PASS/FAIL lines and Icarus assertion output", () => {
    const c = checksFromOutput(
      ["PASS: a=0", "FAIL - y was 1", "FAILED to start", "PASSWORD", "ERROR: tb.v:12: y wrong", "       Time: 0  Scope: tb", "FATAL: tb.v:20: bye", "ERROR: tb.v:3: "].join("\n"),
    );
    expect(c.map((x) => [x.source, x.status])).toEqual([
      ["output", "pass"],
      ["output", "fail"],
      ["assertion", "fail"],
      ["assertion", "fail"],
      ["assertion", "fail"],
    ]);
    expect(c[2]).toMatchObject({ file: "tb.v", line: 12 });
  });
  it("never passes without checks, even after $finish", () => {
    expect(decideVerdict({ checks: [], ranToEnd: true }).verdict).toBe("INCOMPLETE");
  });
  it("passes only when every check passed and the run ended", () => {
    const pass = { source: "output" as const, status: "pass" as const, label: "PASS" };
    const fail = { source: "output" as const, status: "fail" as const, label: "FAIL" };
    const err = { source: "expect" as const, status: "error" as const, label: "@expect" };
    expect(decideVerdict({ checks: [pass, pass], ranToEnd: true }).verdict).toBe("PASS");
    expect(decideVerdict({ checks: [pass, fail], ranToEnd: true }).verdict).toBe("FAIL");
    expect(decideVerdict({ checks: [pass, fail], ranToEnd: false }).verdict).toBe("FAIL");
    expect(decideVerdict({ checks: [pass], ranToEnd: false }).verdict).toBe("INCOMPLETE");
    expect(decideVerdict({ checks: [pass, err], ranToEnd: true }).verdict).toBe("INCOMPLETE");
  });
  it("parses Verilog literals", () => {
    expect(parseVerilogValue("1")).toEqual({ kind: "number", value: 1n });
    expect(parseVerilogValue("4'b1010")).toEqual({ kind: "bits", bits: "1010", sized: true });
    expect(parseVerilogValue("8'hF")).toEqual({ kind: "bits", bits: "00001111", sized: true });
    expect(parseVerilogValue("4'bz")).toEqual({ kind: "bits", bits: "zzzz", sized: true });
    expect(parseVerilogValue("x")).toEqual({ kind: "bits", bits: "x", sized: false });
    expect(parseVerilogValue("3'd5")).toEqual({ kind: "bits", bits: "101", sized: true });
    expect(parseVerilogValue("banana")).toBeNull();
  });
  it("parses @expect lines and reports bad ones", () => {
    const { specs, errors } = parseExpectations([
      { name: "tb.v", text: "// @expect 15ns y == 1\n  //@expect 2us tb.count 4'hA\n// // @expect 1ns ignored 1\n// @expect 15 y 1\n// @expect 5ns y\n" },
    ]);
    expect(specs.map((s) => [s.signal, s.line])).toEqual([
      ["y", 1],
      ["tb.count", 2],
    ]);
    expect(specs[0].seconds).toBeCloseTo(15e-9, 20);
    expect(specs[1].seconds).toBeCloseTo(2e-6, 20);
    expect(errors.map((e) => e.line)).toEqual([4, 5]);
  });
  it("evaluates @expect on a waveform: value after all changes at that time; x/z; suffix names", () => {
    const w = parseVcd(VCD);
    const { specs } = parseExpectations([
      {
        name: "tb.v",
        text: ["// @expect 5ns clk == 1", "// @expect 4ns clk == 1", "// @expect 0ns bus == 4'bzzzz", "// @expect 10ns count == 255", "// @expect 15ns clk == x", "// @expect 1ns nope == 1", "// @expect 1ms clk == 0", "// @expect 6ns q == 4'b1x01"].join("\n"),
      },
    ]);
    const r = evaluateExpectations(specs, w, null);
    expect(r.map((c) => c.status)).toEqual(["pass", "fail", "pass", "pass", "pass", "error", "error", "pass"]);
    expect(evaluateExpectations(specs.slice(0, 1), null, null)[0].status).toBe("error");
  });
});

describe("limits", () => {
  const prog = `#! \n:ivl_version "14.0 (devel)";\n:vpi_time_precision - 12;\n:vpi_module "system.vpi";\nS_0x1 .scope module, "t" "t" 2 1;\n .timescale -9 -12;\n# The file index is used to find the file name in the following table.\n:file_names 3;\n    "N/A";\n`;
  it("finds the precision and adds the watchdog thread before the file table", () => {
    expect(programPrecision(prog)).toBe(-12);
    const g = addWatchdog(prog, 5_000_000_000n);
    expect(g).toContain(`%delay ${5_000_000_000 % 2 ** 32}, 1;`);
    expect(g).toContain(TIME_LIMIT_MARKER);
    expect(g.indexOf("T_semitree_limit")).toBeLessThan(g.indexOf(":file_names"));
    expect(() => addWatchdog("garbage")).toThrow();
  });
  it("caps memory growth through the resize import", () => {
    function _emscripten_resize_heap(n: number) {
      return n > 0 ? 1 : 0;
    }
    const imports = { a: { x: () => 0, m: _emscripten_resize_heap } } as unknown as WebAssembly.Imports;
    let hit = false;
    expect(capMemory(imports, 1000, () => (hit = true))).toBe(true);
    const m = (imports.a as Record<string, (n: number) => number>).m;
    expect(m(500)).toBe(1);
    expect(m(5000)).toBe(0);
    expect(hit).toBe(true);
    expect(capMemory({ a: { y: () => 0 } } as unknown as WebAssembly.Imports, 1, () => {})).toBe(false);
  });
});

describe("waveform math", () => {
  it("zooms around an anchor and stays within the run", () => {
    const v = fitView(1000);
    const z = zoomView(v, 2, 0.5, 1000);
    expect(z.end - z.start).toBeCloseTo((v.end - v.start) / 2);
    expect((z.start + z.end) / 2).toBeCloseTo((v.start + v.end) / 2);
    const out = zoomView(v, 0.01, 0.5, 1000);
    expect(out.end - out.start).toBeLessThanOrEqual(1100 + 1e-9);
    const p = panView(z, 10, 1000);
    expect(p.end).toBeLessThanOrEqual(1000 + (p.end - p.start) * 0.05 + 1e-9);
    expect(clampView({ start: 5, end: 5 }, 1000).end - 5).toBeGreaterThanOrEqual(4);
  });
  it("picks nice ruler steps and formats time", () => {
    expect(niceStep({ start: 0, end: 1000 }, 800)).toBe(100);
    expect(niceStep({ start: 0, end: 37 }, 800)).toBe(5);
    expect(formatSeconds(1.5e-8)).toBe("15 ns");
    expect(formatSeconds(2e-6)).toBe("2 µs");
    expect(formatFrequency(1e-8)).toBe("100 MHz");
  });
});

class FakeWorker implements SimWorkerLike {
  onmessage: ((e: MessageEvent<SimWorkerResponse>) => void) | null = null;
  onerror: ((e: ErrorEvent) => void) | null = null;
  onmessageerror: ((e: MessageEvent) => void) | null = null;
  sent: SimWorkerRequest[] = [];
  terminated = false;
  postMessage(msg: SimWorkerRequest) {
    this.sent.push(msg);
  }
  terminate() {
    this.terminated = true;
  }
  reply(msg: SimWorkerResponse) {
    this.onmessage?.({ data: msg } as MessageEvent<SimWorkerResponse>);
  }
}

describe("simulation service", () => {
  const req = { files: [{ name: "tb.v", text: "module t; endmodule" }], top: "t", generation: "2005" as const };
  it("creates the worker only on the first run", async () => {
    const make = vi.fn(() => new FakeWorker());
    const svc = new SimulationService({ createWorker: make, baseUrl: "/x" });
    expect(make).not.toHaveBeenCalled();
    const p = svc.run(req);
    expect(make).toHaveBeenCalledTimes(1);
    svc.cancel();
    expect((await p).result.outcome).toBe("cancelled");
  });
  it("Stop terminates the worker and the next run starts a new one", async () => {
    const workers: FakeWorker[] = [];
    const svc = new SimulationService({ createWorker: () => (workers.push(new FakeWorker()), workers.at(-1)!), baseUrl: "/x" });
    const p = svc.run(req);
    workers[0].reply({ type: "progress", id: 1, phase: "simulating" });
    svc.cancel();
    const r = await p;
    expect(r.result.outcome).toBe("cancelled");
    expect(r.result.verdict.verdict).toBe("INCOMPLETE");
    expect(workers[0].terminated).toBe(true);
    void svc.run(req);
    expect(workers).toHaveLength(2);
    svc.cancel();
  });
  it("the wall-clock limit stops a run that never answers (zero-delay loop)", async () => {
    vi.useFakeTimers();
    const w = new FakeWorker();
    const svc = new SimulationService({ createWorker: () => w, baseUrl: "/x", runTimeoutMs: 1000 });
    const p = svc.run(req);
    w.reply({ type: "progress", id: 1, phase: "preprocessing" });
    vi.advanceTimersByTime(1001);
    const r = await p;
    vi.useRealTimers();
    expect(r.result.outcome).toBe("timeout");
    expect(r.result.limit).toBe("wall-clock");
    expect(r.result.verdict.verdict).toBe("INCOMPLETE");
    expect(w.terminated).toBe(true);
  });
  it("a worker crash resolves as crashed, never as a pass", async () => {
    const w = new FakeWorker();
    const svc = new SimulationService({ createWorker: () => w, baseUrl: "/x" });
    const p = svc.run(req);
    w.onerror?.({ message: "boom", preventDefault() {} } as ErrorEvent);
    const r = await p;
    expect(r.result.outcome).toBe("crashed");
    expect(r.result.verdict.verdict).not.toBe("PASS");
  });
  it("ignores replies from an older run", async () => {
    const w = new FakeWorker();
    const svc = new SimulationService({ createWorker: () => w, baseUrl: "/x" });
    const p = svc.run(req);
    w.reply({ type: "result", id: 99, result: {} as never, wave: null });
    expect(svc.busy).toBe(true);
    svc.cancel();
    await p;
  });
  it("refuses a bad request without starting a worker", async () => {
    const make = vi.fn(() => new FakeWorker());
    const svc = new SimulationService({ createWorker: make });
    const r = await svc.run({ files: [], generation: "2005" });
    expect(r.result.outcome).toBe("rejected");
    expect(make).not.toHaveBeenCalled();
  });
});
