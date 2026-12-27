/**
 * The HDL workspace's project model: a Chip Lab design is a project of text files in folders.
 *
 * Storage is unchanged from Chip Lab Phase 7: a design row's `files` map ({ "<path>": "<text>" }). The project's
 * settings (top module, include folders, macros, simulation settings, empty folders) are one more file in that map,
 * chiplab.project.json, so version history, share links, duplicates and ZIP exports carry them without any schema
 * change. The workspace hides that file from the explorer and edits it through the settings panel.
 *
 * File kinds come from the extension, never from guessing at the text:
 *   .v  Verilog source          .vh  Verilog include (header)
 *   .sv SystemVerilog source    .svh SystemVerilog include (header)
 *   .md / .txt  specification or notes
 *   .json       data or configuration
 *   .tcl        a tool script, kept as text only: Chip Lab never runs it
 * A Verilog or SystemVerilog source whose name follows the testbench naming rule (foo_tb.v, tb_foo.sv,
 * testbench.v; the same rule the classic editor and the database use) is a testbench.
 */
import { isSafePath } from "../compiler/compile-core";
import { DEFAULT_EXTRAS, movedSimulations, parseExtras, parseSimulations, type DefaultSimulationExtras, type SimConfig } from "../sim-studio/sim-config";
import { LONGEST_RUN_SECONDS } from "../simulation/simulation-limits";
import { place } from "../platform/words";
import type { WarningLevel } from "../compiler/compiler-types";

export const PROJECT_FILE = "chiplab.project.json";
/** Same limits as the account (migration 18) and the compiler. The Mac app has its own disk (desktop/src-tauri/src/folder.rs). */
export const MAX_PROJECT_FILES = place.offline ? 1_000 : 64;
export const MAX_FILE_CHARS = 500_000;
/**
 * A saved project's files together, in bytes of UTF-8 text. The database refuses a `files` value over 1 MiB as
 * written (migration 18 checks pg_column_size before compression), so this leaves room for file names and settings
 * (supabase/tests/017 saves a 1,000,000-byte, 64-file project and refuses a larger one). Until Phase 6 the browser
 * allowed 1,500,000 characters, which the database could refuse.
 */
export const MAX_PROJECT_BYTES = place.offline ? 10_000_000 : 1_000_000;
/** The same, to read. */
export const MAX_PROJECT_SIZE = place.offline ? "10 MB" : "1 MB";
/** @deprecated The old character limit, larger than the database allows; use MAX_PROJECT_BYTES. Kept for reference. */
export const MAX_PROJECT_CHARS = 1_500_000;

const utf8 = new TextEncoder();
/** Bytes of UTF-8 text in a project's files (what MAX_PROJECT_BYTES limits). */
export function projectBytes(files: Record<string, string>): number {
  let n = 0;
  for (const t of Object.values(files)) n += utf8.encode(t).length;
  return n;
}

export type FileLanguage = "verilog" | "systemverilog" | "vhdl" | "markdown" | "json" | "tcl" | "text";
export type FileRole = "source" | "testbench" | "include" | "spec" | "config" | "other";

export const LANGUAGE_LABEL: Record<FileLanguage, string> = {
  verilog: "Verilog",
  systemverilog: "SystemVerilog",
  vhdl: "VHDL",
  markdown: "Markdown",
  json: "JSON",
  tcl: "Tcl script (kept as text, never run)",
  text: "Text",
};

export const ROLE_LABEL: Record<FileRole, string> = {
  source: "Source",
  testbench: "Testbench",
  include: "Include file",
  spec: "Specification",
  config: "Project settings",
  other: "Other",
};

/** Extensions a learner can create in the workspace, with what each is for. */
export const NEW_FILE_TYPES: { ext: string; label: string }[] = [
  { ext: "v", label: "Verilog source (.v)" },
  { ext: "sv", label: "SystemVerilog source (.sv)" },
  { ext: "vh", label: "Verilog include (.vh)" },
  { ext: "svh", label: "SystemVerilog include (.svh)" },
  { ext: "md", label: "Specification (.md)" },
  { ext: "txt", label: "Notes (.txt)" },
  { ext: "json", label: "Data or configuration (.json)" },
  { ext: "tcl", label: "Tcl script, kept as text (.tcl)" },
];

const ext = (path: string) => {
  const base = path.split("/").pop() ?? path;
  const i = base.lastIndexOf(".");
  return i > 0 ? base.slice(i + 1).toLowerCase() : "";
};

