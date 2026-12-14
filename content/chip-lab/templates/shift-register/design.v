// Four-bit shift register (serial in, parallel out).
// On each rising clock edge every bit moves one place to the left and the
// new bit "serial_in" enters on the right. After four clocks, the last four
// bits you sent are all visible at once on q.
module shift_register (
    input  wire       clk,
    input  wire       rst_n,      // active-low reset: clears all bits
    input  wire       shift_en,   // 1 = shift on this clock edge
    input  wire       serial_in,  // the bit entering on the right
    output reg  [3:0] q,          // all four stored bits
    output wire       serial_out  // the bit leaving on the left
);
    always @(posedge clk or negedge rst_n) begin
        if (!rst_n)
            q <= 4'b0000;
        else if (shift_en)
            q <= {q[2:0], serial_in};   // { } joins bits: drop q[3], add serial_in
    end

    assign serial_out = q[3];
endmodule
