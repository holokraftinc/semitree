`include "uart_defs.svh"
module uart_tx import uart_pkg::*; (
  input  logic       clk, rst_n, start,
  input  logic [7:0] data,
  output logic       tx, busy
);
  state_t state;
  logic [7:0] shift;
  logic [2:0] bit_no;
  logic [7:0] tick;
  wire last = tick == `UART_DIV - 1;
  assign busy = state != IDLE;

  always_ff @(posedge clk or negedge rst_n)
    if (!rst_n) begin
      state <= IDLE; tx <= 1'b1; tick <= '0; bit_no <= '0; shift <= '0;
    end else begin
      tick <= (state == IDLE || last) ? 8'd0 : tick + 8'd1;
      case (state)
        IDLE:  if (start) begin shift <= data; tx <= 1'b0; state <= START; end
        START: if (last) begin tx <= shift[0]; bit_no <= '0; state <= DATA; end
        DATA:  if (last) begin
                 if (bit_no == 3'd7) begin tx <= 1'b1; state <= STOP; end
                 else begin tx <= shift[bit_no + 3'd1]; bit_no <= bit_no + 3'd1; end
               end
        STOP:  if (last) state <= IDLE;
      endcase
    end
endmodule
