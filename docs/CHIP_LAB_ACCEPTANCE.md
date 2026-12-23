# Chip Lab acceptance: security assessment, performance, known limitations

> Newer results, for the core platform release of 2026-12-23, are in [CHIP_LAB_RELEASE.md](CHIP_LAB_RELEASE.md).

Phase 6 (2026-12-20). What was tested, how, the results, what could not be tested from the build environment, and
what is not supported. **Readiness verdict at the end.**

All automated tests ran in a cloud container against the static site, a local PostgreSQL with every real migration,
RLS policy and SQL function (`scripts/e2e/mock-supabase.cjs`), the real Git Edge Function code, and a GitHub stand-in
(`scripts/e2e/mock-github.cjs`). The hosted Supabase project, real Google sign-in, real GitHub and real phones were
**not** reachable from there.

## 1. End-to-end acceptance test

`npm run e2e:chip-lab-acceptance` (`scripts/e2e/chip-lab-acceptance.e2e.cjs`): **20 of 20 checks pass.**

| # | Step of the brief | Checked against |
|---|---|---|
| 1 | Sign in with the Semitree Google account; session restored after reload and in a new tab | the fake Google consent of the Auth stand-in; account row |
| 2–4 | Create a project, write a SystemVerilog design and a self-checking testbench with two immediate assertions | `chip_lab_designs.files` |
| 5 | Compile | run row `kind=compile, status=success`, tied to the saved revision |
| 6–7 | Simulate the testbench; assertions | verdict PASS; both assertions `passed` with counts in `chip_lab_run_assertions` |
| 8 | Open the waveform | real signals shown; waveform stored in the private bucket |
| 9 | Coverage | toggle and assertion coverage stored apart; functional shown as not available; no combined number |
| 10 | Connect GitHub, link a private repository | only ids stored, no credential columns, GitHub user token revoked, design files untouched |
| 11 | Commit and push | files on the GitHub stand-in; the next run records that commit and "no uncommitted changes" |
| 12 | Write and upload specifications, link them to the design file and testbench | spec rows, stored document, links |
| 13 | Verification history | every run shows revision + commit; filter by commit; traceability stops at "Passing, not reviewed" |
| 14 | Export | verification report PDF, simulation JSON/CSV/text, metadata JSON (names the repository), files ZIP |
| — | Overview ties it together | repository, branch, latest results, activity |
| — | No GitHub token reaches the page, its storage or the database | 11 tokens issued, none seen |
| — | A second student reaches none of it | 12 tables, 3 storage buckets, signed links, the Git function, a direct update: all refused or empty; his own design unchanged |
| — | Sign-out | Chip Lab pages send to sign-in; no session cookie left |
| — | Phone layout (Pixel 7) | home, design and project pages: no sideways overflow |
| — | Accessibility | axe-core WCAG 2.1 A/AA: no serious or critical findings on 6 pages (after the fixes below) |
| — | No broken links | 26 internal links on the Chip Lab pages all open |
| — | Existing data | no design deleted |

Every earlier Chip Lab browser suite was re-run after the Phase 6 changes, and all pass: workspace 22/22,
verification 17/17, waveforms 14/14, git 18/18, project workspace 16/16, projects 27/27, chip lab 27/27, templates
22/22, editor 24/24, branding 7/7, compiler 14/14, synthesis 16/16, diagram 15/15, security 24/24. Simulator 18/19: the one failing check ("4-bit counter: clk at 16ns should be 1", a cursor reading in the classic simple view) fails the same way on `main` before Phase 6 and is unrelated to these changes.
Database tests (`npm run db:test`, 17 files including the new size-limit test) and 993 unit tests pass.

## 2. Security assessment

### Authentication and authorization

| Area | Result | Evidence |
|---|---|---|
| Google sign-in, existing accounts and profiles | Works with the existing Supabase Auth and profile trigger | acceptance step 1; `e2e:accounts` |
| Session restoration | Kept across reloads and tabs (cookie session) | acceptance step 1 |
| Logout | Clears the session; Chip Lab pages require sign-in again | acceptance "sign out" |
| RLS and project ownership | Another student sees no row of 12 Chip Lab tables, can't update, purge, create specs on, or read activity of a project that isn't theirs | acceptance; db tests 009–017 |
| Private files | Logs, waveforms and documents: direct read and signed-link requests by another student refused; buckets private; object names tied to owner + design | acceptance; db test 016; `e2e:chip-lab-project-workspace` |
| GitHub authorization | App-scoped installation tokens per request; never stored, logged or returned; private repositories only with explicit access; another user's design refused by the function | `e2e:chip-lab-git` (18 checks), acceptance |
| Token expiration | GitHub installation tokens expire (1 h) and expired/revoked access is handled | `e2e:chip-lab-git` "expired and revoked access" |
| Repository credentials | No column for any token; a test checks the schema | acceptance step 10 |

