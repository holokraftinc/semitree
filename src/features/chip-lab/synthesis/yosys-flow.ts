/**
 * The Chip Lab's educational synthesis flow: a fixed, documented Yosys script for generic (technology-independent)
 * logic. It follows the stages of Yosys's own `synth` script, written out pass by pass so a learner can read what
 * each step does, and maps to Yosys's built-in gate cells with ABC instead of to any real cell library.
 *
 * The learner chooses only the design files and the top module. Both are validated (file names and the module
 * name are restricted to safe characters), so nothing a learner types can add Yosys commands to the script.
 *
 * Documented in docs/CHIP_LAB_SYNTHESIS.md ("The synthesis flow").
 */
import { SYNTHESIS_LIMITS } from "./synthesis-limits";
import type { SynthesisRequest, SynthStep } from "./synthesis-types";

export const SAFE_FILE_NAME = /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,99}$/;
export const SAFE_TOP = /^[A-Za-z_][A-Za-z0-9_$]{0,127}$/;
/** Marker the script logs before each step, so the worker can report progress. */
export const STEP_MARKER = "SEMITREE-STEP:";
export const NETLIST_FILE = "netlist.json";
export const STAT_FILE = "stat.json";
/**
 * A copy of the netlist just before ABC. ABC rebuilds the combinational logic and its gates carry no source
 * location, so the gate diagram (Phase 6) compares this copy with the final netlist to trace each gate back to the
 * source lines it came from, approximately. See src/features/chip-lab/diagram/source-map.ts.
 */
export const PRE_ABC_FILE = "pre_abc.json";
/**
 * A copy of the netlist after elaboration and the design check, before any optimisation merges logic from
 * different lines. Its word-level cells have precise source locations; the diagram tries it first when tracing.
 */
export const PRE_OPT_FILE = "pre_opt.json";
/** Generic gate set ABC maps to (Yosys internal cells $_AND_, $_OR_, …). Not a real cell library. */
export const GATE_SET = "AND,NAND,OR,NOR,XOR,XNOR,ANDNOT,ORNOT,MUX";

export interface FlowStep {
  step: SynthStep;
  /** What a learner reads for this step. */
  title: string;
  explain: string;
  commands: string[];
}

/** The flow, in order. `read` and `elaborate` depend on the request; the rest is fixed. */
export function flowSteps(req: Pick<SynthesisRequest, "files" | "top" | "systemVerilog">): FlowStep[] {
  const sv = req.systemVerilog ? " -sv" : "";
  return [
    {
      step: "reading",
      title: "Read the Verilog",
      explain: "Parse the design files. Syntax errors are reported here.",
      commands: req.files.map((f) => `read_verilog -defer${sv} ${f.name}`),
    },
    {
      step: "elaborating",
      title: "Elaborate from the top module",
      explain: "Build the design hierarchy starting at the top module, and check every instantiated module exists.",
      commands: [`hierarchy -check -top ${req.top}`],
    },
    {
      step: "processes",
      title: "Lower processes",
      explain: "Turn always blocks into multiplexers, flip-flops and (if the code implies them) latches.",
      commands: ["proc"],
    },
    {
      step: "flattening",
      title: "Flatten",
      explain: "Merge sub-module instances into one module so the statistics cover the whole design.",
      commands: ["flatten"],
    },
    {
      step: "checking",
      title: "Check the design",
      explain: "Reject designs with problems that can't become real logic: conflicting drivers, undriven signals, combinational loops. Keep a copy of the netlist as it is now, before optimisation merges logic, for the gate diagram's source links.",
      commands: ["opt_expr", "opt_clean", "check -assert", `write_json ${PRE_OPT_FILE}`],
    },
    {
      step: "optimizing",
      title: "Coarse optimisation",
      explain: "Fold constants, merge identical logic and remove unused signals, on word-level cells (adders, comparators, multiplexers).",
      commands: ["opt -nodffe -nosdff"],
    },
    {
      step: "fsm",
      title: "Finite state machines",
      explain: "Find state machines and optimise their state encoding.",
      commands: ["fsm", "opt"],
    },
    {
      step: "arithmetic",
      title: "Arithmetic",
      explain: "Shrink signals to the widths they need and share arithmetic units.",
      commands: ["wreduce", "peepopt", "opt_clean", "alumacc", "share", "opt"],
    },
    {
      step: "memories",
      title: "Memories",
      explain: "Turn arrays into flip-flops and multiplexers (no memory macros in a generic netlist).",
      commands: ["memory -nomap", "opt_clean", "opt -fast -full", "memory_map", "opt -full"],
    },
    {
      step: "techmap",
      title: "Map to generic cells",
      explain: "Replace word-level cells with single-bit generic gates and flip-flops. Keep a copy of this netlist, which still records which source line each gate came from, so the gate diagram can trace gates back to your code.",
      commands: ["techmap", "opt -fast", `write_json ${PRE_ABC_FILE}`],
    },
    {
      step: "gates",
      title: "Optimise the gate logic",
      explain: `Re-synthesise the combinational logic with the gate mapper into a small set of generic gates (${GATE_SET.replace(/,/g, ", ")}).`,
      commands: [`abc -g ${GATE_SET}`, "opt -fast"],
    },
    {
      step: "cleanup",
      title: "Clean up",
      explain: "Remove leftover unused wires and cells.",
      commands: ["opt_clean -purge"],
    },
    {
      step: "reporting",
      title: "Report",
      explain: "Check again, count the cells and write the netlist.",
      commands: ["check", "stat", `tee -q -o ${STAT_FILE} stat -json`, `write_json ${NETLIST_FILE}`],
    },
  ];
}

