# Chip Lab Phase 5: synthesis with Yosys

The Chip Lab synthesizes the learner's Verilog RTL into a **technology-independent gate-level netlist** with
**Yosys**, compiled to WebAssembly by the YoWASP project and run in a dedicated Web Worker in the browser. Semitree is
a static export on GitHub Pages: nothing is synthesized on a server.

Synthesis is not simulation and not compiling. It reads the **Design tab only** (the testbench is never sent), never
runs a testbench, and has its own worker, service and panel (`src/features/chip-lab/synthesis/`).

**What the numbers mean.** The netlist uses Yosys's generic internal cells (`$_AND_`, `$_XOR_`, `$_SDFF_PP0_`, …).
They are not cells of Sky130 or any other real standard cell library, and their counts are not counts of cells on a
fabricated chip. The panel says this next to every result.

## Package verification (2026-12-13)

| Check | Result |
| --- | --- |
| npm package | [`@yowasp/yosys`](https://www.npmjs.com/package/@yowasp/yosys), ISC, maintainers whitequark, fossi-foundation-escrow, binwoes. 70 published versions since 2023-12; newest release 0.71.1284 (2026-11-12), runtime `@yowasp/runtime` 11.0.75 (2026-11-30). Actively maintained. |
| Source repository | The GitHub org [YoWASP](https://github.com/YoWASP) is marked "MIGRATED TO CODEBERG" and its repositories are archived; development continues at codeberg.org/YoWASP. We don't depend on the archived GitHub repo or on any binary from it: only on the npm registry tarball. (Codeberg isn't reachable from the build container, so its build scripts were not read; the archived GitHub `build.sh` shows the structure: wasi-sdk, flex, yosys-slang statically linked, no Tcl/readline/zlib/plugins.) |
| Browser embedding API | `runYosys(args, files, { stdout, stderr, fetchProgress })` on a virtual filesystem; the package loads its `.wasm` and resource `.tar` with `fetch(new URL("./…", import.meta.url))`. ESM, no threads, no SharedArrayBuffer, so no cross-origin-isolation headers needed. |
| **0.71.1284 (newest) — rejected** | Every ABC call (`abc`, `abc9`, and therefore plain `synth`) throws an uncaught `WebAssembly.Exception`, in Node 22, Node 25 and Chromium 158. The 0.71 dev build 0.71.188-dev.1267 has the same fault. Without ABC there is no gate-level mapping. |
| **0.70.1258 — pinned** | Yosys 0.70 (git sha1 28ba3cb92), built with wasi-sdk 33. ABC works in Node and Chromium. Released 2026-10-13. |
| Pin | `package.json`: `"@yowasp/yosys": "0.70.1258"` (exact). `package-lock.json`: `sha512-ZHxPd0d901OSUIDAg6Ta4kfYoVO2vGQl5f7pv/cvCCSSDA62awwC7aJusEww1sth3eOwsQXDPpMCI3Jp5t5p6Q==` (matches the registry; npm checks it on install). Tarball SHA-256 `e66e9f18a68a618196e83b4e6413a523b35945f0db9e0fe8cb621b072256b529`. Each served file's SHA-256 and size: `src/features/chip-lab/synthesis/yosys-assets.json`. The package has registry signatures but no provenance attestation. |
| Size | `yosys.core.wasm` 68.9 MB (15.4 MB gzipped), resources tar 10.6 MB (0.86 MB gzipped), bundle.js 0.48 MB, three tiny wasm modules. **≈80 MB unpacked, ≈16.4 MB gzipped.** |

To move to a newer build: `npm install --save-exact @yowasp/yosys@<v>`, regenerate the sizes and SHA-256 values in
`yosys-assets.json` (`openssl dgst -sha256 -binary <file> | base64`), check ABC works (`npx vitest run
src/features/chip-lab/synthesis` runs the real Yosys), update the licence page and this table.

## How it works

```
SynthesisPanel (editor page, below the compile bar)
  └─ yosys-service.ts      lazy: imported and the worker created on the first Synthesize
       └─ synthesis.worker.ts   Web Worker, one per page
            ├─ wasm-cache.ts    verified loader: Cache Storage "semitree-yosys-<version>" → else network;
            │                   SHA-256 + size checked for every file before use; only pinned URLs can be fetched
            ├─ bundle.js        verified, then imported from a blob: URL (import.meta.url → the versioned URL)
            └─ synth-core.ts    runs yosys-flow.ts's script, reads netlist.json + stat.json + the log
                 ├─ netlist-parser.ts  ports, cells, wires of the top module
                 ├─ statistics.ts      combinational / sequential / other, gates, flip-flops, latches
                 └─ synthesis-diagnostics.ts + synthesis-explainer.ts   Yosys's messages + plain-language notes
```

- **Assets**: `scripts/chip-lab/copy-yosys-assets.mjs` runs before `dev`, `build` and `build:accounts-e2e`. It copies
  the package's files from `node_modules` to `public/chip-lab/yosys/<version>/` (git-ignored) after checking each
  against `yosys-assets.json`; a mismatch stops the build. Nothing binary is committed; GitHub Actions' `npm ci`
  installs the pinned tarball.
- **Lazy**: no Yosys file (and no worker) is requested until Synthesize is pressed (checked by the browser test).
- **Cache**: versioned URLs and a versioned Cache Storage entry; other versions' caches are deleted. Cached files are
  re-verified on every load; a corrupt one is deleted and downloaded again. A downloaded file that fails the check is
  refused and never cached. The worker keeps Yosys in memory between runs on the same page.
- **Top module**: the Design tab's modules are offered (default: the design's own top). The module name and file
  names are restricted to safe characters, so nothing typed can add Yosys commands.
- **Limits** (`synthesis-limits.ts`): 200,000 characters a file, 400,000 in all, 8 files; **60 s** for the synthesis
  script once Yosys is ready; 240 s to download and start Yosys; 400,000 log characters; 8 MB of netlist JSON;
  2,000 cells listed individually (counts always cover all). Cancel and both timeouts terminate the worker; the next
  job starts a new one, which reloads Yosys from the cache.
- **Outcomes**: `success` only if Yosys exited 0, printed no ERROR and wrote the netlist. Otherwise failed, rejected,
  cancelled, timeout or crashed (download/integrity/memory), each with a message.

## The synthesis flow

`yosys-flow.ts`, shown to the learner under "Show the synthesis flow". It follows Yosys's own `synth` script, written
out step by step, and maps to generic gates with ABC rather than to a cell library:

1. `read_verilog -defer [-sv] <files>`: parse (syntax errors here)
2. `hierarchy -check -top <top>`: elaborate from the top module; every instantiated module must exist
3. `proc`: lower always blocks to multiplexers, flip-flops, latches
4. `flatten`: one module, so statistics cover the whole design
5. `opt_expr; opt_clean; check -assert; write_json pre_opt.json`: **reject** conflicting drivers, undriven signals, logic loops; keep a pre-optimisation snapshot for the gate diagram's source links (Phase 6)
6. `opt -nodffe -nosdff`: coarse optimisation
7. `fsm; opt`: state machines
8. `wreduce; peepopt; opt_clean; alumacc; share; opt`: arithmetic
9. `memory -nomap; opt_clean; opt -fast -full; memory_map; opt -full`: arrays to flip-flops and muxes
10. `techmap; opt -fast; write_json pre_abc.json`: single-bit generic cells; keep a pre-ABC snapshot for the gate diagram's source links (Phase 6)
11. `abc -g AND,NAND,OR,NOR,XOR,XNOR,ANDNOT,ORNOT,MUX; opt -fast`: ABC re-synthesises the logic into those gates
12. `opt_clean -purge`
13. `check; stat; tee -q -o stat.json stat -json; write_json netlist.json`

Outputs: Yosys's JSON netlist (downloadable, unchanged), the full log, cells by type (labelled and classed as
combinational, sequential or other), gate count (logic gates, excluding buffers), flip-flop count, latch count,
total cells (cross-checked against `stat -json`), ports with direction and width, wires.

