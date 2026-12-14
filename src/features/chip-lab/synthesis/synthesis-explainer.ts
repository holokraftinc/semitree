/**
 * Plain-language notes for common Yosys messages. Matched on Yosys's own message text; shown under it and labelled
 * as Semitree's explanation. Unknown messages get no note rather than a guess.
 */
import type { SynthDiagnostic } from "./synthesis-types";

export interface SynthExplanation {
  kind: string;
  title: string;
  text: string;
  fix: string;
}

const RULES: Array<{ re: RegExp; ex: SynthExplanation }> = [
  {
    re: /System task `\$(finish|stop|display|write|monitor|strobe|dumpfile|dumpvars)' executed|\$(finish|stop)\b.*executed/i,
    ex: {
      kind: "testbench-code",
      title: "Simulation-only code in the design",
      text: "System tasks like $display and $finish only make sense in a simulator. Synthesis builds hardware, and there is no hardware for 'stop the simulation'.",
      fix: "Keep $display, $finish and timing (#delays) in the Testbench tab. Synthesis only reads the Design tab.",
    },
  },
  {
    re: /syntax error/i,
    ex: {
      kind: "syntax",
      title: "Syntax error",
      text: "Synthesis couldn't parse this line. Often the real mistake is just before it, such as a missing semicolon at the end of the previous statement.",
      fix: "Check this line and the one above for a missing ; or an unmatched begin/end or parenthesis. The Compile button gives the RTL compiler's view of the same error.",
    },
  },
  {
    re: /referenced in module .* is not part of the design/i,
    ex: {
      kind: "missing-module",
      title: "Instantiated module not found",
      text: "The design instantiates a module that isn't defined in the design files.",
      fix: "Add the module's code to the Design tab, or fix the module name in the instantiation.",
    },
  },
  {
    re: /Module `?\\?[\w$]+'? not found|top module .* not found|No such module|Can't find top/i,
    ex: {
      kind: "missing-top",
      title: "Top module not found",
      text: "The module chosen as the top level isn't in the design files.",
      fix: "Pick the top module from the list, or check the module name is spelled the same everywhere.",
    },
  },
  {
    re: /Latch inferred/i,
    ex: {
      kind: "latch",
      title: "A latch was inferred",
      text: "An always @* block doesn't assign this signal on every path (an if without else, or a case without default), so the hardware has to remember the old value: a latch. It's usually a mistake in combinational logic.",
      fix: "Assign the signal on every path: add an else or a default, or give it a value at the top of the always block.",
    },
  },
  {
    re: /multiple conflicting drivers/i,
    ex: {
      kind: "multiple-drivers",
      title: "Signal driven from two places",
      text: "Two assignments drive the same wire. Real hardware would short the two outputs together, so this can't be synthesized.",
      fix: "Drive each signal from exactly one assign or always block. Combine the logic into one expression or use a multiplexer.",
    },
  },
  {
    re: /is used but has no driver/i,
    ex: {
      kind: "no-driver",
      title: "Signal used but never driven",
      text: "The design reads this signal but nothing assigns it, so its value would be undefined in hardware.",
      fix: "Assign the signal, connect it to an input, or check for a typo in its name.",
    },
  },
  {
    re: /implicitly declared/i,
    ex: {
      kind: "implicit",
      title: "Undeclared name",
      text: "Verilog silently created a 1-bit wire for a name that was never declared. This is often a typo.",
      fix: "Declare the signal with wire or reg (and the right width), or fix the spelling.",
    },
  },
  {
    re: /found logic loop|combinational loop|logic loop/i,
    ex: {
      kind: "loop",
      title: "Combinational loop",
      text: "A signal depends on itself through logic with no flip-flop in between, which has no stable value in hardware.",
      fix: "Break the loop with a register (a flip-flop clocked by always @(posedge clk)), or rewrite the logic.",
    },
  },
  {
    re: /Found \d+ problems? in 'check -assert'/i,
    ex: {
      kind: "check",
      title: "The design check failed",
      text: "The synthesis design check found problems that can't become real logic. They are listed above.",
      fix: "Fix the warnings above, then synthesize again.",
    },
  },
  {
    re: /not supported|unsupported|is not allowed|Non-constant/i,
    ex: {
      kind: "unsupported",
      title: "Not synthesizable",
      text: "This construct can't be turned into hardware by synthesis (or isn't supported by its Verilog reader).",
      fix: "Use synthesizable Verilog: continuous assigns, always @* for logic and always @(posedge clk) for registers. Keep delays and loops with variable bounds in the testbench.",
    },
  },
  {
    re: /delay.*ignored|ignoring.*delay/i,
    ex: {
      kind: "delay",
      title: "Delay ignored",
      text: "#delays describe simulation timing. Synthesis ignores them; real timing comes from the gates and wires.",
      fix: "Remove the delay from the design, or move it to the testbench.",
    },
  },
];

export function explainSynth(d: SynthDiagnostic): SynthExplanation | null {
  for (const r of RULES) if (r.re.test(d.message)) return r.ex;
  return null;
}
