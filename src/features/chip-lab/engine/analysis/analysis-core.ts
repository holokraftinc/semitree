/**
 * Runs the RTL analysis with a given `runYosys` and turns what it reported into findings. Shared by the worker and the
 * Node tests, which run the same real engine.
 *
 *   1. read_slang (the SystemVerilog front end built into the pinned Yosys) reads and elaborates the design with all
 *      its warnings on, and writes its diagnostics as JSON (file, line, column and the warning's name).
 *   2. check finds conflicting drivers, undriven wires and logic loops in the elaborated netlist.
 *   3. write_json writes that netlist, which is searched for latches and for signals nothing reads.
 *
 * No optimisation, mapping or simulation is done, and the netlist is thrown away: this is not a synthesis result.
 *
 * Nothing a learner types reaches the command line unchecked: file names, folders, the top module and parameters are
 * restricted to safe characters, and macros are passed in a file, never as arguments.
 */
import { isSafePath, validateRequest } from "../../compiler/compile-core";
import type { RunYosys, Tree } from "../../synthesis/synth-core";
import { IGNORED_OPTIONS, ruleForOption } from "./analysis-rules";
import { ANALYSIS_LIMITS, type AnalysisFinding, type AnalysisRequest, type AnalysisResult } from "./analysis-types";

