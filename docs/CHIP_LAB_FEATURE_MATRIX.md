# Chip Lab supported feature matrix

What the Chip Lab can and cannot do as of Phase 6 (2026-12-20). "Supported" means it was run against the shipped
engine and is covered by an automated test; nothing here is assumed. The browser engine is the WebAssembly build of
the open-source Verilog compiler and simulator (named only on the licences page). Features marked **Server engine**
would need the sandboxed server simulator recommended in the Phase 0 audit, which is **not built**.

## Languages

| Language | Edit | Compile / simulate | Synthesis | Notes |
|---|---|---|---|---|
| Verilog-2005 (`.v`, `.vh`) | ✅ | ✅ | ✅ | |
| SystemVerilog-2012 (`.sv`, `.svh`) | ✅ | ✅ partial (below) | ✅ synthesizable subset | Standard picked automatically (2012 if any file is SV) or set in settings |
| VHDL (`.vhd`, `.vhdl`) | ✅ (stored, highlighted) | ❌ | ❌ | Kept in a project; not compiled |
| Markdown / text (`.md`, `.txt`) | ✅ | — | — | Treated as specifications in the file tree |

## SystemVerilog constructs (browser engine)

| Construct | Status | How it is handled |
|---|---|---|
| `logic`, `always_ff`, `always_comb`, packages, `import`, interfaces, `typedef`, `enum`, `struct packed`, typed parameters | ✅ Supported | Phase 0 probes and the workspace tests |
| Immediate assertions `assert (c) else …` in `always` / `initial` | ✅ Supported, counted per assertion | Pass/fail counts stored per run |
| Plain classes, queues, dynamic arrays, strings | ✅ Supported | Assertions inside a class are "not countable", never passed |
| Concurrent assertions (`assert/assume/cover property`, `sequence`, `property`, `|->`) | ❌ Server engine | Run refused before it starts, each listed as *not supported* |
| Deferred assertions (`assert #0`, `assert final`) | ❌ | Refused before running |
| `$assertoff` / `$asserton` / `$assertkill` / `$assertcontrol` | ❌ | Refused; if reached anyway the run is *crashed*, not completed |
| Constraints, `rand`, `randomize()` | ❌ Server engine | Refused; use `$urandom` / `$urandom_range` |
| Covergroups, coverpoints | ❌ Server engine | Refused |
| `mailbox`, `semaphore` | ❌ Server engine | Refused |
| Virtual methods in classes | ❌ | Refused: the engine compiles them but can return **wrong results silently** |
| `$system`, host file access | ❌ by design | `$system` is refused by the engine; file tasks see only the run's in-memory files |

The full list, with a test behind every line, is in [CHIP_LAB_LANGUAGE_SUPPORT.md](CHIP_LAB_LANGUAGE_SUPPORT.md) and in
the studio under Compile settings.

## Compilation and analysis

See [CHIP_LAB_COMPILATION_ENGINE.md](CHIP_LAB_COMPILATION_ENGINE.md).

| Feature | Status |
|---|---|
| Compilation and elaboration reported separately, "ready for simulation" only when both succeed | ✅ |
| Dependency order (packages, macros, shared types), missing includes, duplicate declarations | ✅ |
| Source selection, include folders, macros, parameters, compiler profile | ✅ |
| Errors and warnings by file, with the source line, filters, next / previous | ✅ No column numbers: the compiler gives none |
| RTL analysis: latches, widths, several drivers, loops, unused signals and more | ✅ Separate button and results; not formal verification |
| Choice of target simulator | ❌ There is only one |
| Results marked as older, saying whether the source, the testbench, a setting or the revision changed | ✅ |
| Deeply nested code (long "else if" chains, modules nested 63 deep) | ✅ since 2026-12-23 |

## Simulation Studio

See [CHIP_LAB_SIMULATION_STUDIO.md](CHIP_LAB_SIMULATION_STUDIO.md) and [CHIP_LAB_TESTBENCH_FEATURES.md](CHIP_LAB_TESTBENCH_FEATURES.md).

| Feature | Status |
|---|---|
| Testbenches: create, upload, edit, rename, delete, several a project | ✅ |
| Design top and simulation top chosen separately | ✅ |
| Named configurations with source sets, defines, parameters, seed and limits | ✅ |
| Live output, cancel, simulated-time and runtime limits | ✅ |
| Job state and functional result kept apart; no pass without checks | ✅ |
| History with the exact files of each run, repeat, downloads | ✅ Newest 100 runs |
| Concurrent assertions, covergroups, constraints, UVM | ❌ |

## Verification results

