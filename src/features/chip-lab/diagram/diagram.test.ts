/**
 * Unit tests for the gate diagram: source attribute parsing, symbols (pins and inversions), SVG escaping, the
 * overview grouping, and the worker service (lazy, superseding, cancel, timeout). Real-tool tests are in
 * diagram-real.test.ts.
 */
import { describe, expect, it, vi } from "vitest";
import type { YosysJsonNetlist } from "../synthesis/netlist-parser";
import { DIAGRAM_LIMITS } from "./diagram-limits";
import { detailedModel, overviewModel, placeDiagram, type ElkLike } from "./diagram-layout";
import { DiagramService, type DiagramWorkerLike } from "./diagram-service";
import type { DiagramWorkerRequest, DiagramWorkerResponse } from "./diagram-types";
import { symbolFor } from "./gate-symbols";
import { bitName, buildGraph } from "./netlist-graph";
import { drawDiagram, esc, svgDocument } from "./netlist-to-svg";
import { buildSourceMap, cellsForLine, isStorageType, linesForCell, mappedLines, parseSrc } from "./source-map";

const files = new Set(["design.v"]);

describe("parseSrc", () => {
  it("keeps the learner's ranges and drops Yosys's own library locations", () => {
    expect(parseSrc("design.v:4.15-4.23|/share/techmap.v:293.27-293.63", files)).toEqual([{ file: "design.v", startLine: 4, endLine: 4 }]);
    expect(parseSrc("design.v:2.3-5.6", files)).toEqual([{ file: "design.v", startLine: 2, endLine: 5 }]);
    expect(parseSrc("design.v:7", files)).toEqual([{ file: "design.v", startLine: 7, endLine: 7 }]);
    expect(parseSrc("/share/techmap.v:1.1-2.2", files)).toEqual([]);
    expect(parseSrc("other.v:3.1-3.2", files)).toEqual([]);
    expect(parseSrc("design.v:9.1-3.1", files)).toEqual([]); // malformed (end before start)
    expect(parseSrc(null, files)).toEqual([]);
  });
});

describe("bitName", () => {
  it("honours the declared range", () => {
    expect(bitName("q", 0, 4)).toBe("q[0]");
    expect(bitName("w", 0, 8, 1)).toBe("w[1]");
    expect(bitName("v", 0, 4, 0, 1)).toBe("v[3]");
    expect(bitName("a", 0, 1)).toBe("a");
  });
});

describe("gate symbols", () => {
  it("draws AND-NOT and OR-NOT as what they compute (bubble on B), not as NAND/NOR", () => {
    const andnot = symbolFor("$_ANDNOT_", ["A", "B"], ["Y"]);
    expect(andnot.kind).toBe("and");
    expect(andnot.bBubble).toBe(true);
    expect(andnot.outBubble).toBeFalsy();
    expect(andnot.pins.find((p) => p.name === "B")!.inverted).toBe(true);
    expect(andnot.description).toMatch(/A AND \(NOT B\)/);
    const ornot = symbolFor("$_ORNOT_", ["A", "B"], ["Y"]);
    expect(ornot.kind).toBe("or");
    expect(ornot.bBubble).toBe(true);
    expect(ornot.outBubble).toBeFalsy();
    expect(symbolFor("$_NAND_", ["A", "B"], ["Y"]).outBubble).toBe(true);
    expect(symbolFor("$_NOR_", ["A", "B"], ["Y"]).outBubble).toBe(true);
  });

  it("labels multiplexer inputs by the select value that picks them", () => {
    const m4 = symbolFor("$_MUX4_", ["A", "B", "C", "D", "S", "T"], ["Y"]);
    expect(m4.pins.filter((p) => p.side === "WEST").map((p) => p.tag)).toEqual(["0", "1", "2", "3"]);
    expect(m4.pins.find((p) => p.name === "C")!.meaning).toMatch(/S=0, T=1/);
    expect(m4.pins.filter((p) => p.role === "select").map((p) => p.name)).toEqual(["S", "T"]);
  });

  it("decodes flip-flop and latch variants into pins with roles and polarities", () => {
    const sdffe = symbolFor("$_SDFFE_PN1N_", [], []);
    expect(sdffe.kind).toBe("ff");
    expect(sdffe.pins.map((p) => p.name).sort()).toEqual(["C", "D", "E", "Q", "R"]);
    expect(sdffe.pins.find((p) => p.name === "R")!).toMatchObject({ role: "reset", inverted: true });
    expect(sdffe.pins.find((p) => p.name === "R")!.meaning).toMatch(/synchronous reset \(active low\).*sets Q to 1/);
    expect(sdffe.pins.find((p) => p.name === "E")!).toMatchObject({ role: "enable", inverted: true });
    expect(symbolFor("$_DFF_N_", [], []).pins.find((p) => p.name === "C")!).toMatchObject({ role: "clock", inverted: true });
    expect(symbolFor("$_DFF_N_", [], []).pins.find((p) => p.name === "C")!.meaning).toMatch(/falling/);
    const sr = symbolFor("$_DFFSR_PNP_", [], []);
    expect(sr.pins.find((p) => p.name === "S")!).toMatchObject({ role: "set", inverted: true, side: "NORTH" });
    const latch = symbolFor("$_DLATCH_P_", [], []);
    expect(latch.kind).toBe("latch");
    expect(latch.description).toMatch(/level-sensitive/);
    expect(latch.pins.find((p) => p.name === "C")).toBeUndefined();
  });

  it("draws unknown cells as boxes with their real pins", () => {
    const box = symbolFor("$fancy", ["X", "Z"], ["OUT"]);
    expect(box.kind).toBe("box");
    expect(box.pins.map((p) => `${p.dir}:${p.name}`)).toEqual(["in:X", "in:Z", "out:OUT"]);
  });

  it("knows which cells store state", () => {
    for (const t of ["$_DFF_P_", "$_SDFF_PP0_", "$_DLATCH_N_", "$dff", "$adff", "$sdffe", "$mem_v2"]) expect(isStorageType(t), t).toBe(true);
    for (const t of ["$_AND_", "$_MUX_", "$add", "$eq", "$pmux"]) expect(isStorageType(t), t).toBe(false);
  });
});

