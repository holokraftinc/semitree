// Finite-state machine (FSM): a "101" sequence detector.
// Bits arrive one per clock on "in". The output "found" goes to 1 for one
// clock after the last three bits were 1, 0, 1. Overlaps count, so the
// stream 1 0 1 0 1 contains the pattern twice.
//
// The machine remembers how much of the pattern it has seen so far:
//   IDLE  - nothing useful yet
//   GOT1  - the last bit was 1
//   GOT10 - the last two bits were 1, 0
//   FOUND - the last three bits were 1, 0, 1  (found = 1 here)
// "found" depends only on the state, which makes this a MOORE machine.
module seq_detector_101 (
    input  wire clk,
    input  wire rst_n,   // active-low reset: back to IDLE
    input  wire in,      // the incoming bit stream
    output wire found    // 1 while in state FOUND
);
    localparam IDLE  = 2'd0,
               GOT1  = 2'd1,
               GOT10 = 2'd2,
               FOUND = 2'd3;

    reg [1:0] state, next_state;

    // 1. State register: the only memory, updated on the clock edge.
    always @(posedge clk or negedge rst_n) begin
        if (!rst_n) state <= IDLE;
        else        state <= next_state;
    end

    // 2. Next-state logic: where to go from each state, given the input.
    always @(*) begin
        case (state)
            IDLE:    next_state = in ? GOT1  : IDLE;
            GOT1:    next_state = in ? GOT1  : GOT10;
            GOT10:   next_state = in ? FOUND : IDLE;
            FOUND:   next_state = in ? GOT1  : GOT10;  // the final 1 can start a new pattern
            default: next_state = IDLE;
        endcase
    end

    // 3. Output logic.
    assign found = (state == FOUND);
endmodule
