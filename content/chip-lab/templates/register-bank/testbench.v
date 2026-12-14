// Testbench for register_bank: writes a value to each register, reads them
// back on both ports, and checks that write_en = 0 protects the contents.
`timescale 1ns / 1ps

module register_bank_tb;
    reg        clk = 1'b0;
    reg        rst_n = 1'b0;
    reg        write_en = 1'b0;
    reg  [1:0] write_addr = 2'd0;
    reg  [7:0] write_data = 8'h00;
    reg  [1:0] read_addr_a = 2'd0;
    reg  [1:0] read_addr_b = 2'd0;
    wire [7:0] read_data_a, read_data_b;
    reg  [7:0] values [0:3];
    integer    i;
    integer    errors = 0;

    register_bank dut (
        .clk(clk), .rst_n(rst_n),
        .write_en(write_en), .write_addr(write_addr), .write_data(write_data),
        .read_addr_a(read_addr_a), .read_addr_b(read_addr_b),
        .read_data_a(read_data_a), .read_data_b(read_data_b)
    );

    always #5 clk = ~clk;

    task expect_a(input [7:0] want, input [8*28-1:0] what);
        begin
            #1;
            if (read_data_a !== want) begin
                $display("FAIL: %0s: read r%0d = %h, expected %h", what, read_addr_a, read_data_a, want);
                errors = errors + 1;
            end else $display("PASS: %0s: r%0d = %h", what, read_addr_a, read_data_a);
        end
    endtask

    initial begin
        $dumpfile("wave.vcd");
        $dumpvars(0, register_bank_tb);
        values[0] = 8'h11; values[1] = 8'hA5; values[2] = 8'h3C; values[3] = 8'hFF;

        // In reset every register reads 0.
        #2 read_addr_a = 2'd2;
        expect_a(8'h00, "during reset");

        // Write each register, one per clock.
        @(negedge clk) rst_n = 1'b1;
        for (i = 0; i < 4; i = i + 1) begin
            write_en = 1'b1; write_addr = i[1:0]; write_data = values[i];
            @(negedge clk);
        end
        write_en = 1'b0;

        // Read every register back through port A.
        for (i = 0; i < 4; i = i + 1) begin
            read_addr_a = i[1:0];
            expect_a(values[i], "read back");
        end

        // Port B reads at the same time as port A.
        read_addr_a = 2'd1; read_addr_b = 2'd3; #1;
        if (read_data_a !== 8'hA5 || read_data_b !== 8'hFF) begin
            $display("FAIL: two reads at once gave %h and %h", read_data_a, read_data_b);
            errors = errors + 1;
        end else $display("PASS: port A reads r1=%h while port B reads r3=%h", read_data_a, read_data_b);

        // With write_en = 0 a clock edge must not change anything.
        write_addr = 2'd1; write_data = 8'h00;
        @(negedge clk);
        read_addr_a = 2'd1;
        expect_a(8'hA5, "write_en=0 keeps the value");

        if (errors == 0) $display("The register bank stored and returned every value.");
        $finish;
    end
endmodule
