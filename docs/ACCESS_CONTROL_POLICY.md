# Access control policy

Status: Phase 1 (2026-12-07). The module and the database rules are built and tested. Pages are **not yet wired** to them, and `NEXT_PUBLIC_LOGIN_FIRST_ENABLED` is off, so the live site behaves exactly as before. Pages are wired in the next phase.

Related: [USER_ACCESS_MATRIX](USER_ACCESS_MATRIX.md), [ROUTE_PROTECTION](ROUTE_PROTECTION.md), [ACCESS_CONTROL_TEST_PLAN](ACCESS_CONTROL_TEST_PLAN.md), [SUPABASE](SUPABASE.md).

## The model

Two vocabularies, kept apart on purpose.

| Who the viewer is (`AccessLevel`) | Who a resource is for (`Visibility`) |
| --- | --- |
| `PUBLIC` (a guest) | `PUBLIC` |
| `AUTHENTICATED` (signed in) | `AUTHENTICATED_ONLY` |
| `ADMIN` | `ADMIN_ONLY` |

A resource is allowed when the viewer's level reaches its visibility: guests reach `PUBLIC`; signed-in users reach `PUBLIC` and `AUTHENTICATED_ONLY`; admins reach everything. In the database the visibility values are `public`, `authenticated_only`, `admin_only` (enum `resource_visibility`).

## Where the rules live

One module, `src/lib/access/`:

| File | Purpose |
| --- | --- |
| `access-types.ts` | `AccessLevel`, `Visibility`, `Viewer`, `AccessDecision`, `PolicyContext` |
| `access-config.ts` | **The only place rules are written**: the two public projects, public quizzes, lab visibility, route table, the `LOGIN_FIRST_ENABLED` switch |
| `access-policy.ts` | Pure functions: `canAccessLab`, `canAccessProject`, `canAccessQuiz`, `canAccessRoute`, `canSaveExploration`, `canSaveProject`, `canSaveNotes`, `canBookmark`, `canTrackProgress`, `canAccessDashboard`, `canManage`, `canManageContent` |
| `access-guard.ts` | Turns a decision into page behaviour (`guardRoute`: allow, wait, prompt, not-found), nav state (`linkAccess`: open, locked, hidden), sign-in links that keep the destination (`loginPromptFor`), `assertAllowed` |
| `useViewer.ts` | Client hook: auth session plus the database's answer to "am I an admin?", and detection of a session that ended |
| `access.test.ts` | 65 tests, including an audit that every page under `/lab` and `/labs` is covered |

Navigation, page guards and the seed script all read this module. The database repeats the same rules in `supabase/migrations/20261207001400_access_control.sql`; `scripts/db/gen-seed.mts` copies the public project and quiz lists from `access-config.ts` into the database, so they cannot drift.

## The rules

**Category A, public:** home, industry, Explore India, companies, careers, learning-path and course descriptions, lessons' introductions, the 3D Labs introduction (`/labs`), the public trial (`/labs/trial`, built in the next phase), the two public projects, the public sample quizzes.

**Category B, registered (free account):** every full 3D lab, every project except the two public ones, the project workspace, full quizzes, saving explorations/projects/notes, bookmarks, learning progress, the dashboard.

**Category C, admin:** manage learning content, publish projects, configure public projects, manage quizzes, configure public 3D previews, manage lab access, manage users and roles.

### The two public beginner projects

Chosen from the existing project list, which has six beginner projects (five in the library plus the short guided look `take-a-chip-apart`):

1. **Switch a transistor on and off** (`transistor-switch`, 15 min). The shortest one, and the first idea a learner needs.
2. **Build a half adder** (`half-adder`, 20 min). The first "build something" project, and it leads into the logic labs.

The other four beginner projects (`full-adder`, `logic-gate`, `simple-counter`, `take-a-chip-apart`) need an account. Change the choice in `PUBLIC_PROJECT_IDS`; a test keeps it at exactly two existing beginner projects. Note both projects open lab views inside their steps, so those steps go to the lab's *trial-sized* version or show the sign-in prompt (a decision for the wiring phase, see the report).

### Public sample quizzes

`fundamentals-sample` and `transistors-sample` are open. The other 28 quizzes show title and summary and ask for sign-in to start. Change in `PUBLIC_QUIZ_IDS`.

## Roles

