# Chip Lab architecture

Final architecture of the Semitree Chip Lab after Phase 6 (2026-12-20): what runs where, how data is owned and
protected, and how a simulation is contained. Detailed pages per part are listed at the end.

## The pieces

```
Student's browser (semitree.in, static pages on GitHub Pages)
 ├─ Chip Lab pages (Next.js static export, React)
 │    /chip-lab/            home: saved designs, trash, templates
 │    /chip-lab/design/     workspace: editor, file tree, testbenches, output, waveforms, coverage, source control
 │    /chip-lab/project/    project page: overview, specifications, files, results, traceability, exports
 │    /chip-lab/shared/     read-only shared copy (token in the URL fragment)
 ├─ Web Workers (each its own thread; the page never blocks on them)
 │    compile worker     Verilog/SystemVerilog compiler (WebAssembly)
 │    simulation worker  compiler + simulator (WebAssembly), limits enforced inside, killed on Stop/timeout
 │    wave worker        parses the waveform, gzips it, measures toggle coverage
 │    synthesis worker   logic synthesis (WebAssembly), gate diagram layout worker
 │    PDF text worker    reads text from uploaded PDF specifications, stopped after 30 s
 │
 ├──HTTPS──► Supabase (existing project)
 │    Auth        Google sign-in and email code; session in cookies (@supabase/ssr)
 │    Postgres    chip_lab_* tables, RLS on every table, writes through checked SQL functions, rate limits
 │    Storage     private buckets chip-lab-logs, chip-lab-waves, chip-lab-documents (owner-only policies)
 │    Edge Function chip-lab-git (only when source control is switched on)
 │
 └──(via chip-lab-git only)──► GitHub (GitHub App: per-request installation tokens, never sent to the browser)
```

There is **no Semitree server that runs student code**. Compiling, simulating, synthesis, waveform parsing and
coverage all happen in the student's own browser, in WebAssembly inside Web Workers. Supabase stores results; it
never executes HDL. The `chip_lab_jobs` table and its request/cancel functions (from the original Chip Lab
migration) exist for a future server engine, but nothing calls them and no worker polls them (see Known limitations).

## Data model (one project = one design)

| Table | What it holds | Written by |
|---|---|---|
| `chip_lab_designs` | The project: name, description, `files` (map of path → text, ≤ 1 MiB), settings file `chiplab.project.json`, revision, `deleted_at` (trash) | `chip_lab_save_design`, create/trash/purge functions |
| `chip_lab_design_versions` | Saved versions (newest 30) | the save function |
| `chip_lab_runs` | Every compile and simulation: kind, status, verdict, testbench, revision, Git commit, summary, log/wave paths, `kept` | `chip_lab_record_run` (newest 100 kept, kept runs excepted) |
| `chip_lab_run_assertions`, `chip_lab_run_coverage` | Per-run assertion counts and coverage per category | the record function |
| `chip_lab_specs`, `chip_lab_spec_versions`, `chip_lab_spec_links` | Specifications, unchangeable versions, links to design files and testbenches | spec functions |
| `chip_lab_artifacts` | Documents and generated outputs in private storage | `chip_lab_register_artifact` |
| `chip_lab_verification_reports` | Frozen evidence + a reviewer's judgement; survive project deletion | `chip_lab_create_report` |
| `chip_lab_shares` | Share links (only a SHA-256 of the token is stored) | share functions |
| `chip_lab_github_installations`, `chip_lab_repo_links`, `chip_lab_git_audit` | GitHub App installation ids, design ↔ repository links (base commit, blob ids), audit trail. No token columns. | Edge Function via service-role functions |

Every row carries `user_id`. RLS lets a signed-in user read only their own rows; anonymous visitors can call only
the public share-link reader. Writes go through `security definer` functions that check ownership, refuse a project
in the trash, validate sizes and names, and are rate-limited per user.

## Security architecture

- **Identity:** Supabase Auth (Google or email code). The Chip Lab pages require a session (`ChipLabAuthGuard`,
  `src/lib/chip-lab/routes.ts`); every database call carries the user's JWT, so RLS decides, not the page.
- **Ownership:** RLS on every table and storage bucket; object names are `<user id>/<design id>/…` and the storage
  policies check that the design is the caller's. No public buckets, no long-lived links.
- **GitHub:** a GitHub App with *Contents* and *Metadata* only. The Edge Function signs a short App token, trades it
  for an installation token scoped to one repository, uses it, drops it. Tokens are never stored, logged or returned
  (checked by the browser tests). Google sign-in is never reused for GitHub.
- **Browser:** a Content-Security-Policy meta tag (scripts from the site only, plus `wasm-unsafe-eval` for
  WebAssembly), `noindex` on every Chip Lab page, `no-referrer` on shared links. No server secret is in the site's
  JavaScript (the build is scanned for secrets in CI).
- **Uploaded files are never executed:** type checked by extension, magic bytes, bucket MIME list and SQL; text is
  extracted in a worker (PDF) or by a small tokenizer (DOCX); everything is shown as plain text.

