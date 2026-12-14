/**
 * Chip Lab Phase 8: the shape of a starter template.
 *
 * Templates are authored as files in content/chip-lab/templates/<id>/ (template.json, design.v, testbench.v), with
 * two generated files beside them: synthesis.json (written by scripts/chip-lab/verify-templates.mts from a real
 * Yosys run) and layout.json (written by scripts/layouts/generate-layouts.sh from a real LibreLane + Sky130 run).
 * scripts/chip-lab/build-templates.mjs bundles them into template-content.generated.ts for the site.
 */
import type { SynthesisStatistics } from "../synthesis/synthesis-types";

export type TemplateDifficulty = "beginner" | "intermediate" | "advanced";

export const DIFFICULTIES: readonly TemplateDifficulty[] = ["beginner", "intermediate", "advanced"];

export const DIFFICULTY_LABEL: Record<TemplateDifficulty, string> = {
  beginner: "Beginner",
  intermediate: "Intermediate",
  advanced: "Advanced",
};

/** Synthesis statistics recorded from a real Yosys run (the same engine and script as the Synthesize button). */
export interface TemplateSynthesis {
  /** Tool and version, e.g. "Yosys 0.58, YoWASP 0.70.1258". */
  tool: string;
  /** Simulator that ran the testbench when the statistics were recorded. */
  simulator: string;
  simulation: { verdict: string; passed: number; failed: number };
  totalCells: number;
  gates: number;
  flipFlops: number;
  latches: number;
  inputBits: number;
  outputBits: number;
  wires: number;
  /** Cell types and counts, largest first. */
  byType: { label: string; count: number }[];
}

/** A precomputed educational layout from the offline LibreLane + Sky130 flow (never the learner's current design). */
export interface TemplateLayout {
  /** Simplified, labelled view drawn from the final GDS: public path. */
  image: string;
  /** Full-detail render of the same GDS (all layers), as LibreLane's KLayout step drew it: public path. */
  detailImage: string;
  /** Size of the simplified image in px (keeps the page from jumping while it loads). */
  width: number;
  height: number;
  dieWidthUm: number;
  dieHeightUm: number;
  coreAreaUm2: number;
  /** Logic cells (gates, flip-flops, buffers) placed by the flow, excluding fill, tap and decap cells. */
  logicCells: number;
  fillCells: number;
  tapCells: number;
  flipFlops: number;
  /** Total routed wire length in µm. */
  wirelengthUm: number;
  /** Fraction of the core area covered by standard cells (0–1). */
  utilization: number;
  drcErrors: number;
  lvsErrors: number;
  /** Worst setup slack at the slow corner, ns (null for designs without a clock). */
  setupSlackNs: number | null;
  clockPeriodNs: number | null;
  /** Cell names and counts for the logic cells, largest first ("sky130_fd_sc_hd__and2_1"). */
  cells: { name: string; count: number }[];
  /** Flow and PDK versions, from scripts/layouts/README.md and the run. */
  flow: string;
  pdk: string;
  generatedAt: string;
}

export interface ChipLabTemplate {
  /** Stable id, saved in a design's template_id. Never rename one. */
  id: string;
  order: number;
  title: string;
  difficulty: TemplateDifficulty;
  /** Top module of the design file (the testbench is `${top}_tb`). */
  top: string;
  summary: string;
  objective: string;
  concepts: string[];
  expectedResult: string;
  /** Paragraphs. `code` in backticks is shown as code. */
  explanation: string[];
  tryThis: string[];
  design: string;
  testbench: string;
  synthesis: TemplateSynthesis | null;
  layout: TemplateLayout | null;
}

/** The statistics a template records, from a full SynthesisStatistics. */
export function synthesisSummary(s: SynthesisStatistics, tool: string): Omit<TemplateSynthesis, "simulator" | "simulation"> {
  return {
    tool,
    totalCells: s.totalCells,
    gates: s.gates,
    flipFlops: s.flipFlops,
    latches: s.latches,
    inputBits: s.inputBits,
    outputBits: s.outputBits,
    wires: s.wires,
    byType: [...s.byType].sort((a, b) => b.count - a.count || a.label.localeCompare(b.label)).map((t) => ({ label: t.label, count: t.count })),
  };
}

const ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const MODULE = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** Problems with a template, as sentences; empty when it is complete. Used by the tests and the build script. */
export function templateProblems(t: ChipLabTemplate): string[] {
  const p: string[] = [];
  if (!ID.test(t.id)) p.push(`${t.id}: id must be lowercase words joined by hyphens`);
  if (!MODULE.test(t.top)) p.push(`${t.id}: top is not a module name`);
  if (!DIFFICULTIES.includes(t.difficulty)) p.push(`${t.id}: unknown difficulty ${t.difficulty}`);
  for (const k of ["title", "summary", "objective", "expectedResult"] as const) if (!t[k]?.trim()) p.push(`${t.id}: ${k} is empty`);
  if (!t.explanation.length) p.push(`${t.id}: no explanation`);
  if (!new RegExp(`\\bmodule\\s+${t.top}\\b`).test(t.design)) p.push(`${t.id}: design has no module ${t.top}`);
  if (!new RegExp(`\\bmodule\\s+${t.top}_tb\\b`).test(t.testbench)) p.push(`${t.id}: testbench has no module ${t.top}_tb`);
  if (!/\$dumpfile/.test(t.testbench)) p.push(`${t.id}: testbench writes no waveform`);
  if (!/"PASS/.test(t.testbench)) p.push(`${t.id}: testbench prints no PASS checks`);
  return p;
}
