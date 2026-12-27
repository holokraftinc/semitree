`timescale 1ns/1ps
module uart_tb;
  logic clk = 0, rst_n = 0, start = 0, busy, valid;
  logic [7:0] data_i = 0, data_o, got = 0;
  int errors = 0;
  logic seen = 0;
  uart_loop dut (.clk(clk), .rst_n(rst_n), .start(start), .data_i(data_i), .busy(busy), .valid(valid), .data_o(data_o));
  always #5 clk = ~clk;
  always @(posedge clk) if (valid) begin got <= data_o; seen <= 1; end

  task send(input logic [7:0] b);
    @(negedge clk); data_i = b; start = 1; seen = 0;
    @(negedge clk); start = 0;
    repeat (140) @(negedge clk);
    if (!seen || got !== b) begin
      errors++;
      $display("ERROR: sent %h, received %h%s", b, got, seen ? "" : " (nothing came)");
    end
  endtask

  initial begin
    $dumpfile("waves.vcd");
    $dumpvars(0, uart_tb);
    repeat (2) @(negedge clk);
    rst_n = 1;
    send(8'h01); send(8'h34); send(8'hA6); send(8'h0E);
    if (errors == 0) $display("PASS: all four bytes came back");
    else $display("FAIL: %0d of 4 bytes are wrong", errors);
    $finish;
  end
endmodule

// The answer: the start state of uart_rx waits a bit and a half, where the first data bit already is. It must look at the
// middle of the start bit, so change `UART_DIV / 2 + `UART_DIV - 1  to  `UART_DIV / 2 - 1  and simulate again.
