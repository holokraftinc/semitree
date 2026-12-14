// Testbench for seq_detector_101: sends a bit stream and checks "found"
// after every bit against a simple software model of the same rule.
`timescale 1ns / 1ps

module seq_detector_101_tb;
    reg  clk = 1'b0;
    reg  rst_n = 1'b0;
    reg  in = 1'b0;
    wire found;

    // The stream, sent from bit 15 down to bit 0: 1101 0110 1001 0100
    reg  [15:0] stream = 16'b1101_0110_1001_0100;
    reg  [2:0]  last3 = 3'b000;    // the last three bits sent
    integer     i;
    integer     hits = 0;
    integer     errors = 0;

    seq_detector_101 dut (.clk(clk), .rst_n(rst_n), .in(in), .found(found));

    always #5 clk = ~clk;

    initial begin
        $dumpfile("wave.vcd");
        $dumpvars(0, seq_detector_101_tb);

        #12 @(negedge clk) rst_n = 1'b1;

        for (i = 15; i >= 0; i = i - 1) begin
            in = stream[i];
            @(negedge clk);                 // the FSM takes the bit on the rising edge
            last3 = {last3[1:0], stream[i]};
            if (found !== (last3 == 3'b101)) begin
                $display("FAIL: after bit %0d (%b), found=%b, last three bits %b", 15 - i, stream[i], found, last3);
                errors = errors + 1;
            end else if (found) begin
                hits = hits + 1;
                $display("PASS: pattern 101 detected after bit %0d", 15 - i);
            end
        end

        // This stream holds the pattern 4 times (counting overlaps).
        if (hits !== 4) begin
            $display("FAIL: detected %0d times, expected 4", hits);
            errors = errors + 1;
        end else $display("PASS: detected 101 exactly 4 times");

        if (errors == 0) $display("The FSM tracked the stream correctly.");
        $finish;
    end
endmodule
