/**
 * RTL Studio's snippets. ${name} marks a field: Tab moves from one to the next, and fields with the same name are
 * typed once. `check` holds the declarations a snippet needs around it; hdl-snippets.test.ts compiles every snippet
 * with the real compiler, in the language it is offered for, before it can ship.
 */
export interface HdlSnippet {
  id: string;
  /** What to type to get it. */
  label: string;
  title: string;
  lang: "verilog" | "systemverilog" | "both";
  /** Written at the top of a file, or inside a module. */
  place: "file" | "module";
  body: string;
  check?: string;
}

export const HDL_SNIPPETS: readonly HdlSnippet[] = [
  {
    id: "module-v",
    label: "module",
    title: "Module declaration",
    lang: "verilog",
    place: "file",
    body: "module ${name} (\n    input  wire ${clk},\n    input  wire ${a},\n    output wire ${y}\n);\n\n    ${}\n\nendmodule\n",
  },
  {
    id: "module-sv",
    label: "module",
    title: "Module declaration",
    lang: "systemverilog",
    place: "file",
    body: "module ${name} (\n    input  logic ${clk},\n    input  logic ${a},\n    output logic ${y}\n);\n\n    ${}\n\nendmodule\n",
  },
  {
    id: "module-param-v",
    label: "modulep",
    title: "Module with a parameter",
    lang: "verilog",
    place: "file",
    body: "module ${name} #(\n    parameter ${WIDTH} = ${8}\n) (\n    input  wire [${WIDTH}-1:0] ${a},\n    output wire [${WIDTH}-1:0] ${y}\n);\n\n    ${}\n\nendmodule\n",
  },
  {
    id: "module-param-sv",
    label: "modulep",
    title: "Module with a parameter",
    lang: "systemverilog",
    place: "file",
    body: "module ${name} #(\n    parameter int ${WIDTH} = ${8}\n) (\n    input  logic [${WIDTH}-1:0] ${a},\n    output logic [${WIDTH}-1:0] ${y}\n);\n\n    ${}\n\nendmodule\n",
  },
  {
    id: "ports-v",
    label: "ports",
    title: "Input and output ports",
    lang: "verilog",
    place: "file",
    body: "input  wire       ${clk},\ninput  wire       ${rst},\ninput  wire [${7}:0] ${data_in},\noutput reg  [${7}:0] ${data_out}",
    check: "module t (\n@\n);\nendmodule\n",
  },
  {
    id: "ports-sv",
    label: "ports",
    title: "Input and output ports",
    lang: "systemverilog",
    place: "file",
    body: "input  logic       ${clk},\ninput  logic       ${rst},\ninput  logic [${7}:0] ${data_in},\noutput logic [${7}:0] ${data_out}",
    check: "module t (\n@\n);\nendmodule\n",
  },
  { id: "assign", label: "assign", title: "Continuous assignment", lang: "both", place: "module", body: "assign ${y} = ${a} & ${b};", check: "wire a, b, y;" },
  { id: "comb-v", label: "always_comb", title: "Combinational always block", lang: "verilog", place: "module", body: "always @(*) begin\n    ${y} = ${a};${}\nend", check: "reg y; wire a;" },
  { id: "comb-sv", label: "always_comb", title: "Combinational always block", lang: "systemverilog", place: "module", body: "always_comb begin\n    ${y} = ${a};${}\nend", check: "logic y, a;" },
  { id: "seq-v", label: "always_ff", title: "Sequential always block", lang: "verilog", place: "module", body: "always @(posedge ${clk}) begin\n    ${q} <= ${d};${}\nend", check: "reg q; wire clk, d;" },
  { id: "seq-sv", label: "always_ff", title: "Sequential always block", lang: "systemverilog", place: "module", body: "always_ff @(posedge ${clk}) begin\n    ${q} <= ${d};${}\nend", check: "logic q, clk, d;" },
  {
    id: "reset-v",
    label: "always_reset",
    title: "Clock and reset logic (active-low, asynchronous reset)",
    lang: "verilog",
    place: "module",
    body: "always @(posedge ${clk} or negedge ${rst_n}) begin\n    if (!${rst_n}) begin\n        ${q} <= ${1'b0};\n    end else begin\n        ${q} <= ${d};${}\n    end\nend",
    check: "reg q; wire clk, rst_n, d;",
  },
  {
    id: "reset-sv",
    label: "always_reset",
    title: "Clock and reset logic (active-low, asynchronous reset)",
    lang: "systemverilog",
    place: "module",
    body: "always_ff @(posedge ${clk} or negedge ${rst_n}) begin\n    if (!${rst_n}) begin\n        ${q} <= ${'0};\n    end else begin\n        ${q} <= ${d};${}\n    end\nend",
    check: "logic q, clk, rst_n, d;",
  },
  { id: "parameter-v", label: "parameter", title: "Parameter declaration", lang: "verilog", place: "module", body: "parameter ${WIDTH} = ${8};" },
  { id: "parameter-sv", label: "parameter", title: "Parameter declaration", lang: "systemverilog", place: "module", body: "parameter int ${WIDTH} = ${8};" },
  { id: "localparam-v", label: "localparam", title: "Local parameter", lang: "verilog", place: "module", body: "localparam ${DEPTH} = ${16};" },
  { id: "localparam-sv", label: "localparam", title: "Local parameter", lang: "systemverilog", place: "module", body: "localparam int ${DEPTH} = ${16};" },
  {
    id: "generate-v",
    label: "generate",
    title: "Generate block (for loop)",
    lang: "verilog",
    place: "module",
    body: "genvar ${i};\ngenerate\n    for (${i} = 0; ${i} < ${8}; ${i} = ${i} + 1) begin : ${gen_bits}\n        assign ${y}[${i}] = ${a}[${i}];${}\n    end\nendgenerate",
    check: "wire [7:0] y, a;",
  },
  {
    id: "generate-sv",
    label: "generate",
    title: "Generate block (for loop)",
    lang: "systemverilog",
    place: "module",
    body: "generate\n    for (genvar ${i} = 0; ${i} < ${8}; ${i}++) begin : ${gen_bits}\n        assign ${y}[${i}] = ${a}[${i}];${}\n    end\nendgenerate",
    check: "logic [7:0] y, a;",
  },
  {
    id: "case",
    label: "case",
    title: "Case statement with a default",
    lang: "both",
    place: "module",
    body: "case (${sel})\n    ${2'd0}: ${y} = ${a};\n    ${2'd1}: ${y} = ${b};\n    default: ${y} = ${1'b0};\nendcase",
    check: "reg y; wire a, b; wire [1:0] sel;\nalways @(*)\n@",
  },
  {
    id: "fsm-sv",
    label: "enum",
    title: "State type (typedef enum)",
    lang: "systemverilog",
    place: "module",
    body: "typedef enum logic [${1}:0] {\n    ${IDLE},\n    ${RUN},\n    ${DONE}\n} ${state_t};\n\n${state_t} ${state}, ${next_state};",
  },
  {
    id: "package",
    label: "package",
    title: "Package declaration",
    lang: "systemverilog",
    place: "file",
    body: "package ${my_pkg};\n\n    parameter int ${WIDTH} = ${8};\n    typedef logic [${WIDTH}-1:0] ${word_t};\n    ${}\n\nendpackage\n",
    check: "@\nmodule t import my_pkg::*; (input word_t a);\nendmodule\n",
  },
  {
    id: "interface",
    label: "interface",
    title: "Interface declaration",
    lang: "systemverilog",
    place: "file",
    body: "interface ${bus_if} (input logic ${clk});\n\n    logic       ${valid};\n    logic       ${ready};\n    logic [${7}:0] ${data};\n\n    modport master (output ${valid}, ${data}, input ${ready});\n    modport slave  (input ${valid}, ${data}, output ${ready});\n\nendinterface\n",
    check: "@\nmodule t (input logic clk);\n    bus_if bus (.clk(clk));\n    assign bus.valid = 1'b0;\nendmodule\n",
  },
  {
    id: "testbench-v",
    label: "testbench",
    title: "Basic testbench skeleton",
    lang: "verilog",
    place: "file",
    body: "`timescale 1ns/1ps\n\nmodule ${design}_tb;\n\n    reg clk = 1'b0;\n    reg rst = 1'b1;\n\n    // Instantiate the design here:\n    // ${design} dut (.clk(clk), .rst(rst));\n\n    always #5 clk = ~clk;\n\n    initial begin\n        #20 rst = 1'b0;\n        ${}\n        #100;\n        $finish;\n    end\n\nendmodule\n",
  },
  {
    id: "testbench-sv",
    label: "testbench",
    title: "Basic testbench skeleton",
    lang: "systemverilog",
    place: "file",
    body: "`timescale 1ns/1ps\n\nmodule ${design}_tb;\n\n    logic clk = 1'b0;\n    logic rst = 1'b1;\n\n    // Instantiate the design here:\n    // ${design} dut (.clk(clk), .rst(rst));\n\n    always #5 clk = ~clk;\n\n    initial begin\n        #20 rst = 1'b0;\n        ${}\n        #100;\n        $finish;\n    end\n\nendmodule\n",
  },
];

export const snippetsFor = (lang: "verilog" | "systemverilog") => HDL_SNIPPETS.filter((s) => s.lang === "both" || s.lang === lang);

/** A snippet's text with every field left at its suggested name. */
export const snippetText = (body: string) => body.replace(/\$\{([^}]*)\}/g, "$1");

/**
 * The same text in the editor's own field syntax: every field numbered in the order it is first met, so that Tab goes
 * top to bottom (a bare ${8} would otherwise be read as "field number 8"), with ${} last.
 */
export function snippetTemplate(body: string): string {
  const order: string[] = [];
  return body.replace(/\$\{([^}]*)\}/g, (_, name: string) => {
    if (!name) return "${99:}";
    if (!order.includes(name)) order.push(name);
    return `\${${order.indexOf(name) + 1}:${name}}`;
  });
}
