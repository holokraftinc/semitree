// Testbench for or_not_gates: checks both outputs for every input pair.
`timescale 1ns / 1ps

module or_not_gates_tb;
    reg  a, b;
    wire y_or, y_not;
    integer i;
    integer errors = 0;

    or_not_gates dut (.a(a), .b(b), .y_or(y_or), .y_not(y_not));

    initial begin
        $dumpfile("wave.vcd");
        $dumpvars(0, or_not_gates_tb);

        for (i = 0; i < 4; i = i + 1) begin
            {a, b} = i[1:0];
            #10;
            if (y_or !== (a | b) || y_not !== ~a) begin
                $display("FAIL: a=%b b=%b gave y_or=%b y_not=%b", a, b, y_or, y_not);
                errors = errors + 1;
            end else begin
                $display("PASS: a=%b b=%b -> y_or=%b y_not=%b", a, b, y_or, y_not);
            end
        end

        if (errors == 0) $display("OR and NOT match their truth tables.");
        $finish;
    end
endmodule