- Roles live in `public.user_roles`. There is no client path to grant the first role. **The first admin is added by hand in the Supabase SQL Editor:**
  `insert into public.user_roles (user_id, role) values ('<auth user id>', 'admin');`
- Admins can grant and revoke roles through RLS, cannot revoke their own, and cannot read quiz answer keys from the browser (those change through the seed or the service role).
- `public.is_admin()` and `public.my_access_level()` answer "who am I" from the verified token. The browser only uses the answer to show or hide admin tools.

## The switch

`NEXT_PUBLIC_LOGIN_FIRST_ENABLED=true` at build time turns enforcement on. Off (default): everything that was open stays open, so nothing changes until Ankur decides. Always enforced regardless of the switch: the dashboard, account pages, saving, and admin-only resources. If accounts are off (`ACCOUNTS_ENABLED` false), nothing is locked because nobody could sign in.

Database visibility is **not** behind the switch: once migration 14 is applied, anonymous reads of non-public projects and quizzes are refused in the database. The current site reads projects and quizzes from bundled JSON, not from the database, so applying the migration changes nothing visible yet.

## What a static site can and cannot enforce

Semitree is a static export on GitHub Pages. There is **no server code** that runs per request. This decides what "server-side" can mean.

| Protected thing | Where it can be enforced | Strength |
| --- | --- | --- |
| Student records: explorations, notes, bookmarks, progress, saved projects, attempts, profile | Supabase RLS | **Real.** A forged request is refused by the database. Tested (`supabase/tests`). |
| Quiz grading and answer keys | Supabase (`submit_quiz_attempt`, keys have no client grant) | **Real**, for the database copy. The quizzes in the browser still carry their answers (see below). |
| Roles, visibility overrides, admin writes | Supabase RLS | **Real.** |
| Lab assets stored in Supabase Storage (`lab-assets` bucket, private) | Storage policy: signed-in read only | **Real**, once assets are moved there. |
| A lab *page*, its JavaScript, lesson text and project JSON shipped with the site | Nothing | **Not enforceable.** Every file in `out/` is a public download on GitHub Pages. A login prompt hides the page; it does not hide the files. Anyone can open the JS bundle or fetch `/_next/static/...` directly. |
| `public/three/models/finfet-v1.glb` | Nothing | Public file. |

So with the current hosting, "Anonymous users must never enter the full laboratory experience" holds for **normal use** (the page shows a prompt and the lab never mounts), but a determined person can read the lab code and the bundled lesson/project/quiz data. Solving that is a hosting or content-delivery change, not a coding one.

### Options (needs Ankur's decision before the lab gate phase)

1. **Keep GitHub Pages; client gate plus RLS (recommended for now).** Honest UI-level protection, real protection for student data. Document that lab code and bundled content are public. Cheapest, no new infrastructure, matches the 2026-11-30 decision to stay on static hosting.
2. **Move protected content behind Supabase.** Lesson bodies, project steps and quiz questions are fetched after login from tables that are already RLS-protected (migration 14 prepares this; the seed already loads them). The lab *engine code* stays public, but the *content* is private. Needs front-end work to read from the database instead of bundled JSON, and offline/SSG pages lose that content in the HTML (SEO loss for those pages unless they stay public intros).
3. **Move heavy models to the private `lab-assets` bucket.** Binary models fetched with the user's session, so they are not anonymously downloadable. Applies when real `.glb` assets are added; today's models are generated in code, so there is little to protect.
4. **Change hosting** to something with edge or server code (for example Cloudflare Pages with Functions, Netlify, or Vercel) so a request is checked before the HTML or JS is sent. Strongest, but a migration, and it ends the "no server" decision.

Recommendation: 1 now, plan 2 for lesson and project *content* and 3 for models, and revisit 4 only if paid content or real secrecy becomes a goal. The code, quiz answers and lesson text on a learning site are not secrets worth a server; student data is, and that is protected.

## Known gaps found while building this

- **Quiz answers in the browser.** `QuizPlayer` and `QuizRunner` grade locally from bundled JSON that includes answers. The server-side grader exists (`submit_quiz_attempt`) but the front end does not call it yet. A guest can read answers in the bundle. Fix: call the RPC for graded attempts (option 2 above).
- **Pending actions in `localStorage`** are same-origin only and expire in 30 minutes; fine for "continue where I left off", not a security boundary.
- `/lab/engine` and `/tools/preview` are public developer pages; the route table marks them admin-only.
