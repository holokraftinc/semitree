/**
 * Small, complete design + testbench pairs for the simulator: the acceptance tests run them, and the Simulate panel
 * offers them under "Load an example" so a learner can see a passing run and a waveform before writing their own.
 *
 * Every testbench checks its outputs (PASS/FAIL lines and/or // @expect comments), so each one can PASS or FAIL.
 */
export interface SimExample {
  id: string;
  title: string;
  top: string;
  design: string;
  testbench: string;
}

const and_gate: SimExample = {
  id: "and_gate",
  title: "AND gate (all four inputs)",
  top: "and_gate_tb",
  design: `// A 2-input AND gate: y is 1 only when a and b are both 1.
module and_gate (
    input  wire a,
    input  wire b,
    output wire y
);
    assign y = a & b;
endmodule
`,
  testbench: `\`timescale 1ns / 1ps

module and_gate_tb;
    reg  a, b;
    wire y;
    integer i;

    and_gate dut (.a(a), .b(b), .y(y));

    initial begin
        $dumpfile("wave.vcd");
        $dumpvars(0, and_gate_tb);
        $monitor("%0t ns: a=%b b=%b y=%b", $time, a, b, y);

        // Try all four combinations, 10 ns each, and check y after it settles.
        for (i = 0; i < 4; i = i + 1) begin
            {a, b} = i;
            #10;
            if (y !== (a & b)) $display("FAIL: a=%b b=%b gave y=%b", a, b, y);
            else               $display("PASS: a=%b b=%b y=%b", a, b, y);
        end
        $finish;
    end
endmodule
`,
};

const half_adder: SimExample = {
  id: "half_adder",
  title: "Half adder",
  top: "half_adder_tb",
  design: `// A half adder adds two bits: sum = a XOR b, carry = a AND b.
module half_adder (
    input  wire a,
    input  wire b,
    output wire sum,
    output wire carry
);
    assign sum   = a ^ b;
    assign carry = a & b;
endmodule
`,
  testbench: `\`timescale 1ns / 1ps

module half_adder_tb;
    reg  a = 0, b = 0;
    wire sum, carry;

    half_adder dut (.a(a), .b(b), .sum(sum), .carry(carry));

    // Expected values, checked on the waveform after the run (time, signal, value):
    // @expect 5ns  sum == 0
    // @expect 15ns sum == 1
    // @expect 25ns sum == 1
    // @expect 35ns sum == 0
    // @expect 35ns carry == 1

    initial begin
        $dumpfile("wave.vcd");
        $dumpvars(0, half_adder_tb);
        a = 0; b = 0; #10;
        a = 1; b = 0; #10;
        a = 0; b = 1; #10;
        a = 1; b = 1; #10;
        $display("Half adder testbench done");
        $finish;
    end
endmodule
`,
};

const counter: SimExample = {
  id: "counter",
  title: "4-bit counter with clock",
  top: "counter_tb",
  design: `// A 4-bit counter: counts up by one on every rising clock edge, wraps from 15 to 0.
module counter (
    input  wire       clk,
    input  wire       rst_n,   // active-low reset
    output reg  [3:0] count
);
    always @(posedge clk or negedge rst_n) begin
        if (!rst_n) count <= 4'd0;
        else        count <= count + 4'd1;
    end
endmodule
`,
  testbench: `\`timescale 1ns / 1ps

module counter_tb;
    reg        clk   = 0;
    reg        rst_n = 0;
    wire [3:0] count;
    integer    errors = 0;
    integer    k;

    counter dut (.clk(clk), .rst_n(rst_n), .count(count));

    always #5 clk = ~clk;   // 10 ns clock (100 MHz)

    initial begin
        $dumpfile("wave.vcd");
        $dumpvars(0, counter_tb);
        #12 rst_n = 1;      // release reset between clock edges
        // After each rising edge the count should have gone up by one.
        for (k = 1; k <= 20; k = k + 1) begin
            @(posedge clk); #1;
            if (count !== k[3:0]) begin
                $display("FAIL: after %0d edges count=%0d, expected %0d", k, count, k[3:0]);
                errors = errors + 1;
            end
        end
        if (errors == 0) $display("PASS: counted 20 edges and wrapped at 15");
        $finish;
    end
endmodule
`,
};

const x_and_z: SimExample = {
  id: "x_and_z",
  title: "X and Z values (tri-state bus)",
  top: "tristate_tb",
  design: `// A tri-state buffer: drives the bus only when enable is 1, otherwise lets go (z).
module tristate (
    input  wire       en,
    input  wire [3:0] d,
    output wire [3:0] bus
);
    assign bus = en ? d : 4'bzzzz;
endmodule
`,
  testbench: `\`timescale 1ns / 1ps

module tristate_tb;
    reg        en = 0;
    reg  [3:0] d  = 4'h5;
    reg        unset;          // never assigned: stays x (unknown)
    wire [3:0] bus;

    tristate dut (.en(en), .d(d), .bus(bus));

    // @expect 5ns  bus == 4'bzzzz
    // @expect 15ns bus == 4'h5
    // @expect 15ns unset == x

    initial begin
        $dumpfile("wave.vcd");
        $dumpvars(0, tristate_tb);
        #10 en = 1;
        #5  $display("bus=%b unset=%b", bus, unset);
        #5  d = 4'bx01z;       // some bits unknown, some floating
        #10 en = 0;
        #10 $finish;
    end
endmodule
`,
};

export const EXAMPLES = { and_gate, half_adder, counter, x_and_z } as const;
export const EXAMPLE_LIST: SimExample[] = [and_gate, half_adder, counter, x_and_z];
