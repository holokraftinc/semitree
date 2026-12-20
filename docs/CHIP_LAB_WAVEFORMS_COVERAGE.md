# Chip Lab waveforms and coverage (Phase 3)

Phase 3 builds on the workspace ([CHIP_LAB_WORKSPACE.md](CHIP_LAB_WORKSPACE.md)) and verification
([CHIP_LAB_VERIFICATION.md](CHIP_LAB_VERIFICATION.md)). It adds the **Waveforms** and **Coverage** tabs to the
workspace's output panel. Every waveform comes from a real simulation, and every coverage number from something the
engine measured. Nothing is generated or estimated.

## Waveform files

- **VCD only.** A testbench writes a waveform with `$dumpfile("wave.vcd"); $dumpvars(0, top);`. The engine can also
  write FST, but Chip Lab has no FST reader, so it always asks for VCD. A `$dumpfile` name ending in `.fst` still
  produces VCD.
- After a run, the page fetches the VCD from the simulator's worker and hands it to a separate **waveform worker**
  (`workspace/wave.worker.ts`). That worker parses it, gzips it for storage, and measures toggle coverage. None of
  this runs on the page's main thread.
- The gzipped VCD is stored in the private `chip-lab-waves` bucket at `<user>/<design>/<run>.vcd.gz` (8 MB limit
  after compression). The newest **20** waveforms of each design are kept. Older runs keep their row, report, log and
  coverage, but lose the waveform file. A waveform over the limit can still be viewed straight after the run, and the
  run says it wasn't stored.
- A run ended by **Stop** or the **real-time limit** has no waveform, because its worker is shut down. The tab says so.
  A run stopped by the simulated-time limit keeps the waveform up to where it stopped, marked as cut short.
- Chip Lab's own assertion counters (Phase 2) are in the simulated copy only. They are removed from the signal list
  and never counted.

## Waveforms tab

- **Waveform picker**: the current run, or any stored waveform of the design. **Open waveform** in Run history does
  the same.
- **Signal list** (can be hidden for more room): a scope tree with signal counts, plus a search that matches every
  word you type (for example `dut q`). **+ all** shows every signal in a scope. **Show all** shows every search match.
  The tree is virtualized, so only the rows on screen exist in the page.
- **Shown rows**: up to 512, virtualized. A row's value changes are fetched from the waveform worker only when the row
  is on screen, and the page keeps at most 96 MB of them. Click a name to select it. Ctrl/⌘+click selects several.
  **Group selected** puts the selected rows in a named group that can be collapsed or ungrouped. × hides a row. Click
  a bus value to switch hex, decimal or binary.
- **Time**: click to place the cursor, Shift+click for the marker, drag to pan, Ctrl/⌘+wheel to zoom.
  Buttons: + − Fit ◀ ▶. Keys: ← → + − 0. **From / to** shows an exact window (for example `20ns` to `120ns`; a bare
  number means ticks of the timescale). **Cursor ↔ marker** zooms to the measured interval. Δt and the matching
  frequency are shown.
- **Transitions**: with one row selected, **◀ change** and **change ▶** (or `[` and `]`) move the cursor to that
  signal's previous or next value change. The number of changes in view is shown.
- **Limits**: 32 MB of VCD, 2 million value changes and 4,000 signals per waveform (from the simulator). At most two
  waveforms are open in the worker at once.

## Coverage tab

Each category is shown on its own and never added to another. There is no overall percentage, and the database refuses
one (see below).

| Category | Metric | Available? | How it is measured |
| --- | --- | --- | --- |
| Code | Toggle | **Yes** | From the run's waveform: each bit of each dumped signal seen going 0→1 and 1→0. Counted per hierarchical signal (a port seen in the testbench and in the design counts twice, as coverage tools do). Signals not dumped aren't included, and the tab says so. Parameters, events and reals are left out. |
| Code | Line, branch, expression, FSM | No | Need instrumentation the browser engine doesn't have. |
| Functional | Covergroups, cover properties | No | The browser engine can't run them. A design that uses them is refused before the run (Phase 1). |
| Assertion | Immediate assertions | **Yes** | From the Phase 2 counters: countable immediate assertions that ran at least once (passed or failed). Concurrent, deferred and uncountable assertions are listed but left out of the total. |

The tab shows, for the chosen run:

- the summary per category, with **Not available on the browser engine** where that applies;
- the items behind each number: toggle per signal (bits toggled, rises and falls, bits that never toggled both ways), and
  assertions with their status and run count; "only items not fully covered" filters them;
- a comparison with any earlier run, metric by metric, in points, naming items that became covered or stopped being
  covered (items are compared by path, so runs of the same testbench compare best);
- coverage history (toggle and assertion, side by side, per run);
- **Export JSON** and **Export CSV**. The CSV has the category and metric on every line.

### Getting the missing categories

Line, branch, expression and FSM coverage, covergroups, and concurrent assertion coverage need a full SystemVerilog
simulator. The Phase 0 audit recommends a sandboxed **Verilator** worker that polls `chip_lab_jobs` with the service
role. In the audit's probes, Verilator 5.054 ran concurrent assertions, randomization and covergroups, and produced
line, branch, expression, FSM and toggle coverage. The pip wheel lacks `verilator_coverage`, so the worker would need
a full install. That engine isn't built yet. Until it is, these categories show as not available.

## Database (migration `20261220002000_chip_lab_waveforms_coverage.sql`)

- `chip_lab_runs.wave_path`, `wave_bytes`. The path must be the caller's own `<user>/<design>/<run>.vcd.gz`.
- `chip_lab_run_coverage`: one row per measured metric per run (category, metric, covered, total, source, up to 2,000
  items). A check ties each metric to its category, so a combined "overall" row can't be stored, and covered can't
  exceed total. Owner-only RLS; students may select and delete only. Rows are written only by `chip_lab_record_run`
  and are deleted with their run.
- `chip_lab_wave_limit()` = 20. `chip_lab_record_run` returns `removed_waves` for the browser to delete.
- Storage bucket `chip-lab-waves` (private, 8 MB, `application/gzip`) with owner-only read, upload and delete
  policies.
- `export_my_data()` includes coverage.
- Checks: `supabase/tests/014_chip_lab_waveforms_coverage.sql`, `supabase/verify/verify_chip_lab_waveforms_coverage.sql`.
- It needs migration 19 first and stops with a clear message if it is missing.

## Tests

- `src/features/chip-lab/workspace/coverage-waves.test.ts` (12): toggle coverage on real runs (partial and full),
  assertion coverage, Chip Lab counters left out, the gzip round trip keeps the same coverage, compare and CSV, and
  the explorer model (tree, search, groups, time parsing, transitions).
- `npm run build:accounts-e2e && npm run e2e:chip-lab-waveforms` (14): waveform opens and is stored, hierarchy and
  search, cursor/marker/Δt, zoom/scroll/range, transitions, grouping, coverage summary and items, export, history and
  compare, reopening stored waveforms (picker and Run history after reload), a large waveform (801 signals, ~400k
  changes, 4.8 MB VCD) without freezing, a stopped run with no waveform and no coverage, RLS, no page errors.
