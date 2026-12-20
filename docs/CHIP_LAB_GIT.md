# Chip Lab source control (GitHub)

Phase 4 of the Chip Lab design and verification environment (2026-12-20). A student links a Chip Lab design to a
GitHub repository, then pulls, sees changes and diffs, commits and pushes, works on branches and reads history, from
the **Source control** button in the workspace. Each run records the commit it used.

It is **off** until the steps under "Turn it on" are done (`NEXT_PUBLIC_CHIP_LAB_GIT_ENABLED`). Off, the button is
not shown and nothing else changes.

## How it works

```
browser (Chip Lab)  --Supabase session-->  chip-lab-git Edge Function  --short-lived installation token-->  GitHub
        |                                          |
        +-- reads its own link rows (RLS) ---------+-- service-role functions (migration 21) --> Postgres
```

- **A GitHub App, least privilege.** Repository permissions: *Contents: read and write* and *Metadata: read*.
  Nothing else (no issues, no workflows, no account access). Each request asks GitHub for a token limited to the one
  repository and to *read* unless the action writes (commit, create branch).
- **No token is stored, returned or logged.** The function signs a 9-minute App token with the App's private key
  (an Edge Function secret), trades it for an installation token, uses it, and drops it. The database has no column
  for a token (a test checks this). The browser test checks that none of the 60+ tokens GitHub issued ever appeared in
  a response to the browser, in the page, its storage, or the database.