| Feature | Status |
|---|---|
| Self-checking testbenches (`PASS:` / `FAIL:` lines, `$error`, `$fatal`, `// @expect`) | ✅ PASS / FAIL / INCOMPLETE; a run with no checks is INCOMPLETE, never PASS |
| Several testbenches per project, each with its own history | ✅ |
| Run report (checks, assertions, timing, source revision, Git commit) | ✅ |
| Run history, filters, compare two runs | ✅ |
| Verification reports with frozen evidence and a reviewer's judgement | ✅ Never says "verified" automatically |
| Spec → design → revision → testbench → simulation → assertions → coverage → report trace | ✅ Strongest automatic state: "Passing, not reviewed" |

## Coverage

| Category | Metric | Status |
|---|---|---|
| Code | Toggle (per bit, per hierarchical signal, from the waveform) | ✅ |
| Code | Line, branch, expression, FSM | ❌ Server engine — shown as "Not available" |
| Functional | Covergroups, cover properties | ❌ Server engine — shown as "Not available" |
| Assertion | Immediate assertions exercised | ✅ |
| Combined "overall" percentage | ❌ by design | Never shown; the database refuses one |

## Waveforms

| Feature | Status |
|---|---|
| VCD from `$dumpfile` / `$dumpvars` | ✅ parsed in a worker |
| FST | ❌ (always asks for VCD) |
| Stored per run (gzip, private bucket, newest 20 per design, 8 MB compressed each) | ✅ |
| Viewer: signal hierarchy, search, zoom and pan, cursor and marker with time difference, edge jumps, groups | ✅ |

## Synthesis and diagrams

| Feature | Status |
|---|---|
| Logic synthesis to generic gates, cell counts, netlist download | ✅ (generic cells, not a real standard-cell library) |
| Gate diagram with links back to source lines | ✅ |
| Real chip layout | ❌ Only pre-made pictures for the templates |

## Projects, files and specifications

| Feature | Status |
|---|---|
| Projects with folders, up to 64 files | ✅ |
| Save, autosave, 30 versions, restore, conflicts between tabs | ✅ |
| Trash, restore, delete forever (verification reports kept by default) | ✅ |
| Share a frozen read-only copy by link (revocable, optional expiry) | ✅ |
| Multi-file projects: types, folders, upload, ZIP import with preview, ZIP export, move, duplicate, delete warnings, top module, project checks | ✅ see `CHIP_LAB_MULTI_FILE_PROJECTS.md` |
| RTL Studio: toolbar, resizable panels, Verilog and SystemVerilog modes, suggestions, 12 snippets, outline, go to declaration, find uses, search in all files, preferences | ✅ see `CHIP_LAB_RTL_STUDIO.md`, with what it does not support |
| Specifications: written or uploaded PDF / Markdown / text / Word (.docx), versions, history, diff, links | ✅ Text only from PDF/DOCX (no OCR, no images) |
| Documents and outputs (PDF, MD, TXT, LOG, RPT, VCD, SDC, XDC, CSV, JSON, DOCX, PNG, JPEG, ZIP, GZ) in private storage | ✅ never executed |
| Exports: compilation, simulation, verification, coverage, trace reports as PDF / CSV / JSON / text; metadata JSON; files ZIP | ✅ |

## GitHub

| Feature | Status |
|---|---|
| Connect via GitHub App, link a repository (private needs explicit access), folder mapping | ✅ tested against a GitHub stand-in, **not yet against real GitHub** |
| Pull (3-way merge, conflicts shown), changes with diffs, commit and push (fast-forward only), branches, history | ✅ same |
| Runs tied to a commit (and "uncommitted changes") | ✅ |
| Live on semitree.in | ❌ switched off until the GitHub App is created (`docs/CHIP_LAB_GIT.md`) |

## File formats and limits

| Item | Limit |
|---|---|
| Files per project | 64 |
| One HDL file | 500,000 characters |
| A saved project | 1,000,000 bytes of text in all (the database's limit; Phase 6 aligned the editor with it) |
| One compile | 64 files, 1,500,000 characters |
| Uploaded document | 10 MB; 200 files and 200 MB per project |
| Specification text | 500,000 characters (PDF: first 500 pages) |
| Run wall clock | 15 s default, up to 60 s |
| Simulated time | 10⁹ steps of the time precision |
| Waveform | 2,000,000 value changes, 32 MB VCD; 4,000 signals shown |
| Printed output | 1,000,000 characters (200,000 kept) |
| Simulator memory | 512 MB |
| Synthesis | 8 files, 400,000 characters, 60 s |
| Runs kept per project | newest 100 (plus up to 20 kept as evidence) |

## Devices

Tested in Chromium on desktop and with Pixel 7 and iPhone 14 emulation (layout only). Not tested on real phones,
Safari or Firefox in this phase.
