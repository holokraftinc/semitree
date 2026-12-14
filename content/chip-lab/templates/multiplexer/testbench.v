// Testbench for mux4: puts a different value on each input and checks that
// sel picks the right one, then repeats with new values.
`timescale 1ns / 1ps

module mux4_tb;
    reg  [1:0] sel;
    reg  [3:0] d0, d1, d2, d3;
    wire [3:0] y;
    reg  [3:0] want;
    integer    round, s;
    integer    errors = 0;

    mux4 dut (.sel(sel), .d0(d0), .d1(d1), .d2(d2), .d3(d3), .y(y));

    initial begin
        $dumpfile("wave.vcd");
        $dumpvars(0, mux4_tb);

        for (round = 0; round < 2; round = round + 1) begin
            if (round == 0) begin d0 = 4'h1; d1 = 4'h2; d2 = 4'h4; d3 = 4'h8; end
            else            begin d0 = 4'hA; d1 = 4'h5; d2 = 4'hF; d3 = 4'h0; end
            for (s = 0; s < 4; s = s + 1) begin
                sel = s[1:0];
                #10;
                case (s)
                    0: want = d0;
                    1: want = d1;
                    2: want = d2;
                    default: want = d3;
                endcase
                if (y !== want) begin
                    $display("FAIL: sel=%0d gave y=%h, expected %h", sel, y, want);
                    errors = errors + 1;
                end else $display("PASS: sel=%0d -> y=%h", sel, y);
            end
        end

        if (errors == 0) $display("The multiplexer selected every input correctly.");
        $finish;
    end
endmodule
