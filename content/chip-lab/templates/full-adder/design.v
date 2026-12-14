// Full adder: adds three bits (a, b and a carry coming in from the right).
// It is built from two half adders and an OR gate, so this file also shows
// HIERARCHY: one module (full_adder) using copies of another (half_adder).
//
// Chain four full adders and you get a 4-bit adder: each carry_out feeds
// the next adder's carry_in.
module full_adder (
    input  wire a,
    input  wire b,
    input  wire carry_in,
    output wire sum,
    output wire carry_out
);
    wire s1, c1, c2;   // internal wires between the parts

    // First half adder: a + b
    half_adder ha1 (.a(a),  .b(b),        .sum(s1),  .carry(c1));
    // Second half adder: (a + b) + carry_in
    half_adder ha2 (.a(s1), .b(carry_in), .sum(sum), .carry(c2));

    // A carry out happens if either half adder produced one.
    assign carry_out = c1 | c2;
endmodule

// The half adder from the previous template.
module half_adder (
    input  wire a,
    input  wire b,
    output wire sum,
    output wire carry
);
    assign sum   = a ^ b;
    assign carry = a & b;
endmodule
