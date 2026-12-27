/**
 * Branding: the student-facing Chip Lab never names the third-party programs behind it (branding.ts).
 *
 *  1. brandText rewrites real engine output (the real compiler, simulator and synthesis engine run here when their
 *     files are present, as in the other *-core tests).
 *  2. Every string a Chip Lab component can show (string literals and JSX text in the Chip Lab source) is free of
 *     banned names, apart from a short, explicit list of internal identifiers (file names, paths, ids) below.
 *  3. Template text and the layout pictures' visible text are free of them too.
 * The built pages are checked by scripts/chip-lab/branding-audit.mjs and the rendered workspace by the Chip Lab
 * browser tests (scripts/e2e/chip-lab-branding.e2e.cjs).
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { join, relative, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { BANNED_TERMS, brandCompileResult, brandEngineIds, brandSimulationResult, brandSynthesisResult, brandText, findBannedTerms, PRODUCT } from "./branding";
import { compileWith, type ModuleFactory } from "./compiler/compile-core";
import { COMPILER_VERSION } from "./compiler/compiler-types";
import { simulateWith, type VvpFactory } from "./simulation/simulate-core";
import { runFlow, type RunYosys } from "./synthesis/synth-core";

const ROOT = resolve(__dirname, "../../..");
const require = createRequire(import.meta.url);

describe("brandText", () => {
  it("removes the synthesis banner and renames the engines, keeping the messages", () => {
    const log = [
      "",
      " /----------------------------------------------------------------------------\\",
      " |  yosys -- Yosys Open SYnthesis Suite                                       |",
      " |  Copyright (C) 2012 - 2026  Claire Xenia Wolf <claire@yosyshq.com>         |",
      " \\----------------------------------------------------------------------------/",
      " Yosys 0.70 (git sha1 28ba3cb92, Release, Clang /workspace/YoWASP/yosys/bin/clang++ 22.1.0)",
      "27. Executing ABC pass (technology mapping using ABC).",
      "ABC: + strash",
      "ABC RESULTS:               AND cells:        1",
      "design.v:3: ERROR: syntax error, unexpected ';'",
    ].join("\n");
    const out = brandText(log);
    expect(findBannedTerms(out)).toEqual([]);
    expect(out).not.toContain("Copyright");
    expect(out).toContain("design.v:3: ERROR: syntax error, unexpected ';'");
    expect(out).toContain("Executing gate-mapping pass (technology mapping)");
    expect(out).toContain(PRODUCT.synthesis);
  });

  it("renames the compiler and simulator in their messages", () => {
    const cases = [
      "ivl: design.v:4: error: Unknown module type: foo",
      "ivlpp: design.v:1: error: macro not defined",
      "Icarus Verilog version 13.0 (devel)",
      "VCD info: dumpfile wave.vcd opened for output.",
      "vvp: program.vvp: Unable to open input file.",
      "VVP Error: out of memory",
      "This browser couldn't run WebAssembly (wasm).",
      "iverilog: sorry: this is not supported yet",
    ];
    for (const c of cases) expect(findBannedTerms(brandText(c)), c).toEqual([]);
    expect(brandText("VCD info: dumpfile wave.vcd opened for output.")).toBe("VCD info: dumpfile wave.vcd opened for output.");
    expect(brandText("ivl: design.v:4: error: Unknown module type: foo")).toBe(`${PRODUCT.compiler}: design.v:4: error: Unknown module type: foo`);
  });

  it("is idempotent and leaves Verilog alone", () => {
    const v = "module and_gate(input a, input b, output y);\n  assign y = a & b; // AND\nendmodule";
    expect(brandText(v)).toBe(v);
    const once = brandText("Yosys stopped; Icarus Verilog vvp too");
    expect(brandText(once)).toBe(once);
  });

  it("gives downloaded files the names learners know, and changes nothing else", () => {
    const run = { id: "1", engine: PRODUCT.compiler, summary: { simulation: { engineId: "icarus-wasm", state: "completed" } }, configuration: { engine: "icarus-wasm", top: "tb" } };
    const out = brandEngineIds(run);
    expect(findBannedTerms(JSON.stringify(out))).toEqual([]);
    expect(out).toEqual({ ...run, summary: { simulation: { engineId: PRODUCT.simulator, state: "completed" } }, configuration: { engine: PRODUCT.simulator, top: "tb" } });
    expect(run.configuration.engine).toBe("icarus-wasm");
  });

  it("counts licence wording as a banned term, but not a lesson's licensed IP or the notices link", () => {
    for (const t of ["licences", "Third-party licences", "Chip Lab uses third-party software.", "Powered by X"]) expect(findBannedTerms(t), t).toEqual(["licence wording"]);
    for (const t of ["licensed IP cores", "Third-Party Notices"]) expect(findBannedTerms(t), t).toEqual([]);
  });

  it("has the same banned list as the build and browser checks", () => {
    const cjs = require(join(ROOT, "scripts/chip-lab/banned-terms.cjs")) as { BANNED_TERMS: { term: string; re: RegExp }[] };
    expect(cjs.BANNED_TERMS.map((b) => [b.term, b.re.source, b.re.flags])).toEqual(BANNED_TERMS.map((b) => [b.term, b.re.source, b.re.flags]));
  });
});

// ------------------------------------------------------------------------------------------------ real engines
const ivlDir = resolve(ROOT, `public/chip-lab/iverilog/${COMPILER_VERSION}`);
const haveIvl = ["ivl", "ivlpp", "vvp"].every((n) => existsSync(resolve(ivlDir, `${n}.wasm`)));
const load = (name: string): ModuleFactory => async (opts) => (await import(/* @vite-ignore */ pathToFileURL(resolve(ivlDir, `${name}.mjs`)).href)).default(opts);
const vvp: VvpFactory = async (opts, adjust) => {
  const mod = await import(/* @vite-ignore */ pathToFileURL(resolve(ivlDir, "vvp.mjs")).href);
  const bytes = new Uint8Array(readFileSync(resolve(ivlDir, "vvp.wasm")));
  return mod.default({
    ...opts,
    instantiateWasm(imports: WebAssembly.Imports, receive: (i: WebAssembly.Instance, m: WebAssembly.Module) => void) {
      adjust?.(imports);
      WebAssembly.instantiate(bytes, imports).then((r) => receive(r.instance, r.module));
      return {};
    },
  });
};
const shown = (o: unknown) => JSON.stringify(o, (k, v) => (k === "program" || k === "netlistJson" || k === "preAbcNetlistJson" || k === "preOptNetlistJson" || k === "script" ? undefined : v));

