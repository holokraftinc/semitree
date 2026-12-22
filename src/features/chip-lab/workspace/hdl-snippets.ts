/**
 * RTL Studio's code snippets. `${name}` marks a field the learner fills in (Tab moves between fields).
 *
 * Every snippet is compiled with the real engine in rtl-studio.test.ts, as Verilog-2005 and as SystemVerilog, exactly as it is
 * inserted with its default names (an item goes in a module that declares the signals in `uses`). One that didn't
 * compile would fail the tests, so what the menu offers is valid code. They are separate from the ten starter templates, which are whole designs.
 */
export interface HdlSnippet {
  id: string;
  /** What is typed to find it in suggestions. */
  label: string;
  title: string;
  /** "file": a whole module, package or interface. "item": goes inside a module. */
  place: "file" | "item";
  /** Null: not part of plain Verilog. */
  verilog: string | null;
  systemverilog: string;
  /** Signals an item reads or drives, which the learner's module declares. Used by the tests; never inserted. */
  uses?: string;
}

export const SNIPPETS: HdlSnippet[] = [
  {
    id: "module",
    label: "module",
    title: "Module declaration",
    place: "file",
    verilog: "module ${name} (\n    input  wire ${a},\n    output wire ${y}\n);\n\n    ${assign y = a;}\n\nendmodule",
    systemverilog: "module ${name} (\n    input  logic ${a},\n    output logic ${y}\n);\n\n    ${assign y = a;}\n\nendmodule",
  },
  {
    id: "ports",
    label: "ports",
    title: "Input and output ports",
    place: "file",
    verilog: "module ${name} (\n    input  wire       ${clk},\n    input  wire [7:0] ${data_in},\n    output wire [7:0] ${data_out},\n    output reg        ${valid}\n);\n\nendmodule",
    systemverilog: "module ${name} (\n    input  logic       ${clk},\n    input  logic [7:0] ${data_in},\n    output logic [7:0] ${data_out},\n    output logic       ${valid}\n);\n\nendmodule",
  },
  {
    id: "assign",
    label: "assign",
    title: "Continuous assignment",
    place: "item",
    verilog: "assign ${y} = ${a};",
    systemverilog: "assign ${y} = ${a};",
    uses: "wire a, y;",
  },
  {
    id: "comb",
    label: "comb",
    title: "Combinational always block",
    place: "item",
    verilog: "always @(*) begin\n    ${next} = ${value};\nend",
    systemverilog: "always_comb begin\n    ${next} = ${value};\nend",
    uses: "wire value; reg next;",
  },
  {
    id: "seq",
    label: "seq",
    title: "Sequential always block",
    place: "item",
    verilog: "always @(posedge ${clk}) begin\n    ${q} <= ${d};\nend",
    systemverilog: "always_ff @(posedge ${clk}) begin\n    ${q} <= ${d};\nend",
    uses: "wire clk, d; reg q;",
  },
  {
    id: "clkrst",
    label: "clkrst",
    title: "Clock and reset logic",
    place: "item",
    verilog: "always @(posedge ${clk} or negedge ${rst_n}) begin\n    if (!${rst_n}) begin\n        ${count} <= 8'd0;\n    end else begin\n        ${count} <= ${count} + 8'd1;\n    end\nend",
    systemverilog: "always_ff @(posedge ${clk} or negedge ${rst_n}) begin\n    if (!${rst_n}) begin\n        ${count} <= '0;\n    end else begin\n        ${count} <= ${count} + 8'd1;\n    end\nend",
    uses: "wire clk, rst_n; reg [7:0] count;",
  },
  { id: "parameter", label: "parameter", title: "Parameter declaration", place: "item", verilog: "parameter ${WIDTH} = ${8};", systemverilog: "parameter int ${WIDTH} = ${8};" },
  { id: "localparam", label: "localparam", title: "Local parameter", place: "item", verilog: "localparam ${DEPTH} = ${16};", systemverilog: "localparam int ${DEPTH} = ${16};" },
  {
    id: "generate",
    label: "generate",
    title: "Generate block",
    place: "item",
    verilog: "genvar ${i};\ngenerate\n    for (${i} = 0; ${i} < ${4}; ${i} = ${i} + 1) begin : ${g_bit}\n        assign ${y}[${i}] = ~${a}[${i}];\n    end\nendgenerate",
    systemverilog: "generate\n    for (genvar ${i} = 0; ${i} < ${4}; ${i}++) begin : ${g_bit}\n        assign ${y}[${i}] = ~${a}[${i}];\n    end\nendgenerate",
    uses: "wire [3:0] a, y;",
  },
  {
    id: "package",
    label: "package",
    title: "Package declaration",
    place: "file",
    verilog: null,
    systemverilog: "package ${name}_pkg;\n    parameter int ${WIDTH} = ${8};\n    typedef logic [${WIDTH}-1:0] ${data_t};\nendpackage",
  },
  {
    id: "interface",
    label: "interface",
    title: "Interface declaration",
    place: "file",
    verilog: null,
    systemverilog: "interface ${name}_if (input logic ${clk});\n    logic       ${valid};\n    logic [7:0] ${data};\n\n    modport master (input ${clk}, output ${valid}, output ${data});\n    modport slave (input ${clk}, input ${valid}, input ${data});\nendinterface",
  },
  {
    id: "testbench",
    label: "testbench",
    title: "Basic testbench skeleton",
    place: "file",
    verilog: "`timescale 1ns/1ps\n\nmodule ${name}_tb;\n    reg clk = 1'b0;\n    always #5 clk = ~clk;\n\n    // Instantiate the design under test here.\n\n    initial begin\n        $dumpfile(\"wave.vcd\");\n        $dumpvars(0, ${name}_tb);\n        repeat (10) @(posedge clk);\n        // Report each check: $display(\"PASS: ...\") or $display(\"FAIL: ...\").\n        $finish;\n    end\nendmodule",
    systemverilog: "`timescale 1ns/1ps\n\nmodule ${name}_tb;\n    logic clk = 1'b0;\n    always #5 clk = ~clk;\n\n    // Instantiate the design under test here.\n\n    initial begin\n        $dumpfile(\"wave.vcd\");\n        $dumpvars(0, ${name}_tb);\n        repeat (10) @(posedge clk);\n        // Report each check: $display(\"PASS: ...\") or $display(\"FAIL: ...\").\n        $finish;\n    end\nendmodule",
  },
];

/** The snippet's text for a file's language, or null when the language doesn't have it. */
export const snippetText = (s: HdlSnippet, sv: boolean): string | null => (sv ? s.systemverilog : s.verilog);

/** A snippet as it reads with its default names. */
export const plainSnippet = (t: string) => t.replace(/\$\{([^}]*)\}/g, "$1");

/** Snippets that exist in a language, in menu order. */
export const snippetsFor = (sv: boolean) => SNIPPETS.filter((s) => snippetText(s, sv) !== null);

/** A snippet in the editor's own template form: numbered fields (a repeated name is one field) and indents as tabs, which it turns into the chosen indent. */
export function editorTemplate(t: string): string {
  const seen: string[] = [];
  return t
    .replace(/^( {4})+/gm, (m) => "\t".repeat(m.length / 4))
    .replace(/\$\{([^}]*)\}/g, (_, name: string) => {
      if (!seen.includes(name)) seen.push(name);
      return `\${${seen.indexOf(name) + 1}:${name}}`;
    });
}
