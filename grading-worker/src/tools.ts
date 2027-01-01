/** The same Icarus Verilog programs that run in Chip Lab (public/chip-lab/iverilog), loaded from disk, with a limit on the memory of each. */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import type { ModuleFactory, ModuleOptions } from "../../src/features/chip-lab/compiler/compile-core";
import { enlargeStack } from "../../src/features/chip-lab/compiler/wasm-stack";
import type { SimToolchain } from "../../src/features/chip-lab/simulation/simulate-core";
import { capMemory } from "../../src/features/chip-lab/simulation/simulation-limits";

/** For the preprocessor and the compiler; the simulator has its own (SIM_LIMITS). */
const COMPILER_MEMORY = 384 * 1024 * 1024;

export class OutOfMemory extends Error {}

export function loadTools(dir: string): SimToolchain & { memoryHit(): boolean } {
  let hit = false;
  const compiled = new Map<string, WebAssembly.Module>();
  const make = (tool: "ivlpp" | "ivl" | "vvp") => async (opts: ModuleOptions, adjust?: (imports: WebAssembly.Imports) => void) => {
    const factory = ((await import(pathToFileURL(join(dir, `${tool}.mjs`)).href)) as { default: ModuleFactory }).default;
    if (!compiled.has(tool)) compiled.set(tool, new WebAssembly.Module(readFileSync(join(dir, `${tool}.wasm`))));
    const wasm = compiled.get(tool)!;
    return factory({
      ...opts,
      locateFile: (f) => join(dir, f),
      instantiateWasm(imports, receive) {
        adjust?.(imports);
        if (tool !== "vvp") capMemory(imports, COMPILER_MEMORY, () => (hit = true));
        const instance = new WebAssembly.Instance(wasm, imports);
        enlargeStack(tool, instance);
        receive(instance, wasm);
        return {};
      },
    });
  };
  return { ivlpp: make("ivlpp"), ivl: make("ivl"), vvp: make("vvp"), memoryHit: () => hit };
}
