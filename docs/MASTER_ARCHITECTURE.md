# Semitree — Master Architecture

> **Status:** Phase 0 (audit and architecture), 2026-11-29. Nothing here is
> implemented yet; **implementation waits for Ankur's approval.**
>
> Semitree becomes an interactive 3D semiconductor learning platform: a
> web-based semiconductor laboratory where people explore chips, transistors,
> manufacturing and logic in 3D, with a personal learning workspace on Supabase.
>
> | Document | Covers |
> |---|---|
> | **MASTER_ARCHITECTURE.md** (this) | Audit, principles, the 12 systems, technical decisions, hosting, security, folder structure, risks |
> | [3D_ENGINE_ARCHITECTURE.md](./3D_ENGINE_ARCHITECTURE.md) | The reusable 3D engine, host modes, ports, state, scenes, tours, performance, testing |
> | [SEMICONDUCTOR_MODEL_SPECIFICATION.md](./SEMICONDUCTOR_MODEL_SPECIFICATION.md) | Model library, fidelity rules, parameters, six chip levels, lab models |
> | [DATABASE_ARCHITECTURE.md](./DATABASE_ARCHITECTURE.md) | Supabase schema, ERD, RLS, Storage, RPCs, Edge Functions, authentication flows |
> | [USER_EXPERIENCE.md](./USER_EXPERIENCE.md) | Navigation, journeys, lab UI, onboarding, workspace, sharing, mobile, accessibility |
> | [DEVELOPMENT_ROADMAP.md](./archive/DEVELOPMENT_ROADMAP_3D_ENGINE_2026-11.md) | Phase sequence with acceptance criteria (archived 2026-12-05; current roadmap: [DEVELOPMENT_ROADMAP.md](./DEVELOPMENT_ROADMAP.md)) |
>
> The existing [ARCHITECTURE.md](./ARCHITECTURE.md) (Phase 01 foundation) and
> other docs are unchanged and still describe the site as it is today.

---

## 1. Audit of the existing repository (verified 2026-11-29, `main` @ `4370643`)

### 1.1 What the first Phase 0 brief assumed vs. what exists

| Brief assumed | Found in the repo | Notes |
|---|---|---|
| Next.js frontend | ✅ Next.js **15.5.24**, App Router | |
| React + TypeScript | ✅ React **19.0.0**, TypeScript 5.7 strict | |
| Three.js / React Three Fiber | ❌ **Not present** | No `three`, `@react-three/*`, `<canvas>` or WebGL anywhere in `src/`, `package.json`, the lockfile, git history, or `node_modules` on the Mac. Only `main` exists on GitHub. |
| Interactive 3D chip explorer | ❌ **Not present** | The closest things are **10 interactive 2D explorers** (SVG + React state) under `/semiconductors/tools/*-explorer`, incl. a **Chiplet explorer** (2.5D/3D integration, drawn in 2D). |
| Six levels of semiconductor exploration | ⚠️ **Not as described** | The *microfluidics* curriculum has six levels (0–5) in `src/lib/data/curriculum.ts`. Semiconductors has **5 learning paths** (Fundamentals, Manufacturing, IC Design, Packaging, Testing) with **60 lessons** in `src/lib/knowledge/semi-lessons.ts`, plus deep-dive tiers *engineer / advanced / researcher*. |
| Transistor visualization | ⚠️ **2D only** | `MosfetIvExplorer`, `SubthresholdExplorer`, `ChannelGeometryExplorer`, `MosCapacitorExplorer`, and SVG lesson diagrams (`LessonDiagram.tsx`, `TopicDiagram.tsx`). |
| Educational information panels | ✅ | Lesson views, knowledge checks, concept pages, related-content rails. |

**Consequence for this plan:** the 3D lab (Three.js, React Three Fiber, Drei,
Zustand) is **new work**, confirmed by Ankur on 2026-11-29 as the foundation of
the product ([3D_ENGINE_ARCHITECTURE.md](./3D_ENGINE_ARCHITECTURE.md)). The existing 2D explorers, calculators and lessons stay and
are linked into the lab; their physics functions become the lab's source of
truth. "Saved explorations" covers both lab scenes and the existing 2D
tools through one state contract.

### 1.2 Routes (124 `page.tsx` files, all statically exported)

