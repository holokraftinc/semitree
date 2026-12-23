# Semitree — Product Analytics

A lightweight, privacy-conscious analytics architecture for product decisions.
All events flow through one typed seam, `track()` in
[`src/lib/analytics.ts`](../src/lib/analytics.ts).

> The site loads Google Analytics (`GoogleAnalytics.tsx`), which counts page views by itself. Of the events below only
> the **Chip Lab discovery events** (`chip_lab_*`) are sent to it. All others stay in `window.dataLayer` and the dev log:
> they were never sent to a third party, and some hold what people typed into search.

## 1. Events

| Event | Payload | Fires when |
|-------|---------|-----------|
| `tool_opened` | `{ tool }` | a tool page mounts |
| `calculation_completed` | `{ tool }` | a calculator returns a result |
| `calculation_error` | `{ tool, field? }` | a calculation is rejected (invalid input / engine error) |
| `lesson_opened` | `{ lesson, level? }` | a lesson page mounts |
| `lesson_to_tool` | `{ lesson, tool }` | a user clicks a tool link from a lesson (Try-it / related tool) |
| `tool_to_lesson` | `{ tool, lesson }` | a user clicks a lesson link from a tool |
| `search_performed` | `{ query, results }` | a search settles (debounced) |
| `search_no_result` | `{ query }` | a search returns zero results |
| `resource_clicked` | `{ resource, kind? }` | a resource's outbound link is clicked |
| `directory_clicked` | `{ entry, type? }` | a directory listing's link is clicked |
| `newsletter_clicked` | `{ location? }` | the newsletter form is submitted |

The event names and payloads are the single source of truth in
`AnalyticsEventMap`; `track` is type-checked against it.

> Note: `resource_clicked` and `directory_clicked` are wired but only fire once
> resources have outbound URLs / the directory has listings (none yet — no data
> is fabricated).

### Chip Lab discovery (sent to Google Analytics)

| Event | Payload | Fires when |
|-------|---------|-----------|
| `chip_lab_nav_clicked` | `{ placement }`: header, menu, footer | a Chip Lab link in the navigation or footer is clicked |
| `chip_lab_explore_clicked` | `{ placement }`: home, lesson, learning_path, design_guide, explore, overview_hero | an "Explore" or "Try Chip Lab" link is clicked |
| `chip_lab_overview_viewed` | none | a signed-out visitor sees the overview at `/chip-lab/` |
| `chip_lab_sign_in_clicked` | `{ placement }`: home, overview_hero, overview_final | a Chip Lab "Sign in" button is clicked |
| `chip_lab_sign_in_started` | `{ method }`: google, email_code, phone_code, password | a sign-in is started from Chip Lab |
| `chip_lab_signed_in` | `{ method }` | that sign-in succeeded (matched in the same tab, within 30 minutes) |
| `chip_lab_first_opened` | none | an account opens the workspace for the very first time |

The funnel is overview viewed, sign-in clicked, sign-in started, signed in, first opened. An email **link** opened in
another tab isn't matched, so `chip_lab_signed_in` can be a little low. No event carries a name, address, design,
file or code, and the page address is sent without its query, which can hold a design's id. To see `placement` and
`method` in Google Analytics reports, add them there as event-scoped custom dimensions.

## 2. Product questions → events

| Question | Answered by |
|----------|-------------|
| Which tools are most used? | count `tool_opened` (and `calculation_completed`) by `tool` |
| Which tools are repeatedly used? | repeat `tool_opened` / `calculation_completed` per visitor over time |
| Which lessons drive calculator usage? | `lesson_to_tool` grouped by `lesson` |
| Which calculators drive learning? | `tool_to_lesson` grouped by `tool` |
| What are users searching for? | `search_performed.query` frequency |
| Which searches return nothing? | `search_no_result.query` frequency |
| Where is there friction? | `calculation_error` by `tool` / `field` |

## 3. Privacy

- **No personal data.** We send only the properties listed above — content
  slugs, search terms, and counts. No names, emails, or free-form PII.
- **No cookies, no fingerprinting, no user IDs** are set by this layer. (Google Analytics itself sets its own cookies.)
- **Search terms** are collected because "what are users searching for" is a core
  product question; they are user-entered topics, not identifiers.
- The email a visitor types into the newsletter form is **not** included in
  `newsletter_clicked` — only the fact that the form was submitted.

## 4. Sending more events

Every `track()` call goes through `send()` in `src/lib/analytics.ts`, the one place that decides what leaves the site.
Before letting another event through to Google Analytics, check that nothing in its payload was typed by a person,
and that the privacy page still describes what is sent.
