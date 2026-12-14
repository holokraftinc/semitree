// OR and NOT gates in one module.
//   y_or  is 1 when a OR b (or both) is 1.
//   y_not is the opposite of a: 1 when a is 0, and 0 when a is 1.
module or_not_gates (
    input  wire a,
    input  wire b,
    output wire y_or,
    output wire y_not
);
    assign y_or  = a | b;   // "|" is OR
    assign y_not = ~a;      // "~" is NOT (it flips every bit)
endmodule
