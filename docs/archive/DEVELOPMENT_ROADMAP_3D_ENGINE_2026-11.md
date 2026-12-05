# Semitree — Development Roadmap

> **Archived 2026-12-05.** This is the 3D engine build roadmap (phases 1–12, of which 1–8 shipped). The current product roadmap is [../DEVELOPMENT_ROADMAP.md](../DEVELOPMENT_ROADMAP.md).

> **Status:** Phase 0 complete (audit and architecture, 2026-11-29). **Phase 1
> complete (core 3D engine, 2026-11-29): acceptance criteria pass in a real
> browser (19/19 checks, `npm run e2e:lab`).** **Phase 2 complete (chip depth
> explorer, 2026-11-29): acceptance criteria pass in a real browser (19/19
> checks, `npm run e2e:chip`).** If a later phase prompt from Ankur sets a
> different order or scope, the prompt wins and this file is updated.
>
> Design references: [MASTER_ARCHITECTURE.md](../MASTER_ARCHITECTURE.md) ·
> [3D_ENGINE_ARCHITECTURE.md](../3D_ENGINE_ARCHITECTURE.md) ·
> [SEMICONDUCTOR_MODEL_SPECIFICATION.md](../SEMICONDUCTOR_MODEL_SPECIFICATION.md) ·
> [DATABASE_ARCHITECTURE.md](../DATABASE_ARCHITECTURE.md) ·
> [USER_EXPERIENCE.md](../USER_EXPERIENCE.md)

## Rules for every phase

1. Inspect the current implementation first; reuse working components.
2. Implement the phase's features as real working functionality, not mockups.
3. `npm run typecheck`, `npm run lint`, `npm test`, `npm run build` pass, plus
   Playwright lab tests once they exist.
4. Test the actual functionality in a browser (desktop and a phone profile).
5. Fix errors before declaring the phase complete.
6. Update the docs.
7. Report completed features and **known limitations**.
8. Never silently remove working functionality: switch off or comment out
   instead. New areas ship behind `NEXT_PUBLIC_LAB_ENABLED` /
   `NEXT_PUBLIC_ACCOUNTS_ENABLED` (default off) until launch.
9. The engine (`src/three`) never imports auth or Supabase (lint rule from Phase 1).
10. Don't start the next phase until the current one meets its acceptance
    criteria and Ankur approves.
11. Each phase lands as a PR. Merging to `main` deploys semitree.in, but the
    flags keep new areas hidden until launch.

## Phase overview

| Phase | Deliverable | Systems | Depends on |
|---|---|---|---|
| 0 | Audit + architecture docs | all | — |
| 1 | **3D engine foundation** and `/lab` shell | 1, 2 | 0 |
| 2 | Model library core + **Chip Explorer levels 1–3** | 3, 4, 8 | 1 |
| 3 | **Chip Explorer levels 4–6**, layer separation, cross-section, first guided tour | 3, 4, 8 | 2 |
| 4 | **Transistor Laboratory** | 3, 5 | 2 |
| 5 | **Supabase backend + authentication** (Google, email/password) + onboarding/profile | 9, 11 | 0 (can run alongside 2–4) |
| 6 | **Workspace I:** saved explorations (labs + 2D tools), progress sync, lab milestones, bookmarks | 10, 11 | 1, 5 |
| 7 | **Workspace II:** notes + dashboard | 10 | 6 |
| 8 | **Manufacturing Laboratory** | 3, 6 | 2 |
| 9 | **Logic gate & processor Laboratory** | 3, 7 | 4 |
| 10 | **Sharing system:** visibility, share links, social previews, thumbnails, forking | 12 | 6 |
| 11 | Guided learning library + lesson embeds | 2, 8 | 3, 4 |
| 12 | Hardening, privacy, performance, launch (flags on) | all | all |

```mermaid
flowchart LR
  P0[0 Audit] --> P1[1 Engine]
  P1 --> P2[2 Chip L1-3]
  P2 --> P3[3 Chip L4-6]
  P2 --> P4[4 Transistor]
  P2 --> P8[8 Fab lab]
  P4 --> P9[9 Logic lab]
  P0 --> P5[5 Supabase + auth]
  P1 --> P6[6 Workspace I]
  P5 --> P6
  P6 --> P7[7 Notes + dashboard]
  P6 --> P10[10 Sharing]
  P3 --> P11[11 Tours + embeds]
  P4 --> P11
  P7 --> P12[12 Launch]
  P9 --> P12
  P10 --> P12
  P11 --> P12
  P8 --> P12
```

---

## Phase 1 — 3D engine foundation ✅

