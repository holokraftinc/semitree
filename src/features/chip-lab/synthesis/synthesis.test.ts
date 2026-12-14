import { describe, expect, it, vi } from "vitest";
import { classify, computeStatistics, yosysCellCount } from "./statistics";
import { parseNetlist } from "./netlist-parser";
import { parseDiagnostics } from "./synthesis-diagnostics";
import { explainSynth } from "./synthesis-explainer";
import { buildScript, displayScript, validateSynthesisRequest } from "./yosys-flow";
import { YosysService, type SynthWorkerLike } from "./yosys-service";
import { buildSynthesisRequest } from "./synthesis-files";
import { bundleForBlob, CACHE_NAME, createVerifiedLoader, IntegrityError, sha256Base64 } from "./wasm-cache";
import { YOSYS_ASSETS, type SynthesisResult, type SynthWorkerRequest, type SynthWorkerResponse } from "./synthesis-types";

describe("cell classification", () => {
  it("sorts generic cells into combinational, sequential and other", () => {
    expect(classify("$_AND_")).toMatchObject({ cls: "combinational", gate: true });
    expect(classify("$_MUX_")).toMatchObject({ cls: "combinational", gate: true });
    expect(classify("$_BUF_")).toMatchObject({ cls: "combinational", gate: false });
    expect(classify("$_DFF_P_")).toMatchObject({ cls: "sequential", label: "D flip-flop (rising edge)" });
    expect(classify("$_SDFF_PP0_").label).toBe("D flip-flop (rising edge, sync reset to 0)");
    expect(classify("$_DFFE_PP0P_").label).toBe("D flip-flop with enable (rising edge, async reset to 0)");
    expect(classify("$_DLATCH_P_")).toMatchObject({ cls: "sequential", label: "Latch (enable active high)" });
    expect(classify("$mem_v2").cls).toBe("other");
    expect(classify("my_blackbox").label).toMatch(/black box/);
  });

  it("counts gates, flip-flops and latches from a netlist", () => {
    const json = JSON.stringify({
      creator: "Yosys",
      modules: {
        t: {
          attributes: { top: "00000000000000000000000000000001" },
          ports: { clk: { direction: "input", bits: [2] }, q: { direction: "output", bits: [3, 4] } },
          cells: {
            a: { type: "$_AND_", attributes: { src: "d.v:3.1-3.9" } },
            b: { type: "$_XOR_" },
            c: { type: "$_SDFF_PP0_" },
            d: { type: "$_SDFF_PP0_" },
            e: { type: "$_DLATCH_P_" },
            f: { type: "$_BUF_" },
            g: { type: "$scopeinfo" },
          },
          netnames: { clk: { bits: [2] }, q: { bits: [3, 4] } },
        },
      },
    });
    const s = computeStatistics(parseNetlist(json), 6);
    expect(s).toMatchObject({ top: "t", totalCells: 6, gates: 2, combinational: 3, sequential: 3, flipFlops: 2, latches: 1, other: 0, inputBits: 1, outputBits: 2, wires: 2, wireBits: 3 });
    expect(s.byType[0]).toMatchObject({ type: "$_SDFF_PP0_", count: 2, cls: "sequential" });
    expect(s.cells.find((c) => c.name === "a")?.src).toBe("d.v:3.1-3.9");
  });

  it("reads the cell count from stat -json, without $scopeinfo", () => {
    expect(yosysCellCount(JSON.stringify({ modules: { "\\t": { num_cells: 5, num_cells_by_type: { $scopeinfo: 1 } } } }), "t")).toBe(4);
    expect(yosysCellCount("not json", "t")).toBeNull();
  });

  it("rejects text that isn't a Yosys netlist", () => {
    expect(() => parseNetlist("{")).toThrow(/valid JSON/);
    expect(() => parseNetlist(JSON.stringify({ modules: { a: {}, b: {} } }), "c")).toThrow(/top module/);
  });
});