Finding (accepted, documented): signing out ends the session in the browser, but an already-issued Supabase access token stays valid until it expires (Supabase default 1 hour). This is how Supabase
Auth works; shortening the JWT expiry in Supabase → Authentication → Settings reduces the window.

Not tested from the container: real Google consent, Supabase's own token refresh against the hosted project, real
GitHub token expiry.

### Execution security

There is no server-side execution: student HDL runs only in the student's own browser, in WebAssembly inside a Web
Worker. Audit result per item of the brief:

| Item | Result | Evidence |
|---|---|---|
| Isolation between jobs | Each stage gets a new module instance with its own in-memory file system; a file written by one run is gone in the next | `execution-security.test.ts` |
| CPU limits | One worker thread on the student's own device; wall-clock limit 15 s (≤ 60 s) | `simulation-limits.ts`; `e2e:chip-lab-verification` timeout test |
| Memory limits | WebAssembly memory capped at 512 MB; a design asking for gigabytes stops at the memory limit, never PASS | `execution-security.test.ts`; `simulate-core.test.ts` |
| Execution timeouts / cancellation | The page terminates the worker; the next run starts a fresh one | compiler and simulator service tests; `e2e:chip-lab-verification` cancel test |
| Temporary file cleanup | Files live only in the module's memory; gone with it | `execution-security.test.ts` |
| Safe file paths | `isSafePath` (no `..`, no absolute paths, 128 chars) before anything reaches the engine; Git and uploads use the same rules | `compile-core.ts`; workspace and Git tests |
| Input validation | Sizes, counts, names, NUL bytes, module names, defines checked before the engine starts; SQL functions check again | `compile-core.ts`, migrations 18–22 |
| No unrestricted command execution | No shell anywhere; `$system` is refused by the engine and the program doesn't run | `execution-security.test.ts` |
| No host access | `$fopen` of `/etc/passwd`, `../../`, and a repository file all return 0; `$readmemh` of a host file loads nothing | `execution-security.test.ts` |
| No privileged credentials exposed | Only the public anon key is in the site; the build is scanned for secrets; the service role key lives only in Edge Function secrets | `scripts/security/scan-build.mjs` ("no secrets") |
| No cross-user access to generated artifacts | Storage policies + RLS | acceptance; db test 016 |

Uploaded documents are never executed (type checks, magic bytes, text extraction in a worker or tokenizer), see
`docs/CHIP_LAB_PROJECT_WORKSPACE.md`.

### Dependencies

`npm audit --omit=dev`: 0 vulnerabilities in what ships. The full tree reports 9 advisories (7 moderate, 2 critical)
in test-only tools (`@vitest/mocker`, `tinypool`, `glob`, `semver` under build tooling); none is in the site's
JavaScript. Updating them is a separate maintenance task.

### Accessibility fixes made in this phase

Found by axe-core in the acceptance test and fixed: the file tree claimed a `tree` role it didn't implement (now a
labelled list); the testbench list claimed a `radiogroup` (now a labelled list of native radios); the open-file strip
was a `tablist` holding close buttons (now a labelled group with `aria-current`); the output tabs' status text sat
inside the tablist (moved out); a link inside a sentence had no underline; small grey and amber text on tinted
panels was just under 4.5:1 contrast (Chip Lab only: muted text slate-500 → slate-600, warning amber-700 → amber-800,
light mode). One known false finding is excluded: the code editor's scroll area (its text area is focusable, which
axe doesn't count).

## 3. Performance results

`npm run perf:chip-lab` (`scripts/perf/chip-lab-perf.cjs`), headless Chromium 158 on a 4-core 2.3 GHz Xeon with
16 GB RAM, local database (no network latency). "Longest pause" is the longest gap between animation frames on the
page while the work ran: under 100 ms feels instant, under 200 ms is fine. The table is one full run; repeat runs on this shared
machine varied by up to about half (for example the large project opened in 0.9–1.5 s).

