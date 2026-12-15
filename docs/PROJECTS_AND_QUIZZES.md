# Projects and quizzes (Phase 7)

> **2026-12-15:** the 3D Labs and Projects sections were removed from the site. This document is kept as history; see [LABS_AND_PROJECTS_REMOVAL.md](LABS_AND_PROJECTS_REMOVAL.md) for what still exists.

## Project library (`/projects`, `/projects/build/<id>/`)

Projects are **data**: one JSON file per project in `src/content/projects/`, listed in
`src/content/projects/index.ts` (a test fails if a file is missing from the index). The
loader and types are in `src/lib/projects/build-projects.ts`.

The 14 library projects (`group: "library"`) are in three levels: beginner (logic gate,
half adder, full adder, transistor switch, simple counter), intermediate (4-bit ALU adder
core, multiplexer, register, SRAM cell, FSM) and advanced (processor datapath, cache
architecture, simple RTL module, simplified manufacturing flow). Four short guided looks from
the first projects page are kept as `group: "explore"`.

A project template has: objective, prerequisites (lesson refs), components, steps (each can open
a lab or a page), a 3D view and a workspace (validated lab targets), expected output, an
explanation and a final assessment (`Question[]`, graded in the workspace). Every lab target,
lesson ref and question is validated by `build-projects.test.ts`.

**Honest limits.** The labs have no clock, no Verilog simulator and no SRAM model. Projects
that need those (counter, register, SRAM cell, FSM, RTL module) build the combinational part or
a latch in the circuit builder and say plainly what the lab cannot show.

### Saving work (`src/lib/projects/progress.ts`)

One *copy* per run: the first run has the project id, a duplicate gets `<id>~<n>`. A copy holds
ticked steps, notes (max 5,000 characters), assessment answers, an optional small screenshot
thumbnail (JPEG data URL, max 60,000 characters) and timestamps. Work is saved in this browser
(`localStorage` key `semitree.projects`) at once; a signed-in learner's copies are also saved to
`project_progress` (`src/lib/supabase/projects.ts`, hook `useProjects`). Merging keeps the newer
copy of each id and never drops one.

- **Submit** needs every step ticked and every assessment question answered. Editing a submitted
  copy reopens it.
- **Duplicate** keeps steps and notes, clears answers, thumbnail and submission.
- **Share** copies or shares a short text (title, progress, page link). Notes are never included.

### Progress tracking

`summarizeProgress` combines the project store with quiz attempts: projects started and
completed, quiz attempts, average accuracy, topics mastered (best quiz score at least 80 %) and
areas to work on (latest quiz score under 60 %). Shown on `/projects`.

## Quiz engine (`/quizzes`, `/quizzes/<id>/`)

`src/lib/learn/quiz.ts` now has eight kinds: multiple choice, true/false, identify in a
cross-section, order, find in 3D, **match**, **logic** (the answer is computed from the gate
definitions the Logic gate lab uses, never typed in) and **calculation** (number with tolerance
and shown working). Quizzes have a difficulty (easy, medium, hard), a type (topic or module-end)
and an optional suggested time limit; the learner chooses timed or untimed. An attempt records
score, accuracy, time taken and difficulty; the history is kept in this browser and, for
signed-in learners, in `learning_activity` (jsonb metadata, no schema change).

`/quizzes` lists every quiz: the learning quizzes plus the 14 module-end checks of the
manufacturing lab lessons. The old `/semiconductors/learn/quiz/...` pages still work.

3D questions load the model and check the selected component id against the answer list.

## Database (migration 10)

`supabase/migrations/20261205001000_project_progress.sql` adds `project_progress`: owner-only
(RLS), validated columns, database-set revision, at most 100 copies per learner, and a trigger
that ignores an update older than the stored copy. `supabase/tests/004_project_progress.sql`
(23 checks) covers it; run with `npm run db:test`. The hosted project needs the SQL run by hand
(see `/mnt/project-files/phase-7-projects/sql/`).

## Verify

```
npx vitest run src/lib/projects src/lib/learn
NEXT_PUBLIC_LAB_ENABLED=true npm run build && npm run e2e:projects && npm run e2e:learn
npm run db:test
```
