# Semitree: Existing Website Audit

> **Phase 0 (product architecture), 2026-12-05.** Audit of `main` at `148b155`
> (Phases 1–8 merged and live). The repository is the source of truth; the live
> site at semitree.in was checked against it and matches.
>
> Companion docs: [DESIGN_SYSTEM.md](./DESIGN_SYSTEM.md) ·
> [PRODUCT_ARCHITECTURE.md](./PRODUCT_ARCHITECTURE.md) ·
> [USER_JOURNEY.md](./USER_JOURNEY.md) ·
> [3D_LAB_ARCHITECTURE.md](./3D_LAB_ARCHITECTURE.md) ·
> [DEVELOPMENT_ROADMAP.md](./DEVELOPMENT_ROADMAP.md)

## 0. Summary

Semitree is not a blank slate. Most of what the four-pillar vision needs
already exists and works:

| Pillar | Already built | Main gap |
|---|---|---|
| **Learn** | 10 learning categories, 12 structured JSON lessons + about 60 semiconductor lessons, 10 quizzes, glossary, learning journey, level switching (beginner → advanced), progress saved for signed-in users | No "course" or "learning path" object above categories; no assessment beyond quizzes |
| **Explore (3D)** | R3F engine (`src/three`), 15 parametric models, chip depth explorer (6 levels), transistor explorer (planar, FinFET, GAA nanowire, nanosheet), wafer explorer, 40-step process explorer, cross-section view | Lab is **not in the main navigation**, is `noindex`, and uses its own dark theme that breaks the site's identity. No dedicated packaging explorer route (the model exists) |
| **Build** | Switching simulator, logic gate lab, circuit builder, CPU explorer, 55+ calculators, 10 SVG explorers, personal library + notes (Supabase) | No "guided project" object (step list, checkpoints, completion), no project library separate from saved 3D views |
| **Discover India** | India overview, 7 state pages, India map, 5 tracked India projects (fab, ATMP, OSAT), investments, 27-company directory, suppliers, value chain explorer, ecosystem graph, opportunities (problems, supplier gaps, signals), SEMICON India event page, 7 research trackers | Fabs and OSAT/ATMP shown as "coming soon" in nav even though the data exists; no careers section |

The biggest finding for the "preserve the UI" mandate: **the site has one clean,
consistent design system, and the 3D lab is the only area that does not use
it.** The lab uses 0 design-token classes, 542 raw Tailwind palette classes and
106 hex colours, forces a near-black canvas (`#070b14`) in light mode, and draws
a second "Semitree Lab" wordmark bar under the site header. Bringing the lab
onto the existing tokens is the first piece of work in the roadmap.

## 1. Framework and build

| Item | Value | Where |
|---|---|---|
| Framework | Next.js 15.5 App Router, React 19, TypeScript 5 | `package.json` |
| Styling | Tailwind CSS 3.4 over CSS-variable tokens | `tailwind.config.ts`, `src/app/globals.css` |
| Output | Static export (`output: "export"`) to `out/` | `next.config.mjs` |
| Hosting | GitHub Pages, deployed by `.github/workflows/deploy.yml` on push to `main` | `netlify.toml` and `docs/DEPLOYMENT.md` (Vercel) are stale |
| 3D | three 0.187, @react-three/fiber 9.8, @react-three/drei 10.7, Zustand 5 | `src/three` |
| Accounts | @supabase/ssr + supabase-js in the browser (PKCE, RLS); live on semitree.in | `src/lib/supabase`, `supabase/migrations` (9) |
| CMS | Headless WordPress at cms.semitree.in (articles, newsletter, problem submissions) | `src/lib/wordpress`, `cms/semitree-cms` |
| Tests | Vitest unit tests, Playwright e2e scripts (`npm run e2e:*`), SQL security tests (`npm run db:test`) | `scripts/e2e`, `supabase/tests` |
| Analytics | Google Analytics component | `src/components/analytics` |
| Feature flags | Build-time env flags | `src/lib/features.ts` |