| Scenario | Result |
|---|---|
| Large project: 62 files, 939,273 characters (near the 64-file, 1,000,000-byte limit) | open 928 ms; save 357 ms (218 KB stored compressed); compile + simulate 1.3 s, longest pause 100 ms; page memory 10 MB |
| Save over the size limit | refused with "The project is too large to save: its files hold 1,001,025 bytes…"; nothing stored |
| Large testbench: 3,500 checks, 475,490 characters | compile + simulate + show 0.76 s, longest pause 83 ms; 3,500 checks recorded |
| Large waveform: 40,000 cycles of four 64-bit signals, 13.5 MB VCD (1.6 MB stored gzip) | simulate + store 2.0 s, open 0.83 s, zoom 10 steps 0.91 s; longest pause 17 ms throughout; page memory 8.8 → 9.4 MB (parsing is in its own worker) |
| 16 testbench runs in a row | median 102 ms per run, slowest 123 ms; page memory 8.8 → 9.8 MB (no leak beyond the run list) |
| Large Git repository: 2,000 files, 300 HDL, 60 mapped | link and import 168 ms; longest pause 17 ms |
| 8 students at once (sign in, create, save, run) | all done in 7.7 s wall clock on one 4-core machine running all 8 browsers; every save and run went to its own student |

Bottlenecks and what prevents them:

- **Simulations never block the page**: compile, simulate, waveform parsing, coverage, synthesis and PDF reading all
  run in workers; the longest page pause measured in any scenario was 100 ms (opening a 62-file project's editor).
- **Browser memory**: the main page stayed at 9–11 MB of JS heap in every scenario. The heavy data (waveforms, engine
  memory up to 512 MB) lives in workers that are terminated or reused; the page caches at most 96 MB of waveform tracks it has fetched.
- **Concurrent users** don't compete for a server CPU (each simulates on their own device); the database sees only
  small writes (save, run record, a few KB of summary). The 8-user test measures this machine's CPU, not Supabase.
- **Job queues**: not needed for the browser engine. A server engine would need the queue (`chip_lab_jobs`) and
  isolated workers; it isn't built.

Not measured: the hosted Supabase under load, a slow phone, a slow network (the first run downloads the engine:
about 16 MB for synthesis, a few MB for the simulator), real GitHub rate limits.

## 4. Known limitations

- **SystemVerilog verification features need a server engine that doesn't exist yet**: concurrent assertions,
  covergroups, constrained randomization, mailboxes/semaphores, virtual methods; line/branch/expression/FSM coverage.
  These are refused or shown as "Not available", never as passing.
- **VHDL** is stored and highlighted but not compiled. **FST** waveforms are not read.
- **GitHub source control is switched off on the live site** and has only been tested against a stand-in.
- **Synthesis** maps to generic gates, not a real cell library; layouts are pre-made pictures for templates only.
- **Uploaded PDF/Word specifications**: text only, no OCR or images; PDF reports replace characters outside Western
  European text with "?".
- **Sizes**: 64 files, 1,000,000 bytes per saved project (Phase 6 lowered the editor's limit from 1,500,000 characters
  to match what the database stores), 500,000 characters per file, 32 MB waveform, 60 s per run.
- **Signed-out access tokens** remain valid until expiry (Supabase behaviour, see above).
- **The `chip_lab_jobs` queue** exists in the database but nothing uses it.
- **Not tested in this phase**: real Google sign-in, real GitHub, the hosted database under load, Safari, Firefox and
  real phones (layout was checked with Chromium device emulation only), screen readers (axe checks only).
- **Dev-only dependency advisories** remain (section 2).

## 5. Readiness verdict

All critical acceptance tests that can run in the build environment **pass**: the 14-step workflow, two-user
isolation, execution containment, size limits, accessibility checks, and every earlier Chip Lab suite.

That is **not yet full production readiness** for everything in the brief. Before calling the Chip Lab production
ready, these must be checked on the live site, by a person:

1. Real Google sign-in → Chip Lab → run a testbench → project page, on semitree.in (database files 1–10 are run).
2. GitHub: create the App, deploy the function, switch it on, and run step 10–11 against a real repository.
3. A real phone (Android and iPhone) and Safari/Firefox on desktop.
4. Two real accounts trying each other's project link.

The browser-engine Chip Lab (everything except GitHub) is live already and its automated acceptance tests pass;
GitHub source control stays off until item 2 is done.
