/**
 * Turns the editor's two tabs into a compile request: safe, unique file names the compiler will report back, and
 * the map from those names to tabs so a message can jump to the right one.
 */
import { SAFE_FILE_NAME } from "./compile-core";
import type { CompileRequest, SourceFile, VerilogGeneration } from "./compiler-types";
import { stripComments } from "./error-explainer";

export type TabKind = "design" | "testbench";

export interface TabFile {
  kind: TabKind;
  path: string;
  text: string;
}

export type CompileTarget = "design" | "testbench";

/** A file name the compiler accepts, from a saved path such as "rtl/And Gate.v". */
export function compileFileName(path: string, kind: TabKind, ext: ".v" | ".sv"): string {
  const base = (path.split("/").pop() || "").replace(/[^A-Za-z0-9_.-]/g, "_").replace(/^[.-]+/, "");
  const withExt = /\.(v|sv|vh|svh)$/i.test(base) ? base : `${base || kind}${ext}`;
  const name = withExt.slice(-100);
  return SAFE_FILE_NAME.test(name) ? name : `${kind}${ext}`;
}

/** Module names declared in a file, in order (comments ignored). Only used to offer a top-level module. */
export function moduleNames(text: string): string[] {
  const out: string[] = [];
  const re = /\b(?:module|macromodule)\s+([A-Za-z_][A-Za-z0-9_$]*)/g;
  const code = stripComments(text);
  let m: RegExpExecArray | null;
  while ((m = re.exec(code))) out.push(m[1]);
  return out;
}

export interface BuiltRequest {
  request: CompileRequest;
  /** Compiler file name -> tab. */
  tabs: Record<string, TabKind>;
}

/**
 * Design only: compiles the Design tab, starting from `top`.
 * Design + testbench: compiles both, starting from the testbench's first module.
 */
export function buildRequest(files: TabFile[], target: CompileTarget, top: string, systemVerilog: boolean): BuiltRequest {
  const ext = systemVerilog ? ".sv" : ".v";
  const generation: VerilogGeneration = systemVerilog ? "2012" : "2005";
  const chosen = files.filter((f) => target === "testbench" || f.kind === "design");
  const tabs: Record<string, TabKind> = {};
  const sources: SourceFile[] = [];
  for (const f of chosen) {
    let name = compileFileName(f.path, f.kind, ext);
    if (tabs[name]) name = `${f.kind}_${name}`.slice(-100);
    tabs[name] = f.kind;
    sources.push({ name, text: f.text });
  }
  const tb = files.find((f) => f.kind === "testbench");
  const designTop = top || moduleNames(files.find((f) => f.kind === "design")?.text ?? "")[0];
  const tbTop = tb ? moduleNames(tb.text)[0] : undefined;
  return { request: { files: sources, top: target === "testbench" ? tbTop || `${top}_tb` : designTop, generation }, tabs };
}
