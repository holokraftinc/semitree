/**
 * Internal test projects for Simulation Studio (the brief's Fixtures A to L). Used by the automated tests (the unit
 * tests and scripts/e2e) and by the Mac app's engine check (desktop/web/lib/engine-check.ts); the website never ships them.
 *
 * Every self-checking fixture also has a `broken` design: the same testbench must report it as failed. That is what
 * shows the testbench really verifies something, rather than printing PASS whatever happens.
 */
import type { SimConfig } from "../sim-config";
import type { FunctionalStatus, SimState } from "../sim-types";

export interface SimFixture {
  id: string;
  title: string;
  files: Record<string, string>;
  config?: Partial<SimConfig>;
  expect: { state: SimState; functional: FunctionalStatus; passed?: number; failed?: number; output?: RegExp; reason?: RegExp };
  /** File texts that replace the design's, and how many checks must then fail. */
  broken?: { files: Record<string, string>; failed: number };
}

const CHECK = `    integer errors = 0;
    task check(input [127:0] got, input [127:0] want, input [8*24-1:0] what);
        if (got === want) $display("PASS: %0s", what);
        else begin
            errors = errors + 1;
            $display("FAIL: %0s got %b, expected %b", what, got, want);
        end
    endtask
`;

const gateTb = (name: string, top: string, expected: [string, number][]) => `\`timescale 1ns/1ps
module ${top};
    reg a, b;
    wire y;
    ${name} dut (.a(a), .b(b), .y(y));
${CHECK}
    initial begin
${expected.map(([bits, y]) => `        a = ${bits[0]}; b = ${bits[1]}; #10 check(y, 1'b${y}, "a=${bits[0]} b=${bits[1]}");`).join("\n")}
        $finish;
    end
