// 4-to-1 multiplexer ("mux"): a selector switch for data.
// The 2-bit input sel picks which of the four 4-bit inputs reaches y:
//   sel = 0 -> d0, 1 -> d1, 2 -> d2, 3 -> d3
module mux4 (
    input  wire [1:0] sel,
    input  wire [3:0] d0,
    input  wire [3:0] d1,
    input  wire [3:0] d2,
    input  wire [3:0] d3,
    output reg  [3:0] y
);
    // always @(*) describes combinational logic: it re-runs whenever any
    // input changes. Every case gives y a value, so no memory is created.
    always @(*) begin
        case (sel)
            2'd0:    y = d0;
            2'd1:    y = d1;
            2'd2:    y = d2;
            default: y = d3;
        endcase
    end
endmodule
