/**
 * What the browser engine (Icarus Verilog as WebAssembly) can and can't run, checked before a run.
 *
 * Every entry below was tested against the shipped engine in the Phase 0 audit (2026-12-20) and is re-tested by
 * sv-support.test.ts with the real engine:
 *   - concurrent assertions (assert/assume/cover property, property and sequence blocks): compile error
 *   - constraints and randomize(): "sorry: Constraint declarations not supported"
 *   - covergroups: syntax error
 *   - mailbox and semaphore: syntax error
 *   - virtual methods in classes: COMPILE AND RUN, BUT GIVE WRONG RESULTS (a virtual call returned the base
 *     class's value with no error). This is why the check exists: a learner must never get a silent wrong answer.
 *
 * A file that uses one of these is not simulated in the browser; the workspace says why and names the line.
 * Constructs that simply fail to compile are left to the compiler's own message, but are still named here so the
 * learner knows it is an engine limit and not their mistake.
 *
 * Also: SystemVerilog-only keywords inside a .v file. Verilog files are compiled as Verilog; a SystemVerilog
 * keyword there is almost always a file that should be .sv.
 */
import { place } from "@/features/chip-lab/platform/words";
import { stripComments } from "../compiler/error-explainer";
import { languageOf } from "./project-files";

export interface SupportIssue {
  file: string;
  line: number;
  /** Short name of the construct, e.g. "concurrent assertion". */
  construct: string;
  message: string;
  /** "block": not run in the browser (it would fail or, worse, run wrongly). "warn": run, but read this. */
  level: "block" | "warn";
}

interface Rule {
  re: RegExp;
  construct: string;
  message: string;
  level: "block" | "warn";
}

const ENGINE = place.simulator;
const RULES: Rule[] = [
  {
    re: /\b(assert|assume|cover|restrict)\s+property\b|\bproperty\s+[A-Za-z_]\w*\s*[;(]|\bendproperty\b|\bsequence\s+[A-Za-z_]\w*\s*[;(]|\bendsequence\b/,
    construct: "concurrent assertion",
    message: `Concurrent assertions (assert property, sequence, property) aren't supported by ${ENGINE}. Immediate assertions (assert (cond) else $error(...)) inside always or initial blocks are supported.`,
    level: "block",
  },
  {
    re: /\bconstraint\s+[A-Za-z_]\w*\s*\{|\brandc?\s+(bit|logic|int|byte|shortint|longint|integer|reg|\w+_t)\b|\.randomize\s*\(|\bstd::randomize\b|\brandomize\s*\(/,
    construct: "constrained randomization",
    message: `Constraints, rand variables and randomize() aren't supported by ${ENGINE}. Use $urandom or $urandom_range for random stimulus.`,
    level: "block",
  },
  {
    re: /\b(assert|assume|cover)\s+(final\b|#\s*0)/,
    construct: "deferred assertion",
    message: `Deferred assertions (assert final, assert #0) aren't supported by ${ENGINE}. Use an immediate assertion: assert (cond) else $error(...).`,
    level: "block",
  },
  {
    re: /\$(assertoff|asserton|assertkill|assertcontrol|assertpasson|assertpassoff|assertfailon|assertfailoff|assertnonvacuouson|assertvacuousoff)\b/,
    construct: "assertion control task",
    message: `$assertoff, $asserton and the other assertion control tasks aren't provided by ${ENGINE}, so assertions can't be disabled. Remove the call, or guard the assertion with an if.`,
    level: "block",
  },
  {
    re: /\bcovergroup\b|\bcoverpoint\b|\bendgroup\b/,
    construct: "functional coverage",
    message: `Covergroups and coverpoints aren't supported by ${ENGINE}.`,
    level: "block",
  },
  {
    re: /\bmailbox\b|\bsemaphore\b/,
    construct: "mailbox or semaphore",
    message: `mailbox and semaphore aren't supported by ${ENGINE}. Use shared variables and events (@, wait) between processes.`,
    level: "block",
  },
  {
    re: /\bclocking\b/,
    construct: "clocking block",
    message: `Clocking blocks aren't supported by ${ENGINE}. Drive and sample signals with @(posedge clk) instead.`,
    level: "block",
  },
  {
    re: /'\{\s*(default|[A-Za-z_]\w*)\s*:(?!:)/,
    construct: "named assignment pattern",
    message: `Assignment patterns with names or default ('{field: value}, '{default: 0}) aren't supported by ${ENGINE}. Give the values in order, '{a, b}, or assign the parts one by one.`,
    level: "block",
  },
  {
    re: /^\s*bind\s+[A-Za-z_]\w*/,
    construct: "bind",
    message: `bind isn't supported by ${ENGINE}. Instantiate the module where you need it.`,
    level: "block",
  },
  {
    re: /\b(virtual|pure\s+virtual)\s+(function|task)\b/,
    construct: "virtual method",
    message: `Virtual methods in classes compile in ${ENGINE} but can give wrong results (the base class's method may run instead), so this file isn't simulated here. Plain classes, queues and dynamic arrays are supported.`,
    level: "block",
  },
];

/** Keywords that exist only in SystemVerilog (IEEE 1800), not in Verilog-2005. */
export const SV_ONLY_KEYWORDS = new Set(
  (
    "logic bit byte shortint int longint shortreal string chandle void enum struct union typedef class extends endclass virtual pure extern " +
    "local protected const new this super null package endpackage import export interface endinterface modport program endprogram clocking " +
    "endclocking always_comb always_ff always_latch unique unique0 priority final assert assume cover property endproperty sequence endsequence " +
    "covergroup endgroup coverpoint cross bins illegal_bins ignore_bins constraint rand randc randomize solve inside dist foreach do return " +
    "break continue join_any join_none wait_order expect let checker endchecker context type var ref alias bind iff within throughout " +
    "intersect first_match matches tagged wildcard timeprecision timeunit"
  ).split(" "),
);

/** Checks one file. Only Verilog and SystemVerilog files are checked. */
export function checkFile(path: string, text: string): SupportIssue[] {
  const lang = languageOf(path);
  if (lang !== "verilog" && lang !== "systemverilog") return [];
  const out: SupportIssue[] = [];
  const lines = stripComments(text).split("\n");
  const seen = new Set<string>();
  lines.forEach((line, i) => {
    for (const r of RULES) {
      if (seen.has(r.construct) || !r.re.test(line)) continue;
      seen.add(r.construct);
      out.push({ file: path, line: i + 1, construct: r.construct, message: r.message, level: r.level });
    }
  });
  if (lang === "verilog") {
    // First SystemVerilog keyword in a Verilog file (one note per file is enough).
    for (let i = 0; i < lines.length; i++) {
      // Skip compiler directives (`define, `include ...): their words aren't keywords.
      const code = lines[i].replace(/`\w+/g, " ").replace(/""/g, " ");
      const word = (code.match(/[A-Za-z_][A-Za-z0-9_$]*/g) ?? []).find((w) => SV_ONLY_KEYWORDS.has(w));
      if (word) {
        out.push({
          file: path,
          line: i + 1,
          construct: "SystemVerilog keyword in a Verilog file",
          message: `"${word}" is a SystemVerilog keyword, but ${path} is a Verilog (.v/.vh) file. Verilog files are compiled as Verilog-2005 unless the project uses SystemVerilog; rename the file to .sv (or .svh) if it is SystemVerilog.`,
          level: "warn",
        });
        break;
      }
    }
  }
  return out;
}

export function checkProject(files: { path: string; text: string }[]): SupportIssue[] {
  return files.flatMap((f) => checkFile(f.path, f.text));
}
