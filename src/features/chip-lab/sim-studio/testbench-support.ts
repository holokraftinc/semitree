/**
 * Testbench constructs, and what really happens with each in Simulation Studio. Shown in Chip Lab and written to
 * docs/CHIP_LAB_TESTBENCH_FEATURES.md (npm run chip-lab:testbench-features).
 *
 * Every entry is run on the real engine by sim-studio.test.ts: a supported one must print the values its snippet
 * expects, an unsupported one must be refused or fail with an error. Change an entry only together with its snippet.
 * RTL language features are in engine/language-support.ts.
 */
import type { SupportLevel } from "../engine/language-support";

export interface TestbenchFeature {
  id: string;
  group: "Stimulus and timing" | "Output" | "Checks and ending" | "SystemVerilog" | "Verification methodology";
  name: string;
  level: Exclude<SupportLevel, "untested">;
  note?: string;
  /** Compiled as SystemVerilog. */
  sv?: boolean;
  /** What goes in the module: declarations and blocks. */
  code: string;
  /** What the run must print. For an unsupported feature: not used. */
  prints?: RegExp;
}

const say = (body: string) => `initial begin ${body} $finish; end`;

export const TESTBENCH_FEATURES: TestbenchFeature[] = [
  { id: "initial", group: "Stimulus and timing", name: "initial blocks", level: "supported", code: say('$display("ok %0d", 1 + 2);'), prints: /ok 3/ },
  { id: "clock", group: "Stimulus and timing", name: "Clock generation with always and forever", level: "supported", code: `reg c1 = 0, c2 = 0; integer n = 0, m = 0; always #5 c1 = ~c1; initial forever #10 c2 = ~c2; always @(posedge c1) n = n + 1; always @(posedge c2) m = m + 1; ${say('#101 $display("n=%0d m=%0d", n, m);')}`, prints: /n=10 m=5/ },
  { id: "delays", group: "Stimulus and timing", name: "Delays, @(posedge), wait and repeat", level: "supported", code: `reg clk = 0; reg go = 0; always #5 clk = ~clk; initial #22 go = 1; ${say('wait (go); repeat (2) @(posedge clk); $display("t=%0t", $time);')}`, prints: /t=35/ },
  { id: "assignments", group: "Stimulus and timing", name: "Blocking and non-blocking assignments", level: "supported", code: `reg [3:0] a = 1, b = 2; ${say('a <= b; b <= a; #1 $display("swap %0d %0d", a, b); a = b; b = a; $display("copy %0d %0d", a, b);')}`, prints: /swap 2 1[\s\S]*copy 1 1/ },
  { id: "fork", group: "Stimulus and timing", name: "fork and join", level: "supported", code: say('fork #10 $display("ten"); #5 $display("five"); join $display("t=%0t", $time);'), prints: /five[\s\S]*ten[\s\S]*t=10/ },
  { id: "tasks", group: "Stimulus and timing", name: "Tasks and functions", level: "supported", code: `function [7:0] twice(input [7:0] x); twice = 2 * x; endfunction task wait5(output integer t); begin #5 t = $time; end endtask integer t; ${say('wait5(t); $display("t=%0d f=%0d", t, twice(21));')}`, prints: /t=5 f=42/ },
  { id: "force", group: "Stimulus and timing", name: "force and release", level: "supported", code: `wire w = 1'b0; ${say('force w = 1\'b1; #1 $display("forced %b", w); release w; #1 $display("released %b", w);')}`, prints: /forced 1[\s\S]*released 0/ },
  { id: "random", group: "Stimulus and timing", name: "$random and $urandom", level: "partial", note: "They give the same sequence on every run. For another sequence, read the seed: $value$plusargs(\"SEED=%d\", seed), then $random(seed).", code: `integer s = 7, a, b; ${say('a = $random(s); s = 7; b = $random(s); $display("same=%b", a == b);')}`, prints: /same=1/ },
  { id: "plusargs", group: "Stimulus and timing", name: "$value$plusargs and $test$plusargs", level: "supported", code: say('if (!$test$plusargs("nothing")) $display("not given");'), prints: /not given/ },
  { id: "hierarchy", group: "Stimulus and timing", name: "Reading a signal inside the design (dut.signal)", level: "supported", code: `inner u(); ${say('#1 $display("inside=%0d", u.secret);')} endmodule module inner; reg [3:0] secret = 9;`, prints: /inside=9/ },
  { id: "display", group: "Output", name: "$display, $write and $strobe", level: "supported", code: `reg [7:0] v = 0; ${say('v <= 5; $strobe("strobe %0d", v); $display("display %0d", v); $write("a"); $write("b\\n"); #1;')}`, prints: /display 0[\s\S]*ab[\s\S]*strobe 5/ },
  { id: "monitor", group: "Output", name: "$monitor", level: "supported", code: `reg [3:0] v = 0; initial $monitor("v=%0d at %0t", v, $time); ${say("#5 v = 1; #5 v = 2; #1;")}`, prints: /v=0 at 0[\s\S]*v=1 at 5[\s\S]*v=2 at 10/ },
  { id: "dump", group: "Output", name: "$dumpfile and $dumpvars", level: "supported", note: "The waveform opens in the Waveforms view.", code: `reg v = 0; ${say('$dumpfile("x.vcd"); $dumpvars; #5 v = 1; #5 $display("dumped");')}`, prints: /dumped/ },
  { id: "finish", group: "Checks and ending", name: "$finish", level: "supported", code: say('$display("bye");'), prints: /bye/ },
  { id: "stop", group: "Checks and ending", name: "$stop", level: "partial", note: "There is no interactive debugger, so $stop ends the run.", code: 'initial begin $display("before"); $stop; $display("after"); end', prints: /before(?![\s\S]*after)/ },
  { id: "fatal", group: "Checks and ending", name: "$fatal", level: "supported", note: "Ends the run as Simulation failed, and counts as a failed check.", sv: true, code: 'initial begin #1 $fatal(1, "broken"); end', prints: /broken/ },
  { id: "error", group: "Checks and ending", name: "$error, $warning and $info", level: "supported", note: "$error counts as a failed check; the run goes on.", sv: true, code: say('$error("bad thing"); $warning("careful"); $info("fyi"); $display("still here");'), prints: /bad thing[\s\S]*still here/ },
  { id: "self-check", group: "Checks and ending", name: "Self-checks printed as PASS: and FAIL:", level: "supported", note: "A line has to start with PASS or FAIL. Those words anywhere else in a line mean nothing.", code: say('if (1 + 1 == 2) $display("PASS: adds"); else $display("FAIL: adds");'), prints: /PASS: adds/ },
  { id: "assert", group: "Checks and ending", name: "Immediate assertions", level: "supported", sv: true, code: say('a1: assert (1 + 1 == 2) else $error("no"); $display("asserted");'), prints: /asserted/ },
  { id: "concurrent", group: "Checks and ending", name: "Concurrent assertions (assert property)", level: "unsupported", sv: true, code: `reg clk = 0; always #5 clk = ~clk; assert property (@(posedge clk) 1); ${say("#20;")}` },
  { id: "queues", group: "SystemVerilog", name: "Queues and dynamic arrays", level: "supported", sv: true, code: `int q[$]; int d[]; ${say('q.push_back(4); q.push_back(5); d = new[3]; $display("q=%0d d=%0d first=%0d", q.size(), d.size(), q.pop_front());')}`, prints: /q=2 d=3 first=4/ },
  { id: "strings", group: "SystemVerilog", name: "string variables", level: "supported", sv: true, code: `string s; ${say('s = {"ab", "cd"}; $display("%s %0d", s, s.len());')}`, prints: /abcd 4/ },
  { id: "interfaces", group: "SystemVerilog", name: "Interfaces in a testbench", level: "supported", sv: true, code: `bus_if b(); ${say('b.data = 8\'h5a; #1 $display("bus=%h", b.data);')} endmodule interface bus_if; logic [7:0] data; endinterface module unused_m;`, prints: /bus=5a/ },
  { id: "join-any", group: "SystemVerilog", name: "join_any, join_none and disable fork", level: "supported", sv: true, code: say('fork #5; #50; join_any disable fork; $display("t=%0t", $time);'), prints: /t=5/ },
  { id: "urandom-range", group: "SystemVerilog", name: "$urandom_range", level: "supported", sv: true, code: `int v; ${say('v = $urandom_range(9, 4); $display("in=%b", v >= 4 && v <= 9);')}`, prints: /in=1/ },
  { id: "final", group: "SystemVerilog", name: "final blocks", level: "supported", sv: true, code: `final $display("last"); ${say('$display("first");')}`, prints: /first[\s\S]*last/ },
  { id: "assoc", group: "SystemVerilog", name: "Associative arrays", level: "unsupported", sv: true, code: `int m[string]; ${say('m["a"] = 1; $display("%0d", m["a"]);')}` },
  { id: "clocking", group: "SystemVerilog", name: "Clocking blocks", level: "unsupported", sv: true, code: `reg clk = 0; reg d; always #5 clk = ~clk; clocking cb @(posedge clk); input d; endclocking ${say("@(cb);")}` },
  { id: "virtual-if", group: "SystemVerilog", name: "Virtual interfaces", level: "unsupported", sv: true, code: `virtual vif_if v; ${say("#1;")} endmodule interface vif_if; logic x; endinterface module unused_v;` },
  { id: "mailbox", group: "SystemVerilog", name: "Mailboxes and semaphores", level: "unsupported", sv: true, code: `mailbox mb; ${say("mb = new();")}` },
  { id: "randomize", group: "Verification methodology", name: "Constraints and randomize()", level: "unsupported", sv: true, code: `class P; rand bit [3:0] a; constraint c { a > 3; } endclass P p; ${say("p = new; void'(p.randomize());")}` },
  { id: "covergroup", group: "Verification methodology", name: "Covergroups", level: "unsupported", sv: true, code: `reg clk = 0; reg [1:0] a = 0; covergroup cg @(posedge clk); coverpoint a; endgroup cg c1 = new; ${say("#1;")}` },
  { id: "uvm", group: "Verification methodology", name: "UVM", level: "unsupported", note: "Not part of this phase.", sv: true, code: `import uvm_pkg::*; ${say("#1;")}` },
];

/** The snippet as a testbench file. */
export const featureTestbench = (f: TestbenchFeature) => `\`timescale 1ns/1ns\nmodule feature_tb;\n  ${f.code}\nendmodule\n`;
