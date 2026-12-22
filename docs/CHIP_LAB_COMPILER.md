# Chip Lab Phase 3: Verilog compilation

This page is about the compiler program: its build, licence and worker. How a project is prepared, compiled and reported
is in [CHIP_LAB_COMPILATION_ENGINE.md](CHIP_LAB_COMPILATION_ENGINE.md).

The Chip Lab compiles the learner's Verilog with **Icarus Verilog**, compiled to WebAssembly and run in a dedicated
Web Worker in the browser. Semitree is a static export on GitHub Pages: there is no server runtime, so no Verilog is
ever run on a Semitree server (there is none to run it on).

## Toolchain evaluation (2026-12-13)

| Option | Verdict |
| --- | --- |
| Icarus Verilog WebAssembly port, [AlexMercer12138/iverilog](https://github.com/AlexMercer12138/iverilog) (fork of upstream master, snapshot s20260301 + 363 commits) | **Chosen.** Real ivlpp + ivl + vvp built with Emscripten 6.0.6, the vvp code generator and built-in VPI modules linked statically (no dlopen). Release build targets Node only; we rebuild it unmodified with one make variable (`ENVIRONMENT=web,worker,node`). |
| Published npm package `@veriflow/iverilog-wasm` (same port) | Not used: Node-only build, and we'd rather ship binaries we built ourselves from a pinned revision. |
| YoWASP | Ships Yosys/nextpnr, not Icarus. Yosys is not a Verilog simulator and the brief rules it out. |
| Regex or hand-written checks | Ruled out by the brief. Not done: every message shown comes from the real compiler. |
| Server-side compile | Impossible on static hosting, and ruled out by the brief. |

Size (built 2026-12-13): vvp.wasm (the simulator, Phase 4, see `CHIP_LAB_SIMULATOR.md`) 1.19 MB (402 KB gzipped), ivl.wasm 1.87 MB (625 KB gzipped), ivlpp.wasm 101 KB (41 KB gzipped), plus two ~60 KB
loaders. Downloaded on the first Compile only, cached by the browser after that. A small design compiles in tens of
milliseconds once loaded.

Messages from this snapshot differ slightly from Icarus 12 (for example "expects 4 bit(s), given 8" and
"'y' is not a valid l-value for a procedural assignment"); the explanations match both wordings.

Mobile: plain WebAssembly (no threads, no SharedArrayBuffer, so no cross-origin-isolation headers needed, which
GitHub Pages can't set). Memory starts at 16 MB and can grow; a small design needs a few tens of MB.

## Licence obligations (GPL-2.0-or-later)

Icarus Verilog is GPL-2.0-or-later. Serving its WebAssembly to browsers is distributing it in object form, so:

1. **Licence text** with the binaries: `COPYING.txt` in the compiler folder.
2. **Complete corresponding source**, offered from the same place (GPL-2.0 §3, last paragraph): the build script
   writes `iverilog-<version>-source.tar.gz` (the pinned tree, which includes its own `wasm/` build files) and
   `SOURCE.txt` (revision, toolchain image digest, exact flags) next to the binaries. `build.sh.txt` is the script.
3. **Notice** where it is used: the compile panel links to `/chip-lab/iverilog/`, a page with the copyright,
   licence, no-warranty note and links to all of the above.
4. **Modifications**: none to the source. The only difference from the port's own release build is the
   `WASM_FLAGS` make variable, recorded in `SOURCE.txt`.

The rest of Semitree talks to the compiler only through files and command-line arguments in a separate worker; it
is not a derivative work of Icarus and stays under its own terms. Emscripten's runtime (in the `.mjs` loaders) is
MIT/UIUC. **Ankur should review this section** (manual task in the brief).

## How it works

```
CompilePanel (editor page)
  └─ compiler-service.ts   lazy: imported and the worker created on the first Compile
       └─ compile.worker.ts   Web Worker, one per page
            ├─ fetch + WebAssembly.compile  public/chip-lab/iverilog/<version>/{ivlpp,ivl}.wasm (cached per worker)
            └─ compile-core.ts
                 1. validateRequest: file names, sizes, top-module name
                 2. ivlpp -L  in-memory /work: the tabs' files  ->  preprocessed file with `line markers
                 3. ivl -C conf  root:<top>  ->  vvp program (success needs exit 0, no error, program written)
```

- **Files**: `src/features/chip-lab/compiler/` (`compile.worker.ts`, `compiler-service.ts`, `compile-core.ts`,
  `diagnostic-parser.ts`, `error-explainer.ts`, `compiler-types.ts`, `compile-files.ts`, `editor-diagnostics.ts`,
  `CompilePanel.tsx`). The panel is mounted in `src/components/chip-lab/editor/VerilogEditor.tsx`.
- **What to compile**: "Design only" starts from the design's top module; "Design + testbench" compiles both tabs
  and starts from the testbench's first module. Verilog uses `-g2005`, SystemVerilog `-g2012`. VHDL can't be
  compiled (Icarus's VHDL support isn't built) and the panel says so.
- **Warnings**: as `-Wall` minus `-Wtimescale` (the starter design has no `` `timescale`` and its testbench does).
- **Limits** (`COMPILE_LIMITS`): 200,000 characters a file, 400,000 in all, 8 files; 20 s to compile once the
  compiler has loaded, 90 s to download it; 100,000 characters of output per stream (a cut is marked).
- **Cancel and timeout** terminate the worker; the next compile starts a new one. A worker crash (bad download,
  out of memory, abort) resolves as "Compiler stopped unexpectedly", never as success, and the page keeps working.
- **Messages**: every diagnostic shows the compiler's own line(s) unchanged, with severity, tab and line. Clicking
  it switches tab, moves the cursor and highlights the line (on phones without opening the keyboard). Error and
  warning lines are marked in the editor and the marks follow edits. "Show full compiler output" shows stdout and
  stderr verbatim.
- **Explanations** (`error-explainer.ts`): matched on the compiler's message, shown below it and labelled as
  Semitree's. Covered: missing semicolon (points at the likely line above), missing endmodule, undeclared signal,
  implicit net, port connection (unknown port, wrong count, dangling input, unknown module), width mismatch, wire
  assigned in always, root module not found, include not found, unsupported ("sorry"), general syntax error.

## Tests

- `npx vitest run src/features/chip-lab/compiler`: parser and explanations on verbatim Icarus output, request
  limits, the worker service (lazy worker, cancel, timeout, crash, stale replies). `compile-core.test.ts` runs the
  **real** WebAssembly compiler in Node (AND gate, half adder + testbench, missing semicolon, undeclared signal,
  missing endmodule, wrong port, width warning, missing root). It is skipped if the compiler files are missing.
- `npm run build:accounts-e2e && npm run e2e:chip-lab-compiler` (14 checks, all passing on 2026-12-13): Chromium against the static build and the real
  compiler: not downloaded before Compile, AND gate, half adder, the three errors, click-to-line (also into the
  Testbench tab), cancel during a slowed download, a corrupted download (crash, page still responsive, recovers),
  size limit, licence files served, Pixel 7 emulation.

## Building the compiler

```sh
bash scripts/chip-lab/iverilog-wasm/build.sh     # or: npm run chip-lab:build-compiler
```

Needs git and Docker. Clones the pinned port into `.cache/iverilog-wasm/` (git-ignored), builds it in the pinned
`emscripten/emsdk:6.0.6` image and writes `public/chip-lab/iverilog/<version>/`. On a Mac this needs Docker Desktop
running; the first build takes a few minutes. Commit the output folder. To move to a newer Icarus, change
`REVISION` and `VERSION` in the script and `COMPILER_VERSION` in `compiler-types.ts`, and update the links in
`public/chip-lab/iverilog/index.html`.

## Manual checks (Ankur)

1. Laptop Chrome: open a design, Compile the starter design (it compiles), break a line, click the error.
2. Android Chrome (real phone): same, on mobile data for the first compile; check the download time and that
   tapping an error shows the line without opening the keyboard.
3. Review the licence section above and the `/chip-lab/iverilog/` page.
