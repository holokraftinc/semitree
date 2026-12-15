# Microfluidics removal (2026-12-13)

Microfluidics was Semitree's original subject. It is no longer part of the site. Semitree now covers semiconductor learning, 3D labs, projects, quizzes and opportunities only.

## What was removed

Routes (pages deleted, so they return the 404 page): `/learn/microfluidics`, `/learn/<lesson>` (10 lessons), `/concepts/<term>` (22 terms), `/tools/<calculator>` (7 calculators), `/tools/preview`, `/resources`, `/directory`, `/hub`.

Forwarded (noindex page, canonical to the replacement, client-side redirect because GitHub Pages cannot send a 301): `/tools` to `/semiconductors/tools/`, `/tools/unit-converter` to `/semiconductors/tools/unit-converter/`, `/concepts` to `/semiconductors/glossary/`. Component: `components/layout/MovedPage.tsx`.

Code: `src/lib/data` (lessons, glossary, tools, curriculum, learn-nav, samples, resources, directory, graph, types), `src/lib/calculations` engines (reynolds, hydraulicDiameter, pressureDrop, flowResistance, diffusionTime, poissonLoading, syringePump, unitConversion), `src/lib/knowledge/microfluidics.ts`, `src/components/tools/calculators`, QuickStart/ToolCard/ToolsExplorer/ToolSeo, `components/concepts`, `components/hub`, `components/learn/LessonView*`, the old homepage blocks (Hero, PlatformHero, LearnFromZero, PopularTopics, PopularTools, LearnToCalculate, ResearchResources), `public/files/*.pdf` cheat sheets, `scripts/generate-cheatsheet.mjs`, and the planning document `Microfluidics_Tools_and_Learning_Site_Plan.md`.

## What was kept on purpose

- The shared calculator shell, result card, number fields, units registry and `Quantity` types, because the semiconductor calculators use them.
- The 3D engine and every semiconductor lab. There were no Microfluidics-specific 3D models, scenes or textures in the repo.
- The `/learn` hub (now semiconductor only), the access rules (public 3D trial, two public beginner projects) and all Supabase code.
- The WordPress plugin category names in `cms/` (see below).

## Guard rails

`isMicrofluidicsHref` in `src/lib/features.ts` is part of `isHiddenHref`, so any stray link (CMS content, history) is dropped from nav, sitemap and search. `/learn` itself is not affected.

## Database

The repo's migrations and seed files contain no Microfluidics content, so no migration is needed. Existing `learning_progress` rows with `module_id = 'microfluidics'` are left in place (no data loss, no foreign keys) and are simply hidden from the dashboard and learning pages. Bookmarks or notes that point at removed lessons resolve to a readable title and may link to a 404 page.

## WordPress (cms.semitree.in)

Not in this repo. If the WordPress site has Microfluidics posts or categories (the plugin seeds Microfluidics Fundamentals, Lab-on-Chip, Microfluidic Devices, Microfluidic Manufacturing), unpublish them there. Insights are hidden by flag today, so nothing shows on the site meanwhile.

Note (2026-12-15): the 3D Labs and Projects sections were removed; see [LABS_AND_PROJECTS_REMOVAL.md](LABS_AND_PROJECTS_REMOVAL.md).
