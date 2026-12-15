# SEO and Google indexing

How Semitree tells search engines what to index, and how to keep it right as
content grows. Everything here is generated at build time (the site is a
static export on GitHub Pages: no server, no middleware, no runtime redirects).

## Pieces

| What | Where | Notes |
| --- | --- | --- |
| Sitemap | `src/app/sitemap.ts` → `/sitemap.xml` | Built from `sitemapRoutes()` |
| Indexable URL list | `src/lib/seo-sitemap/routes.ts` | Generated from the content registries (lessons, quizzes, tools, projects, labs, topics). New items appear automatically. |
| lastmod | `src/lib/seo-sitemap/lastmod.ts` | Last git commit touching the page's sources, or an article's own updated date. Omitted (never guessed) without full git history; the deploy job checks out `fetch-depth: 0`. |
| robots.txt | `src/app/robots.ts` → `/robots.txt` | Allows everything except `/search-index.json` and declares the sitemap. Private pages are **not** disallowed, so Google can read their `noindex`. |
| Metadata | `pageMeta()` in `src/lib/seo.ts` | Title, description, canonical (trailing slash), Open Graph, Twitter, optional `noindex`. Title template `"%s \| Semitree"`. |
| Homepage metadata + WebSite/Organization JSON-LD | `src/app/page.tsx` | Only on the homepage. |
| Breadcrumbs | `src/components/ui/Breadcrumbs.tsx` | The visible trail also emits its `BreadcrumbList`, so the two always match. Don't add a second one. |
| Social image | `public/og/semitree-learn-semiconductors-3d-labs.png` (1200×630) | Default for every page. `public/og.png` (old tagline) is kept for links already shared. |
| Logo | `public/semitree-logo.png` (512×512) | The site icon, used as Organization `logo`. |
| Audit | `npm run seo:audit` (after `npm run build`) | Checks the exported HTML. Exits 1 on any error. |
| Route classification test | `src/lib/seo-sitemap/routes.test.ts` | Fails if a new `page.tsx` is neither in the sitemap nor in `SEO_EXCLUDED_ROUTES`. |

## Adding a page

- A new lesson, quiz, tool, project, topic or lab module in an existing
  registry: nothing to do. It gets a sitemap entry, metadata and breadcrumbs
  from the shared page template.
- A new route folder: give it `export const metadata = pageMeta({...})` (or
  `generateMetadata`), one `<h1>`, `<Breadcrumbs>` if nested, then add it to
  `sitemapRoutes()` **or** to `SEO_EXCLUDED_ROUTES` with the reason. The unit
  test makes you choose.
- A private page (anything signed-in): put it under `/account/` or
  `/dashboard/` (their layouts set `noindex`), or pass `noindex: true` to
  `pageMeta`, and list it in `SEO_EXCLUDED_ROUTES`.

## Structured data in use

| Type | Pages | Source |
| --- | --- | --- |
| WebSite, Organization | Homepage | `webSiteLd`, `organizationLd` |
| BreadcrumbList | Every page with a visible breadcrumb trail | `Breadcrumbs` |
| LearningResource | Lessons (lesson), quizzes (quiz), build projects (project) | `learningResourceLd` |
| Course | Learning-path category pages (ordered free lessons, provider Semitree) | `courseLd` |
| DefinedTerm | Concept / glossary / material topic pages | `definedTermLd` |
| SoftwareApplication | Calculators (free, browser) | `softwareApplicationLd` |
| ItemList | Labs hub, manufacturing and supply-chain overviews | `itemListLd` |
| BlogPosting | Articles (only when Insights is switched on) | `articleLd` |

