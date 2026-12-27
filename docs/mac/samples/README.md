# Sample designs for testers

Made for testing Chip Lab. They come from no product, and may be copied and changed freely.

| Folder | What it is | What to expect |
| --- | --- | --- |
| `sync-fifo` | A synchronous FIFO in Verilog with a testbench that checks itself | Compiles, passes 200 checks, gives a waveform |
| `uart` | A UART transmitter and receiver in SystemVerilog, with a package and an include folder (`rtl/include`) | **Fails on purpose**: the receiver looks at each bit in the wrong place. Find it with the waveform. The answer is at the end of `tb/uart_tb.sv` |

Both keep their settings in `chiplab.project.json`, so the top module and include folders are right when a folder is imported.
