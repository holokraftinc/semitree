# Route protection

## Audit of the existing routes (2026-12-07)

All routes are statically exported, so none can refuse a request. "Protect" below means the page shows a sign-in prompt in place of the lab, using `guardRoute()` from `src/lib/access`.

| Route group | Pages | Today | Required | Change |
| --- | --- | --- | --- | --- |
| `/labs` | 1 | Redirects to `/lab/` | Public intro | Build the real `/labs` intro (Phase 2 brief) |
| `/labs/trial` | 0 | Does not exist | Public | Build (Phase 2 brief) |
| `/labs/inside-a-chip` | 1 | Open | Protected | Guard |
| `/labs/transistor`, `/transistor-simulator`, `/logic-gates`, `/circuit-builder`, `/cpu` | 5 | Open | Protected | Guard |
| `/labs/manufacturing` + `[lesson]` (14) + `wafer`, `process`, `cross-section` | 4 patterns, 17 pages | Open | Protected | Guard |
| `/labs/packaging`, `/labs/materials` | 0 | Do not exist (packaging lab is `/lab/packaging`) | Protected when built | Rules already reserved |
| `/lab` (hub) | 1 | Open (404 if `LAB_ENABLED` off) | Public, with locks on cards | Add lock indicators |
| `/lab/chip`, `/lab/electronics/*` (6), `/lab/manufacturing/*` (4), `/lab/packaging` | 12 | Open, **old duplicates of the `/labs/*` labs** | Protected | Guard (otherwise they are a back door) |
| `/lab/engine` | 1 | Open when lab enabled | Admin only | Guard, not found for others |
| `/projects` | 1 | Open | Public | Add lock to non-public cards |
| `/projects/build/[id]` | 18 | Open | 2 public, 16 protected | Guard per project |
| `/projects/industry`, `/projects/[slug]` | | Open | Public | None |
| `/quizzes`, `/quizzes/[id]`, `/semiconductors/learn/quiz/[id]` | 1+30+… | Open, graded in the browser | Page public; start gated per quiz | Gate "start" for non-public quizzes |
| `/dashboard/*` (8 pages) | 8 | Page shows sign-in when signed out, 404 when accounts off | Protected | Move to the shared guard (keeps same look) |
| `/account/settings`, `/account/onboarding`, `/profile` | 3 | Own sign-in checks | Protected | Move to the shared guard |
| `/account/sign-in`, `sign-up`, `callback`, `forgot-password`, `reset-password` | 5 | Public | Public | None |
| `/tools/preview` | 1 | Public demo page | Admin only | Guard |
| Everything else (industry, India, companies, learn, glossary, tools, calculators, events, opportunities) | the rest | Public | Public | None |

Lab pages that embed a lab outside these routes: the lesson pages (`/learn/*`, `/semiconductors/learn/*`) and project steps link into labs through `labHref()`; they open the same protected routes, so the guard on the route covers them. `ProcessExplorer` also renders quiz questions inside the manufacturing lab (protected with the lab).

Also found: 11 further components read `LAB_ENABLED` to hide lab links. That flag is about "is the lab built", not about who may enter, and stays as it is.

## How a route is protected

1. `src/lib/access/access-config.ts` has `ROUTE_RULES`: a prefix and a `Visibility`. The longest matching prefix wins; a path with no rule is public.
2. A client component `AccessGate` (next phase) wraps the page's **client-only lab component** and calls `useViewer()` and `guardRoute(currentPath())`.
3. Result:
   - `allow`: mount the lab.
   - `wait`: session still loading. Show a plain skeleton in the Semitree style. **Do not mount the lab, do not flash a login prompt.**
   - `prompt`: show the existing sign-in dialog or a page version of it, with the destination carried as `?next=`. The lab component is never imported: it is loaded with `next/dynamic`, so its code is not even requested.
   - `not-found`: admin-only page seen by anyone else.
4. After sign-in, `/account/callback` sends the visitor to `next` (already built and validated by `safeNext`). Query and hash are kept, so `?step=4#die` survives.
5. If the session ends while the lab is open, `useViewer()` reports `sessionExpired`; the gate unmounts protected interaction, keeps unsaved local state in `localStorage` (existing pending-action mechanism), and shows the prompt again.

Page metadata for protected labs stays crawlable (title and description are the marketing text); the lab itself is `noindex` content-free until mounted.

## Navigation and cards

`linkAccess(href, viewer)` returns `open`, `locked` or `hidden`. Nav and lab cards call it: guests still see "3D Labs" and every lab, with a lock on the locked ones; clicking a locked card opens the sign-in prompt with that lab as the destination. Admin-only links are `hidden`.

## Adding a new protected route

Add one rule to `ROUTE_RULES`. The route audit test fails if a new page under `/labs` or `/lab` is open to guests without being listed as public, so a new lab cannot ship unprotected by mistake.

## Server-side limit

See "What a static site can and cannot enforce" in [ACCESS_CONTROL_POLICY](ACCESS_CONTROL_POLICY.md). Route guards are a user-experience control. The files behind them are public. Real enforcement applies to data in Supabase.
