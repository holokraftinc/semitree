# Semitree — User Experience

> **Status:** Phase 0 design, 2026-11-29. Not implemented. Part of
> [MASTER_ARCHITECTURE.md](./MASTER_ARCHITECTURE.md). Goal: Semitree should feel
> like a **professional interactive engineering laboratory**, not a generic
> educational website, while keeping everything that already works.

## 1. Experience principles

1. **The lab is the front door.** The first thing a visitor can do is pick up a
   chip and look inside it. Reading comes second, one click away.
2. **No login wall.** Every lab, lesson and tool works signed out. Sign-in
   appears only when someone wants to keep something (save, note, share, sync).
3. **Always know where you are.** Level, scale and fidelity are visible at all
   times in the lab.
4. **Honest by design.** Fidelity badges and "limitations" are part of the UI,
   not footnotes.
5. **Engineering-grade controls.** Precise sliders with units and typed input,
   readouts with significant figures, keyboard shortcuts; built from the
   existing `ui/` primitives (Button, Input, Select, Tabs, Tooltip,
   VariableTable, FormulaBlock).
6. **One visual language.** Labs use the site's tokens (teal `brand`, slate
   neutrals, `success`/`warning`/`danger`/`info`), radius and system fonts, and
   follow OS light/dark mode like the rest of the site.

## 2. Information architecture and navigation

