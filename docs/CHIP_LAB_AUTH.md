# Chip Lab: sign-in and access control (Phase 1)

Chip Lab's workspace needs an account. The rest of Semitree stays public. Visitors who open `/chip-lab/` see a
public overview with sign-in buttons (sign-in, then back to `/chip-lab/`); every other Chip Lab page
sends them to sign-in and back to the page they asked for. Which page is which: `src/lib/chip-lab/routes.ts`
(`CHIP_LAB_ROUTES`), checked by `src/lib/chip-lab/routes.test.ts`.

| Route | Access |
|---|---|
| `/chip-lab/` | Visitors: the public overview (`ChipLabIntro.tsx`), also what search engines index. Signed in: the workspace (designs, templates, tools). |
| `/chip-lab/design/?id=…` | Signed in only (redirect to sign-in with `next`). |
| `/chip-lab/shared/#t=…` | Anyone with a working share link, read-only (noindex, no referrer). |
| `/chip-lab/sign-in/`, `/chip-lab/licences/` | Public. |

The introduction and the sign-in page also carry a short notice that Windows and macOS applications are coming soon
(`src/components/chip-lab/DesktopAppsNotice.tsx`). It is plain text with nothing to click, and is never shown in the
workspace.

Only `/chip-lab/` is in the sitemap and open to search engines; every other Chip Lab page is noindex. Branding and licences:
[CHIP_LAB_BRANDING.md](CHIP_LAB_BRANDING.md). There is one account
system: the Supabase Auth set up in Phase 7 (see [ACCOUNTS.md](ACCOUNTS.md)). Chip Lab adds sign-in methods,
a guard, a profile row, saved designs and an import prompt. It does not add a second user system.

One address serves both, so every Chip Lab link on the site (header, footer, homepage, lessons) is right for visitors and
for signed-in users. The overview is in the page's HTML; `public/security/chip-lab-member.js` keeps it hidden from a
browser that holds a session until the workspace is ready. Pictures on it are real:
`scripts/chip-lab/overview-screenshots.cjs` takes them again. Test: `npm run e2e:chip-lab-discovery`.
Lessons that link to it are listed in `src/components/chip-lab/ChipLabCta.tsx`.

## What is protected, and where

The site is a static export on GitHub Pages, so there is no server. The browser guard only decides what to show.
**The database is the security boundary** (`supabase/migrations/20261213001400_chip_lab.sql`, tests in
`supabase/tests/008_chip_lab.sql`):

| Rule | How |
|---|---|
| A visitor gets nothing | No `anon` privilege on any Chip Lab table or function. |
| One user can't reach another's data | Row Level Security on every table, `user_id = auth.uid()`; `user_id` defaults from the session and is never taken from the browser. |
| Tool jobs (compile, simulate, synthesize) | Created only by `chip_lab_request_job()`, which checks the design is the caller's. Users can read and cancel their own queued jobs, never mark one finished: that is for a trusted worker with the service role (never in the browser). |
| Older writes can't replace newer ones | Designs carry `client_updated_at`; an older update is ignored (same trigger idea as `project_progress`). |
| Limits | 200 designs per user, 5 waiting jobs, size caps on files and results. |

Because the site is static, the Chip Lab JavaScript files are still public downloads, like any site's JavaScript.
They contain no user data. Future Chip Lab tools that must be private (a compiler or simulator service) need a
server with `chip_lab_jobs` as the queue; those do not exist yet.

## Sign-in methods (`src/lib/auth/provider.ts`)

- **Google:** the existing PKCE redirect.
- **Email one-time code:** `signInWithOtp` sends a code (and a link); the user types the code on `/chip-lab/sign-in/`. New addresses get an account. The email template must show `{{ .Token }}` (see setup).
- **Phone code:** built but **off**. It appears only when `NEXT_PUBLIC_PHONE_OTP_ENABLED=true` is set at build time, and works only once an SMS provider is set up in Supabase.
- Email and password still work at `/account/sign-in/`, and the sign-in page links to it.

## Return to the intended page

A signed-out visit to `/chip-lab/...` goes to `/chip-lab/sign-in/?next=<that page>`. After sign-in (Google, code or
password), a new user does onboarding first and then lands on `next`. `next` is always passed through `safeNext()`:
a path on this site only.

## Session expiry, refresh, logout

The session is the site's Supabase session: cookies, PKCE, background token refresh. While Chip Lab is open
(`useChipLabSession`, rules in `src/lib/chip-lab/session.ts`):