/** Checks a request; returns why it is refused, or null. */
export function validateSynthesisRequest(req: SynthesisRequest): string | null {
  const L = SYNTHESIS_LIMITS;
  if (!req || !Array.isArray(req.files) || req.files.length === 0) return "There is no design code to synthesize.";
  if (req.files.length > L.maxFiles) return `Synthesis can include at most ${L.maxFiles} files.`;
  const names = new Set<string>();
  let total = 0;
  for (const f of req.files) {
    if (typeof f.name !== "string" || !SAFE_FILE_NAME.test(f.name) || f.name.includes("..")) return `"${String(f.name)}" is not a file name synthesis accepts (letters, digits, _ . - only).`;
    if (f.name === NETLIST_FILE || f.name === STAT_FILE || f.name === PRE_ABC_FILE || f.name === PRE_OPT_FILE) return `${f.name} is a reserved file name; rename the file.`;
    if (names.has(f.name)) return `Two files are both called ${f.name}.`;
    names.add(f.name);
    if (typeof f.text !== "string") return `${f.name} has no text.`;
    if (f.text.length > L.maxFileChars) return `${f.name} is too long to synthesize (${L.maxFileChars.toLocaleString("en")} characters at most).`;
    if (f.text.includes("\u0000")) return `${f.name} contains a NUL character, so it isn't a text file.`;
    total += f.text.length;
  }
  if (total > L.maxTotalChars) return `The files are too long to synthesize together (${L.maxTotalChars.toLocaleString("en")} characters at most).`;
  if (typeof req.top !== "string" || !req.top) return "Choose a top-level module to synthesize.";
  if (!SAFE_TOP.test(req.top)) return `"${req.top}" is not a valid module name.`;
  return null;
}

/** The whole Yosys script (one command per line), with progress markers before each step. */
export function buildScript(req: SynthesisRequest, withMarkers = true): string {
  const lines: string[] = [];
  for (const s of flowSteps(req)) {
    if (withMarkers) lines.push(`log ${STEP_MARKER}${s.step}`);
    lines.push(...s.commands);
  }
  return lines.join("\n") + "\n";
}

/** The script as shown to the learner (no progress markers). */
export const displayScript = (req: SynthesisRequest) => buildScript(req, false);
