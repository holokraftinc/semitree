import type { EditorFileKind, EditorLanguage } from "./editor-types";

/**
 * Starter files for the Chip Lab editor.
 *
 * `starterFile` (what Reset restores, and what an empty Testbench tab starts with) is an empty module with comments
 * that explain each part. It describes no working circuit: the learner writes the logic. `blankFile` (what New
 * gives) is the smallest skeleton, with no comments.
 */

const verilogDesign = (top: string) => `// Design file: the hardware you are describing.
// A module is one block of hardware with named inputs and outputs.
// Rename the ports and add your own logic.

module ${top} (
    input  wire       clk,   // clock: registers update on its rising edge
    input  wire       rst_n, // reset, active low (0 = reset)
    input  wire [3:0] a,     // a 4-bit input bus
    output reg  [3:0] y      // a 4-bit output, driven from an always block
);

    // Combinational logic: "assign" with a plain "=".
    // assign some_wire = a & 4'b1010;

    // Sequential logic: an always block on the clock edge,
    // with non-blocking "<=" assignments.
    always @(posedge clk or negedge rst_n) begin
        if (!rst_n) begin
            y <= 4'b0000;
        end else begin
            // y <= a;  // write your logic here
        end
    end

endmodule
`;

const verilogTestbench = (top: string) => `// Testbench file: code that drives your design and checks it.
// A testbench has no ports. It creates signals, connects them to the
// design (the "device under test", DUT) and changes them over time.

\`timescale 1ns / 1ps

module ${top}_tb;

    // Signals that drive the design are "reg"; signals it drives are "wire".
    reg        clk   = 1'b0;
    reg        rst_n = 1'b0;
    reg  [3:0] a     = 4'd0;
    wire [3:0] y;

    // Connect the design. The port names must match the module in Design.
    ${top} dut (
        .clk  (clk),
        .rst_n(rst_n),
        .a    (a),
        .y    (y)
    );

    // A clock that toggles every 5 ns (a 100 MHz clock).
    always #5 clk = ~clk;

    // Expected values can also be written as comment lines, checked on the
    // waveform after Simulate. Remove the first "//" to use this one:
    // // @expect 45ns y == 4'd5

    initial begin
        // Record every signal of the testbench for the waveform viewer.
        $dumpfile("wave.vcd");
        $dumpvars(0, ${top}_tb);

        // Hold reset for two clock cycles, then release it.
        #20 rst_n = 1'b1;

        // Apply inputs here, for example:
        // a = 4'd5; #10;

        // Check outputs: a line starting with PASS or FAIL is a check.
        // Simulate shows PASS only if every check passes.
        // if (y !== 4'd5) $display("FAIL: y=%d", y); else $display("PASS: y is 5");

        $display("Testbench finished");
        $finish;
    end

endmodule
`;

const vhdlDesign = (top: string) => `-- Design file: the hardware you are describing.
-- The entity lists the ports; the architecture describes the logic.

library ieee;
use ieee.std_logic_1164.all;

entity ${top} is
    port (
        clk : in  std_logic;                     -- clock
        a   : in  std_logic_vector(3 downto 0);  -- a 4-bit input bus
        y   : out std_logic_vector(3 downto 0)   -- a 4-bit output
    );
end entity ${top};

architecture rtl of ${top} is
begin
    -- Write your logic here, for example:
    -- y <= a;
end architecture rtl;
`;

const vhdlTestbench = (top: string) => `-- Testbench file: code that drives your design and checks it.
-- A testbench entity has no ports.

library ieee;
use ieee.std_logic_1164.all;

entity ${top}_tb is
end entity ${top}_tb;

architecture sim of ${top}_tb is
begin
    -- Instantiate ${top} here and drive its inputs from a process.
end architecture sim;
`;

export function starterFile(kind: EditorFileKind, lang: EditorLanguage, top: string): string {
  if (lang === "vhdl") return kind === "design" ? vhdlDesign(top) : vhdlTestbench(top);
  return kind === "design" ? verilogDesign(top) : verilogTestbench(top);
}

export function blankFile(kind: EditorFileKind, lang: EditorLanguage, top: string): string {
  if (lang === "vhdl")
    return kind === "design"
      ? `library ieee;\nuse ieee.std_logic_1164.all;\n\nentity ${top} is\nend entity ${top};\n\narchitecture rtl of ${top} is\nbegin\nend architecture rtl;\n`
      : `entity ${top}_tb is\nend entity ${top}_tb;\n\narchitecture sim of ${top}_tb is\nbegin\nend architecture sim;\n`;
  return kind === "design" ? `module ${top} (\n);\n\nendmodule\n` : `\`timescale 1ns / 1ps\n\nmodule ${top}_tb;\n\n    initial begin\n        $finish;\n    end\n\nendmodule\n`;
}
