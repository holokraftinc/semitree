# Chip Lab compilation and analysis engine (Phase 3)

How a project becomes a compile result. The compiler program itself (build, licence, source offer) is described in
[CHIP_LAB_COMPILER.md](CHIP_LAB_COMPILER.md). What it supports is in
[CHIP_LAB_LANGUAGE_SUPPORT.md](CHIP_LAB_LANGUAGE_SUPPORT.md).

## Where it runs

Compiling runs in the learner's browser, as decided in Phase 0: Icarus Verilog built to WebAssembly, in a dedicated Web
Worker. There is no server job, no queue and no new credential. The interface below is written so that a server engine
could be added as a second adapter, without changing the panels or the run history.

## The flow

`engine/compile-project.ts` runs one job. Each step is reported when it really starts:

| Step shown | What happens |
| --- | --- |
| Preparing project | Collects the design sources: every `.v`/`.sv` file that isn't a testbench, an include file or left out in the settings. Documents, constraints, scripts and reports are never sent. Hashes every file sent, with its path (SHA-256). |
| Resolving source files | Finds includes, packages, modules, macros, duplicates and the compile order (`engine/dependencies.ts`). |
| Validating configuration | Checks file names, module names, macros, parameters, folders and sizes. A refused job never reaches the compiler. |
| Loading the compiler | First use only. |
| Compiling | The preprocessor and the parser. |
| Elaborating | Starts when the compiler itself announces it (`ivl -v`). |
| Collecting results | Turns messages into diagnostics with the file, line and source text. |

### Compile order

Files are given in dependency order, not alphabetical order: a file that declares a package, a macro or a shared type
comes before the files that use it. Otherwise the project's own order is kept. Module order doesn't matter to the
compiler, so it forces nothing. Files that need each other in a circle are named in the Files tab.

## The adapter

`CompilerAdapter` in `engine/engine-types.ts` has an id, a label, a version, the supported languages, capabilities and
limits, and three functions: `validate`, `compile` and `cancel`. `engine/browser-compiler.ts` is the only adapter and
the only engine file that knows which program runs. Every compile returns the same `CompilationResult`, with the job and
project ids, source hash, top module, compiler and version, language, start and end times, the two stage results, counts,
diagnostics, artifacts, settings and the compiler's own unedited output (apart from the renaming in
[CHIP_LAB_BRANDING.md](CHIP_LAB_BRANDING.md)).

Compilation and elaboration are separate: a missing module or port gives "Compilation: Succeeded, Elaboration: Failed".
A project is "ready for simulation" only when both succeeded and it has no construct the simulator is known to run
wrongly. This compiler gives no column numbers and no message codes, so none are shown.

Messages marked `sorry:` say that the compiler lacks a feature. When it still writes a program (for example for a fixed
bit read inside `always_comb`) the compile succeeded, and the message is a warning. Before Phase 3 that was wrongly
shown as a failed compile.

## Settings

Kept in `chiplab.project.json`, with the project: top module, language, source files, include folders, macros,
parameters, compiler profile (`warnings`) and the analysis checks turned off (`analysisOff`). The profile chooses how
much the compiler warns about: errors only, standard (the same as before) or detailed. There is one simulator, so the
target simulator is shown but can't be changed.

## Analysis (lint)

`engine/analysis/` is a separate layer with its own button, worker, results and rules. Its findings are never mixed with
compiler errors and never change the compile result. It uses the synthesis engine that Chip Lab already ships (Yosys
with the slang front end), because Icarus doesn't report latches, truncation, several drivers or loops.

Rules: undeclared signals, width mismatches, port connections, incomplete combinational assignments, combinational
loops, multiple drivers, signals never driven, unused signals, case statements, out-of-range selects, other findings.
Each can be turned off.

Left out, because the engine gives no reliable information:

* unused parameters
* blocking and non-blocking assignments mixed up in clocked blocks
* redundant logic
* coding style

These checks read the design without running it. They are not formal verification, and nothing in the interface says so.

## Runs and history

Each finished compile is a row in the existing `chip_lab_runs` table, with its log in the existing private bucket.
**There is no migration in Phase 3.** The row already had status, top module, counts, duration, source hash, engine,
version and settings. The stage results, language, start and end times and the real engine id go in the row's `summary`
(`engine/run-record.ts`), kept under the database's 16 KB limit. History is read from the database, not from the editor.

A result keeps the exact files and settings it was made from. When the project no longer matches, the panel says the
result is about older code. History rows are marked "older code" by hash.

A job refused before the compiler starts is shown with its reason but not stored, because nothing was compiled.

## Limits and safety

| Limit | Value |
| --- | --- |
| Files in one compile | 64 |
| Source text | 500,000 characters a file, 1,500,000 in all |
| Compile time | 20 seconds once the compiler has loaded, then the worker is ended |
| Memory | The WebAssembly memory limit of the build; running out ends the worker, not the page |
| Output kept | 100,000 characters a stream; a cut is said |
| Analysis time | 60 seconds after loading |

* The compiler runs in a worker with an in-memory file system made for that one run. It can't reach the network, the
  page, other projects or the learner's disk. File names are checked, so none can leave that file system.
* No command line is ever built from user text. Module names, macros, parameters and folders are checked against strict
  patterns and passed as separate arguments; the analysis reads macros from a file for the same reason.
* One job at a time: Compile is off while one runs, and the service refuses a second one. Stop ends the worker, so a
  runaway compile can't continue. Each job has an id, and an answer to an ended job is dropped.
* A crash or a time limit is reported as such, with both stages "Not run", never as a failed or successful compile.

## Tests

* `engine/engine.test.ts`: fixture projects A to M (`engine/fixtures/projects.ts`), a test for each line of the
  language table, compile order, hashes, refused settings, stop, time limit and crash. Real engine.
* `engine/analysis/analysis.test.ts`: every rule, and no findings on the starter templates. Real engine.
* `npm run e2e:chip-lab-compilation`: the panels in a real browser.

## Known limits

* Large parts of SystemVerilog aren't supported. See the language table.
* Interface instances can give a false "implicit wire" warning.
* The Files tab reads the text, so a module made by a macro isn't seen there. The compiler does see it.
* The Phase 0 plan to move to the Icarus 13.0 release isn't done. Chip Lab still uses snapshot s20260301.
* The analysis downloads about 16 MB on first use, and its findings aren't kept in the run history.
* A stopped worker loses its loaded engine, so the next compile loads it again from the browser's cache.
