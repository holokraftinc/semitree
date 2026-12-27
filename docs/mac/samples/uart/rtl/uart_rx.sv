`include "uart_defs.svh"
module uart_rx import uart_pkg::*; (
  input  logic       clk, rst_n, rx,
  output logic       valid,
  output logic [7:0] data
);
  state_t state;
  logic [2:0] bit_no;
  logic [7:0] tick;

  always_ff @(posedge clk or negedge rst_n)
    if (!rst_n) begin
      state <= IDLE; tick <= '0; bit_no <= '0; valid <= 1'b0; data <= '0;
    end else begin
      valid <= 1'b0;
      tick  <= tick + 8'd1;
      case (state)
        IDLE:  begin tick <= '0; if (!rx) state <= START; end
        START: if (tick == `UART_DIV / 2 + `UART_DIV - 1) begin
                 tick <= '0; bit_no <= '0;
                 if (rx) state <= IDLE; else state <= DATA;
               end
        DATA:  if (tick == `UART_DIV - 1) begin
                 tick <= '0; data[bit_no] <= rx; bit_no <= bit_no + 3'd1;
                 if (bit_no == 3'd7) state <= STOP;
               end
        STOP:  if (tick == `UART_DIV - 1) begin tick <= '0; valid <= 1'b1; state <= IDLE; end
      endcase
    end
endmodule
