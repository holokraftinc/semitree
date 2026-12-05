# Semitree Development Roadmap (product phases)

> **Phase 0 complete, 2026-12-05: audit and architecture, pending Ankur's
> approval.** Phases below are numbered **R1–R7** so they don't clash with the
> earlier build phases 1–8 (3D engine → library and notes), which are all
> merged and live. That earlier roadmap is kept unchanged in
> [archive/DEVELOPMENT_ROADMAP_3D_ENGINE_2026-11.md](./archive/DEVELOPMENT_ROADMAP_3D_ENGINE_2026-11.md).
>
> Read with: [EXISTING_WEBSITE_AUDIT.md](./EXISTING_WEBSITE_AUDIT.md) ·
> [DESIGN_SYSTEM.md](./DESIGN_SYSTEM.md) ·
> [PRODUCT_ARCHITECTURE.md](./PRODUCT_ARCHITECTURE.md) ·
> [USER_JOURNEY.md](./USER_JOURNEY.md) ·
> [3D_LAB_ARCHITECTURE.md](./3D_LAB_ARCHITECTURE.md)

## Progress

- **R1 lab theme bridge: built 2026-12-05** (approved by Ankur). Lab UI on design
  tokens, engine `theme` prop (`src/three/theme.ts`, host hook
  `src/components/lab/useLabTheme.ts`), second wordmark switched off, lab hubs
  as Card grids, new `/lab/packaging`, ESLint rule against raw colours in lab
  UI. All lab e2e suites pass unchanged.