> **Superseded 2026-12-05** by [PRODUCT_ARCHITECTURE.md §3](./PRODUCT_ARCHITECTURE.md#3-navigation).

| Area | Routes | Change |
|---|---|---|
| **Lab** (new, primary) | `/lab/` hub; `/lab/chip/`, `/lab/transistor/`, `/lab/fab/`, `/lab/logic/`; `/lab/tours/<id>/` | New top-level nav item, first position, behind `NEXT_PUBLIC_LAB_ENABLED` |
| Learn | existing `/semiconductors/learn/*`, `/explore` | Lessons gain "Open in the lab" links; later, small embedded viewports |
| Tools | existing `/semiconductors/tools/*` (57) | Explorers gain "See it in 3D" |
| Industry, India, Supply chain, Research, Events | existing | Unchanged |
| Account (new) | `/login/`, `/signup/`, `/onboarding/`, `/dashboard/…`, `/account/` | Account menu at the right of the header, behind `NEXT_PUBLIC_ACCOUNTS_ENABLED` |
| Sharing (new) | `/share/?id=…` (and `/s/<slug>` with the preview endpoint) | Not in nav |

Header when signed out: `Lab · Learn · Tools · Industry · …` + **Sign in**.
Signed in: avatar menu → Dashboard, My explorations, Notes, Bookmarks, Account,
Sign out. Existing mega-menu, mobile nav and footer are extended, not replaced.

Home page: the hero gains a live (lazy) chip viewport with "Explore the chip"
as the primary action; existing sections stay below.

## 3. User journeys

### 3.1 Overview

```mermaid
flowchart TD
  A[Visitor opens semitree.in] --> B[Hero: rotating chip<br/>Explore the chip]
  B --> C[Chip Explorer, level 1<br/>rotate, zoom, explode]
  C --> D[Goes deeper to level 5<br/>FinFET]
  D --> E[Transistor Lab: raises VGS,<br/>channel switches on]
  E --> F{Wants to keep it?<br/>Save / Note / Share}
  F -- no --> G[Keeps exploring; progress kept locally]
  F -- yes --> H{Signed in?}
  H -- yes --> L[Saved to workspace]
  H -- no --> I[Sign-in sheet: Google or email<br/>scene state kept]
  I --> J{First time?}
  J -- yes --> K[Onboarding: role, level, interests]
  J -- no --> M[Local progress merged]
  K --> M
  M --> N[Back in the same scene, saved]
  N --> L
  L --> O[Dashboard]
  L --> P[Share link: LinkedIn, X, WhatsApp, copy]
  P --> Q[Friend opens link, no account<br/>read-only scene]
  Q --> R[Save a copy → sign-in]
```

### 3.2 Key personas

| Persona | Arrives via | Main path |
|---|---|---|
| Student (engineering, India) | Search, shared link from a classmate | Tours → Chip Explorer → lessons → saves and notes for exams |
| Working engineer / career switcher | LinkedIn post | Transistor Lab, Fab Lab → 2D calculators → shares explorations |
| Educator | Direct | Builds a sequence of saved explorations, shares unlisted links with a class |
| Curious visitor | Social post | Hero chip → a guided tour → leaves or signs up |

### 3.3 A student's first week

```mermaid
journey
  title A student's first week
  section Day 1 (anonymous)
    Takes the "Inside a chip" tour: 5: Visitor
    Explores chip levels 1 to 5: 5: Visitor
    Switches a FinFET on and off: 5: Visitor
  section Day 2 (signs up)
    Saves the transistor scene: 4: Visitor
    Continues with Google, onboarding: 4: Learner
    Local progress merged: 5: Learner
  section Day 5
    Dashboard shows level 6 not yet visited: 5: Learner
    Adds notes to the gate dielectric: 4: Learner
    Shares the scene with classmates: 5: Learner
```

## 4. Lab interface

```text
┌───────────────────────────────────────────────────────────────────────┐
│ Lab ▸ Chip Explorer      [Level 1 2 3 4 5 6]       Tour ▾  Save  Share │  toolbar
├───────────────┬───────────────────────────────────────┬───────────────┤
│ Parts outline │                                       │ Info panel    │
│ ▾ Transistor  │            3D viewport                │ Gate (HKMG)   │
│   Gate  ●     │                                       │ what it is,   │
│   Spacer      │                                       │ dimensions,   │
│   Fin         │                                       │ fidelity,     │
│   S/D         │   [Fidelity: dimensions to scale]     │ lessons, 2D   │
│               │   ├── 20 nm ──┤ scale bar             │ tools, Note   │
├───────────────┴───────────────────────────────────────┴───────────────┤
│ Explode ━━━●━━  Isolate ☐  Section ☐  Reset view   |  VGS 0.8 V ━━●━━ │  controls
└───────────────────────────────────────────────────────────────────────┘
```

- **Toolbar:** breadcrumb, level switcher (1–6 with names on hover), tours,
  Save, Share, Note. Save/Share/Note are always visible; signed-out clicks open
  the sign-in sheet.
- **Parts outline:** tree of the current level; also the keyboard and
  screen-reader path through the scene.
- **Info panel:** name, one-paragraph explanation, key dimensions with units
  and source, fidelity and limitations, links to lessons and 2D tools,
  "Go deeper", "Add note", "Bookmark".
- **Controls bar:** explode, isolate, cross-section, reset view; lab-specific
  controls (voltages, device type, fab step, logic inputs) with units.
- **Feedback:** hover highlight, selected outline, smooth camera moves
  (instant with reduced motion), live readouts (I<sub>D</sub>, region).
- **Tours:** a step card (title, text, progress dots, Back/Next); the learner
  can leave the tour, explore, and resume.
- **Loading:** skeleton + progress while the engine chunk loads; first
  interaction under 3 s on 4G.
- **No WebGL:** the 2D diagram and links to 2D explorers, with a clear note.

Motion (Framer Motion) is used for panels, sheets, tour cards and toasts only.

## 5. Mobile

- Viewport fills the screen; info panel becomes a **bottom sheet** (peek →
  half → full); parts outline is a sheet from the left.
- Gestures: one-finger orbit, two-finger pan, pinch zoom, tap to select,
  double-tap to focus.
- Controls collapse into a single "Controls" sheet; level switcher becomes a
  horizontal pill row.
- Lower default quality on phones (DPR 1, no shadows) with automatic step-up
  when the device keeps up.
- Annotations collapse to numbered dots that expand on tap.

## 6. Visual design in the lab

> **Superseded 2026-12-05** by [DESIGN_SYSTEM.md §9](./DESIGN_SYSTEM.md#9-extending-the-system-to-the-3d-lab): the lab follows the site theme instead of a dark canvas in both themes.

- Background: a dark "lab" canvas in both themes for depth, with UI panels in
  the site's `card` colours, so the lab reads as an instrument inside the site.
- Material legend (model spec §4) shown on demand; colours distinguishable in
  both themes and for common colour-vision deficiencies.
- Typography: existing system font stack; monospace (`--font-mono`) for
  readouts and units.
- Selected/hover states use `brand`; warnings (e.g. "exaggerated for
  visibility") use `warning`.

## 7. Onboarding

Shown once after first sign-in, three skippable steps, under a minute:

1. **Who are you?** Student, engineer, researcher, educator, industry
   professional, other.
2. **Your level:** beginner / engineer / advanced (matches existing lesson
   tiers).
3. **Interests:** devices, manufacturing, design, packaging, testing, India
   ecosystem.

Result: a suggested starting tour and learning path on the dashboard. The user
then returns to whatever they were doing (e.g. the scene they were saving).

## 8. Personal learning workspace

| Screen | Contents |
|---|---|
| **Dashboard** `/dashboard/` | Continue where you left off (last scene, last lesson); lab milestones (six levels, experiments, tours); learning-path progress; recent explorations (thumbnails); recent notes; bookmarks; shared items with view links |
| **My explorations** | Grid of thumbnails, filter by lab/tool, rename, duplicate, delete, visibility (private / unlisted / public) |
| **Notes** | List with search; each note shows its target (lab part, lesson, exploration) and opens it in context |
| **Bookmarks** | Lessons, tools, lab levels and parts |
| **Account** `/account/` | Name, avatar, role, level, interests, linked sign-in methods, email preferences, export data, delete account |

Notes open as a side panel next to the lab or lesson, autosave, plain text with
light markdown.

## 9. Sharing

- **Share dialog:** visibility (unlisted link or public), title, description,
  thumbnail preview (captured from the current view, retake option), buttons
  for LinkedIn, X, WhatsApp, Facebook, email and copy link. Uses the Web Share
  API on phones.
- Shared view: the scene loads read-only with the author's name and title,
  camera free, controls disabled, "Save a copy" and "Open in the lab".
- Signed-out sharing: "Copy link" encodes small states in the URL; richer
  shares need a saved exploration.
- Owners can stop sharing at any time; the link then shows "no longer shared".

## 10. Accessibility

- WCAG 2.2 AA for all HTML UI; keyboard access to every lab function through
  the parts outline and controls; visible focus (existing `ring` token).
- Screen-reader announcements for selection and readout changes (polite live
  region).
- Reduced motion honoured; no flashing.
- Text alternatives: every level has a short textual description and links to
  the lesson that covers it.

## 11. Privacy in the UX

- Private is the default for everything; visibility is always shown on items.
- Sign-up states what is stored and why; marketing email is opt-in.
- Analytics events are coarse (`lab_level_viewed`, `exploration_saved`) and
  never include names, emails or note text.