export function languageOf(path: string): FileLanguage {
  switch (ext(path)) {
    case "v":
    case "vh":
    case "vlog":
      return "verilog";
    case "sv":
    case "svh":
      return "systemverilog";
    case "vhd":
    case "vhdl":
      return "vhdl";
    case "md":
      return "markdown";
    case "json":
      return "json";
    case "tcl":
      return "tcl";
    default:
      return "text";
  }
}

export const isHdl = (path: string) => {
  const l = languageOf(path);
  return l === "verilog" || l === "systemverilog";
};
export const isHeader = (path: string) => ext(path) === "vh" || ext(path) === "svh";
export const isSystemVerilog = (path: string) => languageOf(path) === "systemverilog";

/** foo_tb.v, tb_foo.sv, foo-tb.v, testbench.v (same rule as the classic editor and chip_lab_is_testbench()). */
export function isTestbenchName(path: string): boolean {
  const base = path.split("/").pop() ?? path;
  return /(^|[_\-.])tb([_\-.]|$)|testbench/i.test(base);
}

export function roleOf(path: string): FileRole {
  if (path === PROJECT_FILE) return "config";
  if (isHeader(path)) return "include";
  const l = languageOf(path);
  if (l === "verilog" || l === "systemverilog" || l === "vhdl") return isTestbenchName(path) ? "testbench" : "source";
  if (l === "markdown" || ext(path) === "txt") return "spec";
  return "other";
}

// ---------------------------------------------------------------------------------------------- settings

export type Generation = "auto" | "2005" | "2012";

/** What a project is written in. "mixed" holds both .v and .sv sources, compiled together as SystemVerilog. */
export type ProjectType = "verilog" | "systemverilog" | "mixed";

export const PROJECT_TYPES: { value: ProjectType; label: string }[] = [
  { value: "verilog", label: "Verilog Design" },
  { value: "systemverilog", label: "SystemVerilog Design" },
  { value: "mixed", label: "Mixed Verilog and SystemVerilog Design" },
];

/** The project's settings, kept in chiplab.project.json. Every field has a safe default. */
export interface ProjectConfig {
  version: 1;
  /** The project type chosen when it was made. Empty (older designs): worked out from the files. */
  projectType: ProjectType | "";
  /** Folders kept even when empty (folders with files need no entry). */
  folders: string[];
  /**
   * Top-level design module, for Compile. A name set here is always the one compiled, even if no file declares it
   * (the compiler then says so). Empty: worked out from the files, see designTop().
   */
  top: string;
  /** Testbench file to simulate (a path). Empty: the first testbench file. */
  testbench: string;
  /** Top-level testbench module. Empty: the first module of the testbench file. */
  testbenchTop: string;
  /** Language standard: auto (SystemVerilog-2012 when any .sv/.svh file is compiled, else Verilog-2005). */
  generation: Generation;
  /** Which optional warnings Compile reports. */
  warnings: WarningLevel;
  /** RTL analysis rules switched off for this project (rule ids). */
  analysisOff: string[];
  /** Simulation Studio's named configurations. The Default Simulation isn't listed: it is the settings above. */
  simulations: SimConfig[];
  /** The selected configuration's id. "" : the Default Simulation. */
  simulation: string;
  /** What the Default Simulation has besides the settings above. */
  defaultSimulation: DefaultSimulationExtras;
  /** Source files left out of Compile and Run (paths), e.g. an older version of a module kept for reference. */
  exclude: string[];
  /** Folders searched by `include, besides the including file's own folder and the project root. */
  includeDirs: string[];
  /** `define macros set before the first file. */
  defines: Record<string, string>;
  /** Parameter overrides of the design top (Compile), "PARAM" or "inst.PARAM" -> value. */
  parameters: Record<string, string>;
  /** Parameter overrides of the testbench top (Run testbench), "PARAM", or "dut.PARAM" for an instance inside it -> value. */
  simParameters: Record<string, string>;
  /** Run-time plusargs, e.g. "+SEED=5". */
  plusargs: string[];
  /** Simulated-time limit; null = the Chip Lab maximum. */
  simTimeLimit: { value: number; unit: "ns" | "us" | "ms" } | null;
  /** Wall-clock limit for one run, seconds (5–60). */
  runTimeoutSec: number;
}

