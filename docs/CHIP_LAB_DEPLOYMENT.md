# Chip Lab setup and production deployment

Everything needed to run the Chip Lab on semitree.in: database migrations, Supabase settings, the GitHub
integration, the execution side, and how a release goes out. Written for Phase 6 (2026-12-20). Phase 6 itself adds
**no database migration and no new secret**.

The release steps for migrations 23 and 24, and how to undo them, are in [CHIP_LAB_RELEASE.md](CHIP_LAB_RELEASE.md).

## 1. Database migration scripts

All Chip Lab structures are plain SQL migrations in `supabase/migrations/`, applied in file-name order. Each later one
checks that the one before it is installed and stops with a clear message if not.

| # | File | Adds | SQL Editor copy |
|---|---|---|---|
| 14 | `20261213001400_chip_lab.sql` | `chip_lab_designs`, `chip_lab_jobs` (unused queue), RLS | (Phase 1 setup, done) |
| 15 | `20261213001500_chip_lab_projects.sql` | versions, share links, save/restore functions | `/chip-lab-phase-7/sql/24` |
| 16 | `20261214001600_security_hardening.sql` | rate limits, row caps, private impl functions | (security setup, done) |
| 18 | `20261220001800_chip_lab_workspace.sql` | multi-file projects (64 files, 1 MiB), `chip_lab_runs`, `chip-lab-logs` bucket | `chip-lab-sql-setup/1_` |
| 19 | `20261220001900_chip_lab_verification.sql` | testbench on runs, `chip_lab_run_assertions` | `2_` |
| 20 | `20261220002000_chip_lab_waveforms_coverage.sql` | stored waveforms (`chip-lab-waves`), `chip_lab_run_coverage` | `5_` |
| 21 | `20261220002100_chip_lab_git.sql` | GitHub installations, repo links, audit, service-role functions | `7_` |
| 22 | `20261220002200_chip_lab_project_workspace.sql` | specifications, documents (`chip-lab-documents`), reports, kept runs, trash | `9_` |
| 23 | `20261222002300_chip_lab_simulation_studio.sql` | run details, stored inputs (`chip-lab-sim-inputs`) | `11_` |
| 24 | `20261223002400_chip_lab_release_hardening.sql` | job log and monitoring functions, storage limit, copies of directly replaced projects | `13_` |

Each has a verify script in `supabase/verify/` (SQL Editor copies `3_`, `4_`, `6_`, `8_`, `10_`, `12_`, `14_`): every row must say
OK. `chip-lab-sql-setup/0_check_what_is_installed.sql` lists what the hosted database already has. As of
2026-12-20, Ankur confirmed files 1–10 are run on the live database.

Tests: `npm run db:test` applies every migration to a throwaway PostgreSQL with a Supabase stand-in and runs
`supabase/tests/*.sql` (RLS, ownership, refusals, limits) and every verify script.

**Applying future migrations.** The repository's "Apply database migrations" workflow uses `supabase db push`, which
reads Supabase's migration history. The Chip Lab files were run by hand in the SQL Editor, so that history doesn't
list them; running the workflow as it is would try to apply them again. Either keep using the SQL Editor copies, or
first mark the hand-run files as applied (`supabase migration repair --status applied <version>` for each) and then
use the workflow.

## 2. Supabase configuration requirements

The existing Supabase project is reused (`docs/SUPABASE.md`, "Setting up the hosted project", has the full first-time
steps). For the Chip Lab specifically:

| Setting | Value |
|---|---|
| Authentication → URL configuration | Site URL `https://semitree.in`; redirect URLs `https://semitree.in/**` (and `https://www.semitree.in/**` if www is served) |
| Authentication → Providers | Google enabled (client id/secret from Google Cloud, redirect `https://<ref>.supabase.co/auth/v1/callback`); email code sign-in optional |
| Storage | Nothing to click: migrations create the private buckets `chip-lab-logs`, `chip-lab-waves` (8 MB), `chip-lab-documents` (10 MB) and their owner-only policies. Do **not** make any of them public. |
| API | Only the public URL and anon key go into the site build (GitHub secrets `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`). The service-role key is never put in the site. |
| Edge Functions | `chip-lab-git` only, and only when source control is switched on (section 3) |
| Plan limits to watch | Database size (each project ≤ 1 MiB of files, 30 versions, 100 runs), Storage (waveforms ≤ 8 MB × 20 per project, documents ≤ 200 MB per project), Auth emails (use SMTP for email sign-in at scale) |

