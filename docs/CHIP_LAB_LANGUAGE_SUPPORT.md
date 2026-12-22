# Chip Lab language support

What the Chip Lab compiler and simulator really support. Chip Lab handles Verilog (IEEE 1364-2005) and the part of
SystemVerilog (IEEE 1800-2012) used for design code. It is not a complete SystemVerilog implementation.

* **Supported**: a test compiles the feature, simulates it and checks the values it gives.
* **Partially supported**: the same, with the limit in the note.
* **Not supported**: a test checks that Compile refuses it and names the line.
* **Not yet tested**: may or may not work. Nothing is claimed.

The tests are in `src/features/chip-lab/engine/engine.test.ts` and run on the engine files the site serves. The tables
are written from `engine/language-support.ts` by `npm run chip-lab:language-support`; don't edit them here.

<!-- table:start -->

## Verilog

| Feature | Support | Note |
| --- | --- | --- |
| Modules, ports, assign, always blocks | Supported |  |
| Parameters and local parameters | Supported |  |
| Generate loops and conditions | Supported |  |
| Functions and tasks | Supported |  |
| Memories (arrays of vectors) | Supported |  |
| `define, `ifdef and `include | Supported |  |

## SystemVerilog design

| Feature | Support | Note |
| --- | --- | --- |
| logic data type | Supported |  |
| always_comb | Partially supported | Works, but the block wakes up for the whole signal when it reads one fixed bit. The compiler says so in a warning. A path that leaves a signal unassigned is not reported by Compile; run the analysis for that. |
| always_ff | Partially supported | Works, but the compiler doesn't object to a blocking assignment inside it. |
| always_latch | Supported |  |
| Enumerations, with .name() | Supported | Assigning a plain number needs a cast, state_t'(value), as the language requires. |
| Packed structures | Supported |  |
| Packed unions | Supported |  |
| Unpacked structures and unions | Not supported | Add the word packed. |
| Packages and import | Supported | Import all (pkg::*), import one name, and pkg::name all work, also in the module header. |
| typedef | Supported |  |
| Type parameters (parameter type T) | Supported |  |
| Interfaces | Supported | The compiler may warn about an implicit wire with the interface's name. That warning can be ignored. |
| Modports | Supported | Writing to a modport input is reported as an error. |
| Generate without the generate keyword | Supported |  |
| Packed arrays with several dimensions | Supported |  |
| Unpacked arrays | Supported |  |
| Unpacked arrays as ports | Supported |  |
| unique and priority case | Partially supported | Accepted, but the extra checks they ask for are not made. |
| .name and .* port connections | Supported |  |
| inside operator | Not supported | Write the comparisons out: (a >= 4 && a <= 6). |
| Streaming operators ({<<{x}}) | Not supported |  |
| Casts, $bits and foreach | Supported |  |
| Assignment patterns ('{…}) | Partially supported | Values in order, '{a, b}, work. Named and default patterns, '{x: a} and '{default: 0}, don't. |
| Wildcard equality (==?) | Not yet tested |  |

## Verification

| Feature | Support | Note |
| --- | --- | --- |
| Immediate assertions | Supported |  |
| Concurrent assertions, properties and sequences | Not supported |  |
| Covergroups and coverpoints | Not supported |  |
| Constraints and randomize() | Not supported |  |
| Clocking blocks | Not supported |  |
| bind | Not supported |  |
| Classes with virtual methods | Not supported | They compile, but can give wrong values, so Chip Lab doesn't simulate them. |

<!-- table:end -->
