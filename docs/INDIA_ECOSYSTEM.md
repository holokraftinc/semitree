# India ecosystem, careers and opportunities (Phase 11)

> **2026-12-08:** the Explore India and Industry website sections were removed (see `docs/RETIRED_SECTIONS.md`). `/industry/map/india/` and the "In India" block of the lesson panel are gone, and `e2e:india` was retired. Careers, student opportunities, industry projects and the data in `src/lib/india` stay.

Phase 11 joins the learning platform to the Indian semiconductor industry. Nothing existing was removed.

## Pages

| Route | What it does |
| --- | --- |
| `/industry/map/india/` | The existing India map, plus an explorer table below it. Filter by segment, status and state; search. Deep link: `?segment=osat#explorer`. |
| `/semiconductors/learn/<lesson>/` | Each lesson with an industry topic now ends with an "In industry" panel. |
| `/opportunities/careers/` | Nine roles, each with what they do, skills, learning path, 3D labs, projects and industry segments. |
| `/opportunities/student/` | Internships, workshops, hackathons, events, training, research programmes. |
| `/projects/industry/` | Five industry problems paired with educational projects, labs and lessons. |

## Data and where it lives

- `src/lib/india/ecosystem.ts`: states, facility projects (`INDIA_PROJECTS`), universities. Status is one of `operational`, `under-construction`, `announced`, `proposed`. A project carries `source` and `lastVerified`.
- `src/lib/india/explorer.ts`: builds one flat list for the explorer from facility projects, the verified company registry (sites in India) and the universities. Segments: fab, ATMP, OSAT, design centre, equipment, materials, research, startup. Nothing is added by hand here.
- `src/lib/india/learningLinks.ts`: `industryConnection(ref)` for a lesson ref. Profiles per learning category plus overrides for lithography, photoresist, packaging, RTL, synthesis, verification and physical design. It pulls the supply-chain stage, equipment categories (from the manufacturing process or the stage), global companies (registry), Indian entries (explorer) and career roles.
- `src/lib/careers/roles.ts`: the nine roles. A unit test checks that every lesson, project, lab, stage and segment named exists.
- `src/lib/opportunities/student.ts`: student opportunities. `verified: true` items have an official source and `lastVerified`. `verified: false` items are educational examples with no source and no dates. `stateOf()` works out open, closed, upcoming, ongoing and ended in India time, in the browser.
- `src/lib/projects/industry-problems.ts`: the five industry problems. A unit test checks every link.

## Rules the code enforces

- A facility project in the explorer must have an official https source and a `YYYY-MM-DD` verification date.
- A segment with no verified Indian entry shows an honest message, never a filler. Today: material suppliers and startups have none.
- No salary, stipend or vacancy text anywhere in roles or opportunities (tests scan for it).
- An educational example is never given a source, a date or a deadline, and is labelled "Educational example".
- No verified internship is listed, because none has been confirmed from an official source.

## Updating the data

1. Check the official source (ISM site, company or ministry page).
2. Change `status`, `summary`, `source` and `lastVerified` in `src/lib/india/ecosystem.ts`, or the company in `src/lib/industry/companies.ts`.
3. Add a student opportunity to `src/lib/opportunities/student.ts` only with an official URL and the date you checked it.
4. Run `npx vitest run` and `npm run e2e:india`.

## Verify

`npx vitest run src/lib/india src/lib/careers src/lib/opportunities src/lib/projects`, then `NEXT_PUBLIC_LAB_ENABLED=true npm run build && npm run e2e:india` (11 browser checks).
