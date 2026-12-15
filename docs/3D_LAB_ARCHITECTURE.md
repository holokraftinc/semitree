# Semitree 3D Lab Architecture

> **2026-12-15:** the 3D Labs and Projects sections were removed from the site. This document is kept as history; see [LABS_AND_PROJECTS_REMOVAL.md](LABS_AND_PROJECTS_REMOVAL.md) for what still exists.

> **Phase 0, 2026-12-05. Proposal, pending approval.** How the existing 3D
> engine and labs become the "3D Labs" and "Projects" pillars, inside the
> Semitree design system. The engine internals are documented in
> [3D_ENGINE_ARCHITECTURE.md](./3D_ENGINE_ARCHITECTURE.md) (unchanged) and the
> models in [SEMICONDUCTOR_MODEL_SPECIFICATION.md](./SEMICONDUCTOR_MODEL_SPECIFICATION.md).
> This document covers the layer above: the lab workspace, lessons and
> projects in the lab, theming, and what to build next.

## 1. What exists (reuse, do not rebuild)

```
src/three/                      ENGINE (no imports from auth, Supabase or @/ site code)
  engine.ts                     createEngine(): loadModel, setLevel, select, focusComponent,
                                applyPreset, explode/collapse, setModelParams, setEffectParams,
                                exportState/importState, transitionTo, captureImage
  EngineViewport.tsx            R3F canvas host, WebGL fallback, host layout slot
  core/ controls/ effects/      scene, camera, lighting, renderer; orbit/zoom/selection;
  systems/ materials/ state/    cutaway, x-ray, glow, electron flow; layers; Zustand store
  models/                       15 parametric models: chip (package, die stack), transistor
                                (planar, FinFET, GAA, nanowire, nano-channel), logic (CPU),
                                fab (crystal growth, wafer prep, wafer, process cell),
                                packaging (flip-chip BGA)
src/lib/lab/                    PURE SIMULATION (tested): switching, logic, circuit, cpu, fab/*
src/components/lab/             HOST UI
  engine/ui.tsx                 LabButton, Panel, Slider, Segmented, Toggle
  chip/                         ChipExplorer, ExplorerChrome (TopBar, BottomToolbar, ScaleBar),
                                Inspector, GuidePanel, ExplorerPanels, Save/Notes, persistence
  electronics/ThreeLab.tsx      shared lab layout: lab tabs, left panel, viewport, right panel,
                                phone tabs
  electronics/*, manufacturing/* the labs
src/lib/learn/labLaunch.ts      deep links: ?model&component&level&step&preset&from&lesson&task
```

Tests: unit tests in `src/three/__tests__`, `src/lib/lab/*.test.ts`,
`src/components/lab/chip/*.test.ts`; browser checks `npm run e2e:lab`,
`e2e:chip`, `e2e:electronics`, `e2e:manufacturing`, `e2e:learn`,
`e2e:library`.

## 2. Target structure

```
/lab                          3D Labs hub (Card grid, SectionHub style)
/lab/chip                     Chip explorer
/lab/electronics/transistors  Transistor explorer
/lab/manufacturing/wafer      Wafer explorer
/lab/manufacturing/process    Process explorer
/lab/manufacturing/cross-section
/lab/packaging                Packaging explorer (NEW route, existing models)
/lab/electronics/{switching,logic,circuits,cpu}   simulators (shown under Projects)
/projects/build/<slug>        Guided project runner (NEW) around the labs above
```

All lab URLs stay as they are. Deep links already used by lessons and saved
explorations keep working.

## 3. The lab workspace (one layout for every lab)

Interaction model inspired by the Learn Arduino reference (scene, labelled
parts, tabbed info panel, "try it", lesson strip, completion by doing), drawn
entirely with Semitree components and tokens.

```
┌─────────────────────────── Site header (unchanged) ───────────────────────────┐
├───────────────────────────────────────────────────────────────────────────────┤
│ Breadcrumbs · 3D LAB (eyebrow) · H1 "Transistor explorer" · [Beginner ▾] [Save] [Share] │
├──────────────┬───────────────────────────────────────────┬────────────────────┤
│ PARTS        │                                           │ [Overview|Structure│
│ (tree,       │          3D SCENE                         │  |Try it|Specs]    │
│  layers,     │   labelled parts (pills), click →         │                    │
│  search)     │   callout: name · one line · Focus        │  tab content       │
│              │                                           │                    │
│ Card style   │   bottom toolbar: reset · zoom · explode  │  Try it: controls  │
│              │   · x-ray · cutaway · labels · flow       │  + Run + readout   │
│              │   scale bar · "Simplified model" badge     │                    │
├──────────────┴───────────────────────────────────────────┴────────────────────┤
│ GUIDE STRIP  ◀ 1 Meet the FinFET ✓ · 2 Gate wraps 3 sides · 3 Turn it on ▶  2/4 │
└───────────────────────────────────────────────────────────────────────────────┘
```

