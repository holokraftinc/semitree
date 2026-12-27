// A FIFO with one clock. DEPTH must be a power of two.
module sync_fifo #(
    parameter WIDTH = 8,
    parameter DEPTH = 16,
    parameter ADDR  = 4
) (
    input  wire             clk,
    input  wire             rst_n,
    input  wire             push,
    input  wire [WIDTH-1:0] din,
    input  wire             pop,
    output wire [WIDTH-1:0] dout,
    output wire             full,
    output wire             empty,
    output wire [ADDR:0]    level
);
    reg [WIDTH-1:0] mem [0:DEPTH-1];
    // One bit more than the address tells a full FIFO from an empty one.
    reg [ADDR:0] wr, rd;

    assign level = wr - rd;
    assign empty = wr == rd;
    assign full  = level == DEPTH;
    assign dout  = mem[rd[ADDR-1:0]];

    always @(posedge clk or negedge rst_n)
        if (!rst_n) begin
            wr <= 0;
            rd <= 0;
        end else begin
            if (push && !full) begin
                mem[wr[ADDR-1:0]] <= din;
                wr <= wr + 1'b1;
            end
            if (pop && !empty) rd <= rd + 1'b1;
        end
endmodule
