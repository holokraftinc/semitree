/**
 * Chip Lab Phase 8: runs every starter template in content/chip-lab/templates/ through the same real tools the
 * browser uses (Icarus Verilog wasm for compile + simulate, the pinned YoWASP Yosys for synthesis) and records the
 * synthesis statistics in <template>/synthesis.json. Nothing is typed in by hand.
 *
 *   npm run chip-lab:verify-templates            # verify and (re)write synthesis.json
 *   npm run chip-lab:verify-templates -- --check # verify only; exit 1 if a recorded file is out of date
 *
 * Afterwards run `npm run chip-lab:templates` to rebuild the generated TypeScript the site imports.
 */
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import type { ModuleFactory } from "../../src/features/chip-lab/compiler/compile-core";
import { compileWith } from "../../src/features/chip-lab/compiler/compile-core";
import { COMPILER_NAME, COMPILER_VERSION } from "../../src/features/chip-lab/compiler/compiler-types";
import { simulateWith, type SimToolchain, type VvpFactory } from "../../src/features/chip-lab/simulation/simulate-core";
import { runFlow, type RunYosys } from "../../src/features/chip-lab/synthesis/synth-core";
import { YOSYS_LABEL } from "../../src/features/chip-lab/synthesis/synthesis-types";
import { synthesisSummary } from "../../src/features/chip-lab/templates/template-schema";

const root = resolve(import.meta.dirname, "../..");
const contentDir = resolve(root, "content/chip-lab/templates");
const ivlDir = resolve(root, `public/chip-lab/iverilog/${COMPILER_VERSION}`);
const check = process.argv.includes("--check");

const load = (name: string): ModuleFactory => async (opts) => (await import(pathToFileURL(resolve(ivlDir, `${name}.mjs`)).href)).default(opts);
let vvpBytes: Uint8Array<ArrayBuffer> | null = null;
const vvp: VvpFactory = async (opts, adjust) => {
  const mod = await import(pathToFileURL(resolve(ivlDir, "vvp.mjs")).href);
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

const yosysPkg = resolve(root, "node_modules/@yowasp/yosys/gen/bundle.js");
if (!existsSync(yosysPkg)) throw new Error("Run npm ci first: @yowasp/yosys is missing.");
const yosys = (await import(pathToFileURL(yosysPkg).href)) as { runYosys: RunYosys };
const runYosys: RunYosys = (args, files, opts) => yosys.runYosys(args, files, { fetchProgress: () => {}, ...opts });

let failures = 0;
const rows: string[] = [];
for (const id of readdirSync(contentDir).sort()) {
  const dir = resolve(contentDir, id);
  if (!existsSync(resolve(dir, "template.json"))) continue;
  const meta = JSON.parse(readFileSync(resolve(dir, "template.json"), "utf8")) as { top: string };
  const design = readFileSync(resolve(dir, "design.v"), "utf8");
  const testbench = readFileSync(resolve(dir, "testbench.v"), "utf8");
  const files = [
    { name: "design.v", text: design },
    { name: "testbench.v", text: testbench },
  ];

  const compiled = await compileWith(tools, { files, top: `${meta.top}_tb`, generation: "2005" });
  const warnings = compiled.diagnostics.filter((d) => d.severity !== "info");
  const { result: sim } = await simulateWith(tools, { files, top: `${meta.top}_tb`, generation: "2005" });
  const syn = await runFlow(runYosys, { files: [{ name: "design.v", text: design }], top: meta.top, systemVerilog: false });

  const ok = compiled.outcome === "success" && warnings.length === 0 && sim.verdict.verdict === "PASS" && sim.verdict.failed === 0 && syn.outcome === "success" && !!syn.statistics;
  if (!ok) {
    failures++;
    console.error(`\n✗ ${id}: compile=${compiled.outcome} (${warnings.map((w) => w.raw).join(" | ")}) sim=${sim.verdict.verdict} passed=${sim.verdict.passed} failed=${sim.verdict.failed} synth=${syn.outcome}`);
    console.error(sim.stdout.slice(0, 2000));
    if (syn.outcome !== "success") console.error(syn.log.slice(-2000));
    continue;
  }
  const summary = synthesisSummary(syn.statistics!, YOSYS_LABEL);
  const recorded = {
    tool: YOSYS_LABEL,
    simulator: `${COMPILER_NAME} ${COMPILER_VERSION}`,
    simulation: { verdict: sim.verdict.verdict, passed: sim.verdict.passed, failed: sim.verdict.failed },
    ...summary,
  };
  const path = resolve(dir, "synthesis.json");
  const text = JSON.stringify(recorded, null, 2) + "\n";
  if (check) {
    if (!existsSync(path) || readFileSync(path, "utf8") !== text) {
      failures++;
      console.error(`✗ ${id}: synthesis.json is out of date. Run npm run chip-lab:verify-templates.`);
    }
  } else writeFileSync(path, text);
  rows.push(`✓ ${id.padEnd(24)} compile ok · sim ${sim.verdict.verdict} (${sim.verdict.passed} PASS) · ${summary.gates} gates, ${summary.flipFlops} flip-flops, ${summary.totalCells} cells`);
}
console.log(rows.join("\n"));
if (failures) {
  console.error(`\n${failures} template(s) failed.`);
  process.exit(1);
}
