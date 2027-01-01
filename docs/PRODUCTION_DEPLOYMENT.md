# Putting the college platform live

Everything in one place, in the order to do it. Checked on 1 January 2027. What works and what doesn't: [PRODUCTION_READINESS.md](PRODUCTION_READINESS.md).

* Supabase project: `attmgzuwwedbbctgarau`. Below, **Dashboard** is `https://supabase.com/dashboard/project/attmgzuwwedbbctgarau`.
* **Never paste a key, token or password into the repository, a pull request, an issue or a chat.** Each step says where a secret goes. What belongs to
  `NEXT_PUBLIC_…` is public for everybody who opens the site.

## Who does what

| Done in the repository | Needs your sign-in |
|---|---|
| Code, migrations, rollbacks, verify scripts | Running SQL in the project (steps 1 to 3) |
| Edge Function `academic-mail` | Resend account, DNS records, deploying the function (step 5) |
| The worker, its image, its systemd file | Renting the machine and installing it (step 6) |
| The site's build and deployment | Merging, HTTPS in GitHub Pages, the switch (steps 7 and 8) |
| Automatic tests | Trying it on the live site (step 9), the lawyer, contracts |

Order matters: **database, then sign-in and email, then worker, then code, then the switch.** Until step 8 no visitor sees anything of the college platform.

## State of the live site, seen from outside on 1 January 2027

Without signing in one can see whether a table exists, not what is in it.