- **Phase 1 website revamp (Ankur's brief, 2026-12-05): built.** It covers R2's
  navigation and the homepage part of R7: nav Home, Learn, 3D Labs, Projects,
  Quizzes, Explore India, Industry, Opportunities + sign in (`src/lib/data/ia.ts`,
  previous sections kept as `LEGACY_IA_SECTIONS`); new homepage
  (`src/app/page.tsx`, previous sections kept in `src/components/home`);
  hands-on projects on `/projects` (`src/lib/projects/build-projects.ts`, research
  trackers kept below); careers at `/opportunities/careers`
  (`src/lib/careers/roles.ts`). No feature flag was added for the nav: the
  previous IA is kept in code and a revert is one commit.
- **Phase 2 3D lab engine (Ankur's brief, 2026-12-05): built.** Gaps filled in the
  existing engine: per-layer explosion, cross-section slab mode, exploration
  format v2 (lesson step, explosion config), versioned model registry, loaders
  with Draco/Meshopt/KTX2, component lesson references and the tabbed info panel
  with beginner and engineering modes. Details in 3D_ENGINE_ARCHITECTURE.md.
- **Phase 3 Inside a Chip lab (Ankur's brief, 2026-12-05): built.** `/labs/inside-a-chip/`
  on the existing chip explorer: ten-step guided tour with 3D hints, six-tab info
  panel with sourced India connections, completion event ready for Supabase.
  `/lab/chip/` kept as an alias.
- **Phase 4 transistor and digital electronics labs (Ankur's brief, 2026-12-05): built.**
  The five labs already existed under `/lab/electronics/`; Phase 4 gives them the
  brief's routes (`/labs/transistor`, `/labs/transistor-simulator`,
  `/labs/logic-gates`, `/labs/circuit-builder`, `/labs/cpu`, old routes kept with a
  canonical link) and adds what was missing: a Lesson / Examples / Specs panel in
  every lab (`src/components/lab/electronics/LabCompanion.tsx`, content in
  `src/lib/labs/electronicsGuide.ts`), a whole-circuit connection check
  (`validateCircuit`), LED outputs, and a "How it connects" view in the CPU lab that
  lights the links each instruction-cycle step uses. Verify with
  `npm run e2e:electronics` (40 checks).
- **Phase 5 semiconductor manufacturing lab (Ankur's brief, 2026-12-05): built.**
  `/labs/manufacturing/` hub with fourteen lessons (`/labs/manufacturing/<lesson>/`,
  defined in `src/lib/labs/fabModules.ts`) that each open the existing 3D process
  flow restricted to their own steps, with purpose, beginner and engineering
  summaries, materials, equipment, a "how real flows differ" note and a
  three-question knowledge check. Results go through the site's learning recorder
  (Supabase for signed-in users) and are also kept in the browser with a
  `semitree:quiz-attempt` event (`src/lib/labs/quizRecords.ts`). The
  photolithography lesson adds an inspection panel (wafer, resist, mask, exposure,
  developed pattern). Wafer explorer, full journey and cross-section moved to
  `/labs/manufacturing/{wafer,process,cross-section}/`; old `/lab/manufacturing/*`
  routes kept with canonical links. Verify with `npm run e2e:manufacturing` (37 checks).
- **Phase 6 learning management system at `/learn` (Ankur's brief, 2026-12-05): built.**
  `/learn` is now the hub (featured paths, paths by level, eleven categories,
  glossary, quizzes, labs, microfluidics kept). Categories follow the brief's A to I
  (India added as I; chip architecture and AI chips are J and K). Three 10-step
  paths (beginner, VLSI, manufacturing); every path has a level. Six new VLSI
  lessons (digital electronics to Verilog) and five India lessons with
  government and company sources only; lessons gain a practical example and gate
  and code blocks; ten glossary terms with related labs. Lab links use the new
  `/labs/` routes, including `fab` for the manufacturing lessons. Verify with
  `npx vitest run src/lib/learn` and `npm run e2e:learn` (97 checks). See
  `docs/LEARNING_PLATFORM.md`.

## Rules for every phase

1. Inspect first; reuse existing components (see the audit §4). No rebuilds.
2. **Preserve the visual identity**: tokens, typography, wordmark, nav,
   buttons, cards, spacing from DESIGN_SYSTEM.md. No new theme, font or brand colour.
3. Never silently remove a feature: switch off with a flag or comment out, and say so.
4. New areas ship behind a build-time flag (default off) until approved.
5. `npm run typecheck`, `npm run lint`, `npm test`, `npm run build` pass, plus
   the relevant `npm run e2e:*` browser checks, desktop and phone, light and dark.
6. Update docs and report completed work and known limitations.
7. Work on a branch; `main` deploys to semitree.in, so a merge needs Ankur's OK.
8. Don't start the next phase until the current one meets its acceptance criteria and is approved.

## Phase overview

| Phase | Name | Size | Depends on | Flag |
|---|---|---|---|---|
| **R0** | Audit and product architecture (this) | Docs | | |
| **R1** | Lab theme bridge: lab onto the site design system | M | R0 | none (visual fix) |
| **R2** | Navigation, IA and discoverability | M | R1 | `NEXT_PUBLIC_NEW_NAV_ENABLED` |
| **R3** | Unified lab workspace + packaging explorer | L | R1 | (lab flag exists) |
| **R4** | Learn: courses, paths, assessments, dashboard | M | R2, R3 | none (additive) |
| **R5** | Build: guided projects and My projects | L | R3, R4 | `NEXT_PUBLIC_PROJECTS_ENABLED` |
| **R6** | Discover India: fabs, ATMP/OSAT, careers, lab ↔ industry links | M | R2 | `NEXT_PUBLIC_CAREERS_ENABLED` |
| **R7** | Homepage, polish and launch | M | R2–R6 | flags switched on |

R2 and R6 touch different files from R3–R5, so R6 can run in parallel with
R3–R5 if wanted.

---

## R1. Lab theme bridge

**Goal:** the 3D lab looks like semitree.in in light and dark mode.

Reuse: `ui/Card`, `ui/Button`, `ui/Badge`, `ui/Tabs`, tokens in `globals.css`.

Work:
- Add `--lab-canvas`, `--lab-grid` tokens (light + dark).
- `EngineViewport` optional `theme` prop (background, grid, lighting preset,
  accent); light-backdrop lighting preset in `LightingManager`. Default keeps
  today's look so nothing else changes.
- Re-skin `lab/engine/ui.tsx` (LabButton, Panel, Slider, Segmented, Toggle),
  `chip/ExplorerChrome`, `Inspector`, `GuidePanel`, `ExplorerPanels`,
  electronics and manufacturing panels: raw `slate-*`/`teal-*`/hex → tokens.
- Remove the chip explorer's second wordmark (switch off, keep code commented).
- `/lab`, `/lab/electronics`, `/lab/manufacturing` hubs → `Card` grids.
- Lint rule banning raw palette classes in `src/components/lab`.

Acceptance:
- 0 raw palette classes and 0 hex colours in `src/components/lab` and
  `src/app/lab` (except the material palette module).
- Screenshots of every lab in light and dark at desktop and phone sizes,
  compared side by side with a normal site page.
- All existing lab e2e suites pass unchanged (`e2e:lab`, `e2e:chip`,
  `e2e:electronics`, `e2e:manufacturing`, `e2e:learn`, `e2e:library`).

## R2. Navigation, IA and discoverability

**Goal:** the nine-item navigation from PRODUCT_ARCHITECTURE.md §3, with
every current destination still reachable.

Reuse: `ia.ts` → `nav-items.ts` → `MainNav`/`MegaMenu`/`MobileNav`/footer,
`SectionHub`, `UserMenu`.

Work:
- New `ALL_IA_SECTIONS` behind `NEXT_PUBLIC_NEW_NAV_ENABLED`; old IA kept.
- `UserMenu`: "My Dashboard" button when signed in.
- `/projects` landing: Build section (placeholder list of simulators that
  exist today, guided projects later) + "Semitree research" trackers section.
  Tracker URLs unchanged.
- `/explore` becomes the four-pillar overview.
- Labs: indexable hubs, sitemap, search index, text summaries.
- Stale copy: footer tagline, `package.json` description,
  `lib/domains/registry.ts` status, `docs/DEPLOYMENT.md` host. Switch off
  `/tools/preview`.

Acceptance:
- A link checker over the built site finds every URL linked from the old nav
  still reachable from the new nav or footer.
- Header fits at 1024 px with no wrap; mobile drawer lists all nine items.
- Flag off reproduces today's nav exactly.

## R3. Unified lab workspace + packaging explorer

**Goal:** every lab uses the workspace in 3D_LAB_ARCHITECTURE.md §3.

Reuse: `ThreeLab`, `ChipExplorer` features (guide, save, share, notes),
engine `projectComponent`, `focusComponent`, `materialInfo`, `labLaunch.ts`.

Work:
- `LabWorkspace` (title row, parts panel, scene, tabbed info panel, guide strip, phone bottom sheet).
- `PartCallout` (name, one line, Focus, Learn more).
- Info tabs: Overview, Structure, Try it, Specs (with fidelity note + sources).
- `LabStep` + `StepCheck` evaluation in the host; chip tour migrated to it.
- `/lab/packaging` from `processorPackage` + `flipChipBga`.
- Migrate labs one at a time (chip, transistors, wafer, process, cross-section, simulators).

Acceptance:
- All labs share one layout; deep links from all lessons still resolve
  (`learn.test.ts`), saved explorations still restore.
- Guide steps with checks complete only when the condition is met.
- New `npm run e2e:packaging`; existing e2e suites pass.

## R4. Learn: courses, paths, assessments

Reuse: lesson JSON + `semi:` refs, `QuizPlayer`, `LearningRecorderProvider`,
`learning_progress` (`module_id = course:<id>`), dashboard pages.

Work: `courses/*.json` (start with 5 courses from existing lessons and labs),
`paths.json` (3 paths), `lab-task` question type, course and path pages
under `/semiconductors/learn/`, dashboard "active path / next step".

Acceptance: validation tests for every course/path reference; a signed-in
user's course progress survives reload and sign-out/sign-in; anonymous
progress is merged on sign-in; `e2e:learn` extended.

## R5. Build: guided projects and My projects

Reuse: `lib/lab/logic.ts`, `circuit.ts`, `switching.ts`, `cpu.ts`, fab flow,
`LabStep`, library page, RLS patterns from migrations 4–5.

Work: `GuidedProject` JSON + validator; `/projects/build/<slug>` runner;
3 starter projects (CMOS inverter, gates from NAND, 4-bit adder); migration
10 `project_progress` + SQL security tests; "My projects" in the dashboard.

Acceptance: each project completes end to end in a browser by doing the
steps; progress saved locally and to Supabase (RLS tests: own rows only);
`npm run db:test` passes; new `e2e:projects`.

## R6. Discover India

Reuse: `companies.ts`, `INDIA_PROJECTS`, `IndiaMap`, `DirectoryExplorer`,
`RelatedEntities`, `lib/graph`.

Work: `/industry/fabs` and `/industry/osat-atmp` from existing data; map
filters by facility kind; `lib/careers/roles.ts` (sourced roles, linked
courses, linked companies) and `/opportunities/careers`; "In India" links
from labs and lessons; fill `hiringUrl` only with official career pages.

Acceptance: every fact has a source and date; no invented job listings;
`industry.test.ts` extended for new views; nav "coming soon" items for Fabs
and OSAT/ATMP become live links.

## R7. Homepage, polish and launch

Work: homepage from USER_JOURNEY.md §4 (adapted `EcosystemHero`, pillar
cards, `ContinueLearning`, `WhereToStart`, featured labs, existing India
sections); accessibility pass (keyboard map in labs, screen-reader
summaries); performance budget check on lab routes; switch flags on in
`deploy.yml` after approval; update README and docs.

Acceptance: Lighthouse accessibility ≥ 95 on home, a lesson, a lab hub;
no layout shift from the 3D preview; all suites green; Ankur signs off.

---

## Decisions needed from Ankur before R1

1. Approve the four-pillar architecture and nine-item navigation (PRODUCT_ARCHITECTURE.md §3).
2. "Projects" naming: `/projects` hosts guided projects first and keeps the research trackers in a second section (recommended), or rename the trackers to "Research".
3. Lab look: light lab canvas in light mode, dark in dark mode (recommended), or keep a dark canvas always but with card-coloured panels.
4. Phase order: R1 → R2 → R3 → R4 → R5, with R6 in parallel (recommended).
5. Careers: OK to publish roles with links to official company career pages only.
- **Phase 7 project library and quiz engine (Ankur's brief, 2026-12-05): built.**
  14 data-driven projects (`src/content/projects`) with a workspace at `/projects/build/<id>/`
  (steps, notes, thumbnail, assessment, submit, duplicate, share), progress saved in the browser
  and to the new `project_progress` table (migration 10, RLS-tested). Quiz engine at `/quizzes`
  with match, logic and calculation questions, difficulty, topic and module-end quizzes, timed
  or untimed play and attempt history. See `docs/PROJECTS_AND_QUIZZES.md`.