Feature flags in production (`deploy.yml`): `NEXT_PUBLIC_LAB_ENABLED=true`,
`NEXT_PUBLIC_ACCOUNTS_ENABLED=true`. Insights and newsletter are **off** (not set),
so `/insights`, `/articles`, `/blog`, `/cms`, `/newsletter` render 404 and are
filtered from nav, footer, sitemap and search. `/unsubscribe` stays live.

## 2. Frontend architecture

```
src/
  app/            153 page.tsx routes (statically exported)
  components/
    ui/           design-system primitives (Button, Card, Badge, Tabs, Input, …)
    layout/       SiteHeader, MainNav, MegaMenu, MobileNav, SiteFooter, nav-items
    home/         23 homepage sections (11 in use on /)
    platform/     SectionHub, RelatedRail, PrevNext, ContinueLearningTracker
    learn/        LessonView, StructuredLessonView, QuizPlayer, GlossarySearch, LabLaunch
    lab/          chip/, electronics/, manufacturing/, engine/ (3D lab host UI)
    auth/, notes/ accounts, dashboard, library, notes
    industry/, supply-chain/, graph/, opportunities/, hub/, research/, events/, tools/, semiconductors/, …
  content/learn/  JSON lessons, quizzes, categories, glossary, references
  lib/            typed data modules + pure logic (industry, india, knowledge, lab, learn, auth, supabase, search, seo)
  three/          the 3D engine (no imports from auth/Supabase; lint boundary)
```

Pattern used everywhere: **content is typed TypeScript or JSON in the repo,
pages are server components that read it at build time, and interactivity is in
small client components.** This is the pattern to keep for new pillars.

## 3. Routes (153 pages)

Grouped by today's IA (`src/lib/data/ia.ts`):

| Area | Routes |
|---|---|
| Home | `/` |
| Explore (technology) | `/explore`, `/semiconductors/learn` (+ `/[slug]`, `/category/[id]`, `/journey`, `/quiz`, `/quiz/[id]`), `/semiconductors/{design,packaging,testing,testing/india,equipment,equipment/[slug],materials,materials/[slug],concepts,glossary,ecosystem}`, `/manufacturing` (+ `/[slug]`), `/concepts` (+ `/[slug]`) |
| Tools | `/semiconductors/tools` + 63 calculators/explorers; `/tools` + 8 microfluidics calculators, `/tools/preview` |
| Industry | `/industry`, `/industry/companies` (+ `/[slug]`), `/industry/map`, `/industry/map/india`, `/ecosystem`, `/suppliers`, `/companies` (scaffold), `/directory` |
| India | `/india`, `/india/states/[slug]` (7 states), `/events/semicon-india-2026` |
| Supply chain | `/supply-chain` (+ `/[slug]`) |
| Opportunities | `/opportunities`, `/opportunities/problems/[slug]`, `/submit` |
| Projects (research trackers) | `/projects`, `/projects/[slug]` (7 trackers) |
| 3D lab | `/lab`, `/lab/chip`, `/lab/engine`, `/lab/electronics` (+ transistors, switching, logic, circuits, cpu), `/lab/manufacturing` (+ wafer, process, cross-section) |
| Accounts | `/account/*` (sign-in, sign-up, callback, onboarding, settings, forgot/reset password), `/dashboard`, `/dashboard/library`, `/dashboard/notes`, `/profile` |
| Other | `/learn`, `/learn/[slug]`, `/learn/microfluidics`, `/research` (+ topics), `/resources`, `/hub`, `/about`, `/unsubscribe` |
| Hidden by flag | `/insights`, `/articles/[slug]`, `/blog`, `/cms`, `/newsletter` |

## 4. Components to reuse