describe.skipIf(!haveIvl)("real compiler and simulator output, as shown", () => {
  const BAD = "module m(input a, output y)\n  assign y = a;\nendmodule\n";
  const MISSING = "module m(input a, output y);\n  foo u(.a(a));\nendmodule\n";
  it("compile errors name no third-party program", async () => {
    for (const text of [BAD, MISSING]) {
      const r = brandCompileResult(await compileWith({ ivlpp: load("ivlpp"), ivl: load("ivl") }, { files: [{ name: "design.v", text }], top: "m", generation: "2012" }));
      expect(r.outcome).toBe("failed");
      expect(r.diagnostics.length).toBeGreaterThan(0);
      expect(findBannedTerms(shown(r))).toEqual([]);
    }
  }, 60_000);
  it("simulation output and notes name no third-party program", async () => {
    const tb = "`timescale 1ns/1ps\nmodule tb; reg a = 0; wire y; m dut(.a(a), .y(y));\n initial begin $dumpfile(\"wave.vcd\"); $dumpvars(0, tb); #1 a = 1; #1 if (y !== 1) $display(\"FAIL\"); else $display(\"PASS\"); $finish; end\nendmodule\n";
    const design = "module m(input a, output y);\n  assign y = a;\nendmodule\n";
    const { result } = await simulateWith({ ivlpp: load("ivlpp"), ivl: load("ivl"), vvp }, { files: [{ name: "design.v", text: design }, { name: "tb.v", text: tb }], top: "tb", generation: "2005" }, {});
    const r = brandSimulationResult(result);
    expect(r.verdict.verdict).toBe("PASS");
    expect(findBannedTerms(shown(r))).toEqual([]);
  }, 60_000);
});

