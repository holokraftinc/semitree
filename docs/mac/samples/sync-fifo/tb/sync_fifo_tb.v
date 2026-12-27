`timescale 1ns/1ps
module sync_fifo_tb;
    reg clk = 0, rst_n = 0, push = 0, pop = 0;
    reg  [7:0] din = 0;
    wire [7:0] dout;
    wire full, empty;
    wire [4:0] level;
    integer i, seed = 7, errors = 0, checks = 0, count = 0;
    reg [7:0] model [0:1023];
    integer head = 0, tail = 0;

    sync_fifo dut (.clk(clk), .rst_n(rst_n), .push(push), .din(din), .pop(pop), .dout(dout), .full(full), .empty(empty), .level(level));
    always #5 clk = ~clk;

    initial begin
        $dumpfile("waves.vcd");
        $dumpvars(0, sync_fifo_tb);
        repeat (2) @(negedge clk);
        rst_n = 1;
        for (i = 0; checks < 200; i = i + 1) begin
            // Fills more often than it empties at first, and the other way round later.
            push = ($random(seed) & 3) != 0 || i < 30;
            pop  = i > 30 && ($random(seed) & 1);
            din  = $random(seed);
            #1;
            if (level !== count || full !== (count == 16) || empty !== (count == 0)) begin
                errors = errors + 1;
                $display("ERROR at %0t: level %0d, expected %0d", $time, level, count);
            end
            if (pop && !empty) begin
                checks = checks + 1;
                if (dout !== model[head]) begin
                    errors = errors + 1;
                    $display("ERROR at %0t: read %h, expected %h", $time, dout, model[head]);
                end
            end
            if (push && count < 16) begin
                model[tail] = din;
                tail = tail + 1;
                if (pop && count > 0) head = head + 1; else count = count + 1;
            end else if (pop && count > 0) begin
                head = head + 1;
                count = count - 1;
            end
            @(negedge clk);
        end
        if (errors == 0) $display("PASS: %0d values read back in order", checks);
        else $display("FAIL: %0d errors", errors);
        $finish;
    end
endmodule