- the access token is refreshed when under 5 minutes remain, or right away if it ran out (a sleeping laptop);
- when the tab regains focus, the auth server is asked whether the session is still valid, at most every 5 minutes;
- if the session was ended (sign out everywhere, a revoked token, a deleted account), Chip Lab signs out locally and sends the user to sign in, with a message, returning to the same page. A network error is not treated as expiry.
- "Sign out" in the Chip Lab bar ends the session on this device and goes to the home page.

How long a session lives overall is a Supabase setting (see Setup).

## Account profile

`ensure_chip_lab_profile()` creates one `chip_lab_profiles` row per user on the first visit. It is keyed to the same
`auth.users` id as `public.profiles`; name, picture and privacy stay in `profiles`. Settings live here (preferred
language, editor settings).

## Anonymous work and the import prompt (`src/lib/auth/import-anonymous-work.ts`)

Decision of 2026-12-13: **nothing made before sign-in is uploaded without the user confirming.** This also changed
two Phase 7 behaviours that used to upload silently at sign-in (reading progress in `ProgressSync`, project copies
in `useProjects`); the old code is commented out, not deleted. Changes made while signed in still save as before.

After sign-in a prompt lists what this browser holds (all `localStorage`; no Semitree feature uses IndexedDB):

| Source | Key | Goes to |
|---|---|---|
| Chip explorer saves | `semitree.chip-explorer.saves` | `saved_explorations` (new library entries) |
| Circuit builder | `semitree.circuit-builder.v1` (an untouched preset is not offered) | `chip_lab_designs` (logic circuit) |
| Project copies | `semitree.projects` | `project_progress` |
| Reading progress | `semitree:learning-progress:v1` | `learning_progress` |

Not imported: browser quiz scores (the database grades quizzes itself), lab completions, search history.

The user sees each item, unticks what they don't want, and presses **Import selected**. Merge rules: the database
ignores an older project or design write and progress only goes up, so account data that is newer is kept and the
result says so. Each imported item is logged in `anonymous_imports`, so it isn't offered twice. **Keep in this
browser only** records that choice in this browser. The same list is at `/account/import/` and linked from Settings.

## Privacy controls (`src/lib/privacy/`)

- `data-export.ts`: **Download my data** in Settings. `export_my_data()` returns every table the user owns (security invoker, so RLS still applies) plus a list of their files in every bucket, as one JSON file.
- `account-deletion.ts`: deletes the user's files in all five buckets (the old list missed two), then `delete_my_account()`, which cascades to every row including Chip Lab data.

## Setup (manual)

1. **Database:** run `/mnt/project-files/chip-lab-phase-1/sql/22_chip_lab.sql` (same as migration 14), then `23_verify_chip_lab.sql` (expect all OK).
2. **Build flag:** add `NEXT_PUBLIC_CHIP_LAB_ENABLED: "true"` to the build step in `.github/workflows/deploy.yml` when ready to go live. Off by default: `/chip-lab/` is a 404.
3. **Google:** already configured for the site. Redirect URLs `https://semitree.in/**` cover `/chip-lab/`.
4. **Email codes:** in Supabase, Authentication → Email Templates, make the *Magic Link* template show the code, e.g. `Your code: {{ .Token }}` and keep `{{ .ConfirmationURL }}` as a fallback link. Use your own SMTP sender (the built-in one sends only a few emails an hour). Email OTP length and expiry are under Authentication → Providers → Email.
5. **Sessions:** Authentication → Sessions: set JWT expiry (3600 s is the default), and on paid plans a time-box and inactivity timeout if wanted.
6. **Phone (optional):** configure an SMS provider under Authentication → Providers → Phone, test it, then set `NEXT_PUBLIC_PHONE_OTP_ENABLED=true`. Not before.
7. **Secrets:** nothing new in the browser. The service-role key must never be added to the site; it is only for a future server-side worker.

## Tests

| Command | What it checks |
|---|---|
| `npm run db:test` | 240 database checks, 55 of them for Chip Lab (visitors refused, cross-user isolation, jobs, stale writes, export, deletion) |
| `npx vitest run` | Provider helpers, session rules, designs, import planning and merging |
| `npm run build:accounts-e2e && npm run e2e:chip-lab` | 24 browser checks: public pages open, `/chip-lab` and its APIs refuse visitors, Google and email code on laptop and phone, return-to, import with confirmation, cross-user, expiry, export, sign out |

The browser test uses `scripts/e2e/mock-supabase.cjs` (real migrations and RLS; fake email and Google). Real Google
and real email delivery can only be tried on the live project.
