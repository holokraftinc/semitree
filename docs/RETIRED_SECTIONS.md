# Retired sections: Explore India and Industry (2026-12-08)

The Explore India and Industry sections were removed from the website so it
focuses on Learn, 3D Labs, Projects, Quizzes and Opportunities.

## Routes

Every old URL still builds as a small static page (`components/layout/RetiredSection.tsx`)
that is `noindex` and forwards to `/` (a visible link is the no-JS fallback):
`/india`, `/india/states/<slug>`, `/industry`, `/industry/companies`,
`/industry/companies/<slug>`, `/industry/map`, `/industry/map/india`,
`/companies`, `/suppliers`, `/ecosystem`, `/events`, `/events/semicon-india-2026`,
`/semiconductors/testing/india`.

`RETIRED_PREFIXES` in `src/lib/features.ts` lists them. `isHiddenHref` and
`visibleLink` treat them as hidden, so nav, footer, sitemap, search index,
related rails and tool pages drop links to them. `components/ui/MaybeLink`
shows a company name as plain text where its page used to be.

## Kept on purpose

- Data and services: `src/lib/india`, `src/lib/industry`, `src/lib/graph`,
  `src/lib/knowledge/supply-chain*`. Opportunities, Projects, careers, the
  Inside a Chip lab "India" tab and search still use them. No database table,
  migration, seed or API was touched.
- `/supply-chain`, `/semiconductors/ecosystem`, `/projects/industry` and the
  research trackers under `/projects/*`: learning and Projects content.
- The "India's semiconductor ecosystem" learning path and lessons.

## Checks

`npm run e2e:retired` (after `NEXT_PUBLIC_LAB_ENABLED=true npm run build`).
`e2e:india` was retired with the India explorer.

Note (2026-12-15): the 3D Labs and Projects sections were removed; see [LABS_AND_PROJECTS_REMOVAL.md](LABS_AND_PROJECTS_REMOVAL.md).
