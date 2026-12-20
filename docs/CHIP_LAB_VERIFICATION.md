# Chip Lab verification (Phase 2: testbench execution and verification)

Phase 2 builds on the HDL workspace ([CHIP_LAB_WORKSPACE.md](CHIP_LAB_WORKSPACE.md)). A design can hold several
testbenches. Each run compiles the design sources together with one testbench, runs it in the browser simulation engine
(a Web Worker, nothing on a server), and stores a structured report with a result for every assertion.

## Testbenches panel (left, under the file tree)

- Lists every Verilog or SystemVerilog file named as a testbench (`foo_tb.sv`, `tb_foo.sv`, `foo-tb.v`, `testbench.v`).
- The radio button picks the testbench that **Run testbench** (and Ctrl+Enter) uses. It is saved in
  `chiplab.project.json` as `testbench`.
- **▶** runs that testbench straight away (and selects it). **Runs** opens Run history filtered to that testbench.
- The dot shows the testbench's last result: green PASS, red FAIL, amber INCOMPLETE or stopped, grey for no run.
- **+ Testbench** opens the new-file dialog with a starting testbench for the design top: one signal per port, the
  design instantiated as `dut`, a clock if the design has a clock input, reset released, `$dumpfile`/`$dumpvars`, and
  comments that show the three ways to check results. Parameters used in port ranges (for example `[N-1:0]`) are declared
  as `localparam` with the design's defaults. The generated testbench checks nothing, so its first run is
  **INCOMPLETE**, never PASS.
- Create, open, edit, rename and delete work as for any file (explorer buttons).

## How a run is judged

A run's test result comes only from things the run itself printed or that the simulator measured:

| Source | How it is read | Reliable because |
| ------ | -------------- | ---------------- |
| Self-check lines | Lines that start with `PASS:` or `FAIL:` in stdout | The testbench author prints them on purpose. |
| `ERROR` / `FATAL` lines | `$error`, `$fatal` and failing immediate assertions | The simulator prints them in a fixed form. |
| `// @expect <time> <signal> == <value>` | Read from the waveform | Measured, not printed. |
| Immediate assertions | Pass and fail counters added to the simulated copy (see below) | Counted by the simulator itself. |

No checks at all gives **INCOMPLETE**, even when `$finish` was reached. Any failure gives **FAIL**. A run that was
stopped (time limit, simulated-time limit, Stop button, crash) is never PASS. Totals are never guessed from free text.

## Assertions

### What is counted

Before an SV (IEEE 1800-2012) run, the workspace makes a copy of the code (the learner's files are unchanged) and
wraps each immediate assertion's pass and fail actions so they also bump a counter. A `final` block prints one
`@@SEMITREE_ASSERT <id> <passes> <fails>` line per assertion. These lines are removed from the output that is shown and
stored. All the changes stay on the same source line, so messages keep the learner's line numbers. Counts are summed
over every instance of a module (two `chk` instances give one row with both instances' counts).

If the copy with counters fails to compile for any reason, the learner's original code is run instead and the
assertions are listed as not countable.

### Statuses

| Status | Meaning |
| ------ | ------- |
| Passed | Ran at least once and never failed. |
| Failed | Failed at least once (the counts show how often each way). |
| Not executed | Countable, but the run never reached it. |
| Not supported | Concurrent (`assert property`, `cover property`, `assume property`) or deferred (`assert #0`, `assert final`). The run is refused before it starts. |
| Not countable | Ran, but its result can't be observed reliably: inside a class or package, an immediate `cover`, or an action that isn't a simple statement. Never counted as passed. |
| Disabled | Reserved for `$assertoff`. Never set today, because this engine can't run assertion control tasks (see below). |

A testbench whose only checks are assertions is PASS only if every countable assertion was seen to pass.

### Simulator limitations (browser engine)

These were checked against the engine, not assumed:

- **Concurrent assertions** (`assert property`, sequences, `|->`) are not supported. The run is refused and each one is
  listed as not supported.
- **Deferred assertions** (`assert #0`, `assert final`) fail to compile ("Deferred assertions are not supported"). They
  are refused before running.
- **`$assertoff`, `$asserton`, `$assertkill`, `$assertcontrol`** compile but the program will not run ("Program not
  runnable"). They are refused before running, and a program that still reaches that state is reported as **crashed**,
  not completed. So the Disabled status is never produced.
- **Covergroups, constraints and `randomize()`, mailboxes and semaphores** are refused (from Phase 1).
- **Class virtual method calls** can return wrong values without an error on this engine, so files that use them are
  refused (from Phase 1). Plain classes run; assertions inside a class are listed as not countable.
- **Verilog-2005 projects** get no counters (`assert` is not a keyword there).
- Assertion counts need the run to reach its end (`$finish`) and the output not to be cut at the output limit. If either
  fails, assertions that didn't fail are listed as not executed or not countable, never as passed.
- Waveforms of earlier runs are not stored yet (Phase 3). The current run's waveform is in the Waveform tab.

A full SystemVerilog engine (concurrent assertions, covergroups, `randomize`) needs the sandboxed server worker in the
Phase 0 plan.

## Run report

The **Report** tab shows, for the latest run: project, design top, testbench and its top module, run id, date, engine
and version, compile status, simulation status, exit code, runtime, simulated time, the verdict and why, totals kept
apart by source (self-check, `@expect`, assertions), the assertion table and errors. **Export Markdown** and **Export
JSON** download it. The report is stored in `chip_lab_runs.summary.report`, with `summary.projectSha` (a hash of all HDL
files) so history can mark runs of older code.

## Run history

- Filter by all runs, compiles, or one testbench.
- Open a run to see its report, assertion results and full log.
- Tick two runs to compare them side by side (testbench, status, verdict, exit code, runtime, errors, self-check and
  assertion totals, code hash). Differences are in bold.
- **Rerun** runs again with the settings the run used (testbench, top, parameters, plusargs, limits) on the code as it
  is now.

## Database (migration `20261220001900_chip_lab_verification.sql`)

- `chip_lab_runs.testbench`: path of the testbench the run used.
- `chip_lab_run_assertions`: one row per assertion site per run (file, line, label, kind, status, pass and fail counts,
  message). Owner-only RLS; students may select and delete their own rows only. Rows are written only by
  `chip_lab_record_run` (security definer, rate-limited, at most 500 per run) and go away with their run.
- `export_my_data()` includes assertion results.
- Checks: `supabase/tests/013_chip_lab_verification.sql` and `supabase/verify/verify_chip_lab_verification.sql`
  (both run by `npm run db:test`).

## Tests

- `src/features/chip-lab/workspace/verification-engine.test.ts`: 13 tests on the real engine (passing, failing, several
  cases, assertions passing, failing and not executed with counts across instances, concurrent refused, other
  unsupported syntax, simulated-time limit, several testbenches, not-countable sites, Verilog-2005, unrunnable
  programs, report export, generated testbench).
- `npm run build:accounts-e2e && npm run e2e:chip-lab-verification`: 17 browser checks (new testbench, pass, fail, two
  testbenches, assertion statuses in the UI and database, concurrent refused, `$assertoff` and deferred refused,
  timeout, cancel, history after reload, filter, compare, rerun, Markdown and JSON export, RLS, no page errors).
