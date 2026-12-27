module uart_loop (input logic clk, rst_n, start, input logic [7:0] data_i, output logic busy, valid, output logic [7:0] data_o);
  logic line;
  uart_tx tx (.clk(clk), .rst_n(rst_n), .start(start), .data(data_i), .tx(line), .busy(busy));
  uart_rx rx (.clk(clk), .rst_n(rst_n), .rx(line), .valid(valid), .data(data_o));
endmodule
