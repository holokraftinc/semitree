// Testbench for and_gate: tries all four input combinations and checks y.
`timescale 1ns / 1ps

module and_gate_tb;
    reg  a, b;        // the testbench drives these
    wire y;           // the design drives this
    integer i;
    integer errors = 0;

    // The "device under test" (DUT): our AND gate.
    and_gate dut (.a(a), .b(b), .y(y));

    initial begin
        $dumpfile("wave.vcd");
        $dumpvars(0, and_gate_tb);

        // i counts 0, 1, 2, 3 = binary 00, 01, 10, 11.
        for (i = 0; i < 4; i = i + 1) begin
            {a, b} = i[1:0];
            #10;  // wait 10 ns for the output to settle
            if (y !== (a & b)) begin
                $display("FAIL: a=%b b=%b gave y=%b, expected %b", a, b, y, a & b);
                errors = errors + 1;
            end else begin
                $display("PASS: a=%b b=%b -> y=%b", a, b, y);
            end
        end

        if (errors == 0) $display("All 4 rows of the truth table match.");
        $finish;
    end
endmodule
