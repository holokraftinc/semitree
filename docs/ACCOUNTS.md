# Accounts, sign-in and onboarding (Phase 7)

Supabase Auth on the static site: Google and email sign-in, onboarding, a
dashboard and account settings. The database and its rules are described in
[SUPABASE.md](SUPABASE.md).

## How sessions work on a static site

semitree.in is a static export on GitHub Pages, so there is no server to hold
a session. Decision of 2026-11-30: keep the static site and run sign-in in the
browser.

- `@supabase/ssr`'s `createBrowserClient` (`src/lib/supabase/client.ts`) keeps the session in cookies on semitree.in. It refreshes the access token in the background, so a session lasts until the user signs out.
- Google sign-in and every email link use **PKCE**:
  - the browser that starts the flow keeps a one-time verifier;
  - the link comes back to `/account/callback/` with a `?code=`;
  - the browser client swaps the code for a session.
  - A link opened in another browser can't be used, and the page says so.
- Security does not depend on the browser.
  - Every table has Row Level Security.
  - `user_id` defaults to `auth.uid()` and is checked on every write.
  - Other users' data is reachable only through the security-definer functions.
- Only the public URL and the anon (publishable) key are in the site. The service-role or secret key is never used.

If the site later moves to a host with a server, the same pages can switch to
`createServerClient` and middleware without changing the database.

## Switch

| Variable | Effect |
|---|---|
| `NEXT_PUBLIC_ACCOUNTS_ENABLED=true` | Turns accounts on. They are on only if `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY` are also set. |
| off (default) | There is no Sign in, `/account/*` and `/profile/` are 404, and everything works as a guest. The chip explorer saves in the browser as before. No page loads any Supabase code: `AuthProvider` imports `AccountsProvider` lazily, only when the switch is on. |

The live build reads the two Supabase values from the repository secrets with
those names. They are set in `.github/workflows/deploy.yml`.

## Pages

| Path | What |
|---|---|
| `/account/sign-in/` | Google, or email and password. Has a "Forgot your password?" link, and resends the confirmation for unconfirmed emails. |
| `/account/sign-up/` | Google, or email and password (at least 8 characters, with letters and numbers). Then shows "Check your email". |
| `/account/callback/` | Where Google, confirmation and reset links land. Handles errors such as a cancelled sign-in, an expired link or a different browser. |
| `/account/forgot-password/`, `/account/reset-password/` | Password recovery by email link |
| `/account/onboarding/` | Five steps, described under Onboarding. |
| `/dashboard/` | Dashboard (moved here in Phase 9; `/account/` forwards to it): saved explorations (open, share, stop sharing), learning progress, bookmarks, notes and quiz results |
| `/account/settings/` | Profile, picture, privacy, password (or set one for Google accounts), sign out on this device or everywhere, and delete the account |
| `/profile/?u=<username>` | Public profile. It shows only what the owner made public. |
| `/dashboard/library/`, `/dashboard/notes/` | The chip library and all notes (Phase 8, see [LIBRARY.md](LIBRARY.md)).  |

Account pages are client pages.

- `RequireAccount` sends a visitor to sign in and then back.
- It sends a signed-in user with an unfinished profile to onboarding first.

`next` values are always passed through `safeNext()`: only a path on this
site, never another origin.

## Guests and protected actions

Without signing in, these all work:

- the home page;
- the 3D labs, including the chip explorer and the transistor simulations;
- lessons, quizzes and the glossary;
- shared explorations (`/lab/chip/?share=<slug>`).

| Action | Where | Gate |
|---|---|---|
| Save an exploration | chip explorer, Save | `chip:save` |
| Notes on a chip or a part | chip explorer, Notes | `chip:notes` |
| Bookmark a lesson | lesson header | `lesson:bookmark:<ref>` |
| Personal notes | "My notes" at the end of each lesson | `lesson:note:<ref>` |
| Save a quiz result | quiz result, "Sign in to save this result" | `quiz:save` |
| Progress sync | automatic once signed in | none |
| Profile settings | `/account/settings/` | `RequireAccount` |

`requireAuth(action, { payload, reason })` from `useAuth()` works like this:

1. If the user is signed in, it returns true and the action goes ahead.
2. Otherwise it stores the action in `localStorage` for 30 minutes, opens the sign-in dialog, and returns false.
3. After signing in, the user comes back to the same page. A new user goes through onboarding first.
4. `usePendingAction(action, run)` then runs the action once.

Examples: the bookmark is made, the note is saved, or the chip view is reopened
and saved.

## Onboarding

Creating the profile row is not the form's job: the database trigger creates it
at sign-up, filling the name and picture from Google when available.
Onboarding then asks for:

1. **About you:** picture, first name, last name and username. The username is the only required field, and its availability is checked live through `username_available()`.
2. **Category:** student, working professional, entrepreneur, researcher, semiconductor enthusiast or other. Each category has its own optional questions:

   | Category | Questions |
   |---|---|
   | Student | institution, course, field of study, graduation year |
   | Working professional | company, job title, industry, years of experience |
   | Entrepreneur | startup or company name, business interest |
   | Researcher | institution, research field |