endmodule
`;

const gate = (name: string, op: string) => `module ${name}(input wire a, input wire b, output wire y);\n    assign y = a ${op} b;\nendmodule\n`;
const half = (sum: string) => `module half_adder(input wire a, input wire b, output wire sum, output wire carry);\n    assign sum = ${sum};\n    assign carry = a & b;\nendmodule\n`;
const full = (cout: string) => `module full_adder(input wire a, input wire b, input wire cin, output wire sum, output wire cout);\n    assign sum = a ^ b ^ cin;\n    assign cout = ${cout};\nendmodule\n`;

export const COUNTER = `module counter #(parameter WIDTH = 4) (
    input  wire clk,
    input  wire rst_n,
    input  wire en,
    output reg  [WIDTH-1:0] count
);
    always @(posedge clk or negedge rst_n)
        if (!rst_n)  count <= {WIDTH{1'b0}};
        else if (en) count <= count + 1'b1;
endmodule
`;

export const COUNTER_TB = `\`timescale 1ns/1ps
module counter_tb;
    reg clk = 0, rst_n = 0, en = 0;
    wire [3:0] count;
    counter #(.WIDTH(4)) dut (.clk(clk), .rst_n(rst_n), .en(en), .count(count));
    always #5 clk = ~clk;
${CHECK}
    initial begin
        $dumpfile("counter.vcd");
        $dumpvars(0, counter_tb);
        $monitor("t=%0t rst_n=%b en=%b count=%0d", $time, rst_n, en, count);
        #12 check(count, 0, "held in reset");
        @(negedge clk) rst_n = 1; en = 1;
        repeat (5) @(negedge clk);
        check(count, 5, "counts to 5");
        en = 0;
        repeat (3) @(negedge clk);
        check(count, 5, "holds when disabled");
        en = 1;
        repeat (10) @(negedge clk);
        check(count, 15, "reaches 15");
        @(negedge clk) check(count, 0, "rolls over to 0");
        repeat (3) @(negedge clk);
        #2 rst_n = 0;
        #1 check(count, 0, "asynchronous reset");
        $finish;
    end
endmodule
`;

const RIPPLE = {
  "rtl/full_adder.v": full("(a & b) | (cin & (a ^ b))"),
  "rtl/ripple_adder.v": `module ripple_adder(input wire [3:0] a, input wire [3:0] b, input wire cin, output wire [3:0] sum, output wire cout);
    wire [4:0] c;
    assign c[0] = cin;
    assign cout = c[4];
    genvar i;
    generate
        for (i = 0; i < 4; i = i + 1) begin : bits
            full_adder fa (.a(a[i]), .b(b[i]), .cin(c[i]), .sum(sum[i]), .cout(c[i+1]));
        end
    endgenerate
endmodule
`,
};

const SV_FSM = `module traffic (input logic clk, input logic rst, input logic car, output logic [1:0] light);
    typedef enum logic [1:0] {RED, GREEN, YELLOW} state_t;
    state_t state, next;
    always_ff @(posedge clk) if (rst) state <= RED; else state <= next;
    always_comb begin
        next = state;
        case (state)
            RED:    if (car) next = GREEN;
            GREEN:  if (!car) next = YELLOW;
            YELLOW: next = RED;
            default: next = RED;
        endcase
    end
    assign light = state;
endmodule
`;

export const SIM_FIXTURES: SimFixture[] = [
  {
    id: "A",
    title: "AND gate, all 4 input combinations",
    files: { "rtl/and_gate.v": gate("and_gate", "&"), "tb/and_gate_tb.v": gateTb("and_gate", "and_gate_tb", [["00", 0], ["01", 0], ["10", 0], ["11", 1]]) },
    expect: { state: "completed", functional: "passed", passed: 4, failed: 0 },
    broken: { files: { "rtl/and_gate.v": gate("and_gate", "|") }, failed: 2 },
  },
  {
    id: "B",
    title: "OR gate, all 4 input combinations",
    files: { "rtl/or_gate.v": gate("or_gate", "|"), "tb/or_gate_tb.v": gateTb("or_gate", "or_gate_tb", [["00", 0], ["01", 1], ["10", 1], ["11", 1]]) },
    expect: { state: "completed", functional: "passed", passed: 4, failed: 0 },
    broken: { files: { "rtl/or_gate.v": gate("or_gate", "^") }, failed: 1 },
  },
  {
    id: "C",
    title: "Half adder, sum and carry for all 4 input combinations",
    files: {
      "rtl/half_adder.v": half("a ^ b"),
      "tb/half_adder_tb.v": `\`timescale 1ns/1ps
module half_adder_tb;
    reg a, b;
    wire sum, carry;
    integer i;
    half_adder dut (.a(a), .b(b), .sum(sum), .carry(carry));
${CHECK}
    initial begin
        for (i = 0; i < 4; i = i + 1) begin
            {a, b} = i[1:0];
            #10 check(sum, (i == 1 || i == 2), "sum");
            check(carry, (i == 3), "carry");
        end
        $finish;
    end
endmodule
`,
    },
    expect: { state: "completed", functional: "passed", passed: 8, failed: 0 },
    broken: { files: { "rtl/half_adder.v": half("a | b") }, failed: 1 },
  },
  {
    id: "D",
    title: "Full adder, all 8 input combinations",
    files: {
      "rtl/full_adder.v": full("(a & b) | (cin & (a ^ b))"),
      "tb/full_adder_tb.v": `\`timescale 1ns/1ps
module full_adder_tb;
    reg a, b, cin;
    wire sum, cout;
    integer i;
    reg [1:0] want;
    full_adder dut (.a(a), .b(b), .cin(cin), .sum(sum), .cout(cout));
${CHECK}
    initial begin
        for (i = 0; i < 8; i = i + 1) begin
            {a, b, cin} = i[2:0];
            want = i[0] + i[1] + i[2];
            #10 check({cout, sum}, want, "a+b+cin");
        end
        $finish;
    end
endmodule
`,
    },
    expect: { state: "completed", functional: "passed", passed: 8, failed: 0 },
    broken: { files: { "rtl/full_adder.v": full("a & b") }, failed: 2 },
  },
  {
    id: "E",
    title: "Counter: counting, enable, rollover and reset, with a clock",
    files: { "rtl/counter.v": COUNTER, "tb/counter_tb.v": COUNTER_TB },
    expect: { state: "completed", functional: "passed", passed: 6, failed: 0, output: /count=15/ },
    broken: { files: { "rtl/counter.v": COUNTER.replace("posedge clk or negedge rst_n", "posedge clk") }, failed: 1 },
  },
  {
    id: "F",
    title: "Several files: a ripple adder made of full adders, all 512 sums",
    files: {
      ...RIPPLE,
      "tb/ripple_adder_tb.v": `\`timescale 1ns/1ps
module ripple_adder_tb;
    reg [3:0] a, b;
    reg cin;
    wire [3:0] sum;
    wire cout;
    integer i, bad;
    ripple_adder dut (.a(a), .b(b), .cin(cin), .sum(sum), .cout(cout));
    initial begin
        bad = 0;
        for (i = 0; i < 512; i = i + 1) begin
            {a, b, cin} = i[8:0];
            #1 if ({cout, sum} !== a + b + cin) begin
                bad = bad + 1;
                if (bad < 4) $display("a=%0d b=%0d cin=%b gave %0d", a, b, cin, {cout, sum});
            end
        end
        if (bad == 0) $display("PASS: all 512 sums");
        else $display("FAIL: %0d of 512 sums are wrong", bad);
        $finish;
    end
endmodule
`,
    },
    config: { designTop: "ripple_adder", simTop: "ripple_adder_tb" },
    expect: { state: "completed", functional: "passed", passed: 1, failed: 0 },
    broken: { files: { "rtl/full_adder.v": full("(a & b) | (cin & a)") }, failed: 1 },
  },
  {
    id: "G",
    title: "SystemVerilog: a state machine checked with immediate assertions",
    files: {
      "rtl/traffic.sv": SV_FSM,
      "tb/traffic_tb.sv": `\`timescale 1ns/1ps
module traffic_tb;
    logic clk = 0, rst = 1, car = 0;
    logic [1:0] light;
    traffic dut (.clk, .rst, .car, .light);
    always #5 clk = ~clk;
    task automatic step(input logic c, input logic [1:0] want);
        car = c;
        @(negedge clk);
        a_light: assert (light == want) else $error("light is %0d, expected %0d", light, want);
    endtask
    initial begin
        @(negedge clk) rst = 0;
        step(0, 0);
        step(1, 1);
        step(1, 1);
        step(0, 2);
        step(0, 0);
        $finish;
    end
endmodule
`,
    },
    expect: { state: "completed", functional: "passed", passed: 1, failed: 0 },
    broken: { files: { "rtl/traffic.sv": SV_FSM.replace("next = YELLOW", "next = RED") }, failed: 1 },
  },
  {
    id: "H",
    title: "A failing testbench: the design is wrong, and the run ends with $fatal",
    files: {
      "rtl/and_gate.v": gate("and_gate", "|"),
      "tb/and_gate_tb.sv": `\`timescale 1ns/1ps
module and_gate_tb;
    logic a, b, y;
    and_gate dut (.a(a), .b(b), .y(y));
    initial begin
        a = 1; b = 1; #10;
        if (y !== 1) $fatal(1, "1 AND 1 gave %b", y);
        a = 1; b = 0; #10;
        if (y !== 0) $fatal(1, "1 AND 0 gave %b", y);
        $finish;
    end
endmodule
`,
    },
    expect: { state: "simulation-failed", functional: "failed", failed: 1, output: /1 AND 0 gave 1/, reason: /\$fatal/ },
  },
  { id: "I", title: "No testbench", files: { "rtl/and_gate.v": gate("and_gate", "&") }, expect: { state: "preparation-failed", functional: "not-run", reason: /There is no testbench/ } },
  {
    id: "J",
    title: "A testbench that never ends, stopped at its simulated-time limit",
    files: { "rtl/counter.v": COUNTER, "tb/counter_tb.v": "`timescale 1ns/1ps\nmodule counter_tb;\n    reg clk = 0;\n    wire [3:0] count;\n    counter dut (.clk(clk), .rst_n(1'b1), .en(1'b1), .count(count));\n    always #5 clk = ~clk;\n    initial $display(\"started\");\nendmodule\n" },
    config: { simTimeLimit: { value: 2, unit: "us" } },
    expect: { state: "timed-out", functional: "inconclusive", output: /started/, reason: /simulated-time limit/ },
  },
  {
    id: "K",
    title: "A run that has to be stopped: a loop that never lets time move on",
    files: { "rtl/and_gate.v": gate("and_gate", "&"), "tb/and_gate_tb.v": "`timescale 1ns/1ps\nmodule and_gate_tb;\n    reg a = 0, b = 0;\n    wire y;\n    integer n = 0;\n    and_gate dut (.a(a), .b(b), .y(y));\n    initial begin\n        $display(\"entering the loop\");\n        while (1) n = n + 1;\n    end\nendmodule\n" },
    config: { runTimeoutSec: 60 },
    // Cancelled by the test. The browser test does this on a real worker.
    expect: { state: "cancelled", functional: "inconclusive" },
  },
  {
    id: "L",
    title: "Invalid configuration: the design module is chosen as simulation top",
    files: { "rtl/counter.v": COUNTER, "tb/counter_tb.v": COUNTER_TB },
    config: { simTop: "counter" },
    expect: { state: "preparation-failed", functional: "not-run", reason: /counter is a design module, not a testbench/ },
  },
];

/** A testbench that runs to the end without checking anything: never a pass. */
export const NO_CHECKS_TB = COUNTER_TB.replace(/(?<!task )check\([^;]*\);/g, ";");