| Need in the new architecture | Existing component |
|---|---|
| Buttons, links as buttons | `ui/Button` (`Button`, `ButtonLink`, `buttonClasses`; variants primary, secondary, outline, ghost, danger; sizes sm/md/lg) |
| Cards, tiles | `ui/Card` (+ Header, Title, Description, Content, Footer) |
| Status, level and difficulty pills | `ui/Badge` (neutral, brand, success, warning, danger, info) |
| Page shells | `ui/Container` (default 72rem, `prose`), `ui/Section`, `ui/Breadcrumbs` |
| Tabs in info panels | `ui/Tabs` |
| Form inputs | `ui/Input`, `ui/Select`, `ui/SearchInput` |
| States | `ui/EmptyState`, `ui/ErrorState`, `ui/Loading`, `ui/Alert`, `ui/Tooltip` |
| Formulas and specs tables | `ui/FormulaBlock`, `ui/VariableTable` |
| Pillar landing pages | `platform/SectionHub` (driven by `ia.ts`) |
| Cross-links and pagers | `platform/RelatedRail`, `platform/PrevNext`, `graph/RelatedEntities` |
| Navigation | `layout/MainNav` + `MegaMenu` + `MobileNav`, all generated from `ia.ts` via `nav-items.ts` |
| Lessons | `learn/LessonView`, `learn/platform/StructuredLessonView`, `LevelScope`, `semiconductors/SemiLessonView`, `KnowledgeCheck` |
| Quizzes | `learn/platform/QuizPlayer`, `QuestionCard` |
| Lesson → lab deep links | `learn/LabLaunch`, `lib/learn/labLaunch.ts` (`?model&component&level&step&preset`) |
| Progress | `lib/learning-progress.ts`, `ContinueLearningTracker`, `home/ContinueLearning`, `learn/LearningTopicProgress`, Supabase `learning_progress` |
| 3D viewport and engine | `src/three` (`EngineViewport`, engine API, Zustand state, controls, effects, materials, model registry) |
| Lab controls | `lab/engine/ui.tsx` (`LabButton`, `Panel`, `Slider`, `Segmented`, `Toggle`), `lab/chip` (`Inspector`, `GuidePanel`, `ExplorerPanels`, `SaveDialog`, `NotesPanel`) |
| Simulations (pure, tested) | `lib/lab/switching.ts`, `logic.ts`, `circuit.ts`, `cpu.ts`, `lib/lab/fab/*` |
| Saving and sharing | `lab/chip/persistence.ts`, `accountPersistence.ts`, `library.ts`, `lib/supabase/explorations` |
| Maps | `industry/IndiaMap`, `industry/WorldMap` (SVG, projection in `lib/industry/geo.ts`) |
| Directories | `industry/DirectoryExplorer`, `hub/DirectoryExplorer` |
| Value chain | `supply-chain/SupplyChainExplorer`, `RelationshipChain` |
| Calculators | `tools/CalculatorShell`, `ToolsExplorer`, `ToolCard`, `ResultCard` |
| Search | `search/SearchDialog` (⌘K, build-time index `src/app/search-index.json`) |
| SEO | `seo/JsonLd`, `lib/seo.ts` (`pageMeta`, breadcrumbs, structured data) |

## 5. Styles and design tokens

Full detail in [DESIGN_SYSTEM.md](./DESIGN_SYSTEM.md). In short: RGB CSS
variables in `globals.css` (`--background`, `--foreground`, `--muted`,
`--card`, `--border`, `--brand` teal-700 / teal-400 in dark, semantic colours),
exposed to Tailwind with alpha support; OS-driven dark mode; system font stack;
`--radius: 0.625rem`; two shadows (`shadow-card`, `shadow-card-hover`);
`max-w-content` 72rem.

Token adoption by area (class counts from a repository scan):

| Area | Token classes | Raw palette classes | Hex literals |
|---|---|---|---|
| `components/learn` | 202 | 13 | 0 |
| `components/auth` | 161 | 4 | 4 |
| `components/notes` | 10 | 20 | 0 |
| `components/lab` | **0** | **542** | **106** |
| `app/lab` (hub pages) | **0** | 26 | 12 |

