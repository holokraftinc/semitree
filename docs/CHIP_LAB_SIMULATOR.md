# Chip Lab Phase 4: simulation and waveforms

The Chip Lab runs the learner's Verilog testbench with **Icarus Verilog's vvp runtime**, compiled to WebAssembly and
run in a dedicated Web Worker in the browser, after the same ivlpp + ivl compile as Phase 3. The VCD it writes is
parsed in the worker and drawn by a custom canvas waveform viewer. A clear **PASS / FAIL / INCOMPLETE** result comes
from checks the testbench itself configures. Nothing runs on a server: Semitree is a static export on GitHub Pages.

Simulation is separate from synthesis: nothing here turns the design into gates, and Yosys is not used.

## Engine and licence (2026-12-13)

- **vvp** comes from the same pinned build as the Phase 3 compiler (AlexMercer12138/iverilog @ `5b75ec9`, Emscripten
  6.0.6, `ENVIRONMENT=web,worker,node`). The build always produced it; `build.sh` now ships `vvp.mjs` + `vvp.wasm`.
  Rebuilding gave byte-identical `ivl`/`ivlpp` files (same SHA-256), so Phase 3 is unchanged. `system.vpi`,
  `v2005_math.vpi` and `v2009.vpi` are linked in, which gives `$display`, `$monitor`, `$dumpfile`, `$dumpvars`,
  `$finish`, `$error`, `$fatal` and friends. vvp.wasm is 1.19 MB (402 KB gzipped), downloaded on the first Simulate.
- **Licence**: GPL-2.0-or-later, like the compiler. vvp is in the same folder, so `COPYING.txt`, the complete
  source tarball and `SOURCE.txt` already cover it; the `/chip-lab/iverilog/` page now names the simulator too.
  Semitree talks to vvp only through files and arguments in a separate worker (see the compiler doc's licence
  section). **Ankur should review this** (manual task).

### Existing browser Icarus projects, looked at as references (no code copied)

| Project | What it is | Licence | Used? |
| --- | --- | --- | --- |
| [senolgulgonul/verisim](https://github.com/senolgulgonul/verisim) (VeriSim, live on GitHub Pages) | Icarus 14-devel ivlpp/ivl/vvp in the browser with its own patch, editor, VCD viewer, netlist view | GPL-2.0 for the whole repo, including its JavaScript and viewer | Read its README only, to confirm the approach (three wasm modules over MEMFS, VPI linked statically, VCD read back). **No code copied**: its viewer and glue are GPL, and we already have our own pinned build. |
| [AlexMercer12138/iverilog](https://github.com/AlexMercer12138/iverilog) `wasm/package` (`@veriflow/iverilog-wasm`) | The port we build from; its Node package has `simulate()` with workers, cancel and timeouts | GPL-2.0-or-later | We use the port's C/C++ build unmodified. Its Node-only TypeScript wrapper isn't used or copied; our worker/service code is our own. |
| franticplant/datapath-ide | Browser IDE with Icarus 13 wasm | No licence stated | Not looked at beyond the description: no licence means no reuse. |
| tdaede/iverilog (2014) | Early emscripten hack | LGPL-2.1 label, unmaintained | Not used. |

## How it works

```
SimulatePanel (editor page; tiny, imports types only)
  └─ simulation-service.ts      imported on first Simulate; owns the worker, the wall-clock limit and Stop
       └─ simulation.worker.ts  Web Worker: loads ivlpp/ivl/vvp (wasm-loader.ts, shared with the compile worker)
            └─ simulate-core.ts
                 1. compileWith(...) from Phase 3, keeping the vvp program
                 2. addWatchdog(): simulated-time limit as an extra vvp thread
                 3. vvp -n program, with hooks: stdout counter, VCD byte/value-change counter, memory cap
                 4. parseVcd() -> typed arrays per signal (transferred to the page, not copied)
                 5. checks + decideVerdict()
  └─ WaveformViewer.tsx         React.lazy chunk, loaded only when a run has a waveform
```

Files (all in `src/features/chip-lab/simulation/`, next to Phase 3's `compiler/`, which is where the existing
Chip Lab compiler lives): `simulation.worker.ts`, `simulation-service.ts`, `simulate-core.ts`, `vcd-parser.ts`,
`test-result.ts`, `simulation-limits.ts`, `runtime-notes.ts`, `simulation-types.ts`, `waveform-math.ts`,
`WaveformViewer.tsx`, `WaveformControls.tsx`, `SimulatePanel.tsx`, `examples.ts`. The panel is mounted under the
compile panel in `src/components/chip-lab/editor/VerilogEditor.tsx`.

- **What runs**: both tabs, starting from the testbench's first module (the compile panel's "Design + testbench").
- **Big data stays out of React**: the VCD bytes stay in the worker (fetched only for Download VCD); the parsed
  waveform is a few typed arrays per signal, held by the service, passed to the viewer as a prop. React state has
  only the view window, cursor, marker, radix and the list of shown signals.
- **Examples**: "Load an example…" puts an AND gate, half adder, 4-bit counter or tri-state (X/Z) design and
  testbench into the tabs as undoable edits. The starter testbench now has `$dumpfile`/`$dumpvars` and shows how
  to write a check.

## PASS / FAIL / INCOMPLETE

Checks are configured by the testbench, in three ways:

1. **Self-checking output**: a printed line starting with `PASS` or `FAIL` (`$display("FAIL: y=%b", y)`).
2. **Assertions and error tasks**: `$error`, a failed `assert`, or `$fatal` (Icarus prints `ERROR:` / `FATAL:`).
3. **Expected values as comments**, checked on the waveform after the run: `// @expect 15ns y == 1`,
   `// @expect 40ns count == 4'b0100`, `// @expect 5ns bus == 4'bzzzz`. The value at a time is the value after
   every change at that time. Names can be full (`tb.dut.y`) or a unique suffix (`y`). A malformed line, an unknown
   signal or a time after the end can't be evaluated and is listed as such.

Verdict: **FAIL** if any check failed (even if a limit stopped the run later). **PASS** only if every check passed
and the run ended on its own. **INCOMPLETE** otherwise: no checks at all (even after `$finish`), a check that
couldn't be evaluated, or a run stopped by a limit, timeout, Stop or crash. Reaching `$finish` never passes by itself.

## Limits and Stop (`simulation-limits.ts`)

| Limit | Value | How |
| --- | --- | --- |
| Wall clock | 15 s after the toolchain loads (120 s to download it) | Page terminates the worker. Catches zero-delay loops (`initial while (1) y = ~y;`). |
| Simulated time | 10⁹ steps of the design's precision (1 ms at 1 ps) | A watchdog thread added to the compiled vvp program prints a marker and calls `$finish`. Added in vvp's own units, so the design's timescale and precision don't change. |
| Value changes (events) | 2,000,000 written to the waveform | Counted as vvp writes the VCD; the write hook stops vvp. |
| Waveform size | 32 MB | Same hook. |
| Printed output | 1,000,000 characters (first 200,000 shown) | Counted in print; stopped from the write hook (Emscripten turns exceptions in print into ignored I/O errors). |
| Memory | 512 MB of WebAssembly memory | Emscripten's heap-resize import is wrapped so growth past the cap fails. |
| Signals in the viewer | 4,000 loaded, 64 shown at once | Parser and viewer. |
| Stop | any time | Terminates the worker at once; the next run starts a new one. |

Icarus itself refuses an `always` block with no delay at compile time; the compile explainer now says why
("This always block would loop forever") and what to add.

## Beginner-friendly messages (`runtime-notes.ts`)

Each note shows the simulator's own line unchanged plus a plain explanation: `$fatal`, failed assertion, `$error`,
missing `$readmem` file, VCD warnings, simulator warnings, every limit, "ended without `$finish`", `$stop`, no
waveform (how to add `$dumpvars`), and no checks (how to add one). Compile errors are shown with the Phase 3
explanations and click through to the line.

## Waveform viewer

Custom canvas drawing, no third-party viewer. 1-bit signals as high/low traces (high shaded), buses as labelled
segments (hex by default; tap the value to switch to decimal or binary), **X in red, Z in amber** (a hex digit with
some X/Z bits shows as capital X/Z). Time ruler with nice steps and units; shading after the end of the run.
Cursor (click/tap) with each signal's value at the cursor, marker (Shift+click, "Marker at cursor", or "Tap sets
marker" on phones) with **Δt and frequency**. Signal search over every dumped signal, with add/remove (testbench
signals shown first). Zoom: buttons, Ctrl/⌘+wheel, trackpad pinch, **two-finger pinch on touch**. Pan: drag,
one-finger swipe, Shift+wheel, ◀ ▶, arrow keys. Vertical swipes still scroll the page (`touch-action: pan-y`).
Dense regions (more changes than pixels) are drawn per pixel column so huge runs stay fast.