Simulation-only code in the design (`$finish`, `$display`, delays) is reported, with a note to keep it in the testbench.

## Measured performance (cloud container, headless Chromium 158, local static server)

| | Time |
| --- | --- |
| First Synthesize, AND gate (download + verify + compile Yosys + run) | 1.8 s (load 0.9 s, Yosys run 0.6 s) |
| Later runs on the same page (4-bit counter) | ~0.13 s |
| New page, files from Cache Storage | 1.3 s total, of which 0.5 s loading |
| 64×64-bit multiplier | over 60 s: stopped by the time limit (≈127 s in Node) |

Over a real connection the first run is dominated by the download: ≈16 MB if the host gzips `.wasm`/`.tar`, ≈80 MB if
not. GitHub Pages compression of these files wasn't measurable from the container (github.io isn't reachable here);
check it on the first deploy (DevTools → Network → the `yosys.core.wasm` row's transferred size). A **server fallback
was not built**: browser performance is fine on a laptop; whether it is acceptable on a mid-range Android phone needs
the real-device test below, and the decision is Ankur's.

## Licences

Yosys (ISC), the YoWASP package (ISC), ABC (University of California permissive licence), yosys-slang (ISC) and
slang (MIT) are built into the WebAssembly; their notices are reproduced on `/chip-lab/yosys/`
(`public/chip-lab/yosys/index.html`), linked from the Third-Party Notices. The wasi-sdk C/C++ runtime (Apache-2.0 with LLVM
exception, MIT), jco-generated glue (Apache-2.0 with LLVM exception) and `@yowasp/runtime` (ISC) are permissive. All
are compatible with serving the unmodified files. **Ankur should review this** (manual task in the brief); the
exact set of libraries slang vendors (for example fmt, Boost.Unordered) couldn't be confirmed from the container
because the build scripts live on Codeberg.

## Tests

- `npx vitest run src/features/chip-lab/synthesis` (27): `synth-core.test.ts` runs the **real** Yosys in Node (AND,
  half adder, 4-bit counter, syntax error, `$finish`, missing module, conflicting drivers, latch, unsafe top name,
  missing top, SystemVerilog). `synthesis.test.ts`: classification, netlist and log parsing on verbatim Yosys 0.70
  output, flow script and request validation, Design-tab-only requests, the service (lazy worker, two clocks,
  cancel, crash, stale replies), the verified loader (bad checksum refused and not cached, cache hit, corrupt cache
  entry re-downloaded, old versions deleted, foreign URLs refused).
- `npm run build:accounts-e2e && npm run e2e:chip-lab-synthesis` (16 checks, all passing on 2026-12-13, ~3 min):
  Chromium against the static build and the real Yosys: not downloaded before Synthesize; AND gate, half adder,
  counter (4 flip-flops, testbench with `$finish` present but not synthesized, flow, log, netlist download); syntax
  error with click-to-line; `$finish` and conflicting drivers rejected; latch counted; size limit; no server requests;
  repeat run from the cache with zero downloads; cancel during download and mid-synthesis; the 60 s time limit; a
  tampered file refused; licence page and checksums; no service-role or secret keys in any built file; Pixel 7
  emulation. The compiler (14) and editor (24) suites still pass with the new panel.

## Manual checks (Ankur)

1. Laptop Chrome: Synthesize the starter design, then a counter; check gate and flip-flop counts; reload and
   Synthesize again (footer says "from this browser's cache").
2. **Mid-range Android phone, Chrome, on mobile data**: first Synthesize (note the download time shown in the
   footer), a second run, and a reload. If the first download is too slow or the tab runs out of memory, tell
   Claude: a smaller build or a server fallback are the options, neither is built.
3. After the first deploy with Chip Lab on: check that `/chip-lab/yosys/0.70.1258/yosys.core.wasm` (69 MB, the largest file the site has served) loads, and whether GitHub Pages serves it compressed (transferred ≈15 MB, not 69 MB).
4. Review the licence section above and `/chip-lab/yosys/`.