> **As built:** the engine lives in `src/three` (core, controls, systems,
> materials, effects, models, state, utils), with a sandbox at `/lab/engine`
> behind `NEXT_PUBLIC_LAB_ENABLED`. Two models: a procedural flip-chip BGA
> package and a FinFET loaded from a generated GLB. `motion` and Playwright
> as a dependency were not needed: the browser test uses the pre-installed
> Playwright. See the "As implemented" section of
> [3D_ENGINE_ARCHITECTURE.md](../3D_ENGINE_ARCHITECTURE.md).


**Build**
- Add `three`, `@react-three/fiber` v9, `@react-three/drei` v10, `zustand` v5,
  `motion` (pinned versions); add Playwright as a dev dependency.
- `NEXT_PUBLIC_LAB_ENABLED` in `src/lib/features.ts` (+ tests, nav filtering).
- `src/three`: `LabCanvas` (demand frameloop, adaptive DPR,
  `PerformanceMonitor`), `CameraRig`, picking/selection, explode/isolate
  primitives, `Annotation`, `ScaleBar`, `FidelityBadge`, theme tokens from CSS
  variables, WebGL check + 2D fallback, `createLabStore`, serialise/hydrate/
  migrate, `ports.ts`, lab registry, public `index.ts`.
- `/lab/` hub page and `components/lab-ui` shell (toolbar, outline, info panel,
  bottom sheets on mobile).
- One proof model end to end: the real parametric package builder from the
  model spec (Chip Explorer level 1), not placeholder geometry.
- ESLint boundary rule; Vitest isolation test; first Playwright smoke test.

**Acceptance**
- Flag off: no visible change to the site and no three.js in non-lab bundles.
- Flag on: `/lab/` loads; package model rotates, zooms, explodes, parts are
  selectable and show info; state round-trips through `?s=`.
- Works with no ports, no network, no auth (isolation test).
- No-WebGL fallback renders. Budgets: lab chunk ≤ ~350 KB gzip; 60 fps desktop,
  ≥ 30 fps on a throttled mobile profile.

## Phase 2 — Model library core + Chip Explorer levels 1–3

> **Done, with a wider scope (2026-11-29).** Ankur's Phase 2 brief asked for
> the whole six-level chip depth explorer, so it covered this phase, Phase 3
> and the planar / FinFET / GAA models of Phase 4. Shipped at `/lab/chip/`
> (behind `NEXT_PUBLIC_LAB_ENABLED`): processor package, thermal stack and
> package interconnects (levels 1–3), die wiring stack (4), three transistor
> architectures (5), nanoscale channel with gate on/off (6); zoom transitions
> between models, breadcrumbs, scale bar, beginner/engineering text for
> every part, the six-step guided tour, and guest Save/Share. Still open from
> Phases 3–4: lesson/tool links from parts, a lattice level, pause/resume of
> the tour, and the transistor laboratory's voltage controls and I–V readouts.

**Build** — `src/three/models` core (units, fidelity, sources, materials, part
registry); package, die/floorplan and functional-block builders; Chip Explorer
lab definition with level navigation ("go deeper" from a selected part);
hotspot content and lesson/tool links for levels 1–3.

**Acceptance** — each level meets the model-spec review checklist; links
resolve (tests); level transitions are smooth and reduced-motion safe; mobile
gestures work.

## Phase 3 — Chip Explorer levels 4–6, layer separation, first tour

> **Phase 3 as briefed (2026-11-30): electronics laboratory, done.** Ankur's
> Phase 3 brief replaced this plan with five labs at `/lab/electronics/`
> (behind `NEXT_PUBLIC_LAB_ENABLED`): a transistor explorer (planar, FinFET,
> GAA nanowire, nanosheet with cutaway, X-ray, explode and part inspection);
> a switching simulator (gate, drain and source voltages, live channel,
> carriers, fields and an educational I–V chart); a logic gate builder (seven
> gates, truth tables, CMOS transistor views with signal paths); a circuit
> builder (switches, gates, lamps, presets including adders, a mux and an SR
> latch); and a CPU architecture explorer (3D four-core block diagram with a
> stepped instruction cycle). This also covers most of Phase 4 and the
> gate-level part of Phase 9. Still open: temperature and Vth controls, the
> CMOS inverter switching experiment, links to the 2D MOSFET explorers,
> lesson links, and the lattice level and tour pause/resume from below.

**Build** — gate layout + interconnect stack, transistor (FinFET default) and
lattice levels; isolate, cross-section and explode across levels; the
"Inside a chip" guided tour (data-driven tour runner).