// A tiny hand-written netlist only to unit-test drawing and escaping (the real-netlist tests cover correctness).
const tiny = (portName = "a"): YosysJsonNetlist => ({
  modules: {
    t: {
      attributes: { top: "1" },
      ports: { [portName]: { direction: "input", bits: [2] }, y: { direction: "output", bits: [3] } },
      cells: { $abc$1$x: { type: "$_NOT_", port_directions: { A: "input", Y: "output" }, connections: { A: [2], Y: [3] } } },
      netnames: { [portName]: { bits: [2] }, y: { bits: [3] } },
    },
  },
});
const fakeElk: ElkLike = {
  async layout(g) {
    let x = 0;
    return { ...g, width: 400, height: 100, children: g.children!.map((c) => ({ ...c, x: (x += 100), y: 10 })), edges: g.edges };
  },
};

describe("SVG output", () => {
  it("escapes names from the design and marks nodes and wires for selection", async () => {
    const evil = 'a<script>alert("x")</script>&';
    const g = buildGraph(tiny(evil), "t")!;
    const placed = await placeDiagram(detailedModel(g), fakeElk);
    const svg = drawDiagram(placed);
    const text = svg.chunks.join("");
    expect(text).not.toContain("<script>");
    expect(text).toContain(esc(evil));
    expect(text.match(/data-node="/g)).toHaveLength(3);
    expect(text).toMatch(/data-edge="0" data-from="0" data-to="1"/);
    const doc = svgDocument(svg, `t <diagram>`);
    expect(doc).toMatch(/^<\?xml/);
    expect(doc).toContain("<title>t &lt;diagram&gt;</title>");
    expect(doc).toContain("rgb(var(--foreground, 15 23 42))"); // standalone fallback colours
    expect(doc).toContain("Drawn in Semitree Chip Lab · semitree.in"); // credit on the downloaded diagram
  });

  it("splits large drawings into chunks", async () => {
    const g = buildGraph(tiny(), "t")!;
    const placed = await placeDiagram(detailedModel(g), fakeElk);
    expect(drawDiagram(placed, 1).chunks).toHaveLength(1 + 3); // wires, then one node per chunk
  });
});

describe("overview grouping", () => {
  it("groups by register and source lines, and merges the smallest groups past the limit", () => {
    const n = DIAGRAM_LIMITS.maxGroups + 15;
    const cells: YosysJsonNetlist["modules"][string]["cells"] = {};
    for (let i = 0; i < n; i++) cells[`$abc$9$c${i}`] = { type: "$_NOT_", port_directions: { A: "input", Y: "output" }, connections: { A: [2], Y: [100 + i] } };
    cells["$auto$ff$1"] = { type: "$_DFF_P_", attributes: { src: "design.v:3.1-5.4" }, port_directions: { C: "input", D: "input", Q: "output" }, connections: { C: [2], D: [100], Q: [4] } };
    const data: YosysJsonNetlist = { modules: { t: { attributes: { top: "1" }, ports: { a: { direction: "input", bits: [2] }, q: { direction: "output", bits: [4] } }, cells, netnames: { a: { bits: [2] }, q: { bits: [4] } } } } };
    const g = buildGraph(data, "t")!;
    const map = buildSourceMap(g, { preOpt: null, preAbc: null }, ["design.v"]);
    // Give each NOT its own (fake) traced line so there are more groups than the limit.
    g.cells.forEach((c, i) => {
      if (c.type === "$_NOT_") map.cells[c.name] = { confidence: "traced", ranges: [{ file: "design.v", startLine: 10 + i, endLine: 10 + i }] };
    });
    const m = overviewModel(g, map);
    const groups = m.nodes.filter((x) => x.info.kind === "group");
    expect(groups.length).toBeLessThanOrEqual(DIAGRAM_LIMITS.maxGroups);
    expect(groups.some((x) => x.info.label === "Register q")).toBe(true);
    expect(groups.some((x) => x.info.label === "Other logic (several lines)")).toBe(true);
    const total = groups.reduce((s, x) => s + x.info.members!.length, 0);
    expect(total).toBe(n + 1); // every cell in exactly one group
  });

  it("indexes lines and exposes mapped lines", () => {
    const data: YosysJsonNetlist = {
      modules: { t: { attributes: { top: "1" }, ports: {}, cells: { ff: { type: "$_DFF_P_", attributes: { src: "design.v:3.1-5.4" }, port_directions: { C: "input", D: "input", Q: "output" }, connections: { C: ["0"], D: ["0"], Q: [5] } } } } },
    };
    const map = buildSourceMap(buildGraph(data, "t")!, { preOpt: null, preAbc: null }, ["design.v"]);
    expect(map.cells.ff.confidence).toBe("exact");
    expect(cellsForLine(map, "design.v", 4).exact).toEqual(["ff"]);
    expect(linesForCell(map, "ff", "design.v")).toEqual([3, 4, 5]);
    expect(mappedLines(map, "design.v")).toEqual([3, 4, 5]);
  });
});

class FakeWorker implements DiagramWorkerLike {
  static all: FakeWorker[] = [];
  onmessage: ((e: MessageEvent<DiagramWorkerResponse>) => void) | null = null;
  onerror: ((e: ErrorEvent) => void) | null = null;
  sent: DiagramWorkerRequest[] = [];
  terminated = false;
  constructor() {
    FakeWorker.all.push(this);
  }
  postMessage(m: DiagramWorkerRequest) {
    this.sent.push(m);
  }
  terminate() {
    this.terminated = true;
  }
  reply(m: DiagramWorkerResponse) {
    this.onmessage?.({ data: m } as MessageEvent<DiagramWorkerResponse>);
  }
}
const input = { netlistJson: "{}", preAbcNetlistJson: null, preOptNetlistJson: null, top: "t", userFiles: ["design.v"], mode: "auto" as const };

describe("DiagramService", () => {
  it("creates the worker lazily, reports stages and resolves with the result", async () => {
    FakeWorker.all = [];
    const svc = new DiagramService({ createWorker: () => new FakeWorker() });
    expect(FakeWorker.all).toHaveLength(0);
    const stages: string[] = [];
    const p = svc.build(input, (s) => stages.push(s));
    const w = FakeWorker.all[0];
    const id = w.sent[0].id;
    w.reply({ type: "progress", id, stage: "layout" });
    w.reply({ type: "result", id, result: { ok: false, message: "nope" } });
    expect(await p).toEqual({ status: "done", result: { ok: false, message: "nope" } });
    expect(stages).toEqual(["layout"]);
  });

  it("supersedes a running build by replacing the busy worker, and ignores its late reply", async () => {
    FakeWorker.all = [];
    const svc = new DiagramService({ createWorker: () => new FakeWorker() });
    const first = svc.build(input);
    const second = svc.build({ ...input, mode: "overview" });
    expect(await first).toEqual({ status: "superseded" });
    expect(FakeWorker.all[0].terminated).toBe(true);
    const w2 = FakeWorker.all[1];
    w2.reply({ type: "result", id: 999, result: { ok: false, message: "stale" } }); // not this build's id
    w2.reply({ type: "result", id: w2.sent[0].id, result: { ok: false, message: "fresh" } });
    expect(await second).toEqual({ status: "done", result: { ok: false, message: "fresh" } });
  });

  it("cancels and times out by terminating the worker", async () => {
    vi.useFakeTimers();
    try {
      FakeWorker.all = [];
      const svc = new DiagramService({ createWorker: () => new FakeWorker(), timeoutMs: 1000 });
      const p = svc.build(input);
      vi.advanceTimersByTime(1001);
      expect(await p).toEqual({ status: "timeout" });
      expect(FakeWorker.all[0].terminated).toBe(true);
      const q = svc.build(input);
      svc.cancel();
      expect(await q).toEqual({ status: "cancelled" });
      expect(FakeWorker.all[1].terminated).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
});
