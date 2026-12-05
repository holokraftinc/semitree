# Semitree Product Architecture

> **Phase 0, 2026-12-05. Proposal, pending Ankur's approval.** Organises
> Semitree into four pillars (Learn, Explore, Build, Discover India) on top of
> what already exists. Nothing is rebuilt; existing URLs keep working.
> Audit: [EXISTING_WEBSITE_AUDIT.md](./EXISTING_WEBSITE_AUDIT.md). Visual rules:
> [DESIGN_SYSTEM.md](./DESIGN_SYSTEM.md).

## 1. Positioning

**India's interactive semiconductor learning, 3D laboratory and
project-building platform.**

The current homepage promise ("Understand the technology. Discover the
companies. Follow the industry. Find the opportunities.") stays true; we add
*learn by doing* in front of it. The loop every pillar feeds:

```
Learn a concept → See it in a 3D lab → Do something with it (build / simulate)
→ Check understanding (quiz) → See where it happens in India (companies, fabs, jobs)
```

## 2. The four pillars

### 2.1 LEARN — courses, lessons, paths, quizzes, assessments

| Feature | Status | Built on |
|---|---|---|
| Lessons | **Exists**: ~60 semiconductor lessons (`lib/knowledge/semi-lessons.ts`) + 12 structured JSON lessons (`content/learn/lessons`) with beginner / intermediate / advanced levels | `SemiLessonView`, `StructuredLessonView`, `LevelScope` |
| Categories | **Exists**: 10 (fundamentals, materials, chip architecture, transistors, manufacturing, VLSI design, packaging, testing, supply chain, AI chips) | `content/learn/categories.json`, `/semiconductors/learn/category/[id]` |
| Learning journey | **Exists** | `/semiconductors/learn/journey` |
| Quizzes | **Exists**: 10 quizzes incl. "identify the part in the 3D model" questions | `QuizPlayer`, `/semiconductors/learn/quiz` |
| Glossary | **Exists** | `/semiconductors/glossary`, `/concepts` |
| Progress | **Exists**: local + Supabase `learning_progress` / `learning_activity` | `lib/learning-progress.ts`, `LearningRecorderProvider` |
| **Courses** | New: an ordered set of lessons + labs + one quiz, with an outcome statement and estimated time. A JSON file referencing existing lesson refs (`semi:<slug>`, `learn:<slug>`), lab deep links and quiz ids. No new lesson content needed to launch | `content/learn/courses/*.json` |
| **Learning paths** | New: ordered courses for a goal ("Student: chip basics", "Fab technician track", "VLSI design starter") | `content/learn/paths.json` |
| **Assessments** | New: a course-end check that mixes quiz questions and lab tasks ("set gate voltage so the FinFET turns on"), scored and saved for signed-in users | Extends `QuizPlayer` question types; lab task checks reuse lesson `task` deep links |

### 2.2 EXPLORE — interactive 3D laboratories ("3D Labs" in nav)

| Lab | Status | Route |
|---|---|---|
| Chip explorer (package → die → interconnect → transistor → channel, 6 levels, guided tour) | **Exists** | `/lab/chip` |
| Transistor explorer (planar, FinFET, GAA nanowire, nanosheet; gate control compared) | **Exists** | `/lab/electronics/transistors` |
| Wafer explorer (150/200/300 mm, notch, edge, layers, die map) | **Exists** | `/lab/manufacturing/wafer` |
| Process explorer (10 stages, 40 steps, crystal growth → wafer test) | **Exists** | `/lab/manufacturing/process` |
| Cross-section view | **Exists** | `/lab/manufacturing/cross-section` |
| **Packaging explorer** | New route; the flip-chip BGA model and processor package model exist (`src/three/models/packaging`, `chip`) | `/lab/packaging` |
| Engine sandbox | Exists, keep as an advanced/dev tool, not in nav | `/lab/engine` |

All labs share one workspace layout ([3D_LAB_ARCHITECTURE.md](./3D_LAB_ARCHITECTURE.md)).

### 2.3 BUILD — experiments, simulations, guided projects, project library ("Projects" in nav)

| Feature | Status | Built on |
|---|---|---|
| Switching simulator | **Exists** | `/lab/electronics/switching`, `lib/lab/switching.ts` |
| Logic gate builder | **Exists** | `/lab/electronics/logic`, `lib/lab/logic.ts` |
| Circuit builder | **Exists** | `/lab/electronics/circuits`, `lib/lab/circuit.ts` |
| CPU explorer | **Exists** | `/lab/electronics/cpu`, `lib/lab/cpu.ts` |
| Calculators (55+) and SVG explorers (10) | **Exists** | `/semiconductors/tools` |
| Personal library (saved 3D views, notes, shares) | **Exists** | `/dashboard/library`, `/dashboard/notes`, Supabase |
| **Guided projects** | New: a project = goal, parts list, ordered steps, each step opens a lab or simulator in a known state and completes on a checkable condition; ends with a result card | `content/projects/*.json` + a `ProjectRunner` around existing labs |
| **Experiments** | New framing of existing presets: short "predict → run → observe" cards inside a lab (e.g. "What happens to drain current if gate length halves?") | Lab presets + engine `setModelParams` |
| **My projects** | New: project progress + saved results in the library | One new Supabase table `project_progress` (RLS like `learning_progress`) |

Starter project list (all on existing simulators, no new physics):
1. Build a CMOS inverter and read its transfer curve.
2. Make NAND, then build every other gate from NAND.
3. A 1-bit full adder, then a 4-bit ripple-carry adder.
4. Trace one instruction through the CPU explorer.
5. Take a wafer from bare silicon to first metal (process explorer).
6. Estimate dies per wafer and yield for a chip you size yourself (calculators).
7. Choose a package for a phone SoC vs. a power device (packaging explorer + comparison tool).

### 2.4 DISCOVER INDIA — ecosystem, companies, fabs, ATMP/OSAT, suppliers, value chain, careers ("Explore India", "Industry", "Opportunities" in nav)

| Feature | Status | Built on |
|---|---|---|
| India overview, states, India map, investments, talent | **Exists** | `/india`, `/india/states/[slug]`, `/industry/map/india` |
| Company directory and profiles | **Exists** (27) | `/industry/companies` |
| Suppliers | **Exists** | `/suppliers` |
| Value chain | **Exists** | `/supply-chain`, `/ecosystem` |
| Global map | **Exists** | `/industry/map` |
| Opportunities (problems, supplier gaps, signals, emerging tech, submit) | **Exists** | `/opportunities`, `/submit` |
| Research trackers | **Exists** (7) | `/projects/[slug]` |
| **Fabs** | New page, data exists: companies with type `foundry`/`idm` + `INDIA_PROJECTS` kind `fab` | `/industry/fabs` |
| **ATMP / OSAT** | New page, data exists: types `osat`/`atmp` + project kinds `atmp`/`osat` | `/industry/osat-atmp` |
| **Careers** | New: roles across the value chain (what the job is, what to learn on Semitree for it, which Indian companies and institutes are linked). Links only to verified company career pages; no scraped or invented job listings | `/opportunities/careers`, `lib/careers/roles.ts`, fills `hiringUrl` |
| Lab ↔ industry links | New: every lab part and lesson links "Who does this in India" (e.g. ATMP step → Indian ATMP projects) | `graph/RelatedEntities` + `lib/graph` |

## 3. Navigation

### 3.1 Proposed primary navigation

| # | Label | Href | Type | Contains |
|---|---|---|---|---|
| 1 | Home | `/` | Wordmark on desktop; explicit item in mobile menu | |
| 2 | Learn | `/semiconductors/learn` | Mega menu | Courses & paths, Categories (10), Learning journey, Glossary, Topic guides (Design, Manufacturing, Packaging, Testing, Equipment, Materials), Microfluidics |
| 3 | 3D Labs | `/lab` | Mega menu | Chip explorer, Transistor explorer, Wafer explorer, Process explorer, Packaging explorer, Cross-section |
| 4 | Projects | `/projects` | Mega menu | Guided projects, Simulators (switching, logic, circuits, CPU), Calculators & tools, My projects · *Semitree research trackers* group |
| 5 | Quizzes | `/semiconductors/learn/quiz` | Link | Quizzes and assessments |
| 6 | Explore India | `/india` | Mega menu | Overview, Map, States, Fabs, ATMP/OSAT, Investments, Talent, SEMICON India |
| 7 | Industry | `/industry` | Mega menu | Value chain, Company directory, Suppliers, Ecosystem graph, Global map, Supply chain explorer |
| 8 | Opportunities | `/opportunities` | Mega menu | Careers, Problems worth solving, Supplier gaps, Market signals, Submit a problem |
| 9 | My Dashboard | `/dashboard` | Right-side utility (replaces "Sign in" once signed in); "Sign in" when signed out | Progress, library, notes, projects, settings |

Search (⌘K) stays on the right.

**Width check.** Today's bar fits 7 items + search + Sign in at `lg`
(1024 px). The proposal has 7 centre items (Learn … Opportunities) plus the
same utilities, so it fits the same way. Below `lg`, the existing drawer shows
all nine, Home first and My Dashboard last.

### 3.2 Where every current nav item goes (nothing is dropped)

| Today | New home |
|---|---|
| Explore ▾ → Learn group (101, How chips are made, Design, Manufacturing, Packaging, Testing, Equipment, Materials, Glossary) | **Learn** ▾ |
| Explore ▾ → Tools group | **Projects** ▾ → Calculators & tools |
| Industry ▾ | **Industry** ▾ (same items; Fabs and OSAT/ATMP move to Explore India and become live) |
| Companies | **Industry** ▾ → Company directory (`/companies` page stays) |
| India ▾ (+ top states) | **Explore India** ▾ |
| Supply chain | **Industry** ▾ → Value chain / Supply chain explorer |
| Opportunities | **Opportunities** ▾ (+ Careers) |
| Projects (research trackers) | **Projects** ▾ → "Semitree research" group, and linked from Explore India / Industry |
| Insights (hidden by flag) | Unchanged: comes back under Industry ▾ when `NEXT_PUBLIC_INSIGHTS_ENABLED=true` |
| Footer | Re-grouped into Learn, 3D Labs & Projects, Explore India & Industry, About; tagline updated from microfluidics |

### 3.3 How it is implemented

Only data changes: edit `ALL_IA_SECTIONS` in `src/lib/data/ia.ts` (labels,
hrefs, menu groups). `MainNav`, `MegaMenu`, `MobileNav`, `SectionHub` and the
footer already render from it, so the styling is untouched. The old IA array
is kept in the file, commented, per the "switch off, don't delete" rule.

## 4. Naming and URL decisions

| Clash | Proposal | Why |
|---|---|---|
| "Projects" = research trackers today, learner projects in the brief | `/projects` becomes the Build landing: guided projects first, then a "Semitree research" section listing the 7 trackers. Guided projects live at `/projects/build/<slug>`. Tracker URLs `/projects/<slug>` do not change | No broken links, one nav item, both kept |
| "Explore" = learning content today, 3D labs in the brief | Nav label "3D Labs" for the EXPLORE pillar. `/explore` page stays and becomes a pillar overview (Learn, 3D Labs, Projects, India) | Avoids two meanings of "Explore" next to "Explore India" |
| "India" vs "Explore India" | Rename label only, URL `/india` unchanged | |
| `/learn` (domain chooser: semiconductors + microfluidics) | Keep. Nav "Learn" points to `/semiconductors/learn`; `/learn` is linked from the Learn menu's Microfluidics entry | Semiconductors are the main domain |
| `/lab/electronics/*`, `/lab/manufacturing/*` | Keep URLs. 3D Labs menu links straight to each lab | Stable deep links already used by lessons and saved explorations |

## 5. Data model additions (small, all reuse existing patterns)

| Object | Where | Notes |
|---|---|---|
| `Course` | `src/content/learn/courses/*.json` | `{ id, title, outcome, level, minutes, items: [lessonRef \| labLink \| quizId] }`; validated by a test like `learn.test.ts` |
| `LearningPath` | `src/content/learn/paths.json` | `{ id, title, audience, courses: [courseId] }` |
| `Assessment` | Extends quiz JSON | New question type `lab-task` that reuses `labHref` + a checkable state |
| `GuidedProject` | `src/content/projects/*.json` | `{ id, title, goal, level, parts, steps: [{ title, body, lab: labHref, check }] , result }` |
| `CareerRole` | `src/lib/careers/roles.ts` | Typed, sourced, like `companies.ts`; links to courses and companies |
| `project_progress` | Supabase migration 10 | `user_id, project_id, step, completed_at, result jsonb`; RLS own-rows only |
| Course / path progress | Reuse `learning_progress` with `module_id = course:<id>` / `path:<id>` (it already keys on `module_id` + `lesson_id`) | No new table |

## 6. Feature flags

| Flag | Gates | Default |
|---|---|---|
| `NEXT_PUBLIC_LAB_ENABLED` | `/lab/*` (exists) | On in production |
| `NEXT_PUBLIC_ACCOUNTS_ENABLED` | Accounts (exists) | On in production |
| `NEXT_PUBLIC_NEW_NAV_ENABLED` | New IA in `ia.ts`; old IA when off | Off until R2 is approved, so the switch is instant and reversible |
| `NEXT_PUBLIC_PROJECTS_ENABLED` | Guided projects | Off until R4 ships |
| `NEXT_PUBLIC_CAREERS_ENABLED` | Careers page | Off until content is verified |

## 7. Principles carried over

- The engine (`src/three`) stays independent of auth and the site (lint rule).
- Every simplified model says so; nothing is called an accurate simulation.
- No paid AI APIs; static hosting on GitHub Pages; Supabase only from the browser with RLS.
- Facts about companies and India come with sources and dates; unknown is shown as "researching", never guessed.
- Switch features off rather than deleting them.
