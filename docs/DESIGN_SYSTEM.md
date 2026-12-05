# Semitree Design System

> **Phase 0, 2026-12-05.** This documents the design system that already exists
> in the code, so that new pillars (Learn, 3D Labs, Projects, Explore India)
> extend it instead of replacing it. Nothing here is new styling. Where the 3D
> lab has drifted from it, §9 says how to bring it back.
>
> Source of truth: `src/app/globals.css`, `tailwind.config.ts`,
> `src/components/ui/*`, `src/components/layout/*`.

## 1. Character

Calm, academic, typographic. A cool slate neutral base with one restrained
teal accent. No stock photography, no large gradients, no glassmorphism, no
neon. Visual interest comes from type scale, whitespace, thin borders and
small data visualisations (SVG maps, flow rails, node-grid textures). The
homepage hero states the rule in its own code comment: *"Typographic and
restrained (no stock imagery, no large gradients)"*.

**Rule for all new work:** if a screen could be mistaken for a generic SaaS
dashboard or a sci-fi HUD, it is off-brand.

## 2. Logo and wordmark

- Text wordmark, no image: `Semi<span class="text-brand">tree</span>`,
  `text-lg font-semibold tracking-tight`.
- Used once in the header and once in the footer. **Pages and tools must not
  draw a second wordmark** (the chip explorer currently does; see §9).
- Favicon: `src/app/icon.svg`. Social image: `public/og.png`.
- Sub-brands are written as plain text after the page title, not as a second
  logo (e.g. page eyebrow "3D LAB", not "Semitree Lab" lockups).

## 3. Colour tokens

Stored as RGB channels so Tailwind can apply opacity (`bg-brand/10`). Dark mode
follows the OS (`prefers-color-scheme`), there is no manual toggle.

| Token | Light | Dark | Use |
|---|---|---|---|
| `--background` | 255 255 255 (white) | 15 23 42 (slate-900) | Page |
| `--foreground` | 15 23 42 (slate-900) | 226 232 240 (slate-200) | Body text |
| `--muted` | 241 245 249 (slate-100) | 30 41 59 (slate-800) | Subtle fills, hover, secondary buttons |
| `--muted-foreground` | 100 116 139 (slate-500) | 148 163 184 (slate-400) | Secondary text |
| `--card` / `--card-foreground` | white / slate-900 | slate-800 / slate-200 | Cards, panels |
| `--border` / `--input` | 226 232 240 (slate-200) | 51 65 85 (slate-700) | Hairlines, inputs |
| `--brand` | 15 118 110 (teal-700, AA on white) | 45 212 191 (teal-400) | Primary actions, links, active states, eyebrows |
| `--brand-foreground` | white | slate-900 | Text on brand |
| `--accent` | teal-700 | teal-300 | Accents |
| `--ring` | 20 184 166 (teal-500) | teal-400 | Focus rings |
| `--success` | emerald-700 | emerald-400 | |
| `--warning` | amber-700 | amber-400 | Also "simplified / exaggerated for visibility" notes |
| `--danger` | red-700 | red-400 | |
| `--info` | blue-700 | blue-400 | |

Tailwind names: `bg-background`, `text-foreground`, `bg-muted`,
`text-muted-foreground`, `bg-card`, `border-border`, `bg-brand`,
`text-brand`, `text-brand-foreground`, `ring-ring`, `text-success`, etc.

**Rules**
1. UI chrome uses tokens only. No `slate-*`, `teal-*`, `gray-*` or hex in
   components, except data-encoding colours (below).
2. Data-encoding colours (materials in 3D, map markers, chart series, logic
   HIGH/LOW) live in one palette module per domain and are checked in both
   themes. For 3D materials that module is `src/three/materials/materialLibrary.ts`.
3. Teal is the only brand hue. Status colours are for status, not decoration.

## 4. Typography

- **Sans:** system stack (`ui-sans-serif, system-ui, -apple-system, "Segoe UI",
  Roboto, …`). No web font is loaded, which keeps pages fast. Keep it.
- **Mono:** `ui-monospace, "SF Mono", "JetBrains Mono", Menlo, Consolas` for
  numbers with units, readouts, formulas, code.
- Antialiased, `text-rendering: optimizeLegibility`.

| Role | Classes (as used today) |
|---|---|
| Hero H1 | `text-4xl sm:text-5xl md:text-6xl font-bold tracking-tight` |
| Page H1 | `text-3xl sm:text-4xl font-bold tracking-tight` |
| Section H2 | `text-2xl font-semibold tracking-tight` (`ui/Section`) |
| Card title | `text-base font-semibold tracking-tight` |
| Eyebrow | `text-xs font-semibold uppercase tracking-[0.18em]` or `[0.2em]`, `text-brand` |
| Lead | `text-lg sm:text-xl text-muted-foreground` |
| Body | `text-sm` (most UI) / `text-base` (reading) |
| Caption, meta | `text-xs text-muted-foreground` |

`text-sm` (893 uses) and `text-xs` (482) dominate: the site is dense and
calm. New screens should follow that density.

## 5. Spacing, layout and shape

- **Container:** `ui/Container`, `max-w-content` (72rem) with horizontal
  padding; `size="prose"` for reading pages. Homepage hero uses `max-w-5xl`.
- **Vertical rhythm:** home sections `py-16 sm:py-20`; hero `py-20 sm:py-28`;
  inner pages `py-10` with `space-y-10` between blocks; section heading to
  content `space-y-6`.
- **Grids:** `gap-3`–`gap-6` for cards, `gap-5 lg:grid-cols-2/3` for hubs.
- **Radius:** `--radius` 0.625rem. `rounded-md` for buttons and inputs,
  `rounded-xl` for cards, `rounded-2xl` for large feature cards, `rounded-full`
  for pills and badges.
