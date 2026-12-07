# Access control test plan

## Automated, built in Phase 1

| Suite | Command | What it proves |
| --- | --- | --- |
| Policy unit tests | `npx vitest run src/lib/access` (65 tests) | Exactly two public beginner projects, other beginner projects locked; every lab in the launcher is guest-locked; trial is public; engine is admin-only; switch off leaves the site as it was; saving and dashboard stay account-only; loading is neither allowed nor denied; expired session asks again; path normalisation (`//labs//cpu//`, `/labs/trial/../cpu/`, query and hash); redirect targets cannot leave the site; **route audit** fails if any new page under `/lab` or `/labs` is open to guests without a rule |
| Database security tests | `npm run db:test` (235 checks, test file `supabase/tests/008_access_control.sql` is new) | Visitors read only the two public projects and public quizzes; learners read all projects; nobody but an admin can grant a role, change visibility, edit content, upload lab assets or manage lab access; an admin cannot remove their own role; answer keys unreadable by everyone including admins; admin-only quizzes are hidden and cannot be submitted; storage: visitors see only `lab-previews` |
| Seed freshness | `npm run db:seed -- --check` | Database public lists equal `access-config.ts` |
| Type check, lint, existing tests | `npx tsc --noEmit`, `npm run lint`, `npx vitest run` | Nothing else broke (873 tests pass) |

## Browser tests for the next phases (not built yet)

Build with `NEXT_PUBLIC_LOGIN_FIRST_ENABLED=true` and the existing mock Supabase (`scripts/e2e/mock-supabase.cjs`). Add `npm run e2e:access`.

| # | Scenario | Expected |
| --- | --- | --- |
| 1 | Guest opens each protected lab URL directly (all in the matrix, including `/lab/*` twins) | Prompt, no canvas, no lab network requests for lab chunks, no lesson JSON request |
| 2 | Guest refreshes on a protected lab | Same; no flash of the lab before the prompt |
| 3 | Guest navigates by clicking a lab card or lesson link | Locked card opens prompt; destination kept in `?next=` |
| 4 | Guest signs in with email and with the mock Google flow | Lands on the requested lab with `?step`/hash intact |
| 5 | New user must finish onboarding | After onboarding, still reaches the original destination |
| 6 | Signed-in user opens every lab | All mount (WebGL checks reuse the existing e2e helpers) |
| 7 | Session expires while a lab is open (mock returns 401, clear cookie) | Interaction stops, prompt returns, local unsaved state kept, after sign-in the same lab is restored |
| 8 | Sign out in another tab | Same as 7 |
| 9 | Guest opens `transistor-switch` and `half-adder` workspaces | Open; the other 16 prompt |
| 10 | Guest takes a sample quiz | Works, nothing saved. Non-public quiz prompts |
| 11 | Guest opens `/dashboard/*`, `/account/settings` | Prompt even with the login-first switch off |
| 12 | Student opens `/lab/engine` | Not found; admin sees it |
| 13 | Switch off build | Site identical to today (compare route list) |
| 14 | Mobile and tablet viewport on 1, 3, 4 | Prompt usable, keyboard focus trapped and returned |
| 15 | `javascript` disabled | Lab pages show the static intro and a notice, never the lab |

## Manual checks Ankur or a reviewer should run after the SQL is applied

1. Run `supabase/migrations/20261207001400_access_control.sql` in the SQL Editor, then the matching seed refresh (`supabase/seed/course_content.sql`) and `select * from public.my_access_level();` (`anon` when signed out).
2. Add yourself as admin: `insert into public.user_roles (user_id, role) values ('<your auth.users id>', 'admin');`
3. From the browser console on semitree.in while signed out: `await supabase.from('project_templates').select('id')` returns only `transistor-switch` and `half-adder`; signed in returns 18.
4. Try writing as a student: `from('user_roles').insert(...)` and `from('project_templates').update(...)` must return 0 rows or an error.

## Known untestable here

Live Supabase is unreachable from the cloud sandbox, so the hosted project can only be checked by the manual steps above. The local test uses real PostgreSQL 16 with a shim for Supabase's auth and storage schemas.
