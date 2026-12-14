// AND gate: the output y is 1 only when input a AND input b are both 1.
//
// Try this: change "&" to "|" (OR) or "^" (XOR), then Simulate and watch
// which testbench checks start to FAIL.
module and_gate (
    input  wire a,
    input  wire b,
    output wire y
);
    // "assign" describes logic that is always connected, like a wire.
    assign y = a & b;
endmodule