## 6. Navigation

- **Header** (`SiteHeader`): sticky 64 px, `bg-background/90` with blur, wordmark
  "Semi**tree**" (teal "tree"), primary nav, ⌘K search, `UserMenu` (Sign in /
  account), mobile drawer below `lg`.
- **Primary nav today** (from `ia.ts`): Explore ▾, Industry ▾, Companies,
  India ▾, Supply chain, Opportunities, Projects. Insights is filtered out by
  flag. Home is the wordmark.
- **Mega menus** group items under titles and show "coming soon" items as
  non-links, so the structure is visible without dead links.
- **Footer**: four groups (Explore, Learn, Resources, Community) plus the
  wordmark and the microfluidics tagline (stale; see §11).
- **Not in nav at all:** `/lab` and every 3D lab, quizzes, the learning journey,
  the dashboard (only reachable via the account menu).

## 7. Company directory, industry pages and maps

- `lib/industry/companies.ts`: **27 companies**, each with types
  (`fabless`, `foundry`, `idm`, `osat`, `atmp`, `eda`, `equipment`, `materials`,
  `chemicals`, `silicon-wafers`, `packaging`, `testing`, `design-services`,
  `research`, `startup`, `distributor`), HQ and sites as geo points with an
  honest `precision` ("city" or "site"), sources and a compilation date. The
  `hiringUrl` field exists but no company has one yet.
- `lib/industry/relationships.ts`: supplier categories, populated vs.
  "researching".
- `lib/india/ecosystem.ts`: 7 states, **5 India projects** (1 fab, 3 ATMP,
  1 OSAT; status operational / under construction / announced), investments,
  4 universities.
- `lib/knowledge/*`: supply chain, manufacturing journey, packaging flow,
  equipment and materials maps, testing map, concept map.
- `lib/graph/graph.ts`: the knowledge-graph relationship layer behind `/ecosystem`
  and `RelatedEntities`.
- Maps: `IndiaMap` and `WorldMap` are dependency-free SVG maps with marker
  clustering (`lib/industry/geo.ts`). Used on `/industry/map`,
  `/industry/map/india` and the homepage `IndiaMapSection`.

## 8. Projects section (naming conflict)

