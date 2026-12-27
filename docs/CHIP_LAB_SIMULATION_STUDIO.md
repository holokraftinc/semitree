# Simulation Studio

Simulation Studio is the second face of the project workspace: the switch **RTL Studio | Simulation Studio** is in the
workspace's toolbar. It has no files, projects or accounts of its own. It works on the open project's files, saves its
settings in the project's `chiplab.project.json`, and records runs in the project's existing run history.

Not part of it: UVM, constrained random, concurrent assertions, covergroups, a new waveform debugger, GitHub.

## Screens

| Part | What it does |
|---|---|
| Toolbar | project, selected configuration, Run, Cancel, Simulation configuration, Previous Runs, and below it the design, testbench, engine and the job's real status |
| Testbenches | new, upload (`.v .sv .vh .svh`), edit (opens the RTL editor), rename, delete, select |
| Configurations | Default Simulation plus up to 24 named ones: new, duplicate, rename, delete |
| Console | before a run: exactly what will run, and what stops it from running. During: the stage and the simulator's output. After: state, functional result, stages, exit status, runtime, output, checks, errors, warnings, raw output |
| Configuration | RTL source set, design top, testbench source set, simulation top, engine, language, include directories, defines, parameters, plusargs, seed, simulated-time limit, runtime limit, waveform |
| Simulation History | every kept run; open one to see its settings and log, download its files, or run it again |

A testbench is recognised by its name (`counter_tb.v`, `tb_counter.sv`, `testbench.v`). An uploaded file with another
name gets `_tb`, and the page says so. A name that is taken gets `_copy`; nothing is replaced.

Ctrl+Enter runs, Ctrl+S saves. The editor's other shortcuts wait until it is back.

## The engine and its adapter

The screens know only `SimulatorAdapter` (`sim-studio/sim-types.ts`): an id, a label, its limits, `validate()`, `cancel()` and `run()`, which
reports phases and output as they happen. `browser-simulator.ts` implements it with the engine Chip Lab already
had: Icarus Verilog (`s20260301-wasm1`), compiled to WebAssembly, in a Web Worker of the student's browser. It reuses
the compiler adapter of the compilation engine. A server engine would be a second adapter; there is none today.

A run, in order (`sim-studio/run-simulation.ts`):

1. `buildSimulation()` collects the design files and the testbench files, follows `include`s, orders the files and
   checks the configuration. An invalid one never reaches the engine and ends as *Preparation failed*.
2. The engine preprocesses and compiles, elaborates from the **simulation top**, then executes. Output is shown as it
   is printed.
3. The result, exit status and limits are read, the log is written, and the run is stored with a compressed copy of
   the exact files it used.

The **design top** (what is tested) and the **simulation top** (what is run) are separate settings. A simulation top
that a design file declares is refused.

Parameter overrides: `NAME=value` for the simulation top, `dut.NAME=value` for an instance inside it. The engine's own
option reaches only the top module, so the nested kind is applied with `defparam` from a small generated module. An
override that matches nothing is an error. (Before this phase it was silently ignored.)

## Results

Two separate answers, never mixed (`sim-outcome.ts`):

| Job state | When |
|---|---|
| Preparation failed | invalid configuration, no testbench, or the engine couldn't be loaded |
| Simulation compilation failed | the code didn't compile |
| Elaboration failed | it compiled, but the hierarchy couldn't be built |
| Simulation failed | `$fatal`, a non-zero exit status, a crash, or an output, waveform or memory limit |
| Simulation timed out | the simulated-time limit or the runtime limit |
| Simulation cancelled | the student stopped it |
| Simulation completed | it ran to its own end with exit status 0 |

The functional result is *passed*, *failed*, *no checks*, *not conclusive* or *not run*. It comes only from checks:
lines that **start with** `PASS` or `FAIL`, `$error`, `$fatal`, immediate assertions, and `@expect` comments. The words
"pass" or "fail" anywhere else mean nothing. A run without checks reads "Simulation completed – no automated functional
pass/fail checks detected." The database also refuses *passed* on a run that didn't complete.

## Reproducibility and history

Each run stores: run, project and user id; start, end and runtime; configuration name and full settings; design top and
simulation top; SHA-256 of the design files and of the testbench files; engine and version; environment; exit status;
stage results; job state and functional result; log, waveform and input files.

* The exact input files are kept gzipped in the private bucket `chip-lab-sim-inputs` (1 MB at most a run). "Run again with
  its original files" checks them against the stored fingerprints first, and makes a new run that names the old one.
* "Run these settings on the current files" is a different button, and also a new run.
* The revision shown is the last saved one. A run of unsaved edits has the same revision and another fingerprint, so the
  fingerprint is what identifies the code.
* A result is marked as older the moment a file or setting it used changes.
* `$random` gives the same sequence on every run. A seed is passed as `+SEED=n`; the testbench has to read it.

A project keeps its newest 100 runs and newest 20 waveforms; runs kept as evidence are exempt.

## Database

Migration `20261222002300_chip_lab_simulation_studio.sql` adds columns to `chip_lab_runs` and the private bucket. No new
table and no second database. Rows are written only by `chip_lab_record_run`, which checks the owner and is rate
limited; no one can update a run. Row-level security lets only the owner read runs and files.
Tests: `supabase/tests/018_chip_lab_simulation_studio.sql`; check of an installed database:
`supabase/verify/verify_chip_lab_simulation_studio.sql`.

Until the migration has been run on a database, simulations still work and are recorded as before, without the new
columns and without their input files.

## Isolation and safety

Testbenches run in the student's own browser, never on a Semitree server. The containment (worker, in-memory files, no
network, no shell, memory cap) is described in `CHIP_LAB_ARCHITECTURE.md`. Cancel and the runtime limit terminate the
worker, so they also stop a loop that never lets time move on. Uploads are read as text only; files whose contents are
a program or archive are refused.

Settings are saved as plain text with the project, so a setting that looks like a real access key is refused.

Because the run happens on the student's computer, the stored result is what that browser reported. The database
checks its form and its owner, not that the simulation really happened. Don't use it for graded work without a
simulation on a server.

## Limits

| Limit | Value |
|---|---|
| Runtime | 15 s by default, 5 to 60 s (30 minutes in the Mac app) |
| Simulated time | 10⁹ steps of the time precision (1 ms at 1 ps) |
| Printed output | 1,000,000 characters, 200,000 kept |
| Waveform | 2,000,000 value changes, 32 MB |
| Memory | 512 MB |
| At once | one run a page |

* `$stop` ends the run; there is no interactive debugger.
* A cancelled run, or one stopped by the runtime limit, has no waveform.
* The engine reports no column numbers.
* There is one engine. Constructs it lacks are listed in `CHIP_LAB_TESTBENCH_FEATURES.md`.
* Closing the page ends a run, and that run isn't recorded.

## Tests

`npx vitest run src/features/chip-lab/sim-studio` (real engine), `npm run db:test`, and
`npm run build:accounts-e2e && npm run e2e:chip-lab-simulation-studio` (real browser, fixtures A to L).
