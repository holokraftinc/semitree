/**
 * What the compiler really supports, feature by feature. Shown in Chip Lab ("Language support") and in
 * docs/CHIP_LAB_LANGUAGE_SUPPORT.md.
 *
 * Every "supported", "partial" and "unsupported" entry is tested on the real engine by language-support.test.ts: a
 * supported feature must compile AND give the right values when simulated; an unsupported one must fail with an error.
 * Change an entry only together with its test snippet. Features nobody has tested are listed as "untested".
 */
export type SupportLevel = "supported" | "partial" | "unsupported" | "untested";

export const SUPPORT_LABEL: Record<SupportLevel, string> = { supported: "Supported", partial: "Partially supported", unsupported: "Not supported", untested: "Not yet tested" };

export interface LanguageFeature {
  id: string;
  group: "Verilog" | "SystemVerilog design" | "Verification";
  name: string;
  level: SupportLevel;
  note?: string;
}

export const LANGUAGE_FEATURES: LanguageFeature[] = [
  { id: "v-modules", group: "Verilog", name: "Modules, ports, assign, always blocks", level: "supported" },
  { id: "v-parameters", group: "Verilog", name: "Parameters and local parameters", level: "supported" },
  { id: "v-generate", group: "Verilog", name: "Generate loops and conditions", level: "supported" },
  { id: "v-functions", group: "Verilog", name: "Functions and tasks", level: "supported" },
  { id: "v-memories", group: "Verilog", name: "Memories (arrays of vectors)", level: "supported" },
  { id: "v-preprocessor", group: "Verilog", name: "`define, `ifdef and `include", level: "supported" },
  { id: "logic", group: "SystemVerilog design", name: "logic data type", level: "supported" },
  { id: "always-comb", group: "SystemVerilog design", name: "always_comb", level: "partial", note: "Works, but the block wakes up for the whole signal when it reads one fixed bit. The compiler says so in a warning. A path that leaves a signal unassigned is not reported by Compile; run the analysis for that." },
  { id: "always-ff", group: "SystemVerilog design", name: "always_ff", level: "partial", note: "Works, but the compiler doesn't object to a blocking assignment inside it." },
  { id: "always-latch", group: "SystemVerilog design", name: "always_latch", level: "supported" },
  { id: "enum", group: "SystemVerilog design", name: "Enumerations, with .name()", level: "supported", note: "Assigning a plain number needs a cast, state_t'(value), as the language requires." },
  { id: "struct-packed", group: "SystemVerilog design", name: "Packed structures", level: "supported" },
  { id: "union-packed", group: "SystemVerilog design", name: "Packed unions", level: "supported" },
  { id: "struct-unpacked", group: "SystemVerilog design", name: "Unpacked structures and unions", level: "unsupported", note: "Add the word packed." },
  { id: "package", group: "SystemVerilog design", name: "Packages and import", level: "supported", note: "Import all (pkg::*), import one name, and pkg::name all work, also in the module header." },
  { id: "typedef", group: "SystemVerilog design", name: "typedef", level: "supported" },
  { id: "param-type", group: "SystemVerilog design", name: "Type parameters (parameter type T)", level: "supported" },
  { id: "interface", group: "SystemVerilog design", name: "Interfaces", level: "supported", note: "The compiler may warn about an implicit wire with the interface's name. That warning can be ignored." },
  { id: "modport", group: "SystemVerilog design", name: "Modports", level: "supported", note: "Writing to a modport input is reported as an error." },
  { id: "generate-sv", group: "SystemVerilog design", name: "Generate without the generate keyword", level: "supported" },
  { id: "array-packed", group: "SystemVerilog design", name: "Packed arrays with several dimensions", level: "supported" },
  { id: "array-unpacked", group: "SystemVerilog design", name: "Unpacked arrays", level: "supported" },
  { id: "array-port", group: "SystemVerilog design", name: "Unpacked arrays as ports", level: "supported" },
  { id: "unique-case", group: "SystemVerilog design", name: "unique and priority case", level: "partial", note: "Accepted, but the extra checks they ask for are not made." },
  { id: "implicit-ports", group: "SystemVerilog design", name: ".name and .* port connections", level: "supported" },
  { id: "inside", group: "SystemVerilog design", name: "inside operator", level: "unsupported", note: "Write the comparisons out: (a >= 4 && a <= 6)." },
  { id: "streaming", group: "SystemVerilog design", name: "Streaming operators ({<<{x}})", level: "unsupported" },
  { id: "cast", group: "SystemVerilog design", name: "Casts, $bits and foreach", level: "supported" },
  { id: "assign-pattern", group: "SystemVerilog design", name: "Assignment patterns ('{…})", level: "partial", note: "Values in order, '{a, b}, work. Named and default patterns, '{x: a} and '{default: 0}, don't." },
  { id: "wildcard-eq", group: "SystemVerilog design", name: "Wildcard equality (==?)", level: "untested" },
  { id: "immediate-assert", group: "Verification", name: "Immediate assertions", level: "supported" },
  { id: "concurrent-assert", group: "Verification", name: "Concurrent assertions, properties and sequences", level: "unsupported" },
  { id: "covergroup", group: "Verification", name: "Covergroups and coverpoints", level: "unsupported" },
  { id: "constraint", group: "Verification", name: "Constraints and randomize()", level: "unsupported" },
  { id: "clocking", group: "Verification", name: "Clocking blocks", level: "unsupported" },
  { id: "bind", group: "Verification", name: "bind", level: "unsupported" },
  { id: "class-virtual", group: "Verification", name: "Classes with virtual methods", level: "unsupported", note: "They compile, but can give wrong values, so Chip Lab doesn't simulate them." },
];
