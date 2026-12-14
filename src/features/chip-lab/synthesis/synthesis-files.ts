/**
 * Builds a synthesis request from the editor's tabs: the Design tab only. The testbench is simulation code and is
 * never sent to synthesis.
 */
import { compileFileName, moduleNames, type TabFile, type TabKind } from "../compiler/compile-files";
import type { SynthesisRequest } from "./synthesis-types";

export interface BuiltSynthesis {
  request: SynthesisRequest;
  /** Yosys file name -> tab, so a message can jump to the right line. */
  tabs: Record<string, TabKind>;
  /** Modules declared in the design, for the top-module choice. */
  modules: string[];
}

export function buildSynthesisRequest(files: TabFile[], top: string, systemVerilog: boolean): BuiltSynthesis {
  const design = files.filter((f) => f.kind === "design");
  const ext = systemVerilog ? ".sv" : ".v";
  const tabs: Record<string, TabKind> = {};
  const sources = design.map((f) => {
    let name = compileFileName(f.path, f.kind, ext);
    if (tabs[name]) name = `design_${name}`.slice(-100);
    tabs[name] = "design";
    return { name, text: f.text };
  });
  const modules = design.flatMap((f) => moduleNames(f.text));
  const chosen = top && modules.includes(top) ? top : modules[0] ?? top;
  return { request: { files: sources, top: chosen, systemVerilog }, tabs, modules };
}
