# Core engineering platform: how the parts fit together

Phase 5 (2026-12-23). The project manager, RTL Studio, the compile engine and Simulation Studio are one workspace over
one stored project. This page covers who owns what, the data model, the access rules, and what another client (the
Windows app) must keep to. The overall picture of Chip Lab is in [CHIP_LAB_ARCHITECTURE.md](CHIP_LAB_ARCHITECTURE.md).

## Who owns what

| Part | Responsibility | Code |
|---|---|---|
| Project manager | Metadata, folders, files, settings, saving, versions, conflicts | `projects/`, `workspace/HdlWorkspace.tsx`, `workspace/project-files.ts` |
| RTL Studio | Shows and edits the project's files. Has no copy of its own | `workspace/` (panels, toolbar, editor) |
| Compile engine | Takes a request (files, top, include folders, defines, parameters) and returns diagnostics | `engine/` (`CompilerAdapter`), `compiler/` |
| Simulation engine | Takes a compile request plus a testbench and limits, returns output, status and waveform | `simulation/`, `sim-studio/` (`SimulatorAdapter`) |
| Results | Stored runs, history, and whether a result is still current | `workspace/run-history.ts`, `results/` |

All paths are under `src/features/chip-lab/`. RTL Studio and Simulation Studio are two views of the same mounted
workspace, so switching between them moves no data. The engines never see the project or the database: they get plain
requests, which is what would let a server engine take their place.

Direct links: `/chip-lab/design/?studio=sim#id=…` opens Simulation Studio, and `?show=files|compile|history` opens that panel.

## The data model

One project is one row of `chip_lab_designs`. There is no second project store.

| Where | What |
|---|---|
| `chip_lab_designs.files` | JSON object, path to text. Up to 64 files and 1,000,000 bytes |
| `files["chiplab.project.json"]` | Settings: `top`, `testbench`, `includeDirs`, `defines`, `parameters`, simulation configurations, project type, excluded files |
| `chip_lab_designs.revision` | Goes up by one with every change of the row, by a trigger. It is what makes conflicts visible |
| `chip_lab_design_versions` | The version history, newest 30 |
| `chip_lab_runs` | Every compile and simulation, newest 100: status, stages, summary, `config`, `files_sha256`, `design_sha256`, `testbench_sha256`, the revision it ran on |
| Storage `chip-lab-logs`, `chip-lab-waves`, `chip-lab-sim-inputs` | Full output, waveform, and the exact files and settings of a run, at `<user>/<project>/<run>.…` |
| Browser (IndexedDB, localStorage) | Recovery draft, open tabs, preferences. Only for this browser, never read by another client |

The account is the source of truth. A browser draft comes back when its text differs from the stored row. If the row has
changed since the draft was written, that is a conflict: nothing is saved until the person chooses which copy to keep.

## When a result is out of date

`results/freshness.ts` compares the request that would run now with the one a stored result was made from. It never
marks an old result as current. When nothing can be compared (runs from before Phase 4) it goes by revision.

| Message | When |
|---|---|
| Source changed since last compilation. / …since last simulation. | A design or include file that the run used was edited, added or removed |
| Testbench changed since last simulation. | The testbench was edited |
| Configuration changed since last run. | Top module, include folders, defines, parameters or run settings changed. The changed setting is named |
| Previous result belongs to an older revision. | The project was saved again, here or somewhere else, since the run |

A compile includes the selected testbench, so editing the testbench makes the compile out of date too. Undoing an edit
makes the result current again, because contents are compared, not times. Work done in another tab or on another
computer is looked for every 60 seconds and whenever the window gets the focus.

## Access rules (Row Level Security)

Every table has Row Level Security on. A policy marked *owner* means `user_id = auth.uid()`. Visitors who are signed
out have no access to any of it, except to one shared copy through its secret link.

| Table | Policy | How it is written |
|---|---|---|
| `chip_lab_profiles` | owner, all | directly |
| `chip_lab_designs` | owner, all | `chip_lab_save_design`; a direct write by the owner also passes |
| `chip_lab_design_versions`, `chip_lab_shares` | owner | functions |
| `chip_lab_runs`, `chip_lab_run_assertions`, `chip_lab_run_coverage` | owner | `chip_lab_record_run` |
| `chip_lab_specs`, `chip_lab_spec_versions`, `chip_lab_spec_links` | owner reads | functions |
| `chip_lab_artifacts`, `chip_lab_verification_reports` | owner reads and deletes | functions |
| `chip_lab_jobs` | owner reads | nothing (unused queue) |
| `private.*` (rate limits, job log) | none: the schema can't be used by students or visitors | triggers and functions |

Storage, for the four private buckets (`chip-lab-logs`, `-waves`, `-documents`, `-sim-inputs`):

* read and delete: the first folder of the path is the caller's id;
* upload: also, the second folder is a project of the caller's, and the name has the exact expected form;
* a second, restrictive rule refuses uploads once the account holds 500 MB or 20,000 files (migration 24).

The functions run with the owner's rights, so each checks `auth.uid()` itself, checks ownership, validates sizes and
names, and is rate limited. Tests: `supabase/tests/009` to `019`.

## The contract for other clients (Windows app)

The Windows app's code isn't in this repository, so its behaviour **has not been checked**. What the database
guarantees, and what the app has to do to stay compatible:

1. **Same person:** sign in to the same Supabase project. The user id is the owner everywhere.
2. **Read** `chip_lab_designs` where `deleted_at is null`. Keep every key of `files`, including ones it doesn't know,
   and keep `chiplab.project.json` as it is, unknown settings included.
3. **Save** through `chip_lab_save_design` with the revision it last read. The answer `conflict` means someone saved in
   between: show both, don't retry blindly.
4. **If it writes the table directly,** nothing is refused, so an older app keeps working. From migration 24, the copy
   that such a write replaces is kept in the version history as "before-overwrite", and the website notices the new
   revision. So an overwrite can always be undone.
5. **Runs** go through `chip_lab_record_run`, with a kind, a status and the fingerprints. A run without fingerprints is
   shown by its revision only.
6. **Local files stay local.** The browser's recovery drafts can't be seen from Windows, and the app shouldn't look
   for them. Only what was saved to the account is shared.

Changes to the schema only add. A column or a function that a client may use isn't renamed or removed without first
checking the app.

## Nested code and the engine's stack

The engine's programs were built with 64 KB of stack. An "else if" chain of 24 branches, or modules nested 40 deep,
overflowed it and stopped the compiler. `compiler/wasm-stack.ts` gives each program 8 MB more when it is loaded, by
moving the start of its heap. It changes nothing if the program isn't laid out as expected, and
`wasm-stack.test.ts` fails if a new engine version isn't. When the engine is next rebuilt, add
`-sSTACK_SIZE=8MB` to `WASM_FLAGS` in `scripts/chip-lab/iverilog-wasm/build.sh` and remove that file.
