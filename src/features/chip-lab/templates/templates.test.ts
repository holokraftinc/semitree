/**
 * Chip Lab Phase 8: the starter templates.
 *
 * Part 1 checks the registry, search, filters and the generated content. Part 2 runs every template through the
 * real tools the site uses (Icarus Verilog wasm, the pinned YoWASP Yosys) and checks that the recorded statistics
 * are what Yosys produces now. Part 2 is skipped, with a note, if the tools are not present.
 */
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import type { ModuleFactory } from "../compiler/compile-core";
import { compileWith } from "../compiler/compile-core";
import { COMPILER_VERSION } from "../compiler/compiler-types";
import { simulateWith, type SimToolchain, type VvpFactory } from "../simulation/simulate-core";
import { runFlow, type RunYosys } from "../synthesis/synth-core";
import { YOSYS_LABEL } from "../synthesis/synthesis-types";
import { filterTemplates, getTemplate, templateFiles, TEMPLATES } from "./template-registry";
import { synthesisSummary, templateProblems } from "./template-schema";

const root = resolve(__dirname, "../../../..");

describe("starter template registry", () => {
  it("has the ten templates the brief asks for, in order", () => {
    expect(TEMPLATES.map((t) => t.title)).toEqual([
      "AND gate",
      "OR and NOT gates",
      "Half adder",
      "Full adder",
      "Four-bit counter",
      "Shift register",
      "Multiplexer",
      "Comparator",
      "Finite-state machine",
      "Simple register bank",
    ]);
    expect(TEMPLATES.map((t) => t.order)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(new Set(TEMPLATES.map((t) => t.id)).size).toBe(10);
  });

  it("every template is complete: objective, difficulty, source, testbench, expected result, explanation, statistics and a layout", () => {
    for (const t of TEMPLATES) {
      expect(templateProblems(t), t.id).toEqual([]);
      expect(t.synthesis, `${t.id} synthesis.json`).not.toBeNull();
      expect(t.layout, `${t.id} layout.json`).not.toBeNull();
    }
  });

  it("ids fit the saved design's template_id column", () => {
    for (const t of TEMPLATES) expect(t.id).toMatch(/^[a-z0-9_-]{1,64}$/);
  });

  it("every layout picture exists, is labelled as a precomputed example, and its run passed DRC and LVS", () => {
    for (const t of TEMPLATES) {
      const l = t.layout!;
      const svg = resolve(root, "public", l.image.replace(/^\//, ""));
      expect(existsSync(svg), svg).toBe(true);
      expect(readFileSync(svg, "utf8")).toContain("Precomputed educational example");
      expect(existsSync(resolve(root, "public", l.detailImage.replace(/^\//, "")))).toBe(true);
      expect(l.drcErrors).toBe(0);
      expect(l.lvsErrors).toBe(0);
      expect(l.logicCells).toBeGreaterThan(0);
      // Sequential templates have flip-flops in the layout too.
      expect(l.flipFlops > 0).toBe(t.synthesis!.flipFlops > 0);
    }
  });

  it("finds templates by id", () => {
    expect(getTemplate("half-adder")?.top).toBe("half_adder");
    expect(getTemplate("nope")).toBeNull();
    expect(getTemplate(null)).toBeNull();
  });

  it("searches titles, summaries and concepts (every word must match), case-insensitively", () => {
    expect(filterTemplates("adder").map((t) => t.id)).toEqual(["half-adder", "full-adder"]);
    expect(filterTemplates("FLIP-FLOPS clock").map((t) => t.id)).toContain("four-bit-counter");
    expect(filterTemplates("state machine").map((t) => t.id)).toEqual(["sequence-detector-fsm"]);
    expect(filterTemplates("zebra")).toEqual([]);
    expect(filterTemplates("  ")).toHaveLength(10);
  });

  it("filters by difficulty, alone and with a search", () => {
    const n = (d: "beginner" | "intermediate" | "advanced") => filterTemplates("", d).length;
    expect(n("beginner") + n("intermediate") + n("advanced")).toBe(10);
    expect(filterTemplates("", "advanced").map((t) => t.id)).toEqual(["sequence-detector-fsm", "register-bank"]);
    expect(filterTemplates("adder", "advanced")).toEqual([]);
  });

  it("opens as two files named after the top module", () => {
    const t = getTemplate("four-bit-counter")!;
    expect(templateFiles(t)).toEqual({ files: { "counter4.v": t.design, "counter4_tb.v": t.testbench }, top: "counter4" });
    expect(Object.keys(templateFiles(t, "systemverilog").files)).toEqual(["counter4.sv", "counter4_tb.sv"]);
  });

  it("the generated TypeScript matches content/chip-lab/templates/", async () => {
    const { buildTemplateSource } = await import(pathToFileURL(resolve(root, "scripts/chip-lab/build-templates.mjs")).href);
    expect(readFileSync(resolve(__dirname, "template-content.generated.ts"), "utf8")).toBe(buildTemplateSource());
  });
});

// ---------------------------------------------------------------------------------------------------------------
// Real tools

const ivlDir = resolve(root, `public/chip-lab/iverilog/${COMPILER_VERSION}`);
const yosysPkg = resolve(root, "node_modules/@yowasp/yosys/gen/bundle.js");
const haveTools = ["ivl", "ivlpp", "vvp"].every((n) => existsSync(resolve(ivlDir, `${n}.wasm`))) && existsSync(yosysPkg);
if (!haveTools) console.warn("[templates.test] Icarus wasm or Yosys missing; real-tool template tests skipped.");

const load = (name: string): ModuleFactory => async (opts) => (await import(/* @vite-ignore */ pathToFileURL(resolve(ivlDir, `${name}.mjs`)).href)).default(opts);
let vvpBytes: Uint8Array<ArrayBuffer> | null = null;
const vvp: VvpFactory = async (opts, adjust) => {
  const mod = await import(/* @vite-ignore */ pathToFileURL(resolve(ivlDir, "vvp.mjs")).href);
  vvpBytes ??= new Uint8Array(readFileSync(resolve(ivlDir, "vvp.wasm")));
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
let runYosys: RunYosys;

describe.skipIf(!haveTools)("every template with the real compiler, simulator and Yosys", () => {
  beforeAll(async () => {
    const m = (await import(/* @vite-ignore */ yosysPkg)) as { runYosys: RunYosys };
    runYosys = (args, files, opts) => m.runYosys(args, files, { fetchProgress: () => {}, ...opts });
  }, 120_000);

  for (const t of TEMPLATES) {
    it(`${t.title}: compiles cleanly, the testbench PASSes, and synthesis matches the recorded statistics`, async () => {
      const files = [
        { name: `${t.top}.v`, text: t.design },
        { name: `${t.top}_tb.v`, text: t.testbench },
      ];
      const compiled = await compileWith(tools, { files, top: `${t.top}_tb`, generation: "2005" });
      expect(compiled.outcome).toBe("success");
      expect(compiled.diagnostics.filter((d) => d.severity !== "info")).toEqual([]);

      const { result, wave } = await simulateWith(tools, { files, top: `${t.top}_tb`, generation: "2005" });
      expect(result.outcome).toBe("completed");
      expect(result.endReason).toBe("finish");
      expect(result.verdict.verdict).toBe("PASS");
      expect(result.verdict.failed).toBe(0);
      expect(result.verdict.passed).toBe(t.synthesis!.simulation.passed);
      expect(wave?.signals.length).toBeGreaterThan(0);

      const syn = await runFlow(runYosys, { files: [{ name: `${t.top}.v`, text: t.design }], top: t.top, systemVerilog: false });
      expect(syn.outcome).toBe("success");
      const { tool, ...now } = synthesisSummary(syn.statistics!, YOSYS_LABEL);
      const { tool: recordedTool, simulator: _s, simulation: _sim, ...recorded } = t.synthesis!;
      expect(tool).toBe(recordedTool);
      expect(now).toEqual(recorded);
      expect(now.latches).toBe(0);
    }, 120_000);
  }

  it("a broken template is caught: a wrong operator makes the testbench FAIL", async () => {
    const t = getTemplate("and-gate")!;
    const files = [
      { name: "and_gate.v", text: t.design.replace("a & b", "a | b") },
      { name: "and_gate_tb.v", text: t.testbench },
    ];
    const { result } = await simulateWith(tools, { files, top: "and_gate_tb", generation: "2005" });
    expect(result.verdict.verdict).toBe("FAIL");
    expect(result.verdict.failed).toBe(2);
  }, 60_000);
});
