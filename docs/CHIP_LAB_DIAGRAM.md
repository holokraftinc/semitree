# Chip Lab Phase 6: gate diagram and source cross-probing

After a successful synthesis, **Show gate diagram** draws the netlist Yosys just wrote as gates, flip-flops, ports
and wires, and links them to the learner's Verilog both ways. Everything runs in the browser; nothing is sent to a
server. Chip Lab stays behind `NEXT_PUBLIC_CHIP_LAB_ENABLED`.

The diagram is drawn from the real netlist only: every node is a cell, port bit or constant of Yosys's JSON, every
wire a connection in it. It is one view of the result; the synthesis panel keeps the counts, the cell table, the log
and the JSON download.

## Evaluation: netlistsvg and ELK (2026-12-13)

| | Finding |
| --- | --- |
| [netlistsvg](https://github.com/nturley/netlistsvg) 1.0.2 | MIT. Last published 2022; depends on **elkjs ^0.3.0** (2018) plus ajv 6, json5 0.5, yargs 6, fs-extra 1. Ran it on our Yosys 0.70 netlists: it works (AND 61 ms, 8x8 multiplier 0.7 s, 16x16 multiplier 5.5 s and 17,000 SVG elements in Node). |
| netlistsvg's skin vs our cells | Its default skin aliases **`$_ANDNOT_` to NAND and `$_ORNOT_` to NOR**, which is wrong (A&~B is not ~(A&B)) and would teach the wrong thing; ABC emits both. Every `$_SDFF_*`, `$_DFFE_*` and other flip-flop variant falls back to a "generic" box (9 of 10 cells of a counter). Output is a static SVG string (ids per cell, but no pin roles), so selection and highlighting would be bolted on. |
| [elkjs](https://github.com/kieler/elkjs) 0.12.2 | **EPL-2.0 OR GPL-3.0-or-later** (we use EPL-2.0). Released 2026-11-25, actively maintained. `elk.bundled.js` is 1.6 MB (480 KB gzipped) and runs synchronously inside our own worker. |
| **Decision** | Use **elkjs 0.12.2 directly** (pinned exact in package.json) with Semitree's own netlist conversion and symbols. netlistsvg is not included; its approach (ELK layered, ports as nodes) informed ours. |

Licence notices: `public/chip-lab/diagram/index.html` (served at `/chip-lab/diagram/`, linked from the Third-Party Notices, no longer from the diagram
footer) reproduces the EPL-2.0 text and links the exact source. EPL-2.0 lets us distribute the unmodified library
inside our bundle with that notice and a source pointer. **Ankur should review this** (manual task in the brief).

## How it works

```
SynthesisPanel  ── "Show gate diagram" (next/dynamic: nothing loads before this)
  └─ GateDiagram.tsx         toolbar, canvas, inspector / gate counts, messages
       ├─ usePanZoom.ts      mouse drag + wheel, touch pan + pinch, keyboard, fit, tap vs drag
       ├─ GateInspector.tsx  cell type, description, pins (role, meaning, wired to), source link + confidence
       └─ diagram-service.ts lazy worker, one build at a time, cancel, 45 s limit (terminates the worker)
            └─ diagram.worker.ts   (bundles ELK)
                 └─ diagram-build.ts
                      ├─ netlist-graph.ts   bit-level graph of the top module (drivers, loads, wire names)
                      ├─ source-map.ts      cell <-> source line mapping (below)
                      ├─ diagram-layout.ts  detailed / overview model -> ELK layered graph -> positions + routes
                      ├─ gate-symbols.ts    symbols and exact pin positions per Yosys cell type
                      └─ netlist-to-svg.ts  SVG markup in chunks, escaped, theme-aware
editor-crossprobe.ts   CodeMirror decorations (linked lines, lines that have gates) + the EditorProbe interface
```

- **Symbols** (distinctive shapes): AND, NAND, OR, NOR, XOR, XNOR, NOT, buffer; **AND-NOT and OR-NOT drawn with a
  bubble on input B**; 2:1/4:1/8:1/16:1 multiplexers with inputs labelled by the select value; D flip-flops (clock
  triangle, bubbles on active-low pins, "sync/async reset → 0"), enable, set/reset, async-load variants; latches
  (dashed outline); compound AOI/OAI gates; any other cell as a box with its real pins. Input ports driving clock
  pins get a clock glyph; clock wires are blue, reset wires red dashed, enable/select amber.
- **Inspector**: tap a gate for its Yosys type, a plain explanation, each pin's role and meaning (e.g. "synchronous
  reset (active high): at the clock edge, sets Q to 0") and what it is wired to (tappable).
- **Gate count panel**: gates, flip-flops, latches/cells and counts by type; tapping a type highlights those gates.
- **Large designs**: up to 300 cells every gate is drawn; above that the **overview** comes first (cells grouped
  by register, or by the source lines they come from; at most 60 groups; wires labelled with distinct bit counts).
  "Draw every gate" is offered up to **1,000 cells**; above that only the overview (the cell table still lists every
  cell). Layout runs in the worker; SVG is inserted 150 nodes per animation frame; labels hide below 45% zoom.
- **Theme**: colours come from the site's CSS variables (light and dark); the downloaded SVG has light fallbacks.

## Source-line mapping, and how honest it is

Yosys records each cell's origin in a `src` attribute, but **ABC drops it on every gate it writes back**. So:

| Confidence | Meaning | Shown as |
| --- | --- | --- |
| **exact** | Yosys recorded the location on this very cell (flip-flops, cells ABC didn't rebuild). | solid highlight, "Yosys recorded this location on the cell itself" |
| **traced** | ABC rebuilt the gate. Semitree compares the final netlist with two snapshots of the same run whose cells still have locations: `pre_opt.json` (after the design check, before optimisation merges logic) and `pre_abc.json` (just before ABC). Signals that keep their identity across optimisation (ports, pins of flip-flops by cell name, wire names from the Verilog, but never register outputs, which the fsm pass re-encodes) bound the gate's logic cone; the earlier cells on paths through that cone give its lines. | dashed highlight and the "approximate" explanation every time |
| **none** | No evidence (e.g. a state machine re-encoded by Yosys's fsm pass, whose cells have no locations). | "No source line", nothing highlighted |

Clicking a source line highlights exact gates solid and traced gates dashed, with a count of each; clicking a
gate highlights its lines (dashed if traced). If the code was edited after synthesizing, the message says line
numbers refer to the synthesized version. Results on real designs: half adder XOR→`sum` line, AND→`carry` line;
counter flip-flops exact (the always block), incrementer gates traced to `q + 1`; the seven-gates example maps each
gate to its own line even though `opt_merge` shared logic between lines; an ALU `case` maps every gate to the whole
case (honest, if coarse); a multiplier maps to its `assign`; the FSM example maps to nothing.

## Measured performance (cloud container, headless Chromium, local static server)

| | Time |
| --- | --- |
| First diagram (load worker + ELK, AND gate) | 0.8 s |
| 8x8 multiplier overview | < 0.1 s layout |
| 8x8 multiplier, every gate (344 cells, 376 nodes, 704 wires) | ~1.0 s end to end; longest main-thread task under 50 ms; typing during layout lands at once |
| 16x16 multiplier (1,513 cells) | overview only (ELK alone needs ~12 s in Node for every gate) |

ELK settings: `layered`, orthogonal routing, NETWORK_SIMPLEX node placement up to 60 nodes, BRANDES_KOEPF above
(NETWORK_SIMPLEX took 11 s on the 8x8 multiplier, BRANDES_KOEPF 0.4 s).

## Also fixed

`tailwind.config.ts` didn't scan `src/features/`, so classes used only by the Chip Lab panels (compiler, synthesis,
diagram) were never generated: e.g. `touch-none` (without it phones cancel the pinch), arbitrary heights and z-index.
It now does; the editor, compiler and synthesis browser suites still pass.

## Tests

- `npx vitest run src/features/chip-lab/diagram` (23): `diagram-real.test.ts` runs the **real Yosys and real ELK**:
  AND gate (exact nodes, wires, pins, traced to line 2), half adder (XOR→sum line 2, AND→carry line 3), counter
  (4 `$_SDFF_PP0_` on `clk`/`rst`, exact links, line 4: 4 exact + 6 traced), seven basic gates each on its own line,
  2:1 mux (A=0, B=1, S select), active-low async-reset enable flip-flops, FSM honestly unmapped, 8x8 multiplier
  overview (distinct bit counts) and every-gate mode, tracing off without snapshots. `diagram.test.ts`: src parsing,
  ranges, symbols (AND-NOT/OR-NOT bubbles, mux labels, flip-flop decoding), SVG escaping of hostile names, chunking,
  overview grouping past the limit, the worker service (lazy, supersede, stale replies, cancel, timeout).
- `npm run build:accounts-e2e && npm run e2e:chip-lab-diagram` (15 checks, all passing on 2026-12-13, ~2 min;
  `ONLY=<regex>`, `SHOTS_DIR=<dir>`): ELK not loaded before opening; AND; half adder line↔gate; counter flip-flops,
  clock/reset wires, exact links; mouse wheel/drag/buttons/keyboard; cell table still there; SVG download; edited-code
  warning; 8x8 multiplier overview then every gate with a long-task observer and typing during layout; 16x16 over
  the cap; licence page; dark theme; Pixel 7 and iPhone 14 emulation (CDP touch: pinch, swipe, tap, full screen).
  Screenshots: `/mnt/project-files/chip-lab-phase-6/screenshots/`.

## Manual checks (Ankur)

1. Laptop Chrome: synthesize the starter design and a counter, open the diagram, tap gates, click lines, try the
   wheel, drag and Fit.
2. **Real iPhone Safari and Android Chrome**: open the diagram, pinch and pan, tap a gate, full screen. (The browser
   tests emulate both in Chromium; WebKit itself wasn't available in the container.)
3. Review the licence section and `/chip-lab/diagram/`.
4. With the Verilog specialist: review the gate symbols (especially AND-NOT/OR-NOT, multiplexer input labels,
   flip-flop pin explanations) and the wording of the approximate-mapping messages.
