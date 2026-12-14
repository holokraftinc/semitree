// Half adder: adds two single bits.
//   1 + 1 = 2, which is "10" in binary: sum is the right digit, carry the left.
//
//   a b | carry sum
//   0 0 |   0    0
//   0 1 |   0    1
//   1 0 |   0    1
//   1 1 |   1    0
module half_adder (
    input  wire a,
    input  wire b,
    output wire sum,
    output wire carry
);
    assign sum   = a ^ b;   // XOR: 1 when exactly one input is 1
    assign carry = a & b;   // AND: 1 only when both are 1
endmodule
