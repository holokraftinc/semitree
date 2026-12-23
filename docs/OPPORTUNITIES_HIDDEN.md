# Opportunities section: hidden for now (2026-12-23)

The Opportunities section is temporarily off the website. Nothing was deleted:
pages, components, data files, tests, database tables, APIs and storage are as
they were. It is one build-time switch, `OPPORTUNITIES_ENABLED` in
`src/lib/features.ts`, off by default.

## Bring it back

1. Set `NEXT_PUBLIC_OPPORTUNITIES_ENABLED: "true"` in the build step of
   `.github/workflows/deploy.yml` (the line is there, commented out).
2. Push to main. The navigation, homepage blocks, footer group, pages, sitemap,
   search entries and in-page links all return, and `/projects/industry/`
   forwards to `/opportunities/` again.
3. The browser tests expect the section to be hidden: retire
   `npm run e2e:opportunities-hidden`, and take `/projects/industry/` out of the
   `GONE` list in `scripts/e2e/labs-projects-removed.e2e.cjs`.

Check the content before switching it on: student opportunities carry
deadlines and "checked on" dates (`src/lib/opportunities/student.ts`).

## While it is off

- **404 pages:** `/opportunities/`, `/opportunities/careers/`,
  `/opportunities/student/`, `/opportunities/problems/<slug>/` and
  `/projects/industry/`. The pages call `notFound()`, and
  `scripts/prune-hidden-pages.mjs` (postbuild) takes the exported files out of
  `out/`, so GitHub Pages answers with a real 404 status. There is no redirect:
  no other page replaces them.
- **Links:** header and mobile menu, footer group, homepage "Career and
  industry opportunities" and "Problems worth solving", and the links on the
  supply chain, ecosystem, article and submit pages are not rendered. Lesson
  pages list career roles as plain text.
- **Sitemap and search:** dropped by `isHiddenHref`.
- **Accounts:** a bookmark of a hidden page is kept, shown without a link. The
  "careers in India" goal suggests the India careers lesson instead.
- `/submit` (report an industry problem) is a separate page and stays.

## Data

`src/lib/opportunities`, `src/lib/careers` and `src/components/opportunities`
are unchanged. There is no migration.