## Execution containment (where a simulation runs)

Each compile or simulation runs in a dedicated Web Worker in the student's browser:

1. **Isolation:** the browser's same-origin sandbox and the worker boundary. The engine is WebAssembly with an
   in-memory file system holding only the files of that request. Each stage creates a **new** module instance, so
   nothing from one run is visible to the next (tested: a file written by one run is gone in the next).
2. **No host access:** no real file system, no network, no shell. `$fopen("/etc/passwd")` returns 0, `$readmemh` of a
   host path loads nothing, `$system` is refused ("not defined") and the program doesn't run
   (`src/features/chip-lab/simulation/execution-security.test.ts`).
3. **Limits** (`simulation-limits.ts`), all enforced while the engine runs:

   | Limit | Value | Enforced by |
   |---|---|---|
   | Wall clock (compile + simulate) | 15 s default, up to 60 s in run settings | the page terminates the worker |
   | Simulated time | 10⁹ steps of the time precision | a watchdog thread added to the program |
   | Waveform changes / size | 2,000,000 changes, 32 MB VCD | counted as the VCD is written |
   | Printed output | 1,000,000 characters (200,000 kept) | counted as written |
   | Memory | 512 MB of WebAssembly memory | memory may not grow past the cap |
   | Input | 64 files, 500,000 characters each, 1,500,000 per compile; saved projects 1,000,000 bytes | validated before the engine starts |

   A run stopped by any limit is never PASS.
4. **Cancellation:** Stop terminates the worker at once; the next run starts a fresh worker.
5. **CPU:** a worker uses one core of the student's device; there is no shared CPU to exhaust. The wall-clock limit
   bounds a runaway loop.
6. **Temporary files:** live only in the worker's memory and vanish with the module instance or the worker.
7. **Paths:** file names are checked (`isSafePath`: letters, digits, `_ . -` and folders, no `..`, no absolute paths)
   before anything is written into the engine's file system; Git imports and uploads use the same rules.

## Execution infrastructure setup

Nothing to install or run for simulation: the engines are static files served with the site
(`public/chip-lab/iverilog/<version>/`, the synthesis engine from its pinned package) and are cached by the browser
after the first run. Requirements on the hosting side:

- serve `.wasm` as `application/wasm` and `.mjs` as `text/javascript` (GitHub Pages does);
- keep the CSP's `wasm-unsafe-eval` (added by `scripts/security/apply-csp.mjs` after each build, which then scans `out/` with `scan-build.mjs`);
- students need a current browser with Web Workers, WebAssembly and `DecompressionStream` (Chrome, Edge, Firefox,
  Safari 16.4+).

A server-side engine (for concurrent assertions, covergroups, randomization and line/branch coverage) would be a new
component: the Phase 0 audit recommends a sandboxed Verilator worker that polls `chip_lab_jobs` with the service role,
one container per job, no network, CPU/memory/time limits. It is **not built**.

## More detail

| Part | Page |
|---|---|
| How the studios share one project, data model, access rules, other clients | `docs/CHIP_LAB_CORE_PLATFORM.md` |
| Release, rollback, latest test and performance results | `docs/CHIP_LAB_RELEASE.md` |
| Monitoring and support | `docs/CHIP_LAB_OPERATIONS.md` |
| Sign-in and access | `docs/CHIP_LAB_AUTH.md` |
| Workspace, files, languages, limits | `docs/CHIP_LAB_WORKSPACE.md` |
| Compilation engine, analysis, language support | `docs/CHIP_LAB_COMPILATION_ENGINE.md`, `CHIP_LAB_LANGUAGE_SUPPORT.md` |
| Compiler / simulator / synthesis / diagram | `docs/CHIP_LAB_COMPILER.md`, `CHIP_LAB_SIMULATOR.md`, `CHIP_LAB_SYNTHESIS.md`, `CHIP_LAB_DIAGRAM.md` |
| Simulation Studio: configurations, results, history, engine adapter | `docs/CHIP_LAB_SIMULATION_STUDIO.md`, `CHIP_LAB_TESTBENCH_FEATURES.md` |
| Testbenches and assertions | `docs/CHIP_LAB_VERIFICATION.md` |
| Waveforms and coverage | `docs/CHIP_LAB_WAVEFORMS_COVERAGE.md` |
| GitHub | `docs/CHIP_LAB_GIT.md` |
| Saving, versions, sharing | `docs/CHIP_LAB_PROJECTS.md` |
| Project page, specifications, reports, trash | `docs/CHIP_LAB_PROJECT_WORKSPACE.md` |
| Supported features | `docs/CHIP_LAB_FEATURE_MATRIX.md` |
| Setup and deployment | `docs/CHIP_LAB_DEPLOYMENT.md` |
| Security, performance, limitations, acceptance results | `docs/CHIP_LAB_ACCEPTANCE.md` |