const SCRIPT = "semitree.ys";
/** Project paths can't start with a dot, so these can't clash with a learner's file. */
const INTERNAL = ".semitree";
const DEFINES = "defines.vh";
const DIAGS = "diagnostics.json";
const NETLIST = "netlist.json";
const SAFE_PARAM_VALUE = /^[A-Za-z0-9_'.+-]{1,100}$/;

/** Why the request can't be analysed, or null. */
export function validateAnalysis(req: AnalysisRequest): string | null {
  if (!req.top) return "Choose a top module to analyse.";
  const refused = validateRequest(req);
  if (refused) return refused;
  for (const [k, v] of Object.entries(req.parameters ?? {})) {
    if (k.includes(".")) return `Analysis can set parameters of the top module only, not ${k}.`;
    if (!SAFE_PARAM_VALUE.test(v)) return `Analysis can't use the value of parameter ${k}. Use a plain number, such as 8 or 4'b1010.`;
  }
  return null;
}

export function buildAnalysisScript(req: AnalysisRequest): string {
  const args = [
    "read_slang",
    "-j 1", // the browser build has no threads
    "--single-unit", // like the compiler: macros carry over from one file to the next
    `--std ${req.generation === "2012" ? "1800-2017" : "1364-2005"}`,
    "--no-synthesis-define",
    "--ignore-timing",
    "--ignore-initial",
    "--ignore-assertions",
    "--best-effort-hierarchy",
    "-Weverything",
    "--error-limit 100",
    `--diag-json ${INTERNAL}/${DIAGS}`,
    `--top ${req.top}`,
    ...[...(req.includeDirs ?? []).filter(Boolean), "."].map((d) => `-I ${d}`),
    ...Object.entries(req.parameters ?? {}).map(([k, v]) => `-G ${k}=${v}`),
    `${INTERNAL}/${DEFINES}`,
    ...req.files.map((f) => f.name),
  ];
  return `${args.join(" ")}\ncheck\nwrite_json ${INTERNAL}/${NETLIST}\n`;
}

function buildTree(req: AnalysisRequest): Tree {
  const root: Tree = {};
  const put = (path: string, text: string) => {
    const parts = path.split("/");
    let dir = root;
    for (const p of parts.slice(0, -1)) dir = (dir[p] ??= {}) as Tree;
    dir[parts.at(-1)!] = text;
  };
  for (const f of [...req.files, ...(req.headers ?? [])]) put(f.name, f.text);
  const defines = Object.entries(req.defines ?? {}).map(([k, v]) => `\`define ${k} ${v || "1"}\n`);
  put(`${INTERNAL}/${DEFINES}`, defines.join("") || "\n");
  put(SCRIPT, buildAnalysisScript(req));
  return root;
}

const textAt = (tree: Tree | undefined, name: string): string | null => {
  const dir = tree?.[INTERNAL];
  const v = dir && typeof dir === "object" && !(dir instanceof Uint8Array) ? dir[name] : undefined;
  return typeof v === "string" ? v : v instanceof Uint8Array ? new TextDecoder().decode(v) : null;
};

const stripAnsi = (s: string) => s.replace(/\x1b\[[0-9;]*m/g, ""); // eslint-disable-line no-control-regex

/** "rtl/a.v:3.10-3.15|b.v:2.1" -> the first place. */
function place(src: string | undefined): { file: string; line: number; column: number } | null {
  const m = /^([^|:]+):(\d+)\.(\d+)/.exec(src ?? "");
  return m ? { file: m[1], line: Number(m[2]), column: Number(m[3]) } : null;
}
const nowhere = { file: null, line: null, column: null };

interface SlangDiag {
  severity?: string;
  message?: string;
  optionName?: string;
  location?: string;
}

/** The front end's own diagnostics. */
function languageFindings(json: string | null): AnalysisFinding[] {
  if (!json) return [];
  let list: SlangDiag[];
  try {
    list = JSON.parse(json) as SlangDiag[];
  } catch {
    return [];
  }
  if (!Array.isArray(list)) return [];
  return list.flatMap((d) => {
    if (!d.message || (d.optionName && IGNORED_OPTIONS.has(d.optionName))) return [];
    if (d.severity !== "warning" && d.severity !== "error" && d.severity !== "fatal") return [];
    const at = /^(.*):(\d+):(\d+)$/.exec(d.location ?? "");
    const inProject = at && isSafePath(at[1]);
    return [
      {
        rule: d.optionName ? ruleForOption(d.optionName) : "other",
        severity: d.severity === "warning" ? "warning" : "error",
        message: d.message,
        ...(inProject ? { file: at[1], line: Number(at[2]), column: Number(at[3]) } : nowhere),
        code: d.optionName ?? null,
      } satisfies AnalysisFinding,
    ];
  });
}

interface Net {
  hide_name?: number;
  bits: (number | string)[];
  attributes?: { src?: string };
}
interface Cell {
  type: string;
  attributes?: { src?: string };
  port_directions?: Record<string, string>;
  connections: Record<string, (number | string)[]>;
}
interface Module {
  attributes?: { src?: string };
  ports?: Record<string, { direction: string; bits: (number | string)[] }>;
  netnames?: Record<string, Net>;
  cells?: Record<string, Cell>;
}
type Netlist = { modules?: Record<string, Module> };

const lastName = (n: string) => n.split(".").pop()!;

/** Latches, and signals no logic reads, from the elaborated netlist. */
function netlistFindings(netlist: Netlist, sourceLine: (file: string, line: number) => string): AnalysisFinding[] {
  const out: AnalysisFinding[] = [];
  const mods = Object.values(netlist.modules ?? {});
  // A module used several times appears once per instance: a signal counts as unused only if no copy of it is read.
  const nets = new Map<string, { name: string; port: string | null; read: boolean; src: string }>();
  const latches = new Map<string, AnalysisFinding>();
  for (const m of mods) {
    const read = new Set<number | string>();
    for (const p of Object.values(m.ports ?? {})) if (p.direction !== "input") p.bits.forEach((b) => read.add(b));
    for (const c of Object.values(m.cells ?? {})) for (const [port, bits] of Object.entries(c.connections)) if ((c.port_directions?.[port] ?? "input") !== "output") bits.forEach((b) => read.add(b));
    const nameOf = (bit: number | string) => Object.entries(m.netnames ?? {}).find(([, n]) => !n.hide_name && n.bits.includes(bit))?.[0];
    for (const c of Object.values(m.cells ?? {})) {
      if (!/^\$(a?dlatch|dlatchsr)$/.test(c.type)) continue;
      const at = place(c.attributes?.src);
      // A latch asked for with always_latch is not a mistake.
      if (at && /\balways_latch\b/.test(sourceLine(at.file, at.line))) continue;
      const q = c.connections.Q?.find((b) => typeof b === "number");
      const name = q === undefined ? undefined : nameOf(q);
      const label = name ? lastName(name) : "a signal";
      latches.set(`${c.attributes?.src}|${label}`, { rule: "incomplete-assignment", severity: "warning", message: `A latch is needed for ${label}: at least one path through this block doesn't assign it.`, ...(at ?? nowhere), code: null });
    }
    for (const [name, n] of Object.entries(m.netnames ?? {})) {
      if (n.hide_name || name.includes("$") || !n.attributes?.src || !n.bits.length) continue;
      const key = `${n.attributes.src}|${lastName(name)}`;
      const isRead = n.bits.some((b) => read.has(b));
      const seen = nets.get(key);
      if (seen) seen.read ||= isRead;
      else nets.set(key, { name: lastName(name), port: m.ports?.[name]?.direction ?? null, read: isRead, src: n.attributes.src });
    }
  }
  out.push(...latches.values());
  for (const n of nets.values()) {
    if (n.read) continue;
    const at = place(n.src);
    // Loop variables are used up while the loop is unrolled, so the netlist never shows them being read.
    if (at && /\b(integer|int|genvar)\b/.test(sourceLine(at.file, at.line))) continue;
    out.push({ rule: "unused-signal", severity: "warning", message: `${n.port === "input" ? "Input" : "Signal"} ${n.name} is never read by the design.`, ...(at ?? nowhere), code: null });
  }
  return out;
}

/** Findings of the `check` pass, read from its messages, placed with the netlist's source locations. */
function checkFindings(log: string, netlist: Netlist | null): AnalysisFinding[] {
  const mods = netlist?.modules ?? {};
  /** "sub$top.u.\sig" -> the module and signal it names. */
  const locate = (full: string) => {
    const i = full.indexOf(".\\");
    const mod = i < 0 ? "" : full.slice(0, i).replace(/^\\/, "");
    const name = (i < 0 ? full : full.slice(i + 2)).trim();
    return { name: lastName(name), at: place(mods[mod]?.netnames?.[name]?.attributes?.src) ?? nowhere };
  };
  const out = new Map<string, AnalysisFinding>();
  const add = (f: AnalysisFinding) => out.set(`${f.rule}|${f.file}|${f.line}|${f.column}|${f.message}`, f);
  const lines = log.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const detail: string[] = [];
    let j = i + 1;
    while (j < lines.length && /^\s+\S/.test(lines[j])) detail.push(lines[j++].trim());
    let m: RegExpExecArray | null;
    if ((m = /^Warning: multiple conflicting drivers for (.+?)(?: \[\d+\])?:$/.exec(lines[i]))) {
      const cells = detail.filter((d) => /^port /.test(d));
      // Several tri-state drivers on one wire are how a shared bus is written.
      if (cells.length && cells.every((d) => /\(\$tribuf\)$/.test(d))) continue;
      const { name, at } = locate(m[1]);
      add({ rule: "multiple-drivers", severity: "warning", message: `${name} is driven from more than one place.`, ...at, code: null });
    } else if ((m = /^Warning: Wire (.+?)(?: \[\d+\])? is used but has no driver\.$/.exec(lines[i]))) {
      const { name, at } = locate(m[1]);
      add({ rule: "undriven-signal", severity: "warning", message: `${name} is read, but nothing drives it.`, ...at, code: null });
    } else if (/^Warning: found logic loop in module /.test(lines[i])) {
      const types = detail.map((d) => /^cell .*? \((\$\w+)\)/.exec(d)?.[1]).filter(Boolean);
      const wires = detail.map((d) => /^wire \\?(\S+)(?: source: (\S+))?/.exec(d)).filter((w): w is RegExpExecArray => !!w);
      const cell = detail.map((d) => / source: (\S+)/.exec(d)?.[1]).find(Boolean);
      const names = [...new Set(wires.map((w) => lastName(w[1])))];
      // A loop through multiplexers only is a value kept from before: the way an unassigned path shows up in always_comb.
      const held = types.length > 0 && types.every((t) => t === "$mux" || t === "$pmux" || t === "$buf") && names.length === 1;
      const at = place(held ? cell : (wires[0]?.[2] ?? cell)) ?? nowhere;
      if (held) add({ rule: "incomplete-assignment", severity: "warning", message: `${names[0]} keeps its old value on at least one path, so this isn't purely combinational. It is probably not assigned in every branch.`, ...at, code: null });
      else add({ rule: "comb-loop", severity: "warning", message: `${names.length ? names.join(", ") : "Some logic"} depend${names.length > 1 ? "" : "s"} on ${names.length > 1 ? "themselves" : "itself"} with no register in between.`, ...at, code: null });
    }
  }
  return [...out.values()];
}

export async function analyseWith(runYosys: RunYosys, req: AnalysisRequest): Promise<AnalysisResult> {
  const started = Date.now();
  const refused = validateAnalysis(req);
  if (refused) return { outcome: "rejected", findings: [], notListed: 0, unusedChecked: false, message: refused, log: "", durationMs: 0 };

  let log = "";
  const dec = [new TextDecoder(), new TextDecoder()];
  const keep = (d: TextDecoder) => (b: Uint8Array | null) => {
    if (b && log.length < ANALYSIS_LIMITS.maxLogChars) log += d.decode(b, { stream: true });
  };
  let tree: Tree | undefined;
  let failed = false;
  try {
    tree = (await runYosys(["-q", "-s", SCRIPT], buildTree(req), { stdout: keep(dec[0]), stderr: keep(dec[1]) })) as Tree | undefined;
  } catch (e) {
    const err = e as { code?: unknown; files?: Tree };
    if (typeof err?.code !== "number") throw e;
    failed = true;
    tree = err.files;
  }
  log = stripAnsi(log).slice(0, ANALYSIS_LIMITS.maxLogChars);

  const findings = languageFindings(textAt(tree, DIAGS));
  // Problems the netlist builder met after the language checks are only in the log.
  for (const line of log.split("\n")) {
    const m = /^([^\s:][^:]*):(\d+): ERROR: (.*?)(?: \[-W[\w-]+\])?$/.exec(line);
    if (m && isSafePath(m[1]) && !findings.some((f) => f.file === m[1] && f.line === Number(m[2]) && f.message === m[3])) findings.push({ rule: "other", severity: "error", message: m[3], file: m[1], line: Number(m[2]), column: null, code: null });
  }

  const json = failed ? null : textAt(tree, NETLIST);
  const unusedChecked = !!json && json.length <= ANALYSIS_LIMITS.maxNetlistChars;
  if (!failed) {
    const texts = new Map(req.files.concat(req.headers ?? []).map((f) => [f.name, f.text.split("\n")]));
    const netlist = unusedChecked ? (JSON.parse(json) as Netlist) : null;
    findings.push(...checkFindings(log, netlist));
    if (netlist) findings.push(...netlistFindings(netlist, (f, l) => texts.get(f)?.[l - 1] ?? ""));
  }
  const files = new Map(req.files.map((f, i) => [f.name, i]));
  findings.sort((a, b) => Number(b.severity === "error") - Number(a.severity === "error") || (files.get(a.file ?? "") ?? 999) - (files.get(b.file ?? "") ?? 999) || (a.line ?? 0) - (b.line ?? 0));
  return {
    outcome: failed ? "incomplete" : "completed",
    findings: findings.slice(0, ANALYSIS_LIMITS.maxFindings),
    notListed: Math.max(0, findings.length - ANALYSIS_LIMITS.maxFindings),
    unusedChecked,
    message: failed ? "The analysis couldn't build this design, so most checks didn't run. What stopped it is listed below. The analysis is stricter than the compiler in places, so this can happen to a project that compiles." : undefined,
    log,
    durationMs: Date.now() - started,
  };
}