export const DEFAULT_CONFIG: ProjectConfig = {
  version: 1,
  projectType: "",
  folders: [],
  top: "",
  testbench: "",
  testbenchTop: "",
  generation: "auto",
  warnings: "standard",
  analysisOff: [],
  simulations: [],
  simulation: "",
  defaultSimulation: DEFAULT_EXTRAS,
  exclude: [],
  includeDirs: [],
  defines: {},
  parameters: {},
  simParameters: {},
  plusargs: [],
  simTimeLimit: null,
  runTimeoutSec: 15,
};

const UNIT_S = { ns: 1e-9, us: 1e-6, ms: 1e-3 } as const;
export const simLimitSeconds = (c: ProjectConfig): number | undefined => (c.simTimeLimit ? c.simTimeLimit.value * UNIT_S[c.simTimeLimit.unit] : undefined);

const str = (v: unknown, max = 200) => (typeof v === "string" ? v.slice(0, max) : "");
const strMap = (v: unknown): Record<string, string> => {
  const out: Record<string, string> = {};
  if (v && typeof v === "object" && !Array.isArray(v))
    for (const [k, x] of Object.entries(v as Record<string, unknown>).slice(0, 64)) if (typeof x === "string" || typeof x === "number") out[k.slice(0, 130)] = String(x).slice(0, 200);
  return out;
};
const strList = (v: unknown, max = 64) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string").slice(0, max).map((x) => x.slice(0, 200)) : []);

/** Reads chiplab.project.json; anything missing or malformed falls back to the default (never throws). */
export function parseConfig(text: string | undefined | null): ProjectConfig {
  if (!text) return { ...DEFAULT_CONFIG };
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ...DEFAULT_CONFIG };
  }
  if (!raw || typeof raw !== "object") return { ...DEFAULT_CONFIG };
  const r = raw as Record<string, unknown>;
  const lim = r.simTimeLimit as { value?: unknown; unit?: unknown } | null | undefined;
  const unit = lim && (lim.unit === "ns" || lim.unit === "us" || lim.unit === "ms") ? lim.unit : null;
  const value = lim && typeof lim.value === "number" && Number.isFinite(lim.value) && lim.value > 0 ? lim.value : null;
  const tmo = typeof r.runTimeoutSec === "number" && Number.isFinite(r.runTimeoutSec) ? Math.round(r.runTimeoutSec) : DEFAULT_CONFIG.runTimeoutSec;
  return {
    version: 1,
    projectType: r.projectType === "verilog" || r.projectType === "systemverilog" || r.projectType === "mixed" ? r.projectType : "",
    folders: strList(r.folders).filter(isSafePath),
    top: str(r.top, 128),
    testbench: str(r.testbench, 128),
    testbenchTop: str(r.testbenchTop, 128),
    generation: r.generation === "2005" || r.generation === "2012" ? r.generation : "auto",
    warnings: r.warnings === "minimal" || r.warnings === "detailed" ? r.warnings : "standard",
    analysisOff: strList(r.analysisOff, 32),
    simulations: parseSimulations(r.simulations),
    simulation: str(r.simulation, 40),
    defaultSimulation: parseExtras(r.defaultSimulation),
    exclude: strList(r.exclude),
    includeDirs: strList(r.includeDirs, 16),
    defines: strMap(r.defines),
    parameters: strMap(r.parameters),
    simParameters: strMap(r.simParameters),
    plusargs: strList(r.plusargs, 32),
    simTimeLimit: unit && value ? { value, unit } : null,
    runTimeoutSec: Math.min(LONGEST_RUN_SECONDS, Math.max(5, tmo)),
  };
}

/** chiplab.project.json text: stable key order and 2-space indent, so a version diff stays readable. */
export function serializeConfig(c: ProjectConfig): string {
  const out: ProjectConfig = { ...DEFAULT_CONFIG, ...c, version: 1 };
  return `${JSON.stringify(out, null, 2)}\n`;
}

// ---------------------------------------------------------------------------------------------- paths and tree

/** Why a new file or folder path isn't allowed, or null. `existing` are the project's paths (files and folders). */
export function pathProblem(path: string, existingFiles: string[], existingFolders: string[], kind: "file" | "folder"): string | null {
  const p = path.trim();
  if (!p) return "Type a name.";
  if (p.length > 128) return "Names and folders together can be 128 characters at most.";
  if (!isSafePath(p)) return "Use letters, digits, _ . and - (folders separated by /). Names can't start with . or -.";
  if (p === PROJECT_FILE) return `${PROJECT_FILE} is reserved for the project's settings.`;
  const lower = p.toLowerCase();
  if (existingFiles.some((f) => f.toLowerCase() === lower) || existingFolders.some((f) => f.toLowerCase() === lower)) return "Something with that name already exists here.";
  // A file can't sit where a folder is, or inside a file.
  const parts = p.split("/");
  for (let i = 1; i < parts.length; i++) if (existingFiles.includes(parts.slice(0, i).join("/"))) return `${parts.slice(0, i).join("/")} is a file, not a folder.`;
  if (kind === "file") {
    if (!ext(p)) return "Add an extension, such as .v, .sv, .vh, .svh or .md.";
    if (existingFolders.some((f) => f.startsWith(`${p}/`)) || existingFiles.some((f) => f.startsWith(`${p}/`))) return "A folder already has that name.";
  }
  return null;
}