- **Elevation:** `shadow-card` at rest, `shadow-card-hover` on hover. Borders do
  most of the separation work; shadows stay faint.
- **Section separators:** `border-b border-border`, alternate bands with
  `bg-muted/30`.

## 6. Components

| Component | Spec |
|---|---|
| `Button` / `ButtonLink` | `rounded-md font-medium`; sizes `sm` h-8, `md` h-10, `lg` h-11; variants: **primary** `bg-brand text-brand-foreground`, **secondary** `bg-muted`, **outline** `border bg-transparent hover:bg-muted/60`, **ghost**, **danger**. Focus ring `ring-ring` with offset. |
| `Card` | `rounded-xl border bg-card shadow-card`; header/content padding `p-5`. Clickable cards: wrap in a link, `group-hover:border-brand/50`. Featured: `border-brand/40 bg-brand/5`. |
| `Badge` | `rounded-full px-2.5 py-0.5 text-xs font-medium`, tinted `bg-*/10 text-*`. Use for level (Beginner / Intermediate / Advanced), status, "Simplified model". |
| `Tabs` | Use for lab info panels (Overview / Structure / Try it / Specs). |
| `Section` | Title + description + "See all →" link in `text-brand`. |
| `Breadcrumbs` | Every inner page; also emits JSON-LD via `lib/seo`. |
| `Alert`, `EmptyState`, `ErrorState`, `Loading`, `Tooltip`, `Input`, `Select`, `SearchInput`, `FormulaBlock`, `VariableTable` | Reuse as-is. |
| Status pills | `industry/StatusBadge`, `opportunities/Badges` (evidence levels). |

## 7. Navigation styling

- Header: sticky, `h-16`, `border-b`, `bg-background/90 backdrop-blur`.
- Nav items: `rounded-md px-2.5 py-2 text-sm font-medium`; inactive
  `text-muted-foreground hover:bg-muted/60`; active `bg-muted text-foreground`
  with `aria-current="page"`.
- Mega menu: grouped columns with group titles, optional descriptions,
  "coming soon" entries shown greyed and never linked.
- Mobile (`< lg`): drawer with drill-down panels, same model (`nav-items.ts`).
- Utilities on the right: ⌘K search, Sign in / account menu.

## 8. Motion, texture and accessibility

- Motion is short and purposeful: `fade-in` 150 ms, colour transitions, the
  `.flow-rail` gradient drift for process direction. Everything honours
  `prefers-reduced-motion` (global rule).
- Texture: the hero's faint node grid (`radial-gradient` dots, 6 % opacity,
  brand colour). This is the approved "technical" motif; reuse it for lab
  backgrounds instead of inventing a sci-fi look.
- Focus: 2 px `ring` outline on every interactive element; skip link to
  `#main-content`.
- Contrast: brand teal-700 is AA on white; dark mode switches to teal-400.

## 9. Extending the system to the 3D lab

The lab must look like a Semitree page that happens to contain a 3D scene.

| Lab element | Today | Target (existing tokens) |
|---|---|---|
| Page chrome | Site header + a second dark "Semitree Lab" bar | Site header only. Lab title row uses page H1/eyebrow styles on `bg-background` |
| Side panels | `bg-slate-950 border-slate-800 text-slate-200` | `ui/Card`-style: `bg-card border-border text-card-foreground`, headings as card titles |
| Lab buttons, toggles, segmented controls | `LabButton` etc. with slate/teal hard-codes (`lab/engine/ui.tsx`) | Same components re-skinned: rest `outline`/`secondary`, active `bg-brand/10 text-brand border-brand/40`, focus `ring-ring` |
| Canvas background | `#070b14` near-black + dark grid, always | Theme-aware: light theme `muted` (slate-100) with a faint `border`-coloured grid; dark theme `background` (slate-900). Exposed as an engine `theme` port, not a hard-coded constant |
| Lights | Tuned for a dark backdrop | Two lighting presets (light / dark backdrop) chosen with the theme |
| Selection / hover | Teal hard-codes | `--brand` / `--ring` read from CSS variables |
| Material colours | `materialLibrary.ts` | Keep; they encode real materials. Check legibility on both backdrops |
| Readouts | Slate mono | `font-mono text-xs text-muted-foreground`, values in `text-foreground` |
| Fidelity notes ("Proportions indicative") | Amber hard-code | `Badge variant="warning"` + `text-warning` |
| Lab hubs | Plain lists, `text-teal-700` | `SectionHub`/`Card` grid like `/learn` |

**Status: done in R1 (2026-12-05).** Tokens `--lab-canvas`, `--lab-grid`,
`--lab-grid-section`; `useLabTheme()` passes them to `EngineViewport theme`.
New homepage sections reuse `HomeSection` (`src/components/home/HomeSection.tsx`),
the same frame as the existing home sections.

Implementation route (Roadmap R1): add `--lab-canvas`, `--lab-grid` tokens to
`globals.css` (derived from existing slate values, light and dark), pass them
into the engine through a `theme` prop on `EngineViewport` (the engine still
imports nothing from the site), re-skin `lab/engine/ui.tsx` and the chrome
components, and add a lint rule that bans raw palette classes in
`src/components/lab`.

## 10. Do and don't

**Do:** reuse `ui/*`; use tokens; keep `text-sm` density; use cards with thin
borders; label every simplified model; keep one wordmark; test light and dark.

**Don't:** introduce a new font, a new brand colour, a dark-only theme, glow
effects, gradient hero washes, icon-heavy sidebars that replace the header,
or copy the Learn Arduino palette, illustrations or layout chrome.