- **Google sign-in is never used for GitHub.** Connecting is a separate GitHub sign-in (the App's OAuth). The
  callback trades the code for a user token, asks GitHub which installations of the App this GitHub user can access
  and which repositories in each, stores only those ids, and revokes the user token straight away.
- **Private repositories only with explicit access.** A repository is offered and can be linked only if its owner
  installed the App on it *and* this GitHub user can access it. Checked again in SQL when linking.
- **Ownership.** Every action checks the Supabase session and that the design belongs to the caller. Another student
  gets "not found" for your design and sees none of your rows (RLS).
- **Nothing from a repository runs.** Files come in as text for the editor, compiler and simulator only. Symbolic
  links, submodules, binary files, scripts (`.py`, `.sh`, Makefiles) and names that aren't plain paths are skipped
  and listed. Allowed types: `.v .sv .vh .svh .vlog .vhd .vhdl .md .txt .json .yaml .yml .csv .xdc .sdc .pcf .lpf
  .ucf .tcl .f`.
- **Never overwrite silently.**
  - Commit and push is one step, *fast-forward only*, and only if the branch is still at the commit the design last
    synced with. Otherwise nothing is written: "Pull first".
  - A pull is a three-way merge per file (base = last synced commit). Edits on different lines merge; edits to the
    same lines, or changed-vs-deleted, become conflicts. Nothing is applied until every conflict is resolved (keep
    this design's, take GitHub's, or edit the merged text; it can't be accepted while conflict markers remain).
  - A repository file the design never took (skipped) can't be overwritten by a design file of the same name.
  - Switching branch carries uncommitted changes over through the same merge.
  - Protected branches are refused with a clear message (create a branch instead).
- **Folder mapping.** Any layout: pairs like `hw/rtl/ → src/`, `hw/tb/ → tb/`, `docs/ → specs/`, or the whole
  repository. Folders may not overlap. Design files outside the mapping are never committed (and say so).
- **Little stored.** Per design: repository id and name, branch, the last synced commit and the blob ids of the files
  the design holds from it (to tell local and remote changes apart without downloading). Git history stays on GitHub.
- **Rate limits and audit.** 300 Git actions an hour per student, 60 of them writes (`chip_lab_git_rate_ok`). Every
  action is one row in `chip_lab_git_audit` (who, design, action, repository, branch, commit, result). GitHub's own
  rate limit is reported with a retry time.
- **Webhooks** (signed with the webhook secret; unsigned calls get 401): App uninstalled or suspended, a repository
  removed from it, or the user revoking the App all mark links "access withdrawn". The design's files are untouched.
- **Runs** store `git_repo`, `git_branch`, `git_commit` and `git_dirty` (the run's code differed from that commit).
  The run history shows "main @ 1a2b3c4 + uncommitted changes".

### Limits (stated, not hidden)

- GitHub only (no GitLab or Bitbucket).
- A design holds at most 64 text files and 1.5 M characters (same as before). A pull that would exceed this stops
  before changing anything and says why; map fewer folders.
- Very large repositories: when GitHub's tree listing is cut short, only mapped folders are read; mapping the whole
  of such a repository is refused with advice to map folders.
- No merging of branches, rebasing, pull requests, tags, Git LFS or submodules inside Chip Lab (use GitHub for those).
- Commits are authored as the student's GitHub account (`<id>+<login>@users.noreply.github.com`) and committed by
  the App.

## Files

| Where | What |
|---|---|
| `supabase/migrations/20261220002100_chip_lab_git.sql` | tables, RLS, service-role functions, rate limit, run columns |
| `supabase/tests/015_chip_lab_git.sql`, `supabase/verify/verify_chip_lab_git.sql` | database tests (run by `npm run db:test`) |
| `supabase/functions/chip-lab-git/index.ts` | the Edge Function (Deno wiring only) |
| `supabase/functions/_shared/git/` | handler, GitHub client, crypto (App JWT, HMAC, Git blob ids), paths and mapping; `handler.test.ts` |
| `src/features/chip-lab/git/` | browser: client, local changes and pull planning, line diff and three-way merge, `GitPanel.tsx` |
| `scripts/e2e/mock-github.cjs` | GitHub stand-in for tests (App JWT checks, scoped expiring tokens, OAuth, Git objects) |
| `scripts/e2e/chip-lab-git.e2e.cjs` | browser test, `npm run build:accounts-e2e && npm run e2e:chip-lab-git` |

## Turn it on (step by step)

You need: access to the Supabase project, a GitHub account that will own the App (yours or an organisation's), and
the Supabase CLI on your Mac (`brew install supabase/tap/supabase`, then `supabase login`). Your project reference is
the part before `.supabase.co` in the project URL; it is written `<ref>` below.

### 1. Database

In the Supabase SQL Editor, from `/chip-lab-sql-setup/` in the project files: run `0_check_what_is_installed.sql`
(every earlier line should say yes), then `7_chip_lab_git.sql`, then `8_verify_chip_lab_git.sql` (every row OK).

### 2. Create the GitHub App

GitHub → your profile picture → **Settings** → **Developer settings** → **GitHub Apps** → **New GitHub App**
(for an organisation: the organisation's Settings → Developer settings).

- **GitHub App name**: a name students will see on GitHub's consent screen.
- **Homepage URL**: `https://semitree.in`
- **Callback URL**: `https://<ref>.supabase.co/functions/v1/chip-lab-git/callback`
- Tick **Request user authorization (OAuth) during installation**.
- **Setup URL**: leave empty.
- **Webhook**: tick **Active**. **Webhook URL**: `https://<ref>.supabase.co/functions/v1/chip-lab-git/webhook`.
  **Webhook secret**: a long random string (Terminal: `openssl rand -hex 32`); keep it for step 4.
- **Permissions → Repository permissions**: **Contents: Read and write**. (Metadata: Read-only is added
  automatically.) Leave every other permission at *No access*, including all account permissions.
- **Subscribe to events**: none needed (installation events are always sent).
- **Where can this GitHub App be installed?**: **Any account** (so students can install it on their own accounts).
- **Create GitHub App**.

On the App's page:
- Note the **App ID** and the **Client ID**.
- The **slug** is the last part of the App's public URL (`https://github.com/apps/<slug>`).
- **Generate a new client secret**; copy it now (it is shown once).
- **Private keys → Generate a private key**; a `.pem` file downloads. Keep it safe; never commit it.

### 3. (Optional) Try it on your own repository first

Install the App on your account (`https://github.com/apps/<slug>` → Install → Only select repositories → pick a
throwaway repository).

### 4. Edge Function secrets

In Terminal, in the repository folder:

```sh
supabase link --project-ref <ref>
supabase secrets set \
  GITHUB_APP_ID=<App ID> \
  GITHUB_APP_SLUG=<slug> \
  GITHUB_APP_CLIENT_ID=<Client ID> \
  GITHUB_APP_CLIENT_SECRET=<client secret> \
  GITHUB_WEBHOOK_SECRET=<webhook secret from step 2> \
  CHIP_LAB_GIT_STATE_SECRET=$(openssl rand -hex 32) \
  ALLOWED_ORIGINS=https://semitree.in,https://www.semitree.in
supabase secrets set GITHUB_APP_PRIVATE_KEY="$(cat ~/Downloads/<the-file>.private-key.pem)"
```

(Or Dashboard → Edge Functions → Secrets, one by one; paste the whole `.pem` text as the value.) After that you can
delete the downloaded `.pem`; to rotate, generate a new key on GitHub, set the secret again, and delete the old key.

### 5. Deploy the function

```sh
supabase functions deploy chip-lab-git --no-verify-jwt
```

`--no-verify-jwt` is needed because GitHub's callback and webhooks carry no Supabase session; the function checks
every other request against Supabase Auth itself (`supabase/config.toml` says the same for local runs).

### 6. Switch it on in the site

In `.github/workflows/deploy.yml`, in the build step's `env`, add `NEXT_PUBLIC_CHIP_LAB_GIT_ENABLED: "true"` next to
`NEXT_PUBLIC_CHIP_LAB_ENABLED`. The next deploy shows the **Source control** button.

### 7. Check

Open a design → Source control → Connect GitHub → approve → pick the repository → Link and import. Edit a file →
Changes shows it with a diff → Commit and push → the commit appears on GitHub. Supabase → Table editor →
`chip_lab_git_audit` shows one row per action.

### If something goes wrong

- "Source control isn't set up on this site yet": a secret is missing, or `CHIP_LAB_GIT_STATE_SECRET` is shorter than
  32 characters.
- "GitHub refused the site's app credentials": the App ID or private key doesn't match.
- Sign-in comes back with "link had expired or wasn't valid": the Callback URL on GitHub doesn't match step 2, or
  `ALLOWED_ORIGINS` lacks the site's address.
- Function logs: Dashboard → Edge Functions → chip-lab-git → Logs (they never contain tokens or file contents).

## Tests

- `npm run db:test`: 015 (44 checks) and the verify script.
- `npx vitest run supabase/functions/_shared/git src/features/chip-lab/git`: 28 handler tests against the GitHub
  stand-in (connect, private and public import, unauthorized, branches, commit, push and pull, moved branch, protected
  branch, revoked and suspended installation, expired tokens, wrong App key, rate limit, large repository, webhooks)
  and 12 merge and pull-planning tests.
- `npm run build:accounts-e2e && npm run e2e:chip-lab-git`: 18 browser checks with the real handler.