Rules: describe only what the page shows. No ratings, reviews, prices (other
than the free calculators' existing `price: 0`), authors, dates or course
statistics are stated. Quiz questions and answers never go into metadata or
JSON-LD. No `VideoObject` until a real video is published on a page.

## Kept out of the index

`noindex` and not in the sitemap: `/account/*` (sign-in, sign-up, callback,
onboarding, settings, password reset), `/dashboard/*` (workspace, notes,
explorations, library, learning progress, projects, quizzes, bookmarks),
`/profile/`, `/unsubscribe/`, `/tools/preview/`, `/lab/engine/`, `/labs/`,
the retired Explore India and Industry URLs, and Insights/newsletter while
their flags are off. Old `/lab/...` lab URLs and `/semiconductors/learn/quiz/<id>/`
are crawlable aliases whose canonical is the main URL.

Signed-in data lives in Supabase behind row-level security; robots.txt and
`noindex` are not what protects it. Note that with a static export, lesson,
quiz and lab code ships in public JS bundles (see docs/ACCESS_CONTROL_POLICY.md
if the login-first work is resumed); when labs or projects become login-only,
move their routes from `sitemapRoutes()` to `SEO_EXCLUDED_ROUTES` and give
them `noindex` in the same change.

## Hosting settings (GitHub Pages and DNS, not code)

Checked on 2026-12-09 from a browser:

- `http://www.semitree.in/…` → `http://semitree.in/…` (www to apex works).
- `http://semitree.in/…` is served over plain HTTP with **no redirect to
  HTTPS**. Fix: repository **Settings → Pages → Enforce HTTPS** (tick it; if it
  is greyed out, remove and re-add the custom domain `semitree.in` and wait for
  the certificate).
- `https://www.semitree.in/` did not load. GitHub Pages issues the
  certificate for `www` only when `www` is a `CNAME` to
  `holokraftinc.github.io` in DNS. Check that record, then re-save the custom
  domain in Pages settings.
- Folder URLs without a trailing slash get a 301 to the slash form from
  GitHub Pages; all internal links and canonicals already use the slash form.
- Unknown URLs return HTTP 404 with `404.html`.

## Google Search Console

Nothing has been submitted yet; these steps are yours to do.

1. Open https://search.google.com/search-console and choose **Add property →
   Domain**, enter `semitree.in`.
2. Google shows a TXT record (`google-site-verification=…`). Add it at your
   DNS provider for `semitree.in`, wait a few minutes, then click **Verify**.
   This covers http/https and www/non-www at once and needs no code change.
   - Only if you choose the **URL prefix** property with the HTML tag method
     instead: copy the `content` value of the tag Google gives you, add it as
     repository secret `NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION`, and add
     `NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION: ${{ secrets.NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION }}`
     to the build step env in `.github/workflows/deploy.yml`. The layout renders
     the meta tag only when it is set.
3. **Sitemaps** → enter `sitemap.xml` (full URL `https://semitree.in/sitemap.xml`)
   → **Submit**. Status should become "Success" with ~395 discovered URLs.
4. **URL Inspection**: paste a URL such as
   `https://semitree.in/semiconductors/learn/finfet/`, then **Test live URL**
   to see the rendered page as Googlebot.
5. For important pages that changed, click **Request indexing** (there is a
   daily quota). Good first picks: `/`, `/semiconductors/learn/`,
   `/semiconductors/learn/category/fundamentals/`, `/lab/`, `/projects/`,
   `/quizzes/`, `/opportunities/careers/`, `/semiconductors/glossary/`.
6. Over the next weeks watch **Pages** (indexing report). Private pages showing
   "Excluded by 'noindex' tag" is expected and correct.

Indexing is decided by Google and can take days to weeks. The Indexing API is
only for job postings and livestreams, so it is not used.

## Checks to run

```bash
npm run typecheck && npm run lint && npm test
NEXT_PUBLIC_LAB_ENABLED=true npm run build
npm run seo:audit            # add --json report.json for the full per-page report
xmllint --noout out/sitemap.xml
```

Note (2026-12-15): the 3D Labs and Projects sections were removed; see [LABS_AND_PROJECTS_REMOVAL.md](LABS_AND_PROJECTS_REMOVAL.md).
