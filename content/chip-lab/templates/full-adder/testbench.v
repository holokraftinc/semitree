// Testbench for full_adder: all eight combinations of a, b and carry_in.
`timescale 1ns / 1ps

module full_adder_tb;
    reg  a, b, carry_in;
    wire sum, carry_out;
    integer i;
    integer errors = 0;

    full_adder dut (.a(a), .b(b), .carry_in(carry_in), .sum(sum), .carry_out(carry_out));

    initial begin
        $dumpfile("wave.vcd");
        $dumpvars(0, full_adder_tb);

        for (i = 0; i < 8; i = i + 1) begin
            {a, b, carry_in} = i[2:0];
            #10;
            if ({carry_out, sum} !== a + b + carry_in) begin
                $display("FAIL: %b + %b + %b gave carry_out=%b sum=%b", a, b, carry_in, carry_out, sum);
                errors = errors + 1;
            end else begin
                $display("PASS: %b + %b + %b = %b%b", a, b, carry_in, carry_out, sum);
            end
        end

        if (errors == 0) $display("All 8 rows of the full adder truth table match.");
        $finish;
    end
endmodule