| Area | Routes |
|---|---|
| Home / platform | `/`, `/about`, `/explore`, `/hub`, `/directory`, `/resources`, `/projects`, `/projects/[slug]`, `/submit`, `/unsubscribe` |
| Semiconductors – learn | `/semiconductors/learn`, `/semiconductors/learn/[slug]` (60 lessons), `/semiconductors/learn/journey`, `/semiconductors/concepts`, `/semiconductors/design`, `/semiconductors/packaging`, `/semiconductors/testing`, `/semiconductors/testing/india`, `/semiconductors/ecosystem` |
| Semiconductors – equipment & materials | `/semiconductors/equipment(/[slug])`, `/semiconductors/materials(/[slug])` |
| Semiconductors – tools | `/semiconductors/tools` + **57 tool pages** (10 explorers, 47 calculators/comparisons) |
| Industry / India | `/industry`, `/industry/companies(/[slug])`, `/industry/map`, `/industry/map/india`, `/india`, `/india/states/[slug]`, `/companies`, `/suppliers`, `/supply-chain(/[slug])`, `/ecosystem`, `/manufacturing(/[slug])`, `/opportunities`, `/opportunities/problems/[slug]`, `/events`, `/events/semicon-india-2026` |
| Research | `/research`, `/research/topics(/[slug])` |
| Microfluidics (root-mounted) | `/tools` + 8 calculators, `/tools/preview`, `/learn`, `/learn/[slug]`, `/learn/microfluidics`, `/concepts(/[slug])` |
| Editorial (hidden by flag) | `/insights(/[type])`, `/articles/[slug]`, `/blog`, `/cms(/[type])`, `/newsletter(/[slug])` |

Dynamic segments are pre-rendered with `generateStaticParams` (16 routes). There
is **no route that can render an id that did not exist at build time** — this
matters for sharing (§6).

### 1.3 Components (`src/components`, 107 client components)

`ui/` (design-system primitives: Button, Card, Input, Alert, Badge, …),
`layout/` (SiteHeader, MainNav, MegaMenu, MobileNav, SiteFooter),
`tools/` (CalculatorShell, ResultCard, `semi/*` explorers & calculators,
`calculators/*` microfluidics), `semiconductors/` (SemiLessonView,
KnowledgeCheck, LessonDiagram, TopicDiagram, journeys), `learn/`
(LearningTopicProgress, LessonView), `platform/` (ContinueLearningTracker,
PrevNext, RelatedRail, SectionHub), `home/` (23 homepage sections), `search/`
(SearchDialog), `cms/` (WordPress views, ShareBar), `analytics/` (GA4,
TrackView, TrackedLink), plus industry, supply-chain, research, events, hub,
graph, seo, submit.

### 1.4 "Rendering engine" and calculation engine

- There is **no 3D engine**. Visuals are hand-written **SVG** in React
  components, styled with Tailwind classes.
- Physics/maths lives in **pure TypeScript** under `src/lib/calculations`
  (+ `semi/`), `src/lib/units`, `src/lib/utils`. It imports no React/DOM and is
  covered by Vitest. This is already the "engine independent of UI" boundary
  the brief asks for, and the user platform must not cross it.

### 1.5 State management

- **No global store.** No Redux/Zustand/Jotai, no React Context
  (`createContext` appears nowhere). Each tool keeps its inputs in local
  `useState`.
- **Persistence today is localStorage only, guarded and best-effort:**

