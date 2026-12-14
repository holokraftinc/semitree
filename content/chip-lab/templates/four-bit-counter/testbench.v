// Testbench for counter4: reset, count, wrap around, hold.
`timescale 1ns / 1ps

module counter4_tb;
    reg        clk = 1'b0;
    reg        rst_n = 1'b0;
    reg        enable = 1'b0;
    wire [3:0] count;
    integer    i;
    integer    errors = 0;

    counter4 dut (.clk(clk), .rst_n(rst_n), .enable(enable), .count(count));

    // A clock that flips every 5 ns: one full cycle every 10 ns (100 MHz).
    always #5 clk = ~clk;

    task check(input [3:0] want, input [8*24-1:0] what);
        begin
            if (count !== want) begin
                $display("FAIL: %0s: count=%0d, expected %0d", what, count, want);
                errors = errors + 1;
            end else begin
                $display("PASS: %0s: count=%0d", what, count);
            end
        end
    endtask

    initial begin
        $dumpfile("wave.vcd");
        $dumpvars(0, counter4_tb);

        // 1. Held in reset, the count is 0.
        #12 check(4'd0, "during reset");

        // 2. Release reset and enable counting. Inputs change on the falling
        //    edge (negedge), half a cycle away from the rising edge.
        @(negedge clk) begin rst_n = 1'b1; enable = 1'b1; end
        repeat (5) @(negedge clk);
        check(4'd5, "after 5 clock edges");

        // 3. Count on: 16 more edges brings it back round to 5 (it wrapped at 15).
        for (i = 0; i < 16; i = i + 1) @(negedge clk);
        check(4'd5, "after wrapping past 15");

        // 4. With enable low, the count holds still.
        enable = 1'b0;
        repeat (3) @(negedge clk);
        check(4'd5, "while enable is 0");

        // 5. Reset again in the middle of counting.
        rst_n = 1'b0;
        #1 check(4'd0, "after a second reset");

        if (errors == 0) $display("The counter counted, wrapped, held and reset correctly.");
        $finish;
    end
endmodule