| Region | Built from | Notes |
|---|---|---|
| Title row | `Breadcrumbs`, eyebrow, H1, `Badge`, `Button` | Replaces the dark `TopBar` wordmark bar. Level selector uses `Segmented` |
| Parts panel | `ExplorerPanels` / layer list, re-skinned | `bg-card border-border` |
| Scene | `EngineViewport` with `layout` slot | Theme-aware background (§5) |
| Part labels + callout | Engine `projectComponent()` + new `PartCallout` | Callout = small `Card`: name, one line, **Focus** (calls `focusComponent`) and **Learn more** |
| Info panel | `ui/Tabs` + existing `Inspector` content | Tabs: **Overview** (what and why), **Structure** (sub-parts, materials from `materialInfo`), **Try it** (controls), **Specs** (dimensions, typical values, fidelity note, sources) |
| Try it | Existing controls (`Slider`, `Segmented`, `Toggle`) + `lib/lab/*` | "Run" applies parameters; results appear on the model (glow, electron flow) and in a mono readout log |
| Toolbar | `BottomToolbar`, `ScaleBar` | Unchanged behaviour, re-skinned |
| Guide strip | `GuidePanel` + `journey.ts` | Horizontal step strip with progress "2/4"; steps complete on checks (§4) |
| Phone | `ThreeLab` phone tabs | Scene first; panels in a bottom sheet with the same tabs; guide strip collapses to a "Step 2 of 4" bar |

`ThreeLab` (electronics/manufacturing) and `ChipExplorer` (chip) use two
layouts today. R3 merges them into one `LabWorkspace` component, built from
`ThreeLab`, with the chip explorer's guide, save and notes features.

## 4. Lessons, experiments and projects inside the lab

One content shape drives the guide strip, experiments and guided projects:

```ts
type LabStep = {
  id: string;
  title: string;
  body: string;                 // short, levelled text (beginner/intermediate/advanced)
  open: LabHref;                // existing deep-link shape: model, component, level, preset
  check?: StepCheck;            // when present, the step completes by doing
};

type StepCheck =
  | { kind: "selected"; component: string }                       // user clicked the gate
  | { kind: "param"; key: string; op: ">" | "<" | "=="; value: number } // VG above threshold
  | { kind: "logic-table"; expected: string }                     // circuit truth table matches
  | { kind: "process-step"; step: string }                        // reached "develop" in process lab
  | { kind: "quiz"; quizId: string; minScore: number };
```

- **Guided tours** (exist for the chip explorer) become `LabStep[]` with no checks.
- **Experiments**: `predict → run → observe` cards; a step with a `param` check and a reveal.
- **Guided projects**: `GuidedProject.steps: LabStep[]` across several labs
  (`/projects/build/<slug>` runs them in order, saving progress locally or to
  `project_progress` when signed in).
- **Assessments**: a quiz with `lab-task` questions that embed a `LabStep` with a check.

Checks are evaluated in the host (they read engine state through existing
events/`exportState` and `lib/lab` results). The engine itself gains nothing
Semitree-specific.

## 5. Theme bridge (keeps the brand)

Problem: the lab hard-codes a dark theme (`LAB_BACKGROUND = "#070b14"`,
dark grid, slate panels) in both light and dark mode.

Design:

1. `globals.css` gains two tokens in the existing RGB format:
   `--lab-canvas` (light: slate-100 `241 245 249`, dark: slate-900 `15 23 42`)
   and `--lab-grid` (light: slate-300, dark: slate-700).
2. `EngineViewport` gains an optional `theme` prop
   `{ background, grid, gridSection, lighting: "light" | "dark", accent }`.
   The host reads the CSS variables and passes plain values, so the engine
   still does not import site code. `LAB_BACKGROUND` stays as the default, so
   nothing changes until a host opts in.
3. `LightingManager` gets a light-backdrop preset (softer hemisphere, neutral
   key light) next to the current one.
4. Selection and hover colours come from `accent` (the site's `--brand`).
5. Host UI (`lab/engine/ui.tsx`, `ExplorerChrome`, `Inspector`, panels, lab
   hubs) moves from raw palette classes to tokens; an ESLint rule
   (`no-restricted-syntax` on class strings matching `slate-|teal-|#[0-9a-f]{6}`)
   keeps it that way in `src/components/lab`.
6. Material colours stay as they are (they encode real materials) and are
   checked for legibility on both backdrops in the e2e screenshots.

Acceptance: the lab in light mode looks like the rest of semitree.in; in dark
mode it matches the site's dark mode; no second wordmark; e2e checks pass
unchanged.

## 6. New lab: Packaging explorer (`/lab/packaging`)

Uses existing models only: `processorPackage` (PCB, BGA balls, substrate
build-up and core, C4 bumps, interposer) and `flipChipBga` (lid, TIM, die,
C4 bumps, underfill, substrate). Levels: package → die
attach → bumps and underfill → substrate routing → board. Try it: explode,
cutaway, compare wire-bond vs flip-chip (labelled "simplified"). Links: the
existing packaging lessons, `/semiconductors/packaging`, packaging
calculators, and Indian ATMP/OSAT projects (Discover India).

A wire-bond and a 2.5D/chiplet model are later additions and follow
SEMICONDUCTOR_MODEL_SPECIFICATION.md (dimensions sourced, simplifications
listed).

## 7. Discoverability and SEO

- Lab hubs become indexable; individual labs get proper titles, descriptions,
  `Breadcrumbs` JSON-LD and a text summary below the canvas (what the model
  shows, what it simplifies), so search engines and screen readers get real
  content.
- Labs are added to the sitemap and the ⌘K search index.
- `/lab/engine` stays `noindex` (developer sandbox).

## 8. Performance and fallback

Unchanged rules from 3D_ENGINE_ARCHITECTURE.md §8: the 3D bundle loads only on
lab routes (dynamic import), quality tiers by device, no binary model assets.
New: the homepage preview card loads the engine after idle and only when
visible. Without WebGL every lab shows a text panel with the lesson and the
related 2D explorers; never a placeholder image.

## 9. Accuracy

Every lab keeps its "Simplified model / Proportions indicative" note (now a
`Badge variant="warning"`), and the Specs tab lists what is simplified and the
sources. Nothing in the lab is called an accurate simulation.