const yosysPkg = resolve(ROOT, "node_modules/@yowasp/yosys/gen/bundle.js");
describe.skipIf(!existsSync(yosysPkg))("real synthesis output, as shown", () => {
  it("the log, diagnostics and messages name no third-party program", async () => {
    const m = (await import(/* @vite-ignore */ yosysPkg)) as { runYosys: RunYosys };
    const run: RunYosys = (args, files, opts) => m.runYosys(args, files, { fetchProgress: () => {}, ...opts });
    const ok = brandSynthesisResult(await runFlow(run, { files: [{ name: "design.v", text: "module c(input clk, output reg [3:0] q);\nalways @(posedge clk) q <= q + 1;\nendmodule\n" }], top: "c", systemVerilog: false }));
    expect(ok.outcome).toBe("success");
    expect(ok.log.length).toBeGreaterThan(1000);
    const bad = brandSynthesisResult(await runFlow(run, { files: [{ name: "design.v", text: "module c(input a output y);\nendmodule\n" }], top: "c", systemVerilog: false }));
    expect(bad.outcome).toBe("failed");
    for (const r of [ok, bad]) expect(findBannedTerms(shown(r)), shown(r).slice(0, 400)).toEqual([]);
    // The netlist itself is data, never rewritten.
    expect(ok.netlistJson).toContain('"creator": "Yosys');
  }, 120_000);
});

// ------------------------------------------------------------------------------------------------ source text
const SOURCE_DIRS = ["src/components/chip-lab", "src/features/chip-lab", "src/app/chip-lab", "src/lib/chip-lab"];
/**
 * Internal strings that are not shown to learners: engine file names, paths, worker program ids, layout-engine option
 * keys, cache names, and the recorded tool versions kept as data in the generated template file (never displayed;
 * the panels show PRODUCT names). Anything else with a banned name fails.
 */
const INTERNAL: Record<string, RegExp[]> = {
  "src/app/chip-lab/licences/page.tsx": [/.*/], // the legal page (allowlisted on purpose)
  "src/lib/chip-lab/routes.ts": [/^\/chip-lab\/licences\/$/], // the legal page's address
  "src/features/chip-lab/branding.ts": [/.*/], // the rewrite rules themselves
  "src/features/chip-lab/compiler/compiler-types.ts": [/^\/chip-lab\/iverilog\/$/, /^Icarus Verilog$/],
  "src/features/chip-lab/compiler/compile.worker.ts": [/^ivl(pp)?$/],
  "src/features/chip-lab/compiler/wasm-loader.ts": [/^(ivlpp|ivl|vvp)$/, /^application\/wasm$/, /^\.wasm$/],
  "src/features/chip-lab/compiler/compile-core.ts": [/^\/(ivlpp\.flags|ivl\.conf|program\.vvp)$/, /^flag:DLL=vvp\.tgt$/, /^D:__ICARUS__=1$/],
  "src/features/chip-lab/simulation/simulation.worker.ts": [/^(ivlpp|ivl|vvp)$/],
  "src/features/chip-lab/simulation/simulate-core.ts": [/^\/\.semitree\/program\.vvp$/],
  "src/features/chip-lab/simulation/simulation-limits.ts": [/^_emscripten_resize_heap$/],
  "src/features/chip-lab/synthesis/synthesis-types.ts": [/^Yosys$/, /^, YoWASP $/, /^\/chip-lab\/yosys\/$/],
  "src/features/chip-lab/synthesis/wasm-cache.ts": [/^semitree-yosys-$/, /^application\/wasm$/, /^\.wasm$/],
  "src/features/chip-lab/engine/analysis/analysis-core.ts": [/^read_slang$/], // a command of the engine
  "src/features/chip-lab/engine/browser-compiler.ts": [/^icarus-wasm$/], // the adapter's id, kept with each run
  "src/features/chip-lab/sim-studio/sim-config.ts": [/^icarus-wasm$/], // the same, for the simulator
  "src/features/chip-lab/sim-studio/fixtures/node-engine.ts": [/.*/], // test code: loads the engine's files in Node
  "src/features/chip-lab/diagram/diagram-layout.ts": [/^elk\.[\w.]+$/],
  "src/features/chip-lab/templates/template-content.generated.ts": [/^Yosys \d[^\n]*YoWASP [\d.]+$/, /^Icarus Verilog s[\w-]+$/, /^LibreLane [^\n]+$/, /^SkyWater Sky130 PDK, [^\n]+$/],
  "src/features/chip-lab/project-workspace/pdfjs-modules.d.ts": [/^pdfjs-dist\/build\/pdf(\.worker)?\.min\.mjs$/], // module type declarations, never shown
};