describe("Yosys messages", () => {
  // Verbatim lines from Yosys 0.70 (YoWASP 0.70.1258).
  const log = [
    "design.v:2: ERROR: syntax error, unexpected TOK_ASSIGN, expecting ';'",
    "Warning: Latch inferred for signal `\\l.\\q' from process `\\l.$proc$design.v:1$1': $auto$proc_dlatch.cc:559:proc_dlatch$15",
    "\x1b[1mWarning: multiple conflicting drivers for md.\\a:\x1b[0m",
    "    port Y[0] of cell $x (and)",
    "Warning: multiple conflicting drivers for md.\\a:",
    "    port Y[0] of cell $x (and)",
    "ABC: Warning: The network is combinational (run \"fraig\" or \"fraig_sweep\").",
    "design.v:1: ERROR:System task `$finish' executed.",
    "ERROR: Module `\\sub' referenced in module `\\top' in cell `\\u' is not part of the design.",
  ].join("\n");
  const d = parseDiagnostics(log);

  it("finds errors and warnings with file and line, skips ABC notes and repeats", () => {
    expect(d.map((x) => [x.severity, x.file, x.line])).toEqual([
      ["error", "design.v", 2],
      ["warning", null, null],
      ["warning", null, null],
      ["error", "design.v", 1],
      ["error", null, null],
    ]);
    expect(d[2].raw).toContain("port Y[0]");
  });

  it("explains the common ones", () => {
    expect(d.map((x) => explainSynth(x)?.kind)).toEqual(["syntax", "latch", "multiple-drivers", "testbench-code", "missing-module"]);
  });
});

describe("synthesis flow script", () => {
  const req = { files: [{ name: "and_gate.v", text: "module and_gate; endmodule" }], top: "and_gate", systemVerilog: false };
  it("is the documented flow, with markers only in the run script", () => {
    const s = displayScript(req);
    for (const cmd of ["read_verilog -defer and_gate.v", "hierarchy -check -top and_gate", "proc", "flatten", "check -assert", "techmap", "abc -g AND,NAND,OR,NOR,XOR,XNOR,ANDNOT,ORNOT,MUX", "stat", "write_json netlist.json"]) expect(s).toContain(cmd);
    expect(s).not.toContain("SEMITREE-STEP");
    expect(buildScript(req)).toContain("log SEMITREE-STEP:reading");
    expect(displayScript({ ...req, systemVerilog: true })).toContain("read_verilog -defer -sv and_gate.v");
  });
  it("refuses requests that could add commands or break limits", () => {
    expect(validateSynthesisRequest({ ...req, top: "a; shell rm" })).toMatch(/not a valid module name/);
    expect(validateSynthesisRequest({ ...req, files: [{ name: "a.v; ls", text: "" }] })).toMatch(/file name/);
    expect(validateSynthesisRequest({ ...req, files: [{ name: "netlist.json", text: "" }] })).toMatch(/reserved/);
    expect(validateSynthesisRequest({ ...req, files: [{ name: "a.v", text: "x".repeat(200_001) }] })).toMatch(/too long/);
    expect(validateSynthesisRequest({ ...req, files: [] })).toMatch(/no design code/);
    expect(validateSynthesisRequest(req)).toBeNull();
  });
  it("sends only the Design tab, never the testbench", () => {
    const b = buildSynthesisRequest(
      [
        { kind: "design", path: "rtl/half adder.v", text: "module half_adder(input a, output y); endmodule\nmodule helper; endmodule" },
        { kind: "testbench", path: "half_adder_tb.v", text: "module half_adder_tb; initial $finish; endmodule" },
      ],
      "half_adder",
      false,
    );
    expect(b.request.files.map((f) => f.name)).toEqual(["half_adder.v"]);
    expect(b.request.files.some((f) => f.text.includes("$finish"))).toBe(false);
    expect(b.request.top).toBe("half_adder");
    expect(b.modules).toEqual(["half_adder", "helper"]);
    expect(buildSynthesisRequest([{ kind: "design", path: "x.v", text: "module first; endmodule" }], "missing", false).request.top).toBe("first");
  });
});

