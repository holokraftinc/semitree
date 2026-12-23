# Core platform release: acceptance, security, performance, rollout and rollback

Phase 5 (2026-12-23). Everything below ran in a cloud container on throwaway data: the built site, a local PostgreSQL
with every real migration and policy, and the real engines. **The live site, the live database, real Google sign-in and
the Windows app could not be reached from there**, so the checks in [Before calling it done](#before-calling-it-done)
have to be made by a person.

## Acceptance

| # | Required | Result | Checked by |
|---|---|---|---|
| 1 | Existing sign-in works | Pass, against a stand-in for Google | `e2e:accounts`, `e2e:chip-lab`, core platform |
| 2 | Saved Designs stay accessible | Pass | `e2e:chip-lab-projects`, `db:test-upgrade` (data from before both migrations, checksums unchanged) |
| 3–4 | Create projects, several source files | Pass | core platform, multi-file |
| 5 | Verilog and SystemVerilog files | Pass | core platform, rtl-studio |
| 6 | Design and simulation top modules | Pass | core platform |
| 7 | Reliable editing and saving | Pass, with a dropped connection, an ended session and two tabs | core platform, rtl-studio, projects |
| 8–10 | Verilog, SystemVerilog and multi-file elaboration | Pass, for the language subset in [CHIP_LAB_LANGUAGE_SUPPORT.md](CHIP_LAB_LANGUAGE_SUPPORT.md) | compilation, language tests |
| 11–12 | Missing modules, include files | Pass | core platform, compilation |
| 13 | Errors open the source line | Pass (lines, no columns: the compiler gives none) | core platform |
| 14–16 | Testbenches run, real output, meaningful failures | Pass | simulation-studio, core platform |
| 17 | Timeouts and cancelling | Pass: stopped by itself at 15 s, cancelled in 0.1 s | core platform, perf |
| 18 | History is stored | Pass | simulation-studio |
| 19 | Old results are recognised | Pass, 23 unit tests and 8 browser checks | `freshness.test.ts`, core platform |
| 20 | Unauthorised access is blocked | Pass | `e2e:security`, core platform, db tests |
| 21 | Public pages work | Pass | retired-sections, learn, quizzes (build without accounts), core platform |
| 22 | Nothing in Chip Lab is lost | Pass, every earlier browser suite | below |
| 23 | Performance and security checks | Pass here. Not measured on the live service | below |

Runs of 2026-12-23: 1,239 unit tests; 19 database test files, all verify scripts and the upgrade test; browser suites
core platform 28/28, acceptance 20/20, sign-in 27/27, accounts 33/33, security 24/24, branding 7/7, compilation 25/25,
compiler 14/14, diagram 15/15, editor 24/24, git 18/18, multi-file 26/26, project workspace 16/16, projects 27/27,
RTL Studio 24/24, simulation studio 25/25, simulator 19/19, synthesis 16/16, templates 22/22, verification 17/17,
waveforms 14/14, workspace 22/22, quiz tracking 31/31, and on a build without accounts learn 30/30, quizzes 5/5,
retired sections 28/28, removed sections 37/37.

`.github/workflows/tests.yml` runs the type check, lint, the unit tests and the main browser suites on every pull request.

## Security assessment

The earlier full audit is in [SECURITY_REPORT.md](SECURITY_REPORT.md), the containment of the engines in
[CHIP_LAB_ACCEPTANCE.md](CHIP_LAB_ACCEPTANCE.md). This phase looked again at everything the brief lists.

| Area | Result |
|---|---|
| Sign-in, sessions | Supabase Auth. A session that ends with unsaved work loses nothing |
| Row Level Security, ownership, one user reaching another's data | On for every table; a second student was refused the project, its page, runs and files |
| Storage | Four private buckets, paths tied to user and project. **Fixed:** an account could store without end |
| Service-role key | Not in the site. The build is scanned; only Edge Functions use it |
| Files | Names and paths checked before the engine and by the database; no `..`, no absolute path; sizes and counts limited |
| Execution | In the student's own browser, in a worker, with a memory-only file system. No shell, no network, no other user's files. 15 to 60 s, 512 MB, output and waveform limits, Stop ends it |
| Rate limits | On every function that writes |
| XSS | React escapes text. The gate diagram writes markup itself and escapes names (tested with hostile names). Content Security Policy on every page |
| CSRF | The database takes a token in a header, not a cookie, so another site can't make a request as the student |
| SQL injection | No SQL is built from input in the site; functions take typed parameters |
| Insecure direct references | Guessing an id gives nothing: every read is filtered by owner |
| Secrets | The build scan found none. gitleaks runs over the whole history on every pull request |
| Dependencies | `npm audit --omit=dev`: 0. Four advisories in test-only tools (2 critical, in vitest's packages), which never ship |
| Silent overwrites | **Fixed:** a client that writes the table directly could replace work without a trace. The replaced copy is now kept |
| Engine crash on nested code | **Fixed:** a stack overflow inside the sandbox. It could only stop the student's own compile |

No critical or high-risk weakness was found. What remains: an issued access token works until it expires (an hour) after
signing out; GitHub Pages can't send security headers or limit requests; session tokens can be read by the site's own
scripts, which is why the Content Security Policy matters.

## Performance

Four Xeon cores at 2.10 GHz, 16 GB, Chromium 159, with site, database and browser on one machine, so **network time is
not included**. Repeat with `npm run build:accounts-e2e && npm run perf:chip-lab` (`ONLY=<part of a name>` for one
scenario, `PERF_JSON=<file>` to keep the numbers).

| | Small: 4 files, 1,776 characters | Medium: 20 files, 100,538 | Large: 62 files, 939,254 |
|---|---|---|---|
| Open the project | 0.88 s | 0.89 s | 0.91 s |
| Key to screen, median / worst of 40 | 14 / 32 ms | 16 / 33 ms | 26 / 76 ms |
| Save | 143 ms | 136 ms | 206 ms |
| Compile, elaborate and store | 284 ms | 440 ms | 937 ms |
| Compile, simulate and store | 326 ms | 369 ms | 1,177 ms |
| Page memory | 12 MB | 12 MB | 15 MB |

| Scenario | Result |
|---|---|
| 1,001 modules in 50 files, include files nested 10 deep | compile 560 ms |
| Modules nested 60 deep | compile 280 ms (stopped the compiler before this phase) |
| One file of 497,888 characters | opens in 91 ms, key to screen 29 ms, worst 117 |
| 41 open tabs | switching 80 ms, slowest 95 |
| Autosave, 12 times in a row while typing | stored 3.4 s after the last key (it waits for a pause), slowest key 41 ms, nothing lost |
| 20 compiles in a row | first 406 ms, then 166 ms, slowest 206; none failed |
| 16 simulations in a row | 183 ms, slowest 219; memory 9.8 to 11.1 MB |
| Compiler log of 1,379 errors | shown in 1.3 s, longest pause 283 ms |
| Testbench printing 200,000 lines | stopped at the output limit after 0.7 s |
| Simulation that never ends | stopped after 15.2 s, typing stays at 12 ms; Stop takes 0.1 s |
| Waveform of 13.5 MB | simulate and store 2.3 s, open 0.4 s |
| 8 students at once | 9.3 s for all to sign in, create, save and run, all browsers on this one machine |

No run failed or timed out except the ones meant to. The slowest thing found is showing more than a thousand compiler
errors. Not measured: the hosted database under load, slow networks, phones.

## Release steps

1. **Back up.** Supabase → Database → Backups, or a dump ([BACKUP_AND_RECOVERY.md](BACKUP_AND_RECOVERY.md)).
2. In the SQL Editor run `0_check_what_is_installed.sql`, then `before_and_after_data_check.sql`, and keep the answer.
3. If they say "not yet": `11_` then `12_`, and `13_` then `14_`. Every row of 12 and 14 must say OK.
4. Run `before_and_after_data_check.sql` again. The lines must be the same.
5. Merge the pull request. That deploys the site to GitHub Pages.
6. Make the checks below.

The site works before and after the SQL, so steps 3 and 5 can be done on different days. Without file 11, runs don't keep
their inputs. Without file 13 there is no monitoring, no storage limit and no copy of a replaced project.

| Migration | Changes | Touches existing rows |
|---|---|---|
| 23 (file 11) | Columns on `chip_lab_runs`, bucket `chip-lab-sim-inputs` and its rules, a new version of the record function | No, new columns are empty |
| 24 (file 13) | Two private tables, two triggers, monitoring functions, the storage limit, one restrictive upload rule | No |

## Rollback

* **The site:** revert the merge on `main`. The older site works with the newer database.
* **The database:** `undo/undo_13.sql`, then only if needed `undo/undo_11.sql`. Projects, versions and runs stay. The
  first loses the monitoring log. The second keeps the columns and stored inputs, and restores the older function.
* Files 11 and 13 can be run again: what is already there is left as it is.
* Tested by `npm run db:test-upgrade`: both applied to older data, run a second time, both undone, both applied again, with the checksums
  compared at each step.

## Configuration

| Name | Where | Secret | Meaning |
|---|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` | GitHub secrets, used by the build | No, public by design | Which Supabase project |
| `NEXT_PUBLIC_SITE_URL` | `deploy.yml` | No | `https://semitree.in` |
| `NEXT_PUBLIC_ACCOUNTS_ENABLED`, `NEXT_PUBLIC_CHIP_LAB_ENABLED` | `deploy.yml` | No | Switches, both `"true"` |
| `NEXT_PUBLIC_CHIP_LAB_GIT_ENABLED` | not set | No | GitHub source control, off |
| `SUPABASE_ACCESS_TOKEN`, `SUPABASE_DB_PASSWORD`, `SUPABASE_PROJECT_REF` | GitHub secrets | **Yes** | Only for the manual migration workflow, which isn't used |
| `GITHUB_APP_*`, `GITHUB_WEBHOOK_SECRET`, `CHIP_LAB_GIT_STATE_SECRET` | Supabase function secrets | **Yes** | Only when source control is switched on |

This phase adds none. Anything beginning with `NEXT_PUBLIC_` ends up in the site for everyone to read, so a secret must
never get such a name. No remote execution service is needed.

## Known limitations

* The Windows app has not been tested; [the contract](CHIP_LAB_CORE_PLATFORM.md#the-contract-for-other-clients-windows-app) says what it must keep to.
* Two people can't edit one project together. A second save is refused as a conflict, not merged.
* SystemVerilog is a subset: no concurrent assertions, covergroups, constraints, mailboxes or UVM.
* A run that never reaches the database isn't in the monitoring, because it happened only in the student's browser.
* Project history keeps 30 versions and 100 runs. A project holds 64 files and 1,000,000 bytes.
* Tested in Chromium only. Not in Safari, Firefox or on real phones.
* The deploy doesn't wait for the tests unless branch protection is switched on for `main`.

## Before calling it done

These are for a person, on semitree.in, after the release steps:

1. Sign in with Google, open an old Saved Design, compile and simulate it, sign out and in, and find the result.
2. Try the project's link from a second account. It must not open.
3. Open a website project in the Windows app, save it there, and see the change on the website; then the other way.
4. Run `select * from private.chip_lab_health(24);` and see the runs from step 1.
5. Open Chip Lab once in Safari and on a phone.