function sourceFiles(): string[] {
  const out: string[] = [];
  const walk = (d: string) => {
    for (const n of readdirSync(d)) {
      const p = join(d, n);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.tsx?$/.test(n) && !/\.test\.tsx?$/.test(n)) out.push(p);
    }
  };
  for (const d of SOURCE_DIRS) walk(join(ROOT, d));
  return out;
}

/** String literals, template parts and JSX text: everything that could reach the screen. Comments and imports skipped. */
function shownStrings(file: string): { line: number; text: string }[] {
  const src = readFileSync(file, "utf8");
  const sf = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true, file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const out: { line: number; text: string }[] = [];
  const visit = (n: ts.Node) => {
    if (ts.isImportDeclaration(n) || ts.isExportDeclaration(n)) return;
    if (ts.isCallExpression(n) && n.expression.kind === ts.SyntaxKind.ImportKeyword) return;
    if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n) || ts.isTemplateHead(n) || ts.isTemplateMiddle(n) || ts.isTemplateTail(n) || ts.isJsxText(n)) {
      out.push({ line: sf.getLineAndCharacterOfPosition(n.getStart()).line + 1, text: n.text });
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return out;
}

describe("Chip Lab source text", () => {
  it("names no third-party program outside the listed internal identifiers", () => {
    const problems: string[] = [];
    for (const f of sourceFiles()) {
      const rel = relative(ROOT, f).split(sep).join("/");
      const allowed = INTERNAL[rel] ?? [];
      for (const s of shownStrings(f)) {
        if (!findBannedTerms(s.text).length) continue;
        if (allowed.some((re) => re.test(s.text))) continue;
        problems.push(`${rel}:${s.line}: ${s.text.replace(/\s+/g, " ").slice(0, 120)}`);
      }
    }
    expect(problems).toEqual([]);
  });

  it("panels show the Semitree names", () => {
    const read = (p: string) => readFileSync(join(ROOT, p), "utf8");
    expect(read("src/features/chip-lab/compiler/CompilePanel.tsx")).toContain("PRODUCT.compiler");
    expect(read("src/features/chip-lab/simulation/SimulatePanel.tsx")).toContain("PRODUCT.simulator");
    expect(read("src/features/chip-lab/synthesis/SynthesisPanel.tsx")).toContain("PRODUCT.synthesis");
    expect(read("src/features/chip-lab/diagram/GateDiagram.tsx")).toContain("PRODUCT.visualizer");
  });
});

describe("template text and layout pictures", () => {
  const dir = join(ROOT, "content/chip-lab/templates");
  const ids = readdirSync(dir).filter((d) => statSync(join(dir, d)).isDirectory());
  it("there are ten templates", () => expect(ids).toHaveLength(10));
  it("template guides, descriptions and code comments name no third-party program", () => {
    for (const id of ids) {
      for (const f of ["template.json", "design.v", "testbench.v"]) {
        const t = readFileSync(join(dir, id, f), "utf8");
        expect(findBannedTerms(t), `${id}/${f}`).toEqual([]);
      }
    }
  });
  it("the layout pictures' title, description and captions name no third-party program", () => {
    const pics = join(ROOT, "public/chip-lab/layouts");
    for (const f of readdirSync(pics).filter((n) => n.endsWith(".svg"))) {
      const svg = readFileSync(join(pics, f), "utf8");
      const texts = [...svg.matchAll(/<(title|desc|text)\b[^>]*>([^<]*)<\/\1>/g)].map((m) => m[2]).join("\n");
      expect(findBannedTerms(texts), f).toEqual([]);
    }
  });
});