3. **Interests and learning goals:** choose any.
4. **Experience level:** beginner, intermediate, advanced or expert.
5. **Privacy:** public or private. A public profile can also show the company, institution and job title, each ticked separately.

Answers that belong to a category other than the chosen one are not saved. The
email, course, graduation year, goals and settings are never shown publicly
(see `get_public_profile`).

## Phase 9 changes (December 2026)

- **Dashboard address:** `/dashboard/` is the dashboard, and onboarding ends there. `/account/` forwards to it, so old links still work. The dashboard starts with **Recommended for you** (`src/lib/auth/recommend.ts`): it continues a lesson the learner started, then offers the next unfinished lesson in each category they chose as an interest or goal, plus pages that match a goal (projects, quizzes, careers). It runs in the browser from data already loaded; nothing extra is sent anywhere.
- **Student status:** onboarding offers College student, Diploma student, School student, Working professional, Researcher, Semiconductor enthusiast and Other. The three student kinds are the `student` category plus `profiles.education_stage`. Students also give institution, degree (course), branch, current year and graduation year, all optional. An earlier "entrepreneur" profile keeps its category. These fields are private (migration 12).
- **Interests and goals:** the lists in the brief. Choices saved under the older lists stay valid and are shown, but are no longer offered.
- **Already in place and unchanged:** Google and email sign-in, confirmation emails, password reset, sign-out, cookie sessions, the login prompt that returns a guest to the action, avatar upload, privacy settings (private by default; the email is never public).

## Account management

| Task | How |
|---|---|
| Profile and privacy | One form, the same fields as onboarding |
| Picture | Cropped to a 256 px WebP in the browser and uploaded to `avatars/<user id>/<random>.webp`. The old file is removed after the new one is saved. |
| Password | Change it, or set one for a Google account |
| Sign out | On this device, or everywhere (`scope: "global"`) |
| Delete the account | 1. The user types their username.<br>2. The site removes their files from every bucket.<br>3. `delete_my_account()` deletes the auth user, and every row goes with it (on delete cascade). |

## Identity consistency

- Supabase links a Google sign-in to an existing email account with the same verified address, so one person keeps one account and one profile. The browser test checks that signing in with Google twice keeps a single account.
- A Google user can also set a password and then sign in with email.

## Database (migration 8)

`supabase/migrations/20261130000800_onboarding.sql`:

- new user categories (`working_professional`, `entrepreneur`, `enthusiast`) and the `expert` level. The old values stay valid.
- new profile columns: `field_of_study`, `startup_name`, `business_interest`, `research_field`, plus `show_company`, `show_institution` and `show_job_title`.
- `get_public_profile()` now returns the company, institution and job title only when the matching box is ticked.
- `username_available()` and `delete_my_account()`, for signed-in users only.
- the public `avatars` bucket (1 MB, WebP, PNG or JPEG), with owner-only write policies.

The tests are in `supabase/tests/002_onboarding.sql` (16 checks), run by `npm run db:test`.

For the hosted project, run `09_onboarding.sql` and then `10_verify_phase7.sql`
in the SQL Editor. Both are in the project files, under `phase-7/sql/`.

## Supabase settings for the live site

These are set in the dashboards, and no secret goes in the repository.

- **Authentication → URL Configuration**
  - Site URL: `https://semitree.in`.
  - Redirect URLs: `https://semitree.in/**` and `http://localhost:3000/**`.
- **Google provider:** enabled with the client ID and secret from Google Cloud. The authorised redirect URI is `https://<ref>.supabase.co/auth/v1/callback`.
- **Email:** "Confirm email" on, which is the default. Use your own SMTP sender before launch, because the built-in one sends only a few emails an hour.

## Tests

| Command | What it checks |
|---|---|
| `npx vitest run src/lib/auth` | Redirect safety, pending actions, the profile form rules, messages, progress mapping, avatar paths, and the chip explorer save format |
| `npm run db:test` | 102 database checks, including the 16 for Phase 7 |
| `npm run build:accounts-e2e && npm run e2e:accounts` | The browser test, described below |

The browser test runs the site against `scripts/e2e/mock-supabase.cjs`, a
stand-in for Supabase:

- the real migrations on a throwaway PostgreSQL;
- every request run as `anon` or `authenticated`, so RLS is the real thing;
- a small Auth API with fake email and a fake Google consent screen.

It covers:

- guest mode;
- a protected action leading to the dialog, email sign-up, confirmation and onboarding, then back to the action;
- notes, progress, quizzes, saving and sharing, and the dashboard;
- the public profile and settings;
- the password: changing it, recovering it, and an unsafe `next`;
- Google sign-in with onboarding, then the save finishes;
- RLS from the browser;
- account deletion;
- phone widths.

The real Google and email delivery can only be tried on the live project.