export interface TreeNode {
  name: string;
  path: string;
  kind: "folder" | "file";
  children: TreeNode[];
}

/** The explorer tree: folders first, then files, each alphabetically. The settings file is left out. */
export function buildTree(files: string[], folders: string[]): TreeNode[] {
  const root: TreeNode = { name: "", path: "", kind: "folder", children: [] };
  const folderNode = (path: string): TreeNode => {
    if (!path) return root;
    const parent = folderNode(path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "");
    let n = parent.children.find((c) => c.kind === "folder" && c.path === path);
    if (!n) {
      n = { name: path.split("/").pop()!, path, kind: "folder", children: [] };
      parent.children.push(n);
    }
    return n;
  };
  for (const f of folders) folderNode(f);
  for (const f of files) {
    if (f === PROJECT_FILE) continue;
    const dir = f.includes("/") ? f.slice(0, f.lastIndexOf("/")) : "";
    folderNode(dir).children.push({ name: f.split("/").pop()!, path: f, kind: "file", children: [] });
  }
  const sort = (n: TreeNode) => {
    n.children.sort((a, b) => (a.kind !== b.kind ? (a.kind === "folder" ? -1 : 1) : a.name.localeCompare(b.name, "en", { numeric: true })));
    n.children.forEach(sort);
  };
  sort(root);
  return root.children;
}

/** Every folder that holds files or was created empty, sorted. */
export function allFolders(files: string[], folders: string[]): string[] {
  const set = new Set<string>(folders);
  for (const f of files) {
    const parts = f.split("/");
    for (let i = 1; i < parts.length; i++) set.add(parts.slice(0, i).join("/"));
  }
  return [...set].sort();
}

/** Renames a file or folder (every file under it) in a files map. Returns the new map, or a reason it can't. */
export function renamePath(files: Record<string, string>, folders: string[], from: string, to: string, kind: "file" | "folder"): { files: Record<string, string>; folders: string[] } | string {
  if (from === to) return { files, folders };
  const others = Object.keys(files).filter((p) => (kind === "file" ? p !== from : !p.startsWith(`${from}/`)));
  const otherFolders = allFolders(others, folders.filter((f) => f !== from && !f.startsWith(`${from}/`)));
  const problem = pathProblem(to, others, otherFolders, kind);
  if (problem) return problem;
  const out: Record<string, string> = {};
  for (const [p, t] of Object.entries(files)) {
    if (kind === "file" ? p === from : p.startsWith(`${from}/`)) {
      const np = kind === "file" ? to : `${to}${p.slice(from.length)}`;
      if (!isSafePath(np)) return `${np} would be too long or not a valid name.`;
      out[np] = t;
    } else out[p] = t;
  }
  const nextFolders = folders.map((f) => (f === from || f.startsWith(`${from}/`) ? `${to}${f.slice(from.length)}` : f));
  return { files: out, folders: kind === "folder" && !nextFolders.includes(to) ? [...nextFolders, to] : nextFolders };
}

export const baseName = (path: string) => path.split("/").pop() ?? path;
export const folderOf = (path: string) => (path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "");

/** Is `path` the file `target`, or inside the folder `target`? */
export const isUnder = (path: string, target: string, kind: "file" | "folder") => (kind === "file" ? path === target : path === target || path.startsWith(`${target}/`));

/** A free path near this one, keeping the folder and extension: rtl/alu.v -> rtl/alu_copy.v, rtl/alu_copy2.v. */
export function freePath(path: string, taken: Iterable<string>, suffix = "copy"): string {
  const used = new Set([...taken].map((p) => p.toLowerCase()));
  const dir = folderOf(path);
  const base = baseName(path);
  const dot = base.lastIndexOf(".");
  const tail = dot > 0 ? base.slice(dot) : "";
  const stem = dot > 0 ? base.slice(0, dot) : base;
  for (let n = 1; ; n++) {
    const end = `_${suffix}${n > 1 ? n : ""}${tail}`;
    const room = 128 - (dir ? dir.length + 1 : 0) - end.length;
    const p = `${dir ? `${dir}/` : ""}${stem.slice(0, Math.max(1, room))}${end}`;
    if (!used.has(p.toLowerCase())) return p;
  }
}

