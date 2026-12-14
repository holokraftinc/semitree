// Testbench for half_adder: compares {carry, sum} with a + b.
`timescale 1ns / 1ps

module half_adder_tb;
    reg  a, b;
    wire sum, carry;
    integer i;
    integer errors = 0;

    half_adder dut (.a(a), .b(b), .sum(sum), .carry(carry));

    initial begin
        $dumpfile("wave.vcd");
        $dumpvars(0, half_adder_tb);

        for (i = 0; i < 4; i = i + 1) begin
            {a, b} = i[1:0];
            #10;
            // {carry, sum} joins the two outputs into one 2-bit number.
            if ({carry, sum} !== a + b) begin
                $display("FAIL: %b + %b gave carry=%b sum=%b", a, b, carry, sum);
                errors = errors + 1;
            end else begin
                $display("PASS: %b + %b = %b%b", a, b, carry, sum);
            end
        end

        if (errors == 0) $display("The half adder adds correctly.");
        $finish;
    end
endmodule
