/**
 * Maps a saved Chip Lab design's files ({ path: text }) to the editor's Design and Testbench tabs, and back.
 * Files the editor doesn't show are kept untouched when saving.
 */
import type { EditorFiles, EditorLanguage } from "./editor-types";
import { starterFile } from "./starter-templates";

const EXT: Record<EditorLanguage, string> = { verilog: "v", systemverilog: "sv", vhdl: "vhd" };

/** A testbench by name: foo_tb.v, tb_foo.v, foo-tb.sv, testbench.v, foo_testbench.vhd. */
export function isTestbenchPath(path: string): boolean {
  const base = path.split("/").pop() ?? path;
  return /(^|[_\-.])tb([_\-.]|$)|testbench/i.test(base);
}

export function editorLanguage(language: string | null | undefined): EditorLanguage {
  return language === "systemverilog" || language === "vhdl" ? language : "verilog";
}

/**
 * The editor's two files from a saved design. A design without a testbench gets the starter testbench, under a
 * new path that is only written to the account when the user saves.
 */
export function splitDesignFiles(files: unknown, lang: EditorLanguage, top: string): EditorFiles {
  const f = files && typeof files === "object" ? (files as Record<string, unknown>) : {};
  const paths = Object.keys(f)
    // Only source files: a workspace project also keeps headers, notes and its settings file (chiplab.project.json).
    .filter((p) => typeof f[p] === "string" && /\.(v|sv|vhd|vhdl)$/i.test(p))
    .sort();
  const designPath = paths.find((p) => !isTestbenchPath(p)) ?? `${top}.${EXT[lang]}`;
  const tbPath = paths.find((p) => isTestbenchPath(p)) ?? `${top}_tb.${EXT[lang]}`;
  return {
    design: { path: designPath, text: typeof f[designPath] === "string" ? (f[designPath] as string) : "" },
    testbench: { path: tbPath, text: typeof f[tbPath] === "string" ? (f[tbPath] as string) : starterFile("testbench", lang, top) },
  };
}

/** The design's files after an edit: the two editor files replaced, every other file kept as it was. */
export function mergeDesignFiles(original: unknown, edited: EditorFiles): Record<string, string> {
  const out: Record<string, string> = {};
  if (original && typeof original === "object")
    for (const [k, v] of Object.entries(original as Record<string, unknown>)) if (typeof v === "string") out[k] = v;
  out[edited.design.path] = edited.design.text;
  out[edited.testbench.path] = edited.testbench.text;
  return out;
}

export function sameFiles(a: EditorFiles, b: EditorFiles): boolean {
  return a.design.path === b.design.path && a.design.text === b.design.text && a.testbench.path === b.testbench.path && a.testbench.text === b.testbench.text;
}
