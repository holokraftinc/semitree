# Quizzes behind sign-in, quiz attempt tracking and signup location

Built 2026-12-16. This covers four changes: every quiz now needs a Semitree account, quizzes are graded on the server, students get a quiz history, and an approximate signup location is recorded with consent.

Nothing here adds a second login. It reuses the existing Supabase Auth with Google sign-in (docs/ACCOUNTS.md), the existing profile row, and the existing GitHub Pages hosting.

## 1. What changed for students

| Before | After |
| --- | --- |
| Anyone could open `/quizzes/` and play a quiz | `/quizzes/` and `/quizzes/<id>/` send signed-out visitors to the sign-in page with `?next=` set, and bring them back to the same quiz after sign-in |
| Questions, answers and explanations were inside the page HTML | The page only holds the quiz title and question count. Questions arrive from the database after sign-in, and answers only come back after submission |
| The browser graded the quiz and saved a score | The browser sends answers. The database grades them, counts correct, incorrect and unanswered questions, and times the attempt with its own clock |
| A result overwrote the last one | Every attempt is its own row, kept for good |
| History showed browser-graded results only | `/dashboard/quizzes/` shows every attempt, the best and latest score per quiz, totals and an average, and each result can be opened again |

The old quiz URLs under `/semiconductors/learn/quiz/<id>/` now forward to `/quizzes/<id>/`.

Inline knowledge checks inside lessons are part of the lesson content and stay public. They never saved anything.

## 2. Protected routes

| Route | Protection |
| --- | --- |
| `/quizzes/` | `QuizAccess` (sign-in required, onboarding finished) |
| `/quizzes/<id>/` | `QuizAccess` around `ServerQuizPlayer` |
| `/semiconductors/learn/quiz/` | `QuizAccess` |
| `/semiconductors/learn/quiz/<id>/` | Forwards to `/quizzes/<id>/` |
| `/dashboard/quizzes/` | Dashboard sign-in guard (unchanged) |
| `/dashboard/quizzes/attempt/?id=` | Dashboard sign-in guard, reads only the student's own attempt |

When accounts are switched off (`NEXT_PUBLIC_ACCOUNTS_ENABLED` not set), quiz pages show a short "quizzes are unavailable" note instead of questions.

Chip Lab authentication is unchanged.

### Why the database is the real lock

The site is a static export, so a page guard only decides what the browser shows. The lock that matters is in Postgres:

- `quizzes` can no longer be read by `anon`. The policy is now `quizzes: published, signed in`.
- `quiz_answer_keys` has no client grants at all, as before.
- Students cannot insert, update or delete `quiz_attempts` or `quiz_attempt_answers`. Only the security definer functions below write them.
- `scripts/security/quiz-leak-check.mts` (`npm run quiz:leak-check`) scans the built `out/` folder and fails if any quiz explanation or worked answer appears in a page.

## 3. Schema (migration 17, `supabase/migrations/20261216001700_quiz_tracking.sql`)

### `quizzes`
- New column `version` (starts at 1). It goes up by one whenever the questions, the time limit or the answer key change, through triggers `bump_quiz_version` and `bump_quiz_version_from_key`.

### `quiz_attempts` (existing table, extended)

| Column | Meaning |
| --- | --- |
| `status` | `in_progress`, `completed`, `abandoned` or `failed` |
| `quiz_title`, `quiz_version` | What the student saw when they started |
| `started_at`, `submitted_at`, `completed_at` | Server times |
| `duration_seconds` | `submitted_at - started_at`, from the server clock |
| `score`, `total_marks`, `total_questions` | Set by the grader |
| `correct_answers`, `incorrect_answers`, `unanswered_questions` | Set by the grader |
| `percentage` | numeric(5,2) |
| `timed`, `timed_out` | Timed mode, and whether the server saw the attempt run over the limit plus 60 seconds of grace |

Older rows were marked `completed`, and their counts were filled in from the stored results. Checks make sure a completed attempt has a result, and that the counts add up.

### `quiz_attempt_answers` (new)
One row per question per attempt: `attempt_id`, `user_id`, `question_id`, `selected_answer` (jsonb), `is_correct`, `marks_awarded` and `submitted_at`, unique on (attempt, question). Students can only read their own rows.