## 3. GitHub integration setup

Merged but **switched off** on the live site (`NEXT_PUBLIC_CHIP_LAB_GIT_ENABLED` is not set in `deploy.yml`). To switch
it on, follow `docs/CHIP_LAB_GIT.md` → "Turn it on (step by step)":

1. Database: SQL files 7 and 8 (done).
2. Create the GitHub App (Contents: read and write; Metadata: read; OAuth during installation; webhook on).
3. Optionally try it on a throwaway repository.
4. Set the Edge Function secrets: `GITHUB_APP_ID`, `GITHUB_APP_SLUG`, `GITHUB_APP_CLIENT_ID`,
   `GITHUB_APP_CLIENT_SECRET`, `GITHUB_WEBHOOK_SECRET`, `CHIP_LAB_GIT_STATE_SECRET`, `ALLOWED_ORIGINS`,
   `GITHUB_APP_PRIVATE_KEY`.
5. `supabase functions deploy chip-lab-git --no-verify-jwt` (deploy again after this PR: Phase 6 lowered its import
   size limit to 1,000,000 bytes to match the database).
6. Add `NEXT_PUBLIC_CHIP_LAB_GIT_ENABLED: "true"` to the build step in `.github/workflows/deploy.yml`.
7. Check with a real repository (this has **not** been done yet: every Git test so far ran against a GitHub stand-in).

## 4. Execution infrastructure setup

None for the current engine: compiling, simulating, synthesis and coverage run in the student's browser from static
WebAssembly files served with the site (`docs/CHIP_LAB_ARCHITECTURE.md`, "Execution containment"). The host must
serve `.wasm` as `application/wasm` and `.mjs` as JavaScript (GitHub Pages does). There is no server worker to deploy,
scale or patch. A server engine for the features listed as "Server engine" in the feature matrix would be new
infrastructure and is not part of this release.

## 5. Production deployment

The site is a static export on **GitHub Pages**; this phase does not change the hosting.

1. Work lands on `main` through a pull request. CI on every push runs the secret/dependency checks and the database
   security tests (`.github/workflows/`).
2. A push to `main` runs **Deploy to GitHub Pages** (`deploy.yml`): `npm ci`, `next build` with the public
   environment values, then `postbuild` adds the Content-Security-Policy to every page and scans `out/` for secrets,
   source maps and local paths; the policy is checked once more; `out/` is published.
3. Database changes (if any) go **before** the merge: run the new SQL Editor copy and its verify script, then merge.
   A page that needs a column that isn't there yet would fail (example: the saved-designs list needs migration 22's
   `deleted_at`).
4. After the deploy: open `/chip-lab/` signed in, open a design, run a testbench, open its project page.

Build switches (in `deploy.yml`'s build `env`):

| Switch | Live value | Effect |
|---|---|---|
| `NEXT_PUBLIC_ACCOUNTS_ENABLED` | `"true"` | sign-in on the site |
| `NEXT_PUBLIC_CHIP_LAB_ENABLED` | `"true"` | the Chip Lab section (404 when off) |
| `NEXT_PUBLIC_CHIP_LAB_GIT_ENABLED` | not set (off) | the Source control button |

**Rolling back:** revert the merge commit on `main` (a new deploy goes out). Migrations are additive; a rollback of the
site doesn't need a database rollback. Switching `NEXT_PUBLIC_CHIP_LAB_ENABLED` to `"false"` hides the whole Chip Lab
without touching data.

## 6. Checks before a release

```sh
npm run lint && npx tsc --noEmit && npx vitest run      # unit tests (real engine included)
npm run db:test                                          # migrations, RLS, functions, limits
npm run build:accounts-e2e                               # site build against the local stand-ins
npm run e2e:chip-lab-acceptance                          # the 14-step workflow, two students, a11y, phone layout
npm run e2e:chip-lab-workspace && npm run e2e:chip-lab-verification && npm run e2e:chip-lab-waveforms \
  && npm run e2e:chip-lab-git && npm run e2e:chip-lab-project-workspace && npm run e2e:chip-lab-projects \
  && npm run e2e:chip-lab && npm run e2e:chip-lab-templates && npm run e2e:chip-lab-editor \
  && npm run e2e:chip-lab-branding && npm run e2e:security
npm run perf:chip-lab                                    # measurements (docs/CHIP_LAB_ACCEPTANCE.md)
```