/** The project type: the one chosen, else what the files (then the design row's language) say. */
export function projectTypeOf(config: ProjectConfig, files: string[], language?: string | null): ProjectType {
  if (config.projectType) return config.projectType;
  const hdl = files.filter(isHdl);
  const sv = hdl.some(isSystemVerilog);
  const v = hdl.some((p) => !isSystemVerilog(p));
  if (sv && v) return "mixed";
  if (sv) return "systemverilog";
  if (v) return "verilog";
  return language === "systemverilog" ? "systemverilog" : "verilog";
}

/** Follows a rename or move of a file or folder through the settings that name paths. */
export function movedConfig(c: ProjectConfig, from: string, to: string, kind: "file" | "folder", folders: string[]): ProjectConfig {
  const m = (p: string) => (p && isUnder(p, from, kind) ? `${to}${p.slice(from.length)}` : p);
  return { ...c, folders, testbench: m(c.testbench), exclude: c.exclude.map(m), includeDirs: kind === "folder" ? c.includeDirs.map(m) : c.includeDirs, simulations: movedSimulations(c.simulations, m, kind === "folder"), defaultSimulation: { ...c.defaultSimulation, testbenches: c.defaultSimulation.testbenches.map(m) } };
}

/** The settings once a file or folder is deleted: nothing left pointing at a path that is gone. */
export function configAfterDelete(c: ProjectConfig, path: string, kind: "file" | "folder"): ProjectConfig {
  const gone = (p: string) => !!p && isUnder(p, path, kind);
  return {
    ...c,
    folders: c.folders.filter((f) => !gone(f)),
    exclude: c.exclude.filter((p) => !gone(p)),
    includeDirs: kind === "folder" ? c.includeDirs.filter((d) => !gone(d)) : c.includeDirs,
    ...(gone(c.testbench) ? { testbench: "", testbenchTop: "" } : {}),
    // Named simulations keep the missing path on purpose: running one then says which file is gone, instead of quietly
    // running something else.
    defaultSimulation: { ...c.defaultSimulation, testbenches: c.defaultSimulation.testbenches.filter((p) => !gone(p)) },
  };
}

/** A starting text for a new file of this path. */
export function newFileText(path: string): string {
  const base = (path.split("/").pop() ?? "new").replace(/\.[^.]*$/, "");
  const name = /^[A-Za-z_][A-Za-z0-9_]*$/.test(base) ? base : "new_module";
  switch (ext(path)) {
    case "v":
      return isTestbenchName(path)
        ? `\`timescale 1ns/1ps\n\nmodule ${name};\n\n    initial begin\n        // Drive inputs, check outputs, then finish.\n        $finish;\n    end\n\nendmodule\n`
        : `module ${name} (\n    input  wire clk,\n    input  wire rst,\n    output reg  done\n);\n\n    always @(posedge clk) begin\n        if (rst) done <= 1'b0;\n    end\n\nendmodule\n`;
    case "sv":
      return isTestbenchName(path)
        ? `\`timescale 1ns/1ps\n\nmodule ${name};\n\n    initial begin\n        // Drive inputs, check outputs, then finish.\n        $finish;\n    end\n\nendmodule\n`
        : `module ${name} (\n    input  logic clk,\n    input  logic rst,\n    output logic done\n);\n\n    always_ff @(posedge clk) begin\n        if (rst) done <= 1'b0;\n    end\n\nendmodule\n`;
    case "vh":
    case "svh": {
      const guard = `${name.toUpperCase()}_${ext(path).toUpperCase()}`;
      return `\`ifndef ${guard}\n\`define ${guard}\n\n// Shared definitions, pulled in with \`include "${path.split("/").pop()}"\n\n\`endif\n`;
    }
    case "md":
      return `# ${base}\n\n## Purpose\n\n## Interface\n\n| Signal | Direction | Width | Description |\n| --- | --- | --- | --- |\n\n## Behaviour\n`;
    case "json":
      return "{}\n";
    default:
      return "";
  }
}

/** The folders a blank project starts with: sources, headers, testbenches, configuration and documents. */
export const STARTER_FOLDERS = ["config", "docs", "include", "rtl", "tb"];
