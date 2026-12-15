# Learning content platform (Phases 5 and 6)

Structured semiconductor learning on top of the existing lessons, with lessons
that open the 3D labs at the right model, part, level or process step.

## Hierarchy

```
Category (A–J) → Learning path → Module → Lesson | Lab activity | Quiz
```

The ten categories are Fundamentals, Materials, Chip Architecture, Transistor
Technology, Manufacturing, VLSI and Chip Design, Advanced Packaging, Testing and
Validation, Supply Chain, and AI Chips and Advanced Computing.

A module item that is a lesson is a reference:

| Ref | Resolves to |
|---|---|
| `semi:<slug>` | an existing lesson in `src/lib/knowledge/semi-lessons.ts` |
| `learn:<slug>` | a lesson written for the platform, `src/content/learn/lessons/<slug>.json` |
| `material:<slug>` / `equipment:<slug>` | the material and equipment topic pages |

Existing lessons are reused, not replaced. They appear in categories, and
`lesson-extras.json` adds lab activities, a quiz and short level summaries to
them without touching their source.

## Where things live

| What | Where |
|---|---|
| Content (JSON, no UI code) | `src/content/learn/`: `categories.json`, `lessons/*.json`, `quizzes/*.json`, `glossary.json`, `references.json`, `lesson-extras.json`, and `index.ts` (one import per file) |
| Types | `src/lib/learn/types.ts`, `src/lib/learn/quiz.ts` |
| Loader and lookups | `src/lib/learn/curriculum.ts` |
| Content checks | `src/lib/learn/validate.ts`, run by `src/lib/learn/learn.test.ts` |
| Lab links | `src/lib/learn/labLaunch.ts` (`labHref`, `parseLaunch`, `LABS`) and `src/components/learn/LabLaunch.tsx` (`useLabLaunch`, `applyEngineTarget`, `LessonBanner`) |
| Result saving | `src/lib/learn/recorder.ts` and `LearningRecorderProvider` in `QuizPlayer.tsx` |
| UI | `src/components/learn/platform/` |
| Pages | `/semiconductors/learn/` (hub), `/semiconductors/learn/category/<id>/`, `/semiconductors/learn/<slug>/` (both lesson kinds), `/semiconductors/learn/quiz/` and `/quiz/<id>/`, `/semiconductors/glossary/` |

## Adding content

Nothing in the 3D engine changes when content is added.

- **A lesson:** add `lessons/<slug>.json` (a `StructuredLesson`), add one
  import line to `index.ts`, and list `learn:<slug>` in a module of
  `categories.json`. It needs text at all three levels, at least one lab
  activity, at least one reference, and its key terms must exist in the glossary.
- **A quiz:** add `quizzes/<id>.json` and its import line, then list it in a module.
- **A module or path:** edit `categories.json`.
- **A glossary term:** add it to `glossary.json`.
- **A source:** add it to `references.json`. Only real, checkable
  publications. Never invent a URL, DOI, page number or figure.

Then run `npx vitest run src/lib/learn`. The validator fails on any broken
reference: an unknown lesson, quiz, term or source; a lab that does not accept
a field; a model, part, level, process step or preset that does not exist; an
identify question whose answer is not in that step's cross-section; a model
question whose answer is not a part of the model. It also fails if a JSON file
is not listed in `index.ts`.

## Explanation levels

Every structured lesson has `levels.beginner`, `levels.intermediate` and
`levels.advanced`. The level switch (`LevelScope`) sets `data-level` on the
lesson; content carries `data-only-level` or `data-min-level`, and CSS in
`globals.css` hides the rest. All text stays in the HTML. The choice is
remembered in the browser. Existing lessons default to "All levels" (nothing
hidden); at Beginner their engineering sections and deep dives are hidden.

## Lab links

A `LabTarget` names a lab and optional `model`, `component`, `level`, `step`
and `preset`. `labHref` turns it into a query string and adds the learning
context (`from` = lesson slug, `lesson` = title, `task`). Each lab reads it once
on load:

| Lab | Accepts |
|---|---|
| `chip` `/labs/inside-a-chip/` | `level` (journey id: package, thermal, interconnect, die, transistor, nano), `model` (architecture), `component` |
| `transistors` | `model` (planar-mosfet, finfet, gaa-nanowire, gaa-nanosheet), `level`, `component` |
| `switching` | `preset` (off, weak, linear, sat), `component` |
| `logic` | `preset` (NOT, AND, OR, NAND, NOR, XOR, XNOR) |
| `circuits` | `preset` (half-adder, full-adder, mux, sr-latch, nand-universal, empty) |
| `cpu` | `level`, `component` |
| `wafer` | `model` (wafer-150, wafer-200, wafer-300), `level`, `component` |
| `process` | `step` (process step id), `component` |
| `cross-section` | `step` (a step that changes the wafer) |
| `fab` `/labs/manufacturing/<preset>/` | `preset` = manufacturing lesson id from `src/lib/labs/fabModules.ts` (e.g. photolithography), optional `step` inside that lesson |

Ids are limited to `[A-Za-z0-9_-]`; free text is length-limited. With a lesson
context, every lab shows a strip with the task and a "Back to the lesson" link.
When `NEXT_PUBLIC_LAB_ENABLED` is off, lessons show their activities without
links and category pages leave lab activities out.

## Quizzes

Five question kinds: multiple choice, true or false, put in order (up and down
buttons, deterministic shuffle that never starts solved), identify a part in a
2D cross-section of the example process flow, and find a part in a live 3D
model (a parent counts for its children). A shared `QuestionCard` is used both
for quizzes and for inline checks in lessons.

Results are saved only for signed-in users. Accounts are not built yet, so the
default `anonymousRecorder` stores nothing and says so. The account phase
supplies a recorder (for example a `quiz_attempts` table with row-level
security) through `<LearningRecorderProvider>`; no quiz code changes.

## Tests

- `npx vitest run src/lib/learn`: content validation, the lab link round trip
  and the quiz engine.
- `NEXT_PUBLIC_LAB_ENABLED=true npm run build && npm run e2e:learn`: navigation
  from the hub to a lesson, the level switch, every lab link in every lesson
  opened and checked, every sample quiz answered, the glossary search, and
  phone widths.

## Phase 6: the learning hub (/learn)

`/learn` is the hub: three featured 10-step paths (beginner, VLSI,
manufacturing), every path grouped by level, the eleven categories, links to the
glossary, quizzes and labs, and the other knowledge domains (microfluidics).

- **Categories** are lettered in `validate.ts` (`CATEGORY_ORDER`): A Fundamentals,
  B Materials, C Transistor Technology, D VLSI and Chip Design, E Manufacturing,
  F Advanced Packaging, G Testing and Validation, H Supply Chain, I Semiconductor
  Industry in India, then J Chip Architecture and K AI Chips.
- **Paths** carry a `level` (beginner, intermediate, advanced). `featured: true`
  marks a numbered step-by-step path; each module is one step.
- **Lessons** (`StructuredLesson`) can add an `example` (practical example) and
  the block types `gate` (symbol plus truth table from `src/lib/lab/logic.ts`) and
  `code` (a Verilog listing, labelled illustrative).
- **Manufacturing labs**: a lesson opens `/labs/manufacturing/<lesson>/` with
  `{ "lab": "fab", "preset": "<lesson id>" }`.
- **India content** (category I) uses only facts from sources listed in
  `references.json` (PIB, pmindia.gov.in, ism.gov.in, Digital India, company
  pages), checked 5 December 2026. Add the date and URL when you add a fact; do
  not state capacity, node or date a source does not give. SCL Mohali's source is
  Wikipedia, a weaker source, and is marked as such in the lesson.

Note (2026-12-15): the 3D Labs and Projects sections were removed; see [LABS_AND_PROJECTS_REMOVAL.md](LABS_AND_PROJECTS_REMOVAL.md).