| What | State |
|---|---|
| Migrations 1 to 24 | There, except **10** (`project_progress` is missing) |
| Migration 25 (Mac synchronisation, PR #48) | Not there. Not needed for colleges |
| Migrations 26 to 35 (college platform) | **Their tables and functions are there**, so they seem to have been run already. The verify scripts in step 2 tell for certain |
| Migration 36 | Not there yet |
| Lessons and quizzes (seed) | Empty, so the public quizzes most likely don't work |
| Confirm email; Google sign-in | On; on |
| Edge Functions | None is deployed |
| `http://semitree.in` | Answers without going to https |
| `/college/` | 404, as intended while the switch is off |

---

## 1. Backup

1. **Dashboard → Organization → Billing.** Plan **Pro** before the first college. The free plan has no automatic backups, and pauses a project after about a week with little use.
   *Check:* **Dashboard → Database → Backups** lists a backup of the last day.
2. Make your own copy now, before the SQL: the commands are in [BACKUP_AND_RECOVERY.md](BACKUP_AND_RECOVERY.md), "Your own backup".
   *Stored:* encrypted, outside the repository. *Check:* `data.sql` isn't empty.

## 2. Database

**Dashboard → SQL Editor → New query.** Paste one file, **Run**, then the next. Each file is one transaction: after an error nothing of it stays.
The same files, numbered in this order, are in the project's Library under `academic-platform-phase-9/all-sql/`.

**2a. What is there already.** Run `supabase/verify/verify_production_readiness.sql`. It changes nothing.

* Row 2 says `OK` or lists the missing tables. Expected today: `but not project_progress`.
* Then run the verify file of each phase (third column below). A phase whose rows all say OK is done; **don't run its migration again** (it would stop with an error and change nothing).

**2b. Run what is missing,** from top to bottom:

| # | File in `supabase/migrations/` | Verify file in `supabase/verify/` |
|---|---|---|
| 10 | `20261205001000_project_progress.sql` | |
| 26 | `20261231002600_academic_institutions.sql` | |
| 27 | `20261231002700_academic_courses.sql` | |
| 28 | `20261231002800_academic_activities.sql` | `verify_academic_platform.sql` |
| 29 | `20261231002900_college_onboarding.sql` | `verify_college_onboarding.sql` |
| 30 | `20261231003000_course_classrooms.sql` | `verify_course_classrooms.sql` |
| 31 | `20261231003100_verilog_assignments.sql` | `verify_verilog_assignments.sql` |
| 32 | `20261231003200_automatic_evaluation.sql` | `verify_automatic_evaluation.sql` |
| 33 | `20270101003300_course_quizzes.sql` | `verify_course_quizzes.sql` |
| 34 | `20270101003400_examinations.sql` | `verify_examinations.sql` |
| 35 | `20270101003500_gradebook.sql` | `verify_gradebook.sql` |
| 36 | `20270101003600_production_readiness.sql` | `verify_production_readiness.sql` |

**2c. Lessons and quizzes.** Run `supabase/seed/course_content.sql`. It can be run again without harm.

*Check:* `verify_production_readiness.sql` has no `FAIL`. Two rows may still say `TO DO`: the administrator (step 3) and the worker (step 6).
The exact situation above (everything but 10, then 36, 10 and the seed) was rehearsed on a copy and ends like this.

**Don't use the GitHub workflow "Apply database migrations" or `supabase db push` for this.** They go by the project's list of applied migrations. Files run in the SQL
Editor aren't in it, so they would be tried again.

## 3. Platform administrator

Who may approve colleges. **SQL Editor**, with the address you sign in to Semitree with (the account must exist):

```sql
insert into private.platform_admins (user_id) select id from auth.users where email = 'you@example.com' on conflict do nothing;
select u.email from private.platform_admins a join auth.users u on u.id = a.user_id;
```

*Check:* the second line shows your address. After step 8 `https://semitree.in/college/review/` opens for you and for nobody else.
Turn on two-factor sign-in for the Supabase, GitHub, Resend and domain accounts: whoever has the dashboard can read everything.

## 4. Sign-in

| Dashboard page | Value | Check |
|---|---|---|
| **Authentication → URL Configuration** | Site URL `https://semitree.in`; Redirect URLs `https://semitree.in/**` and `https://www.semitree.in/**` | Sign in with Google on the site and land on the page you came from |
| **Authentication → Sign In / Providers → Email** | Confirm email: on (it is). Email OTP expiration: 600 | A new account has to confirm first |
| **Authentication → Email Templates → Magic Link** | Contains `{{ .Token }}` | The email for "Email me a code" shows a code |
| **Authentication → Emails → SMTP Settings** | Enable custom SMTP. With Resend: host `smtp.resend.com`, port `465`, user `resend`, password = an API key from step 5; sender `no-reply@semitree.in`, name `Semitree` | Sign up with an address that isn't yours or your team's; the email arrives |
| **Authentication → Rate Limits** | Emails sent per hour: at least the number of students who sign up in one class, for example 200 | Same page after saving |

**The sender matters most.** Supabase's own sender writes only to members of your Supabase team, 2 emails an hour. Without your own, students can't create accounts with an email address; only Google works. I can't see from outside whether it is set up. The password is stored only in that
dashboard field. An invitation counts for the **address it was sent to**, so students must sign in with exactly that one.

## 5. Email of the college platform

Without it everything else works: pages show links to copy, and an import offers them as a file.

1. **resend.com → Domains → Add Domain**: `semitree.in`. Add the DNS records it shows at your domain's provider (**DNS → Manage records**). *Check:* Resend says "Verified".
   The website's own records (A, AAAA, CNAME `www`, `cms`) stay as they are. If an SPF record exists for the same name, join them into one.
2. **resend.com → API Keys → Create API Key**: permission "Sending access", domain `semitree.in`. Make one key for this function and one for step 4. Copy it once.
3. Store it: **Dashboard → Edge Functions → Secrets → Add new secret**

   | Name | Value |
   |---|---|
   | `RESEND_API_KEY` | the key (secret) |
   | `ACADEMIC_MAIL_FROM` | `Semitree <colleges@semitree.in>` |
   | `SITE_URL` | `https://semitree.in` |
   | `ALLOWED_ORIGINS` | `https://semitree.in,https://www.semitree.in` |

   `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` are there by themselves. Never add the second one anywhere else.
4. Deploy, in Terminal in the repository's folder, after the code of step 7 is on your computer:

   ```bash
   npx supabase login
   npx supabase functions deploy academic-mail --no-verify-jwt --project-ref attmgzuwwedbbctgarau
   ```

   `--no-verify-jwt` is right: the function itself asks who is calling.
   *Check:* this prints `401` (not 404):

   ```bash
   curl -s -o /dev/null -w "%{http_code}\n" -X POST https://attmgzuwwedbbctgarau.supabase.co/functions/v1/academic-mail -H 'Origin: https://semitree.in' -H 'content-type: application/json' -d '{}'
   ```
5. Resend's free plan: 100 emails a day, 3,000 a month (checked 31 December 2026), sign-in emails included if they use it too. A class of 200 needs a paid plan, or the file with links.

The other two functions (`capture-location`, `chip-lab-git`) aren't needed for colleges: [QUIZ_TRACKING_AND_LOCATION.md](QUIZ_TRACKING_AND_LOCATION.md), [CHIP_LAB_GIT.md](CHIP_LAB_GIT.md).

## 6. Evaluation worker

Runs students' code, away from the database and the site. Without it code waits in the queue and teachers mark by hand; nothing gets a wrong mark.

1. **Machine.** Any provider with Mumbai or Bangalore: Ubuntu 24.04, 2 CPUs, 4 GB. New, with nothing else on it, and with no cloud account role or key attached. **Firewall:** SSH from your address only, no other port.
2. **Token.** SQL Editor; it is shown once and goes only into the machine's file:

   ```sql
   select private.evaluation_add_worker('lab-1');
   ```
3. Follow [AUTOMATIC_EVALUATION.md](AUTOMATIC_EVALUATION.md), "Deploying the worker", steps 2 to 6, on that machine. Public values go to `/etc/semitree-grading/worker.env`:
   `SUPABASE_URL=https://attmgzuwwedbbctgarau.supabase.co` and `SUPABASE_PUBLISHABLE_KEY` (**Dashboard → Project Settings → API Keys → Publishable key**). The token goes to `/etc/semitree-grading/token`, readable by root only. Use gVisor.

   *Check, all three:* `SANDBOX_RUNTIME=runsc npm run grading:test` passes on the machine; `… supervisor.mjs check` says "sandbox works" and "connected"; `verify_production_readiness.sql` says OK for the worker.
4. Optional, closes examinations on the minute: **Dashboard → Database → Extensions → pg_cron** on, then in the SQL Editor
   `select cron.schedule('close-examinations', '* * * * *', 'select private.academic_close_due()');`
   *Check:* `select status, start_time from cron.job_run_details order by start_time desc limit 3;`

## 7. Code

1. **GitHub → Pull requests.** Merge from the bottom up, each after its checks are green: #53, #54, #55, #56, #57, #58, #59, #60, then the one of this phase. They build on each other: after one is merged, **Edit** the next one's base to `main` if GitHub didn't. Use **Create a merge commit**, not squash.
   Migrations first (step 2), so that code never meets a database that is behind it.
2. Each merge deploys by itself. *Check:* **Actions → Deploy to GitHub Pages** is green; `https://semitree.in/chip-lab/` opens, a saved design opens, `/college/` still is 404.
3. **GitHub → Settings → Pages → Enforce HTTPS:** tick it. *Check:* `curl -sI http://semitree.in | head -1` says `301`. Do this in any case: today somebody who types the address without https signs in over an open connection.
4. **GitHub → Settings → Secrets and variables → Actions:** nothing new. `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY` are there already and are public values.

## 8. The switch

`.github/workflows/deploy.yml`, take the `#` away from this line, through a pull request:

```yaml
NEXT_PUBLIC_ACADEMIC_ENABLED: "true"
```

*Check:* `https://semitree.in/college/` opens; "For colleges" is in the footer; the privacy page has the part "If your college uses Semitree".
**To switch off:** put the `#` back. The pages are gone within minutes and all data stays.

## 9. Trying it on the live site

With a test college, in three browsers (or private windows): you as administrator, a teacher, a student, each with an address of its own. About an hour.

1. Existing things: sign up by email, with Google, with an emailed code; reset a password; open a saved design, compile, simulate, see the waveform, synthesise; do a public quiz and see it under your results.
2. Register the college → approve it at `/college/review/` → department, term → invite the teacher (the email arrives) → import a CSV file with two students.
3. Teacher: course, section, both students, a PDF, a quiz, an assignment with a private test, an examination of ten minutes with a question and a coding task.
4. Student: accept, read the PDF, hand in code. The result comes within a minute or so. Quiz. Examination: reload once, switch the network off for a minute, submit.
5. Teacher: mark, release, approve results. Student sees marks only after that. Download the results file.
6. Log in as the other student: nothing of the first one is there.
7. Suspend the test college on the approval page: teacher and student get in no more.

## Settings at a glance

| Name | Where | Secret |
|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` | GitHub → Actions secrets, read by `deploy.yml` | No |
| `NEXT_PUBLIC_SITE_URL`, `NEXT_PUBLIC_ACCOUNTS_ENABLED`, `NEXT_PUBLIC_CHIP_LAB_ENABLED`, `NEXT_PUBLIC_ACADEMIC_ENABLED` | `deploy.yml` | No |
| `RESEND_API_KEY` | Supabase → Edge Functions → Secrets | **Yes** |
| `ACADEMIC_MAIL_FROM`, `ACADEMIC_MAIL_REPLY_TO`, `SITE_URL`, `ALLOWED_ORIGINS` | the same page | No |
| SMTP password | Supabase → Authentication → Emails | **Yes** |
| Google client secret | Supabase → Authentication → Providers → Google (there already) | **Yes** |
| Worker token | the worker machine, `/etc/semitree-grading/token` | **Yes** |
| `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SANDBOX_RUNTIME`, `CONCURRENCY` | the worker machine, `worker.env` | No |
| `SUPABASE_ACCESS_TOKEN`, `SUPABASE_DB_PASSWORD` | GitHub → Actions secrets, only for `db-migrate.yml`; not needed here | **Yes** |

**Storage** needs no step: the migrations make the private buckets `institution-logos` (1 MB a file), `course-files` (25 MB, 500 MB a course) and `question-images` (5 MB) with their rules.
*Check:* **Dashboard → Storage** shows them without the mark "Public".
**Domain** needs no step except HTTPS: `semitree.in` and `www` point to GitHub Pages already.

## Watching it

Nothing sends an alert by itself. Set up the first row; look at the others daily in the pilot's first two weeks, then weekly.

| What | Where |
|---|---|
| Is the site up | A free uptime service (for example UptimeRobot): `https://semitree.in/` and `https://attmgzuwwedbbctgarau.supabase.co/auth/v1/health` (the second with the header `apikey: <publishable key>`) |
| Worker and queue | SQL: `select name, last_seen_at from private.evaluation_workers;` and `select status, count(*), min(created_at) from public.evaluation_jobs group by 1;` Trouble: not seen for 5 minutes, or `queued` older than 10 |
| Failed evaluations | SQL: `select * from public.evaluation_log where event in ('retry','lost','failed','refused') order by id desc limit 50;` |
| Emails not sent | SQL: `select count(*) from public.notifications where email_state = 'queued' and created_at < now() - interval '1 hour';` and **resend.com → Emails** |
| Attacks, too many requests | [SECURITY_MONITORING.md](SECURITY_MONITORING.md) |
| Slow queries, size, connections | **Dashboard → Reports**, **Dashboard → Advisors → Security / Performance** |

**Logs:** Dashboard → Logs (API, Postgres, Auth, Edge Functions); worker: `journalctl -u semitree-grading --since today`; site builds: GitHub → Actions. Who changed marks or rights: the page "Activity", or `public.academic_audit_log`.

## Backups and undoing

Backups, restore and its test: [BACKUP_AND_RECOVERY.md](BACKUP_AND_RECOVERY.md). During a pilot: a dump of your own before each examination and after each release of results.

When something is wrong, the smallest step first:

1. **Only the college pages:** the switch off (step 8). Nothing is lost.
2. **Code:** GitHub → the pull request → **Revert**. The database of 26 to 36 works with older code.
3. **Worker:** `sudo systemctl stop semitree-grading`. Work waits.
4. **Database:** `supabase/rollback/`, newest first: 36, 35, 34, 33, 32, 31, 30, 29, and `20261231002800_…` for 28 to 26 together. 36 loses nothing.
   **From 35 down they delete what the phase stores** (results, examinations, …), so they refuse while such data exists, until the line at the top of the file is added on purpose. With a live college, restore a backup into a new project instead and copy back what is missing.
5. **A student's or teacher's mistake** is not a case for a backup: marks have a history, handed-in versions can't be changed.