### `student_locations` (new, one row per user)
`consent` (`granted` or `declined`), `consent_at`, `consent_version`, `country`, `country_code`, `region`, `city`, `timezone`, `location_source` (`ip_geolocation` or `user_corrected`), `location_collected_at` and `lookup_status` (`ok`, `not_found` or `failed`). A declined row must be empty. There are no latitude or longitude columns and no IP address column.

It is a separate table rather than more `profiles` columns, so that no profile is duplicated, the profile update path cannot change it, and it can be deleted on its own.

## 4. Functions

| Function | Who can call it | What it does |
| --- | --- | --- |
| `start_quiz_attempt(quiz_id, fresh default false)` | signed in | Closes the student's attempts open longer than 24 h as `abandoned`, resumes an open attempt of the same quiz version (unless `fresh`), or creates one. Returns the attempt id, start time and the questions without answers |
| `submit_quiz_attempt(attempt_id, answers, timed default false)` | signed in, owner | Grades on the server, writes answer rows and returns the review. A second submit returns the same result with `duplicate: true` and never grades twice |
| `get_quiz_attempt_result(attempt_id)` | signed in, owner | The review for a completed attempt: each question, the student's answer, the right answer and the explanation |
| `submit_quiz_attempt(quiz_id, answers, seconds)` | signed in | The older one-step call, kept working. It now grades through the same code and stores a full attempt |
| `set_location_consent(choice, version)` | signed in | Records Allow or Continue without sharing. Declining clears any stored location |
| `correct_my_location(code, country, region, city)` | signed in, consent granted | Lets a student fix the place we recorded |
| `record_ip_location(...)` | `service_role` only | Used by the Edge Function. Keeps the first snapshot unless asked to refresh |
| `export_my_data()` | signed in | Now also returns quiz answers and the location row |

Rate limits (through `private.add_rate_limit` from migration 16): start 120 per hour, submit 240 per hour, consent 30 per hour, correction 30 per hour. The old one-step submit keeps its 30 per hour.

The view `quiz_attempt_summary` (security invoker, so RLS applies) gives each student's attempts, completed count, best and latest percentage per quiz.

## 5. Analytics (`reporting` schema)

There is no admin dashboard in the site, so none was added. The `reporting` schema is not exposed through the API. Its views are for the Supabase SQL Editor (the project owner) only:

`quiz_overview`, `quiz_totals`, `quiz_performance_by_month`, `students_by_country`, `students_by_region`, `students_by_city`, `quiz_students_by_region`, `registrations_by_month_and_country` and `location_consent`.

All of them are aggregates. Any group with fewer than 5 students (`reporting.min_group()`) is hidden or folded into "Other". Example:

```sql
select * from reporting.students_by_region order by students desc;
select * from reporting.quiz_overview;
```

## 6. Signup location

### Flow
1. After a student signs in and finishes onboarding, a card at the bottom of the page shows the disclosure text below, with two buttons: **Allow** and **Continue without sharing**. Existing students see the same card on their next visit. Nothing is collected before they answer, and declining never blocks anything.
2. **Allow** saves consent with `set_location_consent('granted', 1)`, then calls the `capture-location` Edge Function.
3. The Edge Function checks the sign-in token, checks consent, reads the visitor's IP from the request headers (`cf-connecting-ip`, then the last `x-forwarded-for` entry, then `x-real-ip`), skips private or reserved addresses, and asks the geolocation provider for the approximate place. It saves only country, region, city and timezone through `record_ip_location`. The IP address is never stored or returned.
4. If the lookup fails, the location stays empty with `lookup_status = failed`.
5. The location is a snapshot taken at registration. It is never updated silently. Under **Account settings > Location** the student can refresh it once a day, correct it, or withdraw consent (which deletes it).

Disclosure text (in `src/lib/location.ts`):

> Semitree collects your approximate location, such as your country, state/region, and city, from your network/IP address when you create an account. We use this information to understand where our learners are located, improve regional learning resources, and generate aggregated analytics. We do not collect your precise GPS location.

### Geolocation provider and cost

The default is **MaxMind GeoLite2 City web service**: free, up to 1,000 lookups a day, and it needs a free MaxMind account. Pricing and limits can change, so check the MaxMind site before relying on them. One lookup happens per consenting student, plus at most one refresh a day each, so 1,000 a day is plenty for now. If signups grow past that, switch to MaxMind GeoIP2 City (paid, per lookup) by changing only the secrets.

