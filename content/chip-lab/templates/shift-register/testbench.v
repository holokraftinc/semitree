// Testbench for shift_register: shifts in 1, 0, 1, 1 and checks each step.
`timescale 1ns / 1ps

module shift_register_tb;
    reg        clk = 1'b0;
    reg        rst_n = 1'b0;
    reg        shift_en = 1'b0;
    reg        serial_in = 1'b0;
    wire [3:0] q;
    wire       serial_out;
    reg  [3:0] pattern = 4'b1011;   // sent left to right: 1, 0, 1, 1
    reg  [3:0] expected;
    integer    i;
    integer    errors = 0;

    shift_register dut (.clk(clk), .rst_n(rst_n), .shift_en(shift_en),
                        .serial_in(serial_in), .q(q), .serial_out(serial_out));

    always #5 clk = ~clk;

    initial begin
        $dumpfile("wave.vcd");
        $dumpvars(0, shift_register_tb);

        #12;
        if (q !== 4'b0000) begin
            $display("FAIL: q=%b during reset, expected 0000", q);
            errors = errors + 1;
        end else $display("PASS: q=0000 during reset");

        @(negedge clk) begin rst_n = 1'b1; shift_en = 1'b1; end
        expected = 4'b0000;
        for (i = 3; i >= 0; i = i - 1) begin
            serial_in = pattern[i];
            @(negedge clk);   // one rising edge happens in between
            expected = {expected[2:0], pattern[i]};
            if (q !== expected) begin
                $display("FAIL: after shifting in %b, q=%b, expected %b", pattern[i], q, expected);
                errors = errors + 1;
            end else $display("PASS: shifted in %b, q=%b", pattern[i], q);
        end

        // With shift_en low the bits stay put.
        shift_en = 1'b0; serial_in = 1'b0;
        repeat (2) @(negedge clk);
        if (q !== 4'b1011 || serial_out !== 1'b1) begin
            $display("FAIL: hold: q=%b serial_out=%b, expected 1011 and 1", q, serial_out);
            errors = errors + 1;
        end else $display("PASS: holds q=1011 with serial_out=1 when shift_en is 0");

        if (errors == 0) $display("The pattern 1011 arrived in order.");
        $finish;
    end
endmodule
