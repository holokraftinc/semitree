# Chip Lab testbench support

What a testbench can use in Simulation Studio. Design-side language features are in `CHIP_LAB_LANGUAGE_SUPPORT.md`.

* **Supported**: a test runs the construct on the engine the site serves and checks what it prints.
* **Partially supported**: the same, with the limit in the note.
* **Not supported**: a test checks that the engine refuses it or fails with an error, so it is never silently ignored.

The tests are in `src/features/chip-lab/sim-studio/sim-studio.test.ts`. The tables are written from
`sim-studio/testbench-support.ts` by `npm run chip-lab:testbench-features`; don't edit them here.

<!-- table:start -->

## Stimulus and timing

| Construct | Support | Note |
| --- | --- | --- |
| initial blocks | Supported |  |
| Clock generation with always and forever | Supported |  |
| Delays, @(posedge), wait and repeat | Supported |  |
| Blocking and non-blocking assignments | Supported |  |
| fork and join | Supported |  |
| Tasks and functions | Supported |  |
| force and release | Supported |  |
| $random and $urandom | Partially supported | They give the same sequence on every run. For another sequence, read the seed: $value$plusargs("SEED=%d", seed), then $random(seed). |
| $value$plusargs and $test$plusargs | Supported |  |
| Reading a signal inside the design (dut.signal) | Supported |  |

## Output

| Construct | Support | Note |
| --- | --- | --- |
| $display, $write and $strobe | Supported |  |
| $monitor | Supported |  |
| $dumpfile and $dumpvars | Supported | The waveform opens in the Waveforms view. |

## Checks and ending

| Construct | Support | Note |
| --- | --- | --- |
| $finish | Supported |  |
| $stop | Partially supported | There is no interactive debugger, so $stop ends the run. |
| $fatal | Supported | Ends the run as Simulation failed, and counts as a failed check. |
| $error, $warning and $info | Supported | $error counts as a failed check; the run goes on. |
| Self-checks printed as PASS: and FAIL: | Supported | A line has to start with PASS or FAIL. Those words anywhere else in a line mean nothing. |
| Immediate assertions | Supported |  |
| Concurrent assertions (assert property) | Not supported |  |

## SystemVerilog

| Construct | Support | Note |
| --- | --- | --- |
| Queues and dynamic arrays | Supported |  |
| string variables | Supported |  |
| Interfaces in a testbench | Supported |  |
| join_any, join_none and disable fork | Supported |  |
| $urandom_range | Supported |  |
| final blocks | Supported |  |
| Associative arrays | Not supported |  |
| Clocking blocks | Not supported |  |
| Virtual interfaces | Not supported |  |
| Mailboxes and semaphores | Not supported |  |

## Verification methodology

| Construct | Support | Note |
| --- | --- | --- |
| Constraints and randomize() | Not supported |  |
| Covergroups | Not supported |  |
| UVM | Not supported | Not part of this phase. |

<!-- table:end -->