## Tests

- `npx vitest run src/features/chip-lab/simulation`: 25 unit tests (VCD parser incl. aliases, left-extension, X/Z,
  reals, truncated files; checks and verdict rules; `@expect` parsing and evaluation; watchdog and memory cap;
  zoom/pan maths; the service with a fake worker: lazy start, Stop, wall-clock limit, crash, stale replies) and
  13 tests that run the **real** WebAssembly toolchain in Node (AND gate, half adder, counter transitions, failed
  output, failing `@expect`, X/Z, no-checks INCOMPLETE, `$error`/`$fatal`, simulated-time, value-change, output and
  memory limits, compile error).
- `npm run build:accounts-e2e && npm run e2e:chip-lab-simulator` (19 checks, all passing on 2026-12-13): Chromium
  against the static build and the real simulator. Not downloaded before Simulate; AND gate PASS with cursor values;
  main thread responsive; half adder PASS from `@expect`; counter clock/count transitions with marker Δt = 10 ns
  (100 MHz) and radix toggle; mouse/keyboard zoom and pan; signal search; FAIL on a broken design although
  `$finish` ran; INCOMPLETE without checks; X/Z values; compile error; simulated-time limit; **Stop** of a zero-delay
  loop (and a clean run after); wall-clock limit; Download VCD; no server requests; **Pixel 7 and iPhone 14
  emulation with real touch events: pinch in, swipe, pinch out, tap for the cursor**, page not zoomed.
  `SHOTS_DIR=… ` saves screenshots; `ONLY=<regex>` runs some checks.

## Manual checks (Ankur)

1. **iPhone Safari** (real phone): open a design, Load an example → 4-bit counter, Simulate. Check PASS, pinch to
   zoom the waveform (the page itself must not zoom), swipe sideways to pan, swipe up/down to scroll the page, tap
   to place the cursor, turn on "Tap sets marker" and tap a second edge: Δt should read 10 ns.
2. **Android Chrome** (real phone): the same, once on mobile data for the first download (about 1.1 MB gzipped for
   all three modules).
3. Press Simulate with the testbench `module t; reg y = 0; initial while (1) y = ~y; endmodule` and press Stop:
   it should stop at once and the page stay usable.
4. Review the licence notes above and the `/chip-lab/iverilog/` page.
5. With the Verilog specialist: run real hardware-style testbenches (self-checking, `$error`, `@expect`) and
   check the verdicts and the waveform against a desktop Icarus + GTKWave run.