| Key | Module | Shape |
|---|---|---|
| `semitree:learning-progress:v1` | `src/lib/learning-progress.ts` | `{ [topicKey]: { progress 0–100, completed, ts } }`, topicKey = `"<domain>:<slug>"` |
| `semitree:recent:v1` | `src/lib/continue-learning.ts` | last 6 `{ type, slug, title, href, ts }` |
| `semitree:recent-searches` | `src/components/search/SearchDialog.tsx` | recent queries |

  Both modules were written to be swapped for an account-backed store later
  ("so the persistence layer can later be swapped … without changing the
  learning UI"). The plan uses exactly that seam.

### 1.6 Data structures

- All learning/industry content is **typed TS data** in `src/lib/data`,
  `src/lib/knowledge`, `src/lib/industry`, `src/lib/research`, etc. Stable
  string slugs everywhere (`SemiLesson.slug`, `SemiTool.slug`, `Concept.slug`, …).
- `src/lib/data/types.ts` already sketches **future** `User`, `Workspace`,
  `Project`, `Calculation`, `Note`, `SavedResource` types ("designed for, NOT
  implemented"). [DATABASE_ARCHITECTURE.md](./DATABASE_ARCHITECTURE.md) supersedes them;
  `Calculation` maps to `explorations`, `SavedResource` to `bookmarks`.
- Editorial content (articles, news, newsletter) comes from **WordPress** at
  `cms.semitree.in` (`src/lib/wordpress`, custom plugin in `cms/semitree-cms`),
  fetched **in the browser** with public unauthenticated GETs. The `/subscribe`
  and `/submit` forms POST to the same plugin.

### 1.7 Environment configuration

| Variable | Used by | Where set |
|---|---|---|
| `NEXT_PUBLIC_SITE_URL` | SEO, sitemap | `deploy.yml`, `netlify.toml` |
| `NEXT_PUBLIC_WORDPRESS_API_URL` | WordPress client (defaults to `https://cms.semitree.in`) | optional |
| `NEXT_PUBLIC_GA_ID` | GA4 (defaults to a hard-coded ID) | optional |
| `NEXT_PUBLIC_INSIGHTS_ENABLED`, `NEXT_PUBLIC_NEWSLETTER_ENABLED` | `src/lib/features.ts` | off by default |
| `NEXT_PUBLIC_PROBLEM_SUBMISSIONS_ENABLED` | `/submit` | off by default |
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` | **nothing yet** | only in `.env.local` on the Mac (gitignored) |

### 1.8 Dependencies

Runtime: `next`, `react`, `react-dom` only. Dev: Tailwind 3.4, PostCSS,
ESLint 8, Vitest 3, pdfkit (cheat-sheet script). **`@supabase/supabase-js`
2.116.0 is present in `node_modules` on the Mac but is not in `package.json` or
the lockfile**, so CI's `npm ci` would not install it. Phase 1 adds it properly.

### 1.9 Deployment

- **Live:** GitHub Actions (`.github/workflows/deploy.yml`) builds the static
  export on every push to `main` and deploys `out/` to **GitHub Pages**
  (`public/CNAME` → semitree.in). Node 20.
- `next.config.mjs`: `output: "export"`, `trailingSlash: true`,
  `images.unoptimized`. **No server, no middleware, no API routes, no
  server actions** are possible in this mode.
- Stale: `netlify.toml` (Netlify), and `docs/DEPLOYMENT.md` still describes
  Vercel. Neither is used.
- Tests: 46 Vitest files; no browser/E2E tests.

---

### 1.10 CSS and design system

- **Tailwind 3.4** with semantic tokens defined as RGB CSS variables in
  `src/app/globals.css` and mapped in `tailwind.config.ts`: `background`,
  `foreground`, `muted`, `card`, `border`, `input`, `ring`, `brand`
  (teal-700 light / teal-400 dark), `accent`, `success`, `warning`, `danger`,
  `info`. Opacity modifiers work (`bg-brand/20`).
- **Dark mode** follows the OS (`prefers-color-scheme`), no toggle.
- System font stacks (`--font-sans`, `--font-mono`), `--radius: 0.625rem`,
  `shadow-card`, `max-w-content` (72 rem), one `fade-in` animation.
- **18 UI primitives** in `src/components/ui`: Alert, Badge, Breadcrumbs,
  Button, Card, Container, EmptyState, ErrorState, FormulaBlock, Input, Loading,
  SearchInput, Section, Select, Tabs, Tooltip, VariableTable.
- SVG diagrams already colour themselves with these tokens (`fill-brand/20`,
  `stroke-border`). The 3D lab reads the same tokens at runtime so scenes match
  light and dark mode ([USER_EXPERIENCE.md](./USER_EXPERIENCE.md) §6).

### 1.11 Educational content

| Content | Where | Size |
|---|---|---|
| Semiconductor lessons (5 paths: Fundamentals, Manufacturing, IC Design, Packaging, Testing) | `src/lib/knowledge/semi-lessons.ts` | 60 lessons, each with explanation, terminology, formula, quiz, deep dives, `visualKey` |
| Manufacturing journey | `manufacturing-journey.ts` | 14 steps (wafer → deposition → photoresist → lithography → etch → doping → cleaning → repeat → interconnect → wafer test → dicing → packaging → final test → device) |
| Manufacturing processes | `manufacturing.ts` | 20 |
| Equipment / materials topics | `equipment-topics.ts`, `material-topics.ts` | 20 / 29 |
| Packaging flow, design flow | `packaging-flow.ts`, `design-flow.ts` | 15 / 12 steps |
| Microfluidics curriculum and lessons | `src/lib/data/curriculum.ts`, `lessons.ts` | 6 levels (0–5) |
| Editorial (articles, news, newsletter) | WordPress, hidden by flag | — |

All of this is typed TS data with stable slugs: the labs link to it rather than
duplicating it.

### 1.12 3D implementation, 3D models, Supabase configuration

- **Three.js implementation: none.** No `three`, `@react-three/*`, WebGL or
  `<canvas>` code in the repo, its history, or the only branch (`main`).
- **3D models: none.** No `.glb`, `.gltf`, `.obj`, `.fbx` or HDR files.
  `public/` holds only `CNAME`, `og.png` and `files/`.
- **Supabase: keys only.** `NEXT_PUBLIC_SUPABASE_URL` and
  `NEXT_PUBLIC_SUPABASE_ANON_KEY` in `.env.local` on the Mac (gitignored); no
  code, no `supabase/` folder, no migrations. `@supabase/supabase-js` 2.116.0
  sits in the Mac's `node_modules` but not in `package.json` (§1.8).

---

## 2. Architectural principles

1. **The 3D lab is the foundation.** The central experience is a working 3D
   semiconductor exploration system (chip, transistor, manufacturing, logic).
   The rest of the site (lessons, tools, industry pages) supports and links into it.
2. **The engine never imports auth.** `src/three/**`, `src/lib/calculations`,
   `src/lib/units`, `src/lib/knowledge` and the 2D explorers must not import
   `src/lib/supabase`, `src/lib/auth` or `src/lib/user-data`. Enforced with an
   ESLint `no-restricted-imports` rule. The lab talks to the outside world only
   through injected callbacks ([3D_ENGINE_ARCHITECTURE.md](./3D_ENGINE_ARCHITECTURE.md) §4, *ports*).
3. **Learning is public; accounts are additive.** The lab, lessons and tools
   all work for visitors who are not signed in. Signing in adds personal data:
   saved explorations, notes, bookmarks, progress sync, sharing, profile,
   dashboard. No learning content goes behind a login.
4. **Scientific honesty.** Every scene declares its fidelity (schematic, to
   scale, or computed from a named model) and shows it in the UI. A simplified
   visualisation is never called a physically accurate simulation ([SEMICONDUCTOR_MODEL_SPECIFICATION.md](./SEMICONDUCTOR_MODEL_SPECIFICATION.md) §2).
5. **Real interactive models, no placeholders.** Geometry is built
   procedurally from parameters in code (or from optimised glTF where a
   procedural model is impractical). No static images stand in for a 3D model.
6. **Desktop and mobile.** Performance budgets, adaptive quality and a
   2D fallback when WebGL is unavailable ([3D_ENGINE_ARCHITECTURE.md](./3D_ENGINE_ARCHITECTURE.md) §8).
7. **Private by default, authorised on the server.** Every user row is
   private unless the owner shares it. Authorisation lives in Postgres RLS,
   `security definer` RPCs and Supabase Edge Functions. Client checks are UX only.
8. **No paid AI APIs or unnecessary paid services.** Open-source libraries,
   GitHub Pages, Supabase (free tier until launch), and free tiers elsewhere.
9. **Reuse; don't rebuild; switch off, don't delete.** Existing features stay.
   New areas ship behind build-time flags in `src/lib/features.ts`
   (`NEXT_PUBLIC_LAB_ENABLED`, `NEXT_PUBLIC_ACCOUNTS_ENABLED`, both default off),
   the same pattern as Insights/Newsletter.
10. **WordPress stays the editorial CMS; Supabase holds only user data** (§7).
11. **One engine, many uses.** The same engine powers public exploration, personal saved explorations, shared explorations, guided learning tours, lesson embeds and future labs, selected by *host mode* and *ports*, never by forking the engine.

---

## 3. The twelve systems

| # | System | Responsibility | Lives in | Depends on | Today |
|---|---|---|---|---|---|
| 1 | **Website & navigation** | Layout, header/mega-menu/footer, home, search, SEO, sitemap, feature flags, existing section pages | `src/app`, `src/components/layout`, `home`, `search`, `seo`, `src/lib/features.ts` | 8 | ✅ exists; gains a **Lab** entry and account menu behind flags |
| 2 | **3D rendering engine** | Canvas, camera rigs, picking, explode/isolate, annotations, scale bar, quality scaling, WebGL fallback, scene runtime, Zustand store, serialisation, ports | `src/three` | three, R3F, Drei, Zustand | 🆕 |
| 3 | **Semiconductor model library** | Parametric, unit-aware builders for packages, dies, cells, interconnect, transistors, lattice, wafer cross-sections, gates; fidelity + source metadata | `src/three/models` | 2 (math only), `src/lib/units` | 🆕 ([spec](./SEMICONDUCTOR_MODEL_SPECIFICATION.md)) |
| 4 | **Interactive chip explorer** | Six-level descent from package to lattice; layer separation; inspection panels | `src/lab/labs/chip` | 2, 3, 8 | 🆕 |
| 5 | **Transistor laboratory** | Planar / FinFET / GAA; V<sub>GS</sub>/V<sub>DS</sub> controls; channel formation; switching; I–V readout | `src/lab/labs/transistor` | 2, 3, `src/lib/calculations/semi` | 🆕 (reuses 2D explorer physics) |
| 6 | **Manufacturing laboratory** | Step-through CMOS process building a wafer cross-section; equipment and material links | `src/lab/labs/fab` | 2, 3, manufacturing data | 🆕 (reuses 14-step journey + 20 processes) |
| 7 | **Logic gate & processor laboratory** | Inverter → NAND/NOR → adder → simple datapath; signal propagation | `src/lab/labs/logic` | 2, 3 | 🆕 |
| 8 | **Educational content management** | Lessons, glossary, lab hotspot text, guided-tour scripts, references (repo TS data); editorial (WordPress) | `src/lib/knowledge`, `src/lib/data`, `src/lab/content`, `src/lib/wordpress` | — | ✅ exists; 🆕 lab content + tours |
| 9 | **User authentication** | Google SSO, email/password, sessions, guards, redirects | `src/lib/auth`, `src/components/auth`, `(account)` routes | 11 | 🆕 |
| 10 | **Personal learning workspace** | Profile, onboarding, saved explorations, notes, bookmarks, progress, dashboard | `src/lib/user-data`, `src/components/account`, `dashboard`, `src/lab-host` | 9, 11 | 🆕 (wraps today's localStorage progress) |
| 11 | **Supabase backend** | Postgres schema, RLS, RPCs, Storage buckets, Edge Functions, migrations, tests | `supabase/` | — | 🆕 (keys exist, nothing else) |
| 12 | **Sharing system** | Visibility, share slugs, read-only shared view, forking, social previews, thumbnails | `src/lib/sharing`, `/share/`, share endpoint | 2, 10, 11 | 🆕 |

**Dependency rule.** Systems 2–7 (engine, models, labs) never depend on 9–12.
They talk to the outside only through *ports* injected by a host
([3D_ENGINE_ARCHITECTURE.md](./3D_ENGINE_ARCHITECTURE.md) §4). System 10's
`src/lab-host/` is the only bridge, and an ESLint `no-restricted-imports` rule
enforces it.

---

## 4. System architecture

### 4.1 Context

```mermaid
flowchart LR
  V[Visitor / learner<br/>browser + WebGL] -->|static HTML, JS, 3D chunks| GHP[GitHub Pages<br/>semitree.in]
  V -->|public GET content| WP[(WordPress<br/>cms.semitree.in)]
  V -->|Auth + REST/RPC<br/>JWT, RLS| SB[(Supabase<br/>Auth, Postgres, Storage)]
  SB -->|OAuth| G[Google Identity]
  SB -->|SMTP| M[Email provider]
  SOC[Social platforms<br/>link preview bots] -->|GET share link| EDGE[Share preview endpoint<br/>see §6]
  EDGE --> SB
  GHA[GitHub Actions] -->|build with NEXT_PUBLIC_* env| GHP
```

### 4.2 Layers

```mermaid
flowchart TB
  subgraph Pages["src/app — routes (static export)"]
    PL[/lab/ routes<br/>chip, transistor, fab, logic/]
    P1[Existing learning pages<br/>lessons, 2D tools, industry]
    P2[Account pages<br/>login, onboarding, dashboard, share]
  end
  subgraph Platform["Platform layer (client, may use auth)"]
    AP[AuthProvider]
    UDS[UserDataStore<br/>Local or Remote]
    PERS[Persistence adapters<br/>implement lab ports]
    UI[Save, Note, Bookmark, Share controls]
  end
  subgraph Lab["3D lab — src/lab (no auth)"]
    STORE[Zustand lab store]
    SCN[Scenes and levels]
    MOD[Procedural model builders]
    R3F[R3F + Drei render layer]
    PORT[Ports: onSave, onNote,<br/>onProgress, onShare]
  end
  subgraph Core["Pure engines (no React, no auth)"]
    CALC[lib/calculations, units]
    KNOW[lib/knowledge, lib/data]
  end
  PL --> R3F
  PL --> UI
  P1 --> CALC
  P2 --> AP
  UI --> UDS
  PERS --> UDS
  PORT -. callbacks injected by page .-> PERS
  R3F --> SCN --> MOD
  SCN --> STORE
  STORE --> CALC
  SCN --> KNOW
  UDS --> SB[(Supabase)]
  AP --> SB
```

Arrows only point inwards towards `Lab` and `Core`; neither imports `Platform`.

---

## 5. Technical decisions

| # | Decision | Choice | Why | Alternatives considered |
|---|---|---|---|---|
| T1 | Rendering | **Three.js** via **React Three Fiber v9** + **Drei v10** | React 19–compatible line; declarative scenes fit the existing React codebase; Drei gives controls, `Html` labels, instancing and performance helpers | Babylon.js (heavier, not React-native), raw three (more glue code) |
| T2 | Lab state | **Zustand v5**, one store per lab instance (created by a factory, not a module singleton) | Works inside and outside the R3F tree, cheap selectors avoid re-rendering the canvas, multiple viewports can coexist (lesson embeds) | React context (re-renders), Redux (heavier) |
| T3 | UI animation | **Motion** (Framer Motion) for 2D panels and transitions only | Mature, React 19 support; keeps 3D animation in `useFrame` | CSS only |
| T4 | Models | **Procedural parametric geometry** in TS; glTF (meshopt) only where procedural is impractical | Dimensions stay editable, testable and sourced; no paid assets; tiny downloads | Pre-made assets (licensing, accuracy, size) |
| T5 | Engine packaging | `src/three/` as an internal package with a public `index.ts` API and a lint boundary; extractable to `packages/lab` later | Reusable without a monorepo migration now | Separate npm package now (premature) |
| T6 | Hosting | **Keep static export on GitHub Pages**; lab routes are client-only (`next/dynamic`, `ssr: false`) | Already working, free, fast; 3D is client-side anyway | Move to Vercel/Netlify now |
| T7 | Auth | **Supabase Auth**, PKCE in the browser; Google + email/password | Works with static hosting; free tier | NextAuth (needs a server) |
| T8 | Authorisation | **Postgres RLS** on every table, `security definer` RPCs for public reads, **Edge Functions** for privileged actions (account deletion, share previews) | Server-side enforcement without a Next.js server | Client checks only (insecure) |
| T9 | Files | **Supabase Storage** for exploration thumbnails (and later user uploads) | Same auth/RLS model | Third-party image CDN (paid) |
| T10 | Social previews | Small free-tier endpoint at `semitree.in/s/<slug>` that returns OG tags (§6) | Social bots don't run JS | Generic previews only |
| T11 | Rollout | Build-time flags `NEXT_PUBLIC_LAB_ENABLED`, `NEXT_PUBLIC_ACCOUNTS_ENABLED` (default off) | Same pattern as Insights/Newsletter; nothing removed | Long-lived branches |
| T12 | Testing | Vitest for models, store, serialisation, codecs; **Playwright** smoke + screenshot tests for labs; pgTAP for RLS | 3D needs real-browser checks | Manual QA only |
| T13 | Content | Lab text, hotspots and tours as typed TS data next to existing knowledge data; WordPress stays editorial | Matches the repo; reviewable in PRs | Putting lab content in WordPress (no typing, no links to models) |

---

## 6. Hosting and social sharing

Supabase Auth and data access work on the current static GitHub Pages site:
the browser runs the OAuth PKCE exchange and email-link verification, and RLS
protects the data. "Server-side authorisation" is satisfied by Postgres RLS,
RPCs and Edge Functions; no Next.js server is needed for that.

The gap is **social sharing**. Facebook, LinkedIn, X and WhatsApp read
`og:title`/`og:image` from the HTML at the shared URL without running
JavaScript, and a static site has only one generic page for every shared link.

| Option | Pretty URL | Per-link preview | Cost | Change |
|---|---|---|---|---|
| A. Static only (`/share/?id=…`) | ❌ | ❌ generic Semitree card | free | none |
| **B. Static + small share endpoint** at `semitree.in/s/<slug>` (Cloudflare Worker or Pages Function on the free tier, or a Supabase Edge Function) that returns OG tags + thumbnail and redirects people to the lab | ✅ | ✅ | free tier | DNS/route for `/s/*` only |
| C. Move the site to a server host (Vercel / Netlify / Cloudflare) with SSR and `@supabase/ssr` | ✅ | ✅ | free tier at current scale | remove `output: "export"`, move deployment |

**Recommendation:** stay on GitHub Pages and use **B** when the sharing phase
arrives. It gives real social previews without moving the whole site. A
Supabase Edge Function alone would put a `supabase.co` domain in shared
links unless a paid custom domain is used, so a Cloudflare free-tier route on
`semitree.in` is preferred. This needs Ankur's decision on DNS (currently
GitHub Pages).

Thumbnails are captured in the browser from the lab canvas
(`gl.domElement.toBlob`, `preserveDrawingBuffer` only during capture) and
uploaded to Supabase Storage.

---

## 7. Educational content management (System 8)


| Concern | System of record |
|---|---|
| Articles, news, newsletter issues | WordPress |
| Newsletter subscribers, industry-problem submissions | WordPress plugin (unchanged) |
| Lessons, tools, lab scenes and content, companies | TS data in the repo |
| Accounts, profiles, progress, bookmarks, notes, explorations, shares, thumbnails | Supabase |

User data refers to content by **stable keys** (`target_type` + `target_key`),
never by foreign key. WordPress needs no change.

Lab content (hotspot text, guided-tour steps, references) is typed TS data in
`src/lab/content/`, keyed by model part ids and linked to `SEMI_LESSONS` slugs,
so every lab claim is reviewable in a PR and testable (no orphan links). Guided
tours are data, not code: a list of steps, each with a camera preset, a
selection, visible layers, sim inputs and text
([3D_ENGINE_ARCHITECTURE.md](./3D_ENGINE_ARCHITECTURE.md) §6).

---

## 8. Security and privacy


- RLS on every table, owner-only by default; public reads only through
  `security definer` RPCs with a whitelisted column list ([DATABASE_ARCHITECTURE.md](./DATABASE_ARCHITECTURE.md) §4).
- Storage: thumbnails in a bucket whose policies allow writes only to the
  owner's folder and reads only for shared explorations.
- Anon key in the bundle is expected; the service-role key lives only in
  Supabase Edge Function secrets.
- `next` redirect parameter validated to same-origin relative paths.
- User text is rendered as text, never as HTML.
- GA4: no user ids, emails or note content.
- India DPDP Act 2023: consent copy, privacy page, self-service export and
  account deletion.

---

## 9. Folder structure

```text
src/
  lab/                               # Systems 2–7 — NO auth / Supabase imports
    index.ts                         # public API: <LabViewport>, createLabStore, types, ports
    engine/
      canvas/      LabCanvas.tsx, Quality.tsx, webgl.ts, Fallback.tsx
      camera/      CameraRig.tsx, presets.ts, pose.ts
      interaction/ picking.ts, selection.ts, explode.ts, isolate.ts
      overlay/     Annotation.tsx, ScaleBar.tsx, FidelityBadge.tsx
      runtime/     scene-registry.ts, scene-types.ts, tour-runner.ts
      state/       create-lab-store.ts, slices/*.ts, serialize.ts, migrate.ts
      theme/       tokens.ts (reads CSS variables), materials.ts
      ports.ts
    models/                          # System 3 — pure builders + thin R3F renderers
      units.ts, fidelity.ts, sources.ts
      package/ die/ cells/ interconnect/ transistor/ lattice/ wafer/ gates/
    labs/                            # Systems 4–7
      chip/        levels/level-1…level-6/, chip-lab.ts
      transistor/  transistor-lab.ts, controls.tsx
      fab/         steps/*.ts, fab-lab.ts
      logic/       circuits/*.ts, logic-lab.ts
    content/                         # System 8 (lab part): hotspots, tours, references
  lab-host/                          # the only bridge lab ↔ workspace (System 10)
    persistence.ts, progress.ts, notes.ts, share.ts
  app/
    lab/           page.tsx (hub), chip/, transistor/, fab/, logic/
    (account)/     login/, signup/, auth/callback/, auth/confirm/, auth/reset/,
                   onboarding/, dashboard/ (explorations, notes, bookmarks), account/
    share/         page.tsx           # /share/?id=<slug> static fallback
    …existing routes unchanged…
  components/
    lab-ui/        LabShell.tsx, LevelNav.tsx, InfoPanel.tsx, Toolbar.tsx, TourPanel.tsx
    auth/ account/ dashboard/
    …existing folders unchanged…
  lib/
    supabase/ auth/ user-data/ explorations/ sharing/   # new
    features.ts (+ LAB_ENABLED, ACCOUNTS_ENABLED)
    calculations/ knowledge/ data/ units/ …              # existing, reused
supabase/
  config.toml, migrations/, seed.sql, templates/, tests/ (pgTAP)
  functions/   delete-account/, share-preview/ (if hosted on Supabase)
public/lab/    decoders/ (meshopt), models/*.glb (only if needed)
e2e/           Playwright lab smoke tests
docs/          MASTER_ARCHITECTURE.md, 3D_ENGINE_ARCHITECTURE.md,
               SEMICONDUCTOR_MODEL_SPECIFICATION.md, DATABASE_ARCHITECTURE.md,
               USER_EXPERIENCE.md, DEVELOPMENT_ROADMAP.md  (+ existing docs unchanged)
```

---

## 10. Conflicts and risks

1. **The 3D lab is new, large work.** No 3D code or models exist; every model
   must be built (procedurally) and content-reviewed for accuracy. This is the
   biggest effort in the plan.
2. **Static hosting vs. social previews.** Auth and data work statically;
   per-link social previews need a share endpoint or a server host (§6).
3. **Bundle size and mobile GPUs.** three.js + R3F + Drei are heavy; mitigated
   by lab-only lazy chunks, adaptive quality and the 2D fallback ([3D_ENGINE_ARCHITECTURE.md](./3D_ENGINE_ARCHITECTURE.md) §8).
4. **Testing 3D.** Vitest covers model builders, store and serialisation;
   rendering needs Playwright smoke tests with screenshots (new dev dependency,
   Chromium already available in CI images).
5. **Static export constraints.** No middleware or API routes; protected pages
   use client guards (data still protected by RLS); share fallback URLs use a
   query string.
6. **Existing docs.** `docs/ARCHITECTURE.md`, `DATA_MODEL.md` and the other
   existing docs are left unchanged. Where they say "no database, no auth" they
   describe the site today; these six docs describe the plan.
7. **Trailing slashes.** All Supabase/Google redirect URLs must end in `/`.
8. **Build-time env.** Supabase URL and anon key are baked in at build; add them
   to `deploy.yml` as GitHub Actions variables.
9. **Email deliverability.** Supabase's built-in SMTP is for testing only;
   production needs a free-tier SMTP provider (e.g. Brevo, Resend).
10. **Free-tier limits.** Supabase free projects pause after a week of
    inactivity and have Storage/egress caps; acceptable during build, review at
    launch (principle 8: no unnecessary paid services).
11. **Stale deploy configs** (`netlify.toml`, Vercel in DEPLOYMENT.md): annotate
    or switch off, don't delete.
12. **Untracked Supabase package on the Mac** (§1.8); Phase work adds it to
    `package.json` properly.
13. **Analytics and privacy.** GA4 is hard-coded on; add consent copy and keep
    PII out of events.

---

## 11. Open decisions for Ankur

| # | Decision | Recommendation |
|---|---|---|
| 1 | ~~Where is the 3D explorer?~~ | **Answered 2026-11-29:** new work, foundation of the product. |
| 2 | Hosting | Stay on GitHub Pages; add a free share-preview endpoint (§6 option B) at the sharing phase. |
| 3 | Supabase project, region and plan | Use the project in `.env.local` if it is the intended one; Mumbai (`ap-south-1`); free tier until launch. |
| 4 | Auth email sender | Free-tier SMTP (Brevo or Resend) from `no-reply@semitree.in`. |
| 5 | Sharing scope | Unlisted links first; public gallery later. |
| 6 | Phase order | Lab foundation first, accounts second ([archived roadmap](./archive/DEVELOPMENT_ROADMAP_3D_ENGINE_2026-11.md)). If your next phase prompt sets a different order, the prompt wins. |
