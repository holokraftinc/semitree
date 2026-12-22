/**
 * The RTL analysis rules: static checks on the elaborated design, kept apart from compiler errors and warnings.
 *
 * They point at code that is legal but often a mistake. They don't run the design, and they prove nothing about it:
 * a design with no findings can still be wrong, and this is not formal verification.
 *
 * Every rule is backed by something the analysis engine reports or by the netlist it writes. Checks it can't do
 * reliably are in OMITTED_CHECKS with the reason, and are never approximated by searching the text.
 */
export type RuleId = "implicit-signal" | "width-mismatch" | "port-connection" | "incomplete-assignment" | "comb-loop" | "multiple-drivers" | "undriven-signal" | "unused-signal" | "case-coverage" | "out-of-range" | "other";

export interface AnalysisRule {
  id: RuleId;
  title: string;
  /** What a finding means and what to do, for a student. */
  help: string;
}

export const ANALYSIS_RULES: AnalysisRule[] = [
  { id: "implicit-signal", title: "Undeclared signals", help: "A name was used without being declared, so it became a 1-bit wire. Declare it with the width you want, or fix the spelling." },
  { id: "width-mismatch", title: "Width mismatches", help: "A value is wider or narrower than what it is assigned to, so bits are dropped or added. Match the widths, or select the bits you mean." },
  { id: "port-connection", title: "Port connections", help: "A port of an instance is left unconnected or connected in a way that is often a mistake." },
  { id: "incomplete-assignment", title: "Incomplete combinational assignments", help: "Some path through the block doesn't assign the signal, so it has to remember its old value (a latch). Give it a default at the top of the block, or cover every if and case branch." },
  { id: "comb-loop", title: "Combinational loops", help: "A signal depends on itself with no register in between. Break the loop with a flip-flop, or check the logic." },
  { id: "multiple-drivers", title: "Multiple drivers", help: "More than one place drives the signal, so its value conflicts. Drive it from one place, or combine the sources with a multiplexer." },
  { id: "undriven-signal", title: "Signals never driven", help: "The signal is read, but nothing gives it a value. Assign it, or connect it." },
  { id: "unused-signal", title: "Unused signals", help: "No logic in the design reads the signal. Remove it, or connect it where it was meant to go. Signals read only by $display or a testbench also show up here." },
  { id: "case-coverage", title: "Case statements", help: "The case statement has no default, repeats a value or has a branch that can't be reached." },
  { id: "out-of-range", title: "Out-of-range selects", help: "An index is outside the signal's declared range. The simulator reads such a bit as X." },
  { id: "other", title: "Other findings", help: "Other points the analysis reported, shown in its own words." },
];

export const ruleTitle = (id: RuleId) => ANALYSIS_RULES.find((r) => r.id === id)?.title ?? id;
export const isRuleId = (v: unknown): v is RuleId => typeof v === "string" && ANALYSIS_RULES.some((r) => r.id === v);

/** Checks asked for but left out, and why. Shown in the panel and in docs/CHIP_LAB_COMPILATION_ENGINE.md. */
export const OMITTED_CHECKS: { check: string; reason: string }[] = [
  { check: "Unused parameters", reason: "The engine removes parameters while it builds the design and doesn't say which were never read." },
  { check: "Blocking and non-blocking assignments mixed up in clocked blocks", reason: "The engine turns both into the same flip-flops and gives no warning, so the difference is gone by the time it can be checked." },
  { check: "Unreachable or redundant logic", reason: "Only unreachable or repeated case values are reported. Constant logic is folded away without a message." },
  { check: "Coding style, such as naming and layout", reason: "The engine has no style rules." },
];

/** The engine's own warning names (its -W options) for each rule. */
const BY_OPTION: [RegExp, RuleId][] = [
  [/^(implicit-net|implicit-net-port|unused-implicit-net)$/, "implicit-signal"],
  [/^(width-|port-width-|constant-conversion$|arith-op-mismatch$|bitwise-op-mismatch$|comparison-mismatch$|logical-op-mismatch$|sign-compare$|vector-overflow$|literal-overflow$)/, "width-mismatch"],
  [/^(unconnected-|empty-|null-port|port-coercion|implicit-port-type-mismatch|duplicate-port|net-inconsistent)/, "port-connection"],
  [/^inferred-latch$/, "incomplete-assignment"],
  [/^(multiple-always-assigns|multiple-cont-assigns|mixed-var-assigns)$/, "multiple-drivers"],
  [/^(undriven-|unassigned-variable)/, "undriven-signal"],
  [/^(unused-net|unused-but-set-net|unused-variable|unused-but-set-variable|unused-port|unused-but-set-port)$/, "unused-signal"],
  [/^case/, "case-coverage"],
  [/^(index-oob|range-oob|range-width-oob)$/, "out-of-range"],
];
/** Notes about the file, not the design. */
export const IGNORED_OPTIONS = new Set(["newline-eof"]);

export const ruleForOption = (option: string): RuleId => BY_OPTION.find(([re]) => re.test(option))?.[1] ?? "other";
