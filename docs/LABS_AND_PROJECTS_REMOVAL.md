# 3D Labs and Projects removal (2026-12-15)

The 3D Labs (`/lab`, `/labs`) and Projects (`/projects`) sections are no longer part of the site. Semitree now covers semiconductor lessons, guides, quizzes, glossary, tools, careers, opportunities and Chip Lab. Chip Lab (`/chip-lab`) is a separate product and is not affected: its editor, compiler, simulator, synthesis, gate diagram, saved designs ("projects" in Chip Lab's own sense) and the ten starter templates all stay.

## What was removed

Pages (deleted, so they return the 404 page): `/lab`, `/labs`, every 3D lab (`/labs/inside-a-chip`, `/labs/transistor`, `/labs/transistor-simulator`, `/labs/logic-gates`, `/labs/circuit-builder`, `/labs/cpu`, `/labs/manufacturing/{wafer,cross-section}`), the old `/lab/*` aliases (`/lab/chip`, `/lab/engine`, `/lab/electronics/*`, `/lab/manufacturing/{wafer,cross-section}`), `/projects`, `/projects/build/<id>`, `/projects/<tracker>` other than the two below, and the workspace pages `/dashboard/projects`, `/dashboard/explorations` and `/dashboard/library`. In the baseline build that was 66 pages under `/lab`, `/labs` and `/projects`, 54 of them in the sitemap.

Forwarded, because a real replacement exists (noindex page, canonical to the target, client-side redirect, since GitHub Pages cannot send a 301; map in `src/lib/removed/labs-and-projects.ts`, component `components/layout/MovedPage.tsx`):

| Old URL | Goes to |
| --- | --- |
| `/labs/manufacturing/`, `/labs/manufacturing/process/`, `/lab/manufacturing/`, `/lab/manufacturing/process/` | `/manufacturing/` |
| `/labs/manufacturing/<lesson>/` (14 lessons) | the matching `/manufacturing/<step>/` page (e.g. photolithography → lithography) |
| `/lab/packaging/` | `/semiconductors/packaging/` |
| `/projects/supply-chain-explorer/` | `/supply-chain/` |
| `/projects/manufacturing-tracker/` | `/manufacturing/` |
| `/projects/industry/` | `/opportunities/` (404 since 2026-12-23, while Opportunities is hidden: [OPPORTUNITIES_HIDDEN.md](OPPORTUNITIES_HIDDEN.md)) |

Everything else 404s; nothing is sent to the homepage by default.

Links and entry points: the "3D Labs" and "Projects" nav sections (desktop and phone), the footer, the homepage blocks FeaturedLabs and HandsOnProjects plus the hero and closing buttons, dashboard sections and tabs, the user menu "My chip library", "Try it in the lab" and lab-launch cards on lessons and quiz questions, lab links in the glossary, career "3D labs" and "Recommended projects", search entries, and the recommendations that pointed at projects.

Code: `src/app/{lab,labs,projects}` (old pages), `src/app/dashboard/{projects,explorations,library}`, `src/components/projects`, the lab hosts and their panels in `src/components/lab` (chip explorer, electronics, engine sandbox, manufacturing explorers, packaging, catalogue), `components/learn/LabLaunch`, `src/lib/projects/{build-projects,industry-problems,projects}`, `src/content/projects` (14 project templates), `src/lib/labs/{completion,electronicsGuide}`, `src/lib/learn/labContent`, `src/lib/india/chipConnections`, `src/lib/lab/{cpu,switching,fab/waferTest}`, the `NEXT_PUBLIC_LAB_ENABLED` flag, and the e2e suites for them (e2e:lab, e2e:chip, e2e:electronics, e2e:manufacturing, e2e:library). The quiz half of e2e:projects lives on as `e2e:quizzes`.

## What was kept on purpose

- The 3D engine (`src/three`) and model code: lesson quizzes still have "pick the part on the model" questions (`ModelPick`), and the seed generator reads model metadata.
- `useLabTheme`, `CrossSection`, `LogicSchematics`, `src/lib/lab/{logic,circuit,fab}`: used by lessons and the `/manufacturing` pages.
- `src/lib/labs/fabModules.ts` and quiz records: the `fab-*` quizzes still run on /quizzes.
- `chip/journey.ts`, `chip/persistence.ts`, `accountPersistence.ts`, `src/lib/supabase/explorations.ts`: old notes and bookmarks still show a readable name, and saves made in a browser before the removal can still be imported into an account (no data loss).
- `src/lib/projects/progress.ts` and `src/lib/supabase/projects.ts` (trimmed): the store format that the anonymous-work import reads.
- Lesson JSON still holds its old "activity" entries; they are simply not rendered.

## Database

No migration. Tables `project_templates`, `project_progress`, `saved_explorations`, `exploration_shares`, bookmarks and notes are untouched, and existing rows stay. `supabase/seed/course_content.sql` was regenerated and no longer upserts the 18 `project_templates` rows; it never deletes, so rows already in a hosted database stay until someone decides otherwise. Bookmarks and notes that point at a removed lab or project show their title with no link.

## SEO

Removed from the sitemap and search; the forwarding pages are noindex and excluded in `src/lib/seo-sitemap/routes.ts` (the routes test still fails on any unclassified page). robots.txt is unchanged (allows everything except the search index). Site description, homepage title and the share image (`public/og/semitree-learn-semiconductors.png`) no longer mention 3D labs. `isLabsOrProjectsHref` in `src/lib/features.ts` is part of `isHiddenHref`, so a stray link from the CMS or history is dropped from nav, sitemap and search.

## Tests

`npm run e2e:labs-projects-removed` (37 checks): menus, footer, homepage, phone and tablet menus, every forward, 23 old URLs 404, no built page links into a removed route, sitemap/search/robots, retained pages load without errors.