class FakeWorker implements SynthWorkerLike {
  onmessage: ((e: MessageEvent<SynthWorkerResponse>) => void) | null = null;
  onerror: ((e: ErrorEvent) => void) | null = null;
  onmessageerror: ((e: MessageEvent) => void) | null = null;
  sent: SynthWorkerRequest[] = [];
  terminated = false;
  postMessage(msg: SynthWorkerRequest) {
    this.sent.push(msg);
  }
  terminate() {
    this.terminated = true;
  }
  reply(msg: SynthWorkerResponse) {
    this.onmessage?.({ data: msg } as MessageEvent<SynthWorkerResponse>);
  }
}

const ok = (): SynthesisResult => ({ outcome: "success", stage: "report", exitCode: 0, log: "", logTruncated: false, diagnostics: [], netlistJson: "{}", statistics: null, script: "", durationMs: 5, loadMs: 0, assetSource: "memory", tool: "Yosys" });
const request = { files: [{ name: "and_gate.v", text: "module and_gate; endmodule\n" }], top: "and_gate", systemVerilog: false };

describe("YosysService", () => {
  it("creates the worker only on the first job and passes progress and the result through", async () => {
    const workers: FakeWorker[] = [];
    const svc = new YosysService({ createWorker: () => (workers.push(new FakeWorker()), workers[workers.length - 1]), baseUrl: "/x" });
    expect(workers).toHaveLength(0);
    const steps: string[] = [];
    const p = svc.synthesize(request, { onPhase: (ph) => steps.push(ph.step) });
    const id = workers[0].sent[0].id;
    workers[0].reply({ type: "progress", id, step: "loading", load: { loadedBytes: 1, totalBytes: 2 } });
    workers[0].reply({ type: "progress", id, step: "reading" });
    workers[0].reply({ type: "result", id, result: ok() });
    expect((await p).outcome).toBe("success");
    expect(steps).toEqual(["loading", "loading", "reading", "idle"]);
    void svc.synthesize(request);
    expect(workers).toHaveLength(1);
  });

  it("cancel terminates the worker; the next job gets a new one", async () => {
    const workers: FakeWorker[] = [];
    const svc = new YosysService({ createWorker: () => (workers.push(new FakeWorker()), workers[workers.length - 1]), baseUrl: "/x" });
    const p = svc.synthesize(request);
    svc.cancel();
    const r = await p;
    expect(r.outcome).toBe("cancelled");
    expect(r.script).toContain("hierarchy -check -top and_gate");
    expect(workers[0].terminated).toBe(true);
    void svc.synthesize(request);
    expect(workers).toHaveLength(2);
  });

  it("uses the long load clock until Yosys is ready, then the synthesis clock", async () => {
    vi.useFakeTimers();
    try {
      const w = new FakeWorker();
      const svc = new YosysService({ createWorker: () => w, baseUrl: "/x", synthTimeoutMs: 1000, loadTimeoutMs: 5000 });
      const p = svc.synthesize(request);
      vi.advanceTimersByTime(4000); // still loading: no timeout
      expect(svc.busy).toBe(true);
      w.reply({ type: "progress", id: w.sent[0].id, step: "reading" });
      vi.advanceTimersByTime(1001);
      const r = await p;
      expect(r.outcome).toBe("timeout");
      expect(r.stage).toBe("synthesize");
      expect(w.terminated).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("times out a download that never finishes", async () => {
    vi.useFakeTimers();
    try {
      const w = new FakeWorker();
      const svc = new YosysService({ createWorker: () => w, baseUrl: "/x", loadTimeoutMs: 5000 });
      const p = svc.synthesize(request);
      vi.advanceTimersByTime(5001);
      expect((await p).stage).toBe("load");
    } finally {
      vi.useRealTimers();
    }
  });

  it("a worker crash is crashed, never success; invalid and concurrent jobs are refused", async () => {
    const w = new FakeWorker();
    const create = vi.fn(() => w);
    const svc = new YosysService({ createWorker: create, baseUrl: "/x" });
    expect((await svc.synthesize({ ...request, top: "x y" })).outcome).toBe("rejected");
    expect(create).not.toHaveBeenCalled();
    const p = svc.synthesize(request);
    expect((await svc.synthesize(request)).message).toMatch(/already running/);
    w.reply({ type: "result", id: 999, result: ok() }); // stale reply ignored
    expect(svc.busy).toBe(true);
    w.onerror?.({ message: "RuntimeError: unreachable", preventDefault() {} } as ErrorEvent);
    const r = await p;
    expect(r.outcome).toBe("crashed");
    expect(r.log).toContain("unreachable");
  });
});

// A tiny in-memory Cache Storage for the loader tests.
class MemCache {
  store = new Map<string, ArrayBuffer>();
  async match(url: string) {
    const b = this.store.get(url);
    return b ? new Response(b.slice(0)) : undefined;
  }
  async put(url: string, res: Response) {
    this.store.set(url, await res.arrayBuffer());
  }
  async delete(url: string) {
    return this.store.delete(url);
  }
}
class MemStorage {
  caches = new Map<string, MemCache>();
  async keys() {
    return [...this.caches.keys()];
  }
  async open(n: string) {
    if (!this.caches.has(n)) this.caches.set(n, new MemCache());
    return this.caches.get(n)!;
  }
  async delete(n: string) {
    return this.caches.delete(n);
  }
}

describe("verified Yosys file loader", () => {
  const name = "yosys.core4.wasm";
  const bytes = new Uint8Array(YOSYS_ASSETS[name].bytes);
  it("refuses a file whose checksum doesn't match, and doesn't cache it", async () => {
    const storage = new MemStorage();
    const fetchImpl = vi.fn(async () => new Response(bytes.slice(0)));
    const l = createVerifiedLoader({ baseUrl: "/y", fetchImpl: fetchImpl as unknown as typeof fetch, cacheStorage: storage as unknown as CacheStorage });
    await expect(l.get(name)).rejects.toBeInstanceOf(IntegrityError);
    expect((await storage.open(CACHE_NAME)).store.size).toBe(0);
  });

  it("serves a verified file from the cache, re-downloads a corrupted cached file, and drops old versions", async () => {
    // Pretend the pinned checksum is the one of our test bytes.
    const real = { ...YOSYS_ASSETS[name] };
    YOSYS_ASSETS[name].sha256 = await sha256Base64(bytes.buffer.slice(0));
    try {
      const storage = new MemStorage();
      await storage.open("semitree-yosys-0.0.1");
      const fetchImpl = vi.fn(async () => new Response(bytes.slice(0)));
      const progress: number[] = [];
      const l1 = createVerifiedLoader({ baseUrl: "/y", fetchImpl: fetchImpl as unknown as typeof fetch, cacheStorage: storage as unknown as CacheStorage, onProgress: (p) => progress.push(p.loadedBytes) });
      await l1.get(name);
      expect(l1.source()).toBe("network");
      expect(progress.at(-1)).toBe(bytes.length);
      expect(await storage.keys()).toEqual([CACHE_NAME]);

      const l2 = createVerifiedLoader({ baseUrl: "/y", fetchImpl: fetchImpl as unknown as typeof fetch, cacheStorage: storage as unknown as CacheStorage });
      await l2.get(name);
      expect(l2.source()).toBe("cache");
      expect(fetchImpl).toHaveBeenCalledTimes(1);

      (await storage.open(CACHE_NAME)).store.set(`/y/${name}`, new Uint8Array(bytes.length).fill(7).buffer);
      const l3 = createVerifiedLoader({ baseUrl: "/y", fetchImpl: fetchImpl as unknown as typeof fetch, cacheStorage: storage as unknown as CacheStorage });
      await l3.get(name);
      expect(l3.source()).toBe("network");
      expect(fetchImpl).toHaveBeenCalledTimes(2);

      await expect(l3.fetchForRuntime("https://evil.example/x.wasm")).rejects.toThrow(/refused/);
    } finally {
      YOSYS_ASSETS[name].sha256 = real.sha256;
    }
  });

  it("points the bundle's import.meta.url at the real versioned URL", () => {
    expect(bundleForBlob('new URL("./a.wasm", import.meta.url)', "https://s/chip-lab/yosys/1/bundle.js")).toBe('new URL("./a.wasm", "https://s/chip-lab/yosys/1/bundle.js")');
  });
});
