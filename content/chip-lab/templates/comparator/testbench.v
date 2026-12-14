// Testbench for comparator4: checks all 16 x 16 = 256 pairs of inputs.
`timescale 1ns / 1ps

module comparator4_tb;
    reg  [3:0] a, b;
    wire       a_gt_b, a_eq_b, a_lt_b;
    integer    i, j;
    integer    errors = 0;

    comparator4 dut (.a(a), .b(b), .a_gt_b(a_gt_b), .a_eq_b(a_eq_b), .a_lt_b(a_lt_b));

    initial begin
        $dumpfile("wave.vcd");
        $dumpvars(0, comparator4_tb);

        for (i = 0; i < 16; i = i + 1) begin
            for (j = 0; j < 16; j = j + 1) begin
                a = i[3:0];
                b = j[3:0];
                #2;
                if (a_gt_b !== (i > j) || a_eq_b !== (i == j) || a_lt_b !== (i < j)) begin
                    $display("FAIL: a=%0d b=%0d gave gt=%b eq=%b lt=%b", a, b, a_gt_b, a_eq_b, a_lt_b);
                    errors = errors + 1;
                end
            end
        end

        // A few spot checks you can find on the waveform.
        a = 4'd9;  b = 4'd3;  #2 if (a_gt_b === 1'b1) $display("PASS: 9 > 3");  else begin $display("FAIL: 9 > 3");  errors = errors + 1; end
        a = 4'd7;  b = 4'd7;  #2 if (a_eq_b === 1'b1) $display("PASS: 7 == 7"); else begin $display("FAIL: 7 == 7"); errors = errors + 1; end
        a = 4'd2;  b = 4'd14; #2 if (a_lt_b === 1'b1) $display("PASS: 2 < 14"); else begin $display("FAIL: 2 < 14"); errors = errors + 1; end

        if (errors == 0) $display("PASS: all 256 input pairs compared correctly");
        else             $display("FAIL: %0d checks were wrong", errors);
        $finish;
    end
endmodule
