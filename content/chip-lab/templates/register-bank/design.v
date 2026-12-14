// Simple register bank (register file): four 8-bit registers, like the
// tiny scratch memory inside a processor.
//  - One write port: on a rising clock edge with write_en = 1, write_data
//    is stored in register write_addr.
//  - Two read ports: read_data_a and read_data_b show registers
//    read_addr_a and read_addr_b at any time (no clock needed to read).
module register_bank (
    input  wire       clk,
    input  wire       rst_n,        // active-low reset: all registers become 0
    input  wire       write_en,
    input  wire [1:0] write_addr,
    input  wire [7:0] write_data,
    input  wire [1:0] read_addr_a,
    input  wire [1:0] read_addr_b,
    output wire [7:0] read_data_a,
    output wire [7:0] read_data_b
);
    // Four registers, each 8 bits wide: regs[0] ... regs[3].
    reg [7:0] regs [0:3];
    integer k;

    always @(posedge clk or negedge rst_n) begin
        if (!rst_n) begin
            for (k = 0; k < 4; k = k + 1)
                regs[k] <= 8'h00;
        end else if (write_en) begin
            regs[write_addr] <= write_data;
        end
    end

    // Reading is just selecting: each read port is a multiplexer.
    assign read_data_a = regs[read_addr_a];
    assign read_data_b = regs[read_addr_b];
endmodule