**Acceptance** — all six levels navigable on desktop and phone; scale bar and
fidelity correct on every level; tour completes and can be paused/resumed;
model-spec checklist signed off.

## Phase 4 — Transistor Laboratory

> **Phase 4 as briefed (2026-11-30): manufacturing laboratory, done.** Ankur's
> Phase 4 brief replaced this plan (the transistor models already shipped in
> Phase 3) with three labs at `/lab/manufacturing/` (behind
> `NEXT_PUBLIC_LAB_ENABLED`): a wafer explorer (150, 200 and 300 mm; dies,
> scribe lines, partial dies, edge, edge exclusion, notch or flat, thickness
> and surface layers; die size, scribe, edge exclusion and thickness
> exaggeration; nominal and drawn dimensions side by side); a process
> explorer (ten stages, 40 steps, each with a 3D model, an animation,
> instructions, beginner and engineering text, parameters, before and after,
> back and next, and the stage knowledge with a note on how real flows
> differ); and a cross-section lab with material toggles. Still open from the
> original Phase 4 plan: temperature and Vth controls and the CMOS inverter
> experiment (see Phase 3).

**Build** — planar / FinFET / GAA models; V<sub>GS</sub>/V<sub>DS</sub>/V<sub>th</sub>/
temperature controls; channel and carrier visualisation driven by existing
`src/lib/calculations/semi` functions; live readouts and mini I–V; CMOS
inverter switching experiment; links both ways with the 2D MOSFET explorers.

**Acceptance** — readouts match the 2D explorers for the same inputs (shared
tests); limitations text shown; experiments emit `onProgress` events.

## Phase 5 — Supabase backend + authentication

> **Phase 5 as briefed (2026-11-30): learning content platform, done on a
> branch.** Ankur's Phase 5 brief replaced this plan with a learning platform:
> ten categories (A–J) of paths, modules, lessons, lab activities and quizzes;
> three explanation levels; lessons that open the labs at a model, part, level,
> step or preset; a quiz engine with five question kinds that saves results
> only for signed-in users (anonymous until accounts exist); a searchable
> glossary; and content in JSON under `src/content/learn/`. See
> [LEARNING_PLATFORM.md](../LEARNING_PLATFORM.md). Supabase and accounts below
> move to the next phase; the quiz save hook (`LearningRecorderProvider`) is
> ready for them.

**Ankur (dashboards, ~30 min):** confirm the Supabase project (region Mumbai),
Auth URL configuration, Google OAuth client and provider, GitHub Actions
variables `NEXT_PUBLIC_SUPABASE_URL` / `NEXT_PUBLIC_SUPABASE_ANON_KEY`
(steps in DATABASE_ARCHITECTURE §11).