`/projects` today means **Semitree's own research trackers** (India
Semiconductor Map, Company Database, Supplier Database, Startup Tracker,
Investment Tracker, Manufacturing Tracker, Supply Chain Explorer; data in
`lib/projects/projects.ts`). The new brief uses "Projects" for **guided
build projects for learners**. Both are worth keeping; the resolution is in
[PRODUCT_ARCHITECTURE.md §4](./PRODUCT_ARCHITECTURE.md#4-naming-and-url-decisions).

## 9. Content and data sources

| Source | What | Format |
|---|---|---|
| Repo TypeScript | Companies, India, supply chain, manufacturing, equipment, materials, about 60 semiconductor lessons, tools, opportunities, research trackers | Typed `.ts` modules with tests |
| Repo JSON | Learning platform: categories, 12 structured lessons, 10 quizzes, glossary, references, lesson extras | `src/content/learn` (author guide `docs/LEARNING_PLATFORM.md`) |
| Repo 3D models | 15 parametric procedural models (no binary assets) | `src/three/models/*` (`*.meta.ts` + `*.build.ts`) |
| WordPress | Articles, newsletter issues (both hidden), problem submissions, subscribe | `cms.semitree.in` via `lib/wordpress` |
| Supabase (Mumbai) | profiles, user_preferences, saved_explorations, exploration_shares, exploration_notes, learning_progress, learning_activity, bookmarks | `supabase/migrations`, RLS everywhere |
| Browser storage | Anonymous progress, continue learning, local saves | `lib/learning-progress.ts`, `lab/chip/persistence.ts` |

## 10. Homepage today

`EventPromotion` (SEMICON India, self-removing) → `EcosystemHero` ("India's
Semiconductor Ecosystem", Explore India / Explore the Industry) → `IndiaToday` →
`ValueChainJourney` → `IndiaMapSection` → `EcosystemStats` → `WhatsChanging` →
`ProblemsWorthSolving` → `HomeInsights` → `IndustryVoices` → `FinalCta`.
Twelve more home sections exist in `components/home` but are not used anywhere (e.g. `LearnFromZero`,
`PopularTools`, `ContinueLearning`, `WhereToStart`), which makes the
learning-first homepage cheap to assemble.

## 11. Issues found

| # | Issue | Impact | Fix (phase) |
|---|---|---|---|
| 1 | Lab uses a separate dark theme: `#070b14` canvas, `slate-950` panels, raw palette, hard-coded hex | Breaks the brand; ignores light mode; the earlier UX doc asked for card-coloured panels and this drifted | Lab theme bridge (R1) |
| 2 | Lab hub pages (`/lab`, `/lab/electronics`, `/lab/manufacturing`) use `text-teal-700` / `text-slate-600` and plain lists, not `Card` / tokens | Wrong in dark mode; looks unfinished | R1 |
| 3 | Chip explorer draws its own "Semitree Lab" wordmark bar under the site header | Two logos on screen | R1 |
| 4 | 3D lab is missing from primary nav, sitemap and search, and every lab page is `noindex` | The flagship feature is undiscoverable | R2 |
| 5 | "Projects" means research trackers; the brief needs learner projects | Naming clash | R2 (see Product Architecture) |
| 6 | "Explore" menu holds learning content; the brief's EXPLORE pillar is 3D labs | Naming clash | R2 |
| 7 | Fabs and OSAT/ATMP are "coming soon" in nav while data exists in `companies.ts` and `ecosystem.ts` | Under-uses existing data | R5 |
| 8 | No careers section; `hiringUrl` unused | Pillar gap | R5 |
| 9 | Footer tagline and `package.json` description still say microfluidics | Stale branding copy | R2 |
| 10 | `docs/DEPLOYMENT.md` says Vercel, `netlify.toml` exists, real host is GitHub Pages | Confusing for contributors | R2 (docs only) |
| 11 | `/tools/preview` demo page ships publicly | Minor | R2 (switch off, not delete) |
| 12 | `lib/domains/registry.ts` marks semiconductors "planned" though live | Minor | R2 |

## 12. Learn Arduino reference: what we take, what we don't

Studied in a browser on 2026-12-05 (`learn-arduino-red.vercel.app/#project`).

| Pattern | What it does | Semitree equivalent |
|---|---|---|
| Scene + side panel + lesson strip | Centre scene, right info panel, bottom carousel of 16 lessons, progress counter "0/16" top-right | Lab workspace layout ([3D_LAB_ARCHITECTURE.md §3](./3D_LAB_ARCHITECTURE.md)) |
| Labelled hotspots | Parts carry pill labels; click opens a callout with name, one line and "Zoom to it" | Engine labels + `Inspector`; add a compact callout with "Focus" |
| Tabbed info panel | Overview, Pinout, Example, Specifications | Overview, Structure, Try it, Specs (with fidelity note) |
| Try it yourself | Editable code + Run; wires show live signal labels; serial monitor prints results | Controls (gate voltage, inputs, process parameters) + Run; live values on the model; a readout log |
| Lessons build to a project | Lesson 16 combines earlier parts into a working system | Guided projects that reuse lab parts (Build pillar) |
| Completion by doing | Running the example moved progress to 1/16 | Checkpoints complete on an observable state, not on page view |
| Keyboard + toolbar | Drag/WASD pan, Q/E rotate, scroll zoom; undo/redo, zoom, info toggles | Engine already has orbit, zoom, presets; add keyboard map + compact toolbar |

**Not taken:** its cream "blueprint" palette, illustrated isometric art style,
icon rail branding, typefaces, Arduino logo or any asset. Semitree keeps its
own tokens, wordmark and typography.
