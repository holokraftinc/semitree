# Chip Lab HDL workspace (Phase 1: editor and simulation workspace)

The HDL workspace is the default editor on a Chip Lab design page (`/chip-lab/design/?id=…`). It treats a design as a
multi-file Verilog / SystemVerilog project. The earlier two-tab editor is still there as **Simple view** (toolbar
button). The choice is remembered per device in `localStorage["semitree.chip-lab.view"]` (`workspace` or `classic`).

## Layout

| Panel  | What it holds |
| ------ | ------------- |
| Left   | Project explorer: folder tree, a language badge per file (V, VH, SV, SVH, MD), TB for testbenches, unsaved and error dots, + File, + Folder, Rename, Delete, and **Generated results** (the latest runs, each opening its stored log). |
| Centre | Tabbed editor (CodeMirror 6). Each file has its own editor state, so text, cursor, undo history and error marks are kept per file. Find and replace, Format (re-indent only, shown before it is applied), Next problem. A status bar shows the path, the editor mode, line and column, and the language standard. |
| Bottom | Problems (each linked to file:line, with a plain-language explanation where one exists), Compile output, Simulation output (stdout and stderr kept apart, exit code, status, test result, checks), Waveform, Run history (every stored log). |
| Right  | Compile / Run testbench / Stop, project details, selected-file details, compile settings and simulation settings. |

Below the `lg` breakpoint, the explorer and the settings panel become toggled panels (**Files**, **Settings & run**).
Compile and Run buttons stay under the editor, and the page never scrolls sideways.

### Shortcuts

Ctrl/Cmd+S saves, Ctrl/Cmd+B compiles, Ctrl/Cmd+Enter runs the testbench, F8 and Shift+F8 go to the next or previous
problem, Ctrl/Cmd+F opens find and replace, and Shift+Alt+F formats.

## Languages

`.v` and `.vh` files use a **Verilog-2005** editor mode, and `.sv` and `.svh` files use a **SystemVerilog** mode. The
two modes are separate. In a Verilog file, SystemVerilog-only words (`logic`, `always_ff`, `interface`, …) are not
coloured as keywords, and the support check warns about them. The language standard used for a compile is chosen
automatically: SystemVerilog-2012 when any compiled file or header is SystemVerilog, and Verilog-2005 otherwise. You
can also set it by hand in the settings.

Roles come from file names. A testbench ends in `_tb` or starts with `tb_` (also `testbench`). `.vh` and `.svh` files
are include files, `.md` and `.txt` files are specifications, and every other `.v` or `.sv` file is a source.

## Project settings: `chiplab.project.json`

The settings live in a file inside the design's `files` map, so versions, duplicates, share links and ZIP exports
carry them. The file is hidden from the explorer and edited through the settings panel. `parseConfig` never throws:
anything malformed falls back to the default.

| Field | Meaning |
| ----- | ------- |
| `projectType` | Verilog, SystemVerilog or mixed (empty: from the files). |
| `top` | Design top module, used exactly as set (empty: the module nothing else instantiates; see `CHIP_LAB_MULTI_FILE_PROJECTS.md`). |
| `exclude` | Source files left out of Compile and Run. |
| `testbench`, `testbenchTop` | Testbench file and top module for a run (empty: the first testbench file, and its first port-less module). |
| `generation` | `auto`, `2005` or `2012`. |
| `includeDirs` | Folders searched by `` `include ``, after the including file's own folder and before the project root. |
| `defines` | `` `define`` macros set before the first file. |
| `parameters` | Parameter overrides of the design top (Compile). |
| `simParameters` | Parameter overrides of the testbench top (Run), e.g. `dut.WIDTH=16`. |
| `plusargs` | Run-time `+NAME=value` arguments. |
| `simTimeLimit` | Simulated-time limit (ns, µs or ms), capped by the Chip Lab maximum. |
| `runTimeoutSec` | Real-time limit for one run, 5 s to 30 minutes. The website stops at 60 s. |
| `folders` | Empty folders to keep. |

## Compiling and simulating

Both run in Web Workers on the existing WebAssembly toolchain (the RTL compiler and the simulation engine, the same
pinned build the simple view uses). Nothing runs on a server or through a shell. Stop terminates the worker at once.

* **Compile** compiles every source file plus the **selected** testbench file, elaborated from the design top.
  Other testbenches are left out, so two testbenches can both define `module tb`. Headers are written beside the
  sources and are never compiled on their own. Files go in a fixed order: packages first, then sources, then the
  testbench.
* **Run testbench** compiles the same set elaborated from the testbench top, then simulates it.

The result is classified as one of these:

| Compile class | When |
| ------------- | ---- |
| `success` | Both stages exited 0 and the program was written. The UI says compiling is not running. |
| `preprocess-error` | The preprocessor failed: a missing include or a bad macro. The message points at the `` `include `` line. |
| `syntax-error` | The parser stopped ("syntax error", "I give up"). |
| `elaboration-error` | It parsed, but it doesn't hold together: unknown module, missing port, unknown name. |
| `cancelled`, `timeout`, `crashed`, `rejected` | As named. |

A simulation reports `completed` (with its end reason), `limit`, `compile-failed`, `unsupported`, `cancelled`,
`timeout`, `crashed` or `rejected`. **A completed run is never called a pass on its own.** PASS, FAIL or INCOMPLETE
comes only from the testbench's own checks (`PASS:`/`FAIL:` lines, `$error`/`assert`/`$fatal`, `// @expect`
comments), using the same rules as the simple view. A run with no checks is INCOMPLETE.

### What the browser simulator can't run

Before a run, `sv-support.ts` checks the compiled files and headers. A run is **refused** (status `unsupported`,
nothing simulated, no test result) when the code uses any of these:

* concurrent assertions (`assert property`, `sequence`, `property`)
* constrained randomization (`rand`, `constraint`, `randomize()`)
* functional coverage (`covergroup`, `coverpoint`)
* `mailbox` or `semaphore`
* virtual methods in classes. The Phase 0 audit found these return wrong values **without any error**, so they are
  refused rather than run.

Immediate assertions, packages, interfaces, `logic`, `always_ff`/`always_comb`, queues and dynamic arrays work. These
limits were verified by the Phase 0 probes (`/mnt/project-files/chip-lab-hdl-audit/probes/`). Lifting them needs the
server engine recommended in the audit, which is not built yet.

## Runs, logs and history

Each compile and simulation (including refused, cancelled and failed ones) is recorded in the account:

* `public.chip_lab_runs` (migration `20261220001800_chip_lab_workspace.sql`) stores the kind, engine and version,
  status, verdict, top, exit code, duration, error and warning counts, a short summary, the settings used, the
  SHA-256 of the files and the design revision.
* The full log (settings, every stream as printed, the result) is a text file in the private Storage bucket
  `chip-lab-logs`, at `<user id>/<design id>/<run id>.log`, 2 MB at most.
* RLS: the owner can only select and delete runs. Inserts go only through `chip_lab_record_run` (security definer,
  checks ownership and the log path, rate limited to 1200/hour, keeps the latest 100 runs per design and returns
  the log paths it dropped so the page deletes them). The bucket policies let a user read, upload and delete only
  objects under their own id, for a design they own. Deleting a design deletes its runs, and the page deletes the
  logs first.
* `export_my_data` includes `chip_lab_runs`.

## Saving

The workspace saves the whole `files` map, so deleted and renamed files stay deleted. Limits: 64 files,
500,000 characters per file and 1,000,000 bytes of text in all (Phase 6: was 1,500,000 characters, but the
database's 1 MiB check on `files` measures the value before compression, so a project that large could be refused;
`supabase/tests/017_chip_lab_size_limits.sql` pins the boundary). Saving, autosave (4 s after typing stops), conflicts between tabs and devices, versions and share links
work as in Phase 7. Browser drafts go in their own IndexedDB database, `semitree-chip-lab-workspace`, keyed by user
and design. Switching between the workspace and the simple view saves unsaved work first, because each view keeps
its own draft.

The simple view still shows the first `.v`/`.sv` source and the first testbench. It now skips headers, notes and the
settings file when it picks them, and keeps every other file when it saves.

## Still in the simple view only

Synthesis, the gate diagram, the examples menu and the mobile symbol bar are only in the simple view for now.

## Tests

* `src/features/chip-lab/workspace/workspace-engine.test.ts`: 15 tests on the real WebAssembly engine (multi-file
  projects, every compile class, includes, macros, parameters, plusargs, stderr, limits, the support check, the
  run log).
* `src/features/chip-lab/workspace/project-files.test.ts`: 12 tests (file types and modes, roles, settings, paths,
  tree, rename, request building, drafts, the simple view's file choice).
* `supabase/tests/012_chip_lab_workspace.sql`: 24 checks (limits, run recording rules, RLS, bucket policies,
  trimming, export, cascade).
* `npm run build:accounts-e2e && npm run e2e:chip-lab-workspace`: 22 browser checks, covering the Phase 1 brief's
  tests 1–14 plus files and folders, drafts, history, RLS, the view switch and the phone layout.
* The older Chip Lab suites set `semitree.chip-lab.view=classic`, so they keep testing the simple view.