**Build**
- Add `@supabase/supabase-js` to `package.json` (the Mac's copy is untracked).
- `NEXT_PUBLIC_ACCOUNTS_ENABLED`; `src/lib/supabase` (lazy, PKCE, null when
  off); `src/lib/auth` (safe `next`, session probe); `AuthProvider`,
  `AuthGuard`, `AccountMenu`, `SignInPrompt`.
- Pages: `/login/`, `/signup/`, `/auth/callback/`, `/auth/confirm/`,
  `/auth/reset/`, `/onboarding/`, `/account/` (`noindex`, out of sitemap and
  search).
- `supabase/` CLI config, migration `0001_profiles.sql`, email templates,
  pgTAP RLS tests; `deploy.yml` env.

**Acceptance** — with the flag off, no Supabase JS in any bundle; with it on,
Google and email sign-up/in/out/reset work and create a profile; onboarding
shows once and can be skipped; RLS tests pass; anonymous visitors unaffected.

> **Phase 6 as briefed (2026-11-30): Supabase database and backend, done on a
> branch.** Eight tables (profiles, saved_explorations, exploration_notes,
> bookmarks, learning_progress, exploration_shares, learning_activity,
> user_preferences) as SQL migrations, RLS on every table, public access only
> through safe functions, three storage buckets with policies, generated types,
> a browser client, 69 automated security checks and a manual migration
> workflow. Not yet applied to a hosted project. See [SUPABASE.md](../SUPABASE.md).

> **Phase 7 as briefed (2026-11-30): sign-in and onboarding, done on a branch.**
>
> - Supabase Auth runs in the browser: the site stays static, with PKCE and cookie sessions.
> - Sign-in by Google, or by email and password with verification, password reset and sign-out.
> - Protected actions open a sign-in dialog and finish after sign-in. They are saving explorations, notes, bookmarks, quiz results and progress sync.
> - Five-step onboarding, a dashboard, settings with an avatar, privacy controls and account deletion, and public profiles.
> - Guests keep everything else. Switched by `NEXT_PUBLIC_ACCOUNTS_ENABLED`.
>
> See [ACCOUNTS.md](../ACCOUNTS.md).

> **Phase 8 as briefed (2026-11-30): personal chip library and notes, done on a branch.**
>
> - Save the full explorer view with a picture to a library at `/dashboard/library/` (search, filters, sort, rename, duplicate, delete, share).
> - Restore checks the view against today's models, migrates it where a model changed, and says what differs.
> - Private Markdown notes on a chip, a part or a lesson, in the 3D explorer and at `/dashboard/notes/`.
> - Autosave with retry, offline drafts and revision checks, so an older write never overwrites a newer one.
>
> See [LIBRARY.md](../LIBRARY.md).

## Phase 6 — Workspace I: explorations, progress, milestones, bookmarks

**Build** — migrations `0002`/`0003`; `UserDataStore` (Local/Remote);
`src/lab-host` implementing ports; Save / open / rename / delete explorations
for labs and the 10 2D explorers (codecs + `initialState`/`onStateChange`
props, defaults unchanged); progress sync for existing lessons; lab milestones;
bookmarks; one-time local → account merge; pending-action resume after sign-in.

**Acceptance** — save → reload → identical scene/tool state; signed-out save
resumes after sign-in; merge is idempotent; private rows unreadable by others.

## Phase 7 — Workspace II: notes + dashboard

**Build** — migration `0004_notes.sql`; note side panel in labs, lessons, tools
and explorations; dashboard and sub-pages per USER_EXPERIENCE §8.

**Acceptance** — notes CRUD with autosave and limits; dashboard ≤ 4 queries and
< 1 s on a warm session; empty states guide to content.

## Phase 8 — Manufacturing Laboratory

**Build** — layer-stack wafer model and process operations (model spec §7);
simplified CMOS flow mapped to the existing 14-step manufacturing journey;
links to equipment, materials and process pages; parameters from existing
calculation functions.

**Acceptance** — the flow runs forward/backward step by step; cross-section is
consistent with each operation (unit tests); "schematic process flow" fidelity
shown.

## Phase 9 — Logic gate & processor Laboratory

**Build** — event-driven boolean simulator (pure TS); inverter, NAND/NOR,
gates, adders, 4-bit adder, simple datapath; link from the transistor
inverter experiment.

**Acceptance** — truth-table tests for every circuit; ripple propagation
visible; limitations ("logical, unit delays") shown.

## Phase 10 — Sharing system

**Decide first:** share-preview endpoint (MASTER_ARCHITECTURE §6 option B) and
DNS for `semitree.in/s/*`.

**Build** — `share_exploration`, `fork_exploration`, `get_shared_exploration`
RPCs; Storage bucket + policies; thumbnail capture; share dialog with social
targets and Web Share API; read-only shared view; *Save a copy*; revoke;
optional public gallery.

**Acceptance** — unlisted links work signed out; social debuggers (LinkedIn,
X, Facebook) show title and thumbnail; private items and thumbnails are never
readable (tests); revoking works.

## Phase 11 — Guided learning library + lesson embeds

**Build** — more tours (transistor basics, how a chip is made, from gate to
adder); embed mode in `SemiLessonView` for lessons with a matching scene
(lazy on scroll); tour progress in milestones.

**Acceptance** — tours validated by content tests; embeds don't regress lesson
page performance (Lighthouse check).

## Phase 12 — Hardening and launch

- Custom SMTP, Auth rate limits, optional CAPTCHA, per-user row caps.
- Privacy page and consent copy; `export-data` and `delete-account` Edge
  Functions (DPDP Act).
- Accessibility audit (WCAG 2.2 AA), performance pass on real phones.
- Annotate stale `netlify.toml` / Vercel docs; update README and package.json
  description.
- Turn `NEXT_PUBLIC_LAB_ENABLED` and `NEXT_PUBLIC_ACCOUNTS_ENABLED` on in
  `deploy.yml`.

## Decisions needed before Phase 1

1. ~~Is the 3D explorer existing or new?~~ **New; it is the foundation** (2026-11-29).
2. **Phase order:** engine and labs first, accounts in Phase 5 (recommended).
   Auth can also run alongside Phases 2–4.
3. **Hosting:** stay on GitHub Pages (recommended), with a free share-preview
   endpoint later.
4. **Supabase project:** confirm the one in `.env.local`, region and plan.
5. **Auth email sender:** free-tier SMTP provider and from-address.
6. **Content reviewer** for model accuracy sign-off (model spec §10).
