# Semitree User Journeys

> **Phase 0, 2026-12-05. Proposal, pending approval.** How people move through
> the four pillars. Builds on the personas and lab UX in
> [USER_EXPERIENCE.md](./USER_EXPERIENCE.md) (Phase 0, 2026-11-29), which stays
> valid except its §2 navigation, which [PRODUCT_ARCHITECTURE.md §3](./PRODUCT_ARCHITECTURE.md#3-navigation)
> replaces, and its §6 lab visuals, which [DESIGN_SYSTEM.md §9](./DESIGN_SYSTEM.md#9-extending-the-system-to-the-3d-lab) replaces.

## 1. Who Semitree is for

| Persona | Arrives from | Wants | First win on Semitree |
|---|---|---|---|
| **Student** (engineering UG, diploma, ITI) | Search ("what is FinFET"), college, YouTube | Understand chips, prepare for a career | Rotate a FinFET, switch it on, pass a 5-question quiz |
| **Career switcher / early professional** | LinkedIn, news on Indian fabs | Know which roles exist and what to learn | Careers page → a learning path for one role |
| **Educator** | Colleagues, search | Material to teach with | Share a lab link that opens at a chosen part and level |
| **Industry and policy reader** | News, SEMICON India | Who is building what in India | India map → a fab project → the companies behind it |
| **Founder / supplier** | Opportunities, events | Gaps worth building for | Problems worth solving → submit a problem |
| **Curious general reader** | Social, news | "How is a chip made?" | Process explorer, 10 stages in 10 minutes |

## 2. The core loop

```
            ┌────────────── Discover India ──────────────┐
            │  "Where does this happen? Who hires?"      │
            ▼                                            │
  Learn ──► 3D Lab ──► Project / Simulator ──► Quiz ──► Dashboard
  (why)     (see)       (do)                    (check)   (keep going)
```

Every screen offers the next step in the loop with one primary button
(`ButtonLink variant="primary"`) and at most one secondary. Existing parts that
already do this: `LabLaunch` (lesson → lab), `RelatedRail`, `PrevNext`,
`ContinueLearning`.

## 3. Key journeys

### J1. First visit, student, from search to first win (no account)

1. Lands on `/semiconductors/learn/finfet` from search.
2. Reads the beginner level (`LevelScope`), sees **Open in 3D Lab** (existing `LabLaunch`).
3. Lab opens at the FinFET, gate part selected, guided step 1 of 4. Right panel: Overview tab explains the gate in two sentences.
4. "Try it": drag gate voltage past threshold, channel lights up, the check ticks.
5. End card: "Take the 5-question transistor quiz" → `/semiconductors/learn/quiz/transistors-sample`.
6. Result screen: "Save your progress: sign in" (accounts on) and "Who makes FinFET chips for India?" → Industry.

Progress before sign-in is stored locally (`lib/learning-progress.ts`) and
merged on sign-in (existing behaviour from Phase 7).

### J2. Returning learner, follows a path

1. Home shows **Continue learning** (existing `ContinueLearning` section, currently unused on `/`).
2. My Dashboard shows the active path ("Chip basics, 3 of 7 courses"), next item, last lab state.
3. Opens a course: lessons, labs and quiz in order; each item shows done / next.
4. Course end assessment mixes quiz questions and a lab task; score saved.

### J3. Build a guided project

1. Projects → **Build a 4-bit adder** (Beginner, ~25 min).
2. Project page: goal, parts (NAND, XOR, full adder), 6 steps, "What you'll learn".
3. Each step opens the logic builder in a known state (deep link with preset). The step completes when the circuit's truth table matches (checked by `lib/lab/logic.ts`).
4. Finish: result card (truth table, gate count), saved to **My projects**; "Next: trace an ADD through the CPU explorer".

### J4. Explore a lab freely

1. 3D Labs → Chip explorer.
2. Click any part: callout with name, one line and **Focus**; right panel tabs Overview / Structure / Try it / Specs.
3. Bottom strip: guided tour steps (existing `GuidePanel` journey, 6 levels).
4. Save view (local or account), share link, add a note (existing Phase 8 features).
5. "Learn more" from the Overview tab opens the lesson for that part; "In India" opens the related companies.

### J5. Discover India

1. Explore India → map. Filters: Fabs, ATMP/OSAT, design, R&D.
2. Clicks a marker → project card (status, state, investment, sources) → company profile.
3. From a company profile: "What they do, in 3D" (e.g. ATMP → packaging explorer), "Roles here" (careers).
4. Opportunities → problems worth solving → submit.

### J6. Career discovery

1. Opportunities → Careers. Roles grouped by value-chain stage (design, fab, ATMP, equipment, materials, test).
2. Role page: what the job is, skills, a learning path on Semitree, related labs, Indian companies and institutes (sourced), links to official career pages only.
3. "Start this path" → J2.

### J7. Educator shares a lab

1. Opens a lab, sets level, part and step.
2. Share → link with the exact state (existing share system and `?model&component&level&step&preset`).
3. Students open it without an account; it is read-only and starts where the teacher left it.

## 4. Homepage journey (proposed, built from existing sections)

| Order | Section | Exists? |
|---|---|---|
| 1 | Hero: "Learn, explore and build semiconductors, from India" with **Start learning** (primary) and **Open the 3D lab** (outline), plus a small live 3D preview card (chip explorer at package level, loaded after the page is interactive; without WebGL it shows a text card, never a placeholder image) | Adapt `EcosystemHero` (same layout, copy and CTAs change) |
| 2 | Four pillar cards (Learn, 3D Labs, Projects, Explore India) | New, built from `Card` + `SectionHub` |
| 3 | Continue learning (signed in or local progress) | `ContinueLearning` (unused today) |
| 4 | Where to start (by persona) | `WhereToStart` (unused today) |
| 5 | Featured labs | New, `Card` grid |
| 6 | India today, India map, value chain | `IndiaToday`, `IndiaMapSection`, `ValueChainJourney` (kept) |
| 7 | Problems worth solving, stats, voices | Kept |
| 8 | Final CTA | `FinalCta` (copy update) |

`EventPromotion` stays at the top until it removes itself after SEMICON India.

## 5. My Dashboard

Exists at `/dashboard` (+ library, notes). Proposed additions, in existing
`Card` style:

- Active path and next step.
- Courses in progress, quiz scores, assessment results.
- My projects (status, result card).
- Saved lab views and notes (exists).
- "Recommended next" from interests chosen in onboarding (exists in profile).

## 6. Mobile

- Labs open with the scene on top and panels as a bottom sheet with the same
  tabs; the lesson strip collapses into a "Step 2 of 6" bar (pattern already
  used by the electronics labs on phones; see Phase 3 screenshots).
- Quizzes, lessons, projects are single-column cards.
- No WebGL: labs show a clear message with the lesson and the 2D explorers as
  alternatives; never a placeholder image presented as the 3D model.

## 7. Success measures (privacy-respecting, existing GA)

- Lesson → lab click-through; lab → quiz completion.
- Project completion rate per step (find the step people drop at).
- Returning learners with a path in progress.
- India pages reached from labs and lessons.
