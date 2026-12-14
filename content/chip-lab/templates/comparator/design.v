// Four-bit magnitude comparator: compares two unsigned numbers a and b
// (0 to 15) and says which is bigger. Exactly one output is 1 at a time.
module comparator4 (
    input  wire [3:0] a,
    input  wire [3:0] b,
    output wire       a_gt_b,  // a is greater than b
    output wire       a_eq_b,  // a equals b
    output wire       a_lt_b   // a is less than b
);
    assign a_gt_b = (a > b);
    assign a_eq_b = (a == b);
    assign a_lt_b = (a < b);
endmodule
