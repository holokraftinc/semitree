// Four-bit counter: counts 0, 1, 2 ... 15 and then wraps back to 0.
//
// This is SEQUENTIAL logic: it has memory (four flip-flops hold "count")
// and changes only on the rising edge of the clock.
module counter4 (
    input  wire       clk,     // clock
    input  wire       rst_n,   // reset, active low: 0 puts the count back to 0
    input  wire       enable,  // 1 = count, 0 = hold the current value
    output reg  [3:0] count
);
    // Runs on every rising clock edge, or at once when reset goes low.
    always @(posedge clk or negedge rst_n) begin
        if (!rst_n)
            count <= 4'd0;          // "<=" is the non-blocking assignment used for registers
        else if (enable)
            count <= count + 4'd1;  // 15 + 1 does not fit in 4 bits, so it wraps to 0
    end
endmodule