Also supported: `GEO_PROVIDER=ipinfo` (IPinfo API with a token) and `GEO_PROVIDER=none` (consent is recorded but no lookup is made).

### Edge Function secrets

Set these in Supabase (Project Settings > Edge Functions > Secrets), never in the site's environment:

| Secret | Needed for | Value |
| --- | --- | --- |
| `GEO_PROVIDER` | always | `maxmind` (default), `ipinfo` or `none` |
| `MAXMIND_ACCOUNT_ID` | maxmind | From the MaxMind account page |
| `MAXMIND_LICENSE_KEY` | maxmind | A license key created in the MaxMind account |
| `IPINFO_TOKEN` | ipinfo | IPinfo access token |
| `ALLOWED_ORIGINS` | optional | Comma list. Default `https://semitree.in,https://www.semitree.in` |

`SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` are provided to Edge Functions by Supabase automatically. The service role key is never in the site's code or build.

Deploy (from the repository root on the Mac, with the Supabase CLI logged in):

```sh
supabase functions deploy capture-location --project-ref attmgzuwwedbbctgarau
supabase secrets set --project-ref attmgzuwwedbbctgarau GEO_PROVIDER=maxmind MAXMIND_ACCOUNT_ID=... MAXMIND_LICENSE_KEY=...
```

Keep "Verify JWT" on for the function (the default).

GeoLite data is licensed by MaxMind, and their terms ask for attribution. The privacy page (`/privacy/`) names MaxMind as the provider.

## 7. Privacy and retention

- Disclosure and an explicit choice before any lookup. Consent version, time and choice are stored.
- Decline, change, correct or delete at any time from Account settings. Deleting the account deletes the location row, attempts and answers through foreign keys.
- Retention: quiz attempts and the location row are kept while the account exists. Rate-limit and security records (with hashed IPs only) are kept 90 days, as before.
- Only the project owner can see the `reporting` views, through the SQL Editor. Students can read only their own rows.
- A privacy notice is at `/privacy/` and linked from the footer.

This is engineering work, not legal advice. Before launch, a qualified professional should review the notice, consent flow and retention under India's Digital Personal Data Protection Act, 2023 and its Rules. This project does not claim compliance.

## 8. Manual setup (in order)

1. In the Supabase SQL Editor, run `28_quiz_tracking.sql` (migration 17), then `29_verify_quiz_tracking.sql`. Every line should read OK. Copies are in the project files under `quiz-tracking/sql/`.
2. Create a free MaxMind account and a license key.
3. Deploy the `capture-location` Edge Function and set its secrets (section 6).
4. Merge the pull request so the new pages go live. Do this only after step 1, because the new quiz pages call the new functions.
5. On the live site, sign in with Google, take a quiz, check `/dashboard/quizzes/`, then Allow location and check Account settings > Location.

Until step 3 is done, Allow still records consent, and the settings page shows that no place was found.

## 9. Tests

| Command | What it checks |
| --- | --- |
| `npm run db:test` | Migrations, seed, verify files and SQL tests 001 to 011. Test 011 covers visitors, start, resume, fresh start, abandoning, no direct writes, grading, duplicate submit, retries, server timing, version bumps, isolation between students, the location consent flow and the reporting views |
| `npx vitest run` | Unit tests, including the Edge Function's IP and provider parsing (`supabase/functions/_shared/*.test.ts`) and quiz history maths |
| `npm run build:accounts-e2e && npm run e2e:quiz-tracking` | 31 browser checks: sign-in redirect and return, every one of the 30 quizzes, every question kind, scoring, retry, history, reopening a result, location Allow, decline and correction, phone layout |
| `npm run quiz:leak-check` | No quiz answers in the built pages |

## 10. Known limits

- The page guard runs in the browser on a static site. The questions and answers are protected by the database, but the quiz titles and question counts are still in the public HTML.
- Search engines will no longer see quiz questions, so quiz pages may rank lower. They stay in the sitemap.
- The IP address comes from request headers set by Supabase's edge. A visitor behind a VPN or mobile network may be placed in another city or state. City-level results are often wrong for Indian mobile networks.
- Results saved before this change (browser-graded, in `learning_activity`) show under "Earlier results" and are not re-graded.
- If a quiz is edited later, an older attempt's review shows the current question text with the student's saved answer.
- `QuizRunner.tsx` and `useAttempts.ts` are no longer used. They are kept, not deleted.
