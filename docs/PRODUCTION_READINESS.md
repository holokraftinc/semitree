# Production readiness of the college platform

1 January 2027, after Phase 9. Everything here was run or read, not assumed; what could not be tested is named.

## Verdict

**Not ready for a real college yet. The code is ready for a supervised pilot; the live setup and the legal side are not.**

No open access-control or data-loss fault is known in the code. These five points stand between it and the first college, and none can be done from the repository:

1. The live database lacks migrations 36 and 10 and the quiz data, and nobody has run the verify scripts there yet.
2. Automatic evaluation has no machine. It works only in tests until one is installed.
3. Supabase's own email sender reaches only your team. Whether another one is set up can't be seen from outside. Without it students can't sign up by email.
4. `http://semitree.in` answers without https, so a session can start over an open connection.
5. No lawyer has looked at it: students under 18, a contract with the college, a contact in the privacy notice.

**The whole journey has never run on the live project**, only on a copy with a real PostgreSQL, a stand-in for Supabase's sign-in and storage service, and real browsers (Chromium).

## A. Fully implemented

Each works from the page to the database and has an automatic test that uses it in a browser.

| Area | What |
|---|---|
| Colleges | Registration, approval, suspension, departments, terms, invitations by link or email, CSV import, roles, ending and restoring memberships, activity log |
| Courses | Sections, staff with limited rights, joining codes, files and links, topics, announcements |
| Assignments | Verilog projects in the existing Chip Lab editor, private tests and solution, versions, late hand-in, return for changes, review |
| Quizzes | Question banks, versions, random draws, timer, marking on the server |
| Examinations | Questions and coding tasks, sections, server-side time, recovery after a lost connection, notes about leaving and pasting |
| Gradebook | Weights, rules, final results with approval and release, corrections with reasons, CSV and Excel, numbers for course and college |
| Chip Lab and the rest | Unchanged in function; see E |

## B. Partly implemented

| What | What is missing |
|---|---|
| Emails | Invitations and membership notices only. None for marks, new work or examinations |
| Late penalty | Shown to the teacher, not taken off by itself |
| Extra time | For a whole examination or a section, not for one student |
| Overview of a student | Per course. No average over a term, no transcript |
| Deleting data | One's own account. No button to erase one student at the college's wish, no automatic end of storage |
| Monitoring | Queries to look with. No alerts |

Not built: cameras or locked browsers, import of questions or marks, certificates, single sign-on of colleges, links to other learning systems, SMS.

## C. Needs outside infrastructure

| What | Needs | Without it |
|---|---|---|
| Automatic evaluation | A Linux machine with Docker | Work waits, teachers mark by hand |
| College emails | Resend, DNS records, a deployed function | Links to copy or as a file |
| Sign-up by email | SMTP sender in Supabase | Only Google sign-in works for outsiders |
| Daily backups | Supabase Pro | Only your own dumps |
| Closing examinations on the minute | pg_cron, optional | Closed when next looked at; nobody gets more time |

## D. Security

**Found and fixed in this phase**

| Found | Fixed |
|---|---|
| The address and name on an accepted invitation stayed after the person deleted the account | Taken off with the account (migration 36) |
| "Download my data" left out everything a college keeps | Included |
| The page for deleting an account, and the privacy notice, said nothing about what the college keeps | Both say it |
| Google Analytics could have been sent an address with a secret, if it loaded before the page took the secret off | Such addresses are cut before they are sent |
| A hand-in whose answer got lost used up a second attempt | The same work again is the same attempt |
| A file already uploaded was removed when only the answer got lost | Kept |
| A session that ended during a long form lost what was typed | The form stays; sign in in another tab and go on |
| A hanging connection waited for ever | Gives up after 60 seconds and says so |

Found in earlier phases and handled there: simulation results reported by the browser can be forged, and a design can print "PASS" by itself. So marks come only from the separate worker, and the database compares the output.

**Checked**

| Question | How | Result |
|---|---|---|
| Does any college function or table show or change something for the wrong person? | 9 people (visitor, other students, other teachers, another college, a teacher without rights and so on) call all 114 functions with real ids and try all 84 tables, hunting for planted secrets | Nothing |
| Can somebody raise their own role, past the pages? | Direct requests, in the database and from a browser | Refused |
| Answers, private tests, unreleased marks in a student's browser? | Everything the browser received was searched | Not there |
| Changing the browser's clock, submitting twice, editing after submitting | Browser and database tests | No effect |
| Student code: network, secrets, other jobs, files, endless loop, memory, output flood, leftovers | 64 checks with hostile code in the real sandbox | All held |
| Worker dies, is unreachable or sends nonsense | Killed while it works, and hostile answers in the database tests | Work is done again; no mark is made up |
| Secrets in the built site | Scan of 1,218 files | None |
| Known faults in libraries | `npm audit` | None |
| The live project as a visitor | Read-only requests | Private tables refuse |

**Open, and accepted or yours to decide**

* **The repository is public and holds the answers of the public quizzes.** College questions and answers are only in the database.
* A static site keeps the session in a cookie that the page's own scripts can read. The content policy limits what can run. Headers such as HSTS need a service in front of GitHub Pages (`SECURITY_REPORT.md`, 15).
* The sandbox was tested here with Docker's normal isolation, and with gVisor in Phase 5. Use gVisor on the real machine.
* No independent security test has been done. Get one before many colleges use it.
* No CAPTCHA on sign-up.
* Examination events are hints. A browser can't prevent cheating; supervise examinations in a room.

## E. Tests

| What | Result |
|---|---|
| Unit tests, types, lint | 1,355 of 1,355; no errors |
| Database: rights, rules, marks, isolation | 1,790 checks in 28 files, all pass |
| Migrations on existing data, each rollback, and applying again | Pass; totals and marks identical before and after 36 |
| The live database's state (all but 10), then 36, 10, seed | Rehearsed on a copy, all verify files OK |
| Browser suites | 32 suites, 713 checks, all pass |
| The complete journey (`npm run e2e:pilot`) | 26 of 26: registration to results with three roles, then 8 kinds of trouble |
| Every college page on desktop, tablet, phone | 177 views: nothing sticks out, no dead link, no nameless control, no placeholder; also looked at by eye |
| Code sandbox | 64 of 64 |

Chip Lab and existing functions in these suites: sign-up, sign-in, emailed code, password reset, editor, templates, compiling, simulating, waveforms, coverage, synthesis, gate diagram, saved designs, versions, sharing, project workspace, public quizzes and their history, licences.

**Trouble tried:** slow connection, cut connection, ended session, failed and doubled requests, reload, no worker, database errors, mail service down, broken uploads, importing 1,000 students (1.1 s).

**Not tested:** the live project signed in; real Google sign-in (Google is on there; the tests use a stand-in); real emails; a real worker machine; Safari, Firefox and real phones; Excel itself (files were checked with a library); screen readers; many real users at once.

### Speed

A college with 4,000 students, 121 courses, and one course with 600 students and 20 columns. Time in the database, milliseconds:

| What | Before | Now |
|---|---|---|
| College numbers | 26,120 | 2,835 |
| College results file | 23,153 | 2,504 |
| Course numbers | 10,579 | 1,668 |
| Gradebook file | 4,668 | 1,101 |
| Gradebook page | 194 | 164 |
| Every other page of teachers and administrators | | up to 105 |
| Every page of students, quizzes and examinations included | | up to 60 |

Supabase stops a query after 8 seconds, so the first three would have failed for a large college. Lists come in pages. With 5,000 jobs waiting the worker gets its next one in under 1 ms. One evaluation takes about
2 seconds, so 200 hand-ins at the same minute take about 7 minutes with one at a time, half with two. Measured on a test machine, not on your Supabase plan. Repeat: `npm run perf:academic`.

## F. Migrations

| | In the repository | Live, seen from outside |
|---|---|---|
| 1 to 24 | Merged | There, except 10 |
| 25 (Mac synchronisation, PR #48) | Not merged | Not there; not needed here |
| 26 to 35 | PRs #53 to #60, not merged | Tables and functions are there |
| 36 | This phase, not merged | Not there |

I ran nothing on the live project. Review of all files: every foreign key has an index after 36; all tables have access rules, six are closed to everybody on purpose; all functions with higher rights have a fixed search path; no migration deletes a table, column or user data. A few constraints are replaced and a few new columns filled. Migrations 26 to 36 each have a rollback.
One index exists twice (`chip_lab_design_versions_design`); harmless, left alone. The Phase 1 tables of college quizzes and banks are in use, next to the public quizzes, which are separate on purpose.

## G. Known faults and limits

No known fault gives wrong marks, shows private data or loses work. Known:

* The public quizzes probably don't work on the live site until the seed is loaded (step 2c).
* One teacher may both approve and release results.
* A submitted examination attempt can't be opened again; allow a second attempt instead.
* A session that ends in the middle of a form needs a second tab to sign in.
* The first page of the college numbers takes about 3 seconds for 4,000 students.

## H. What only you can do

Exact steps, values and checks: [PRODUCTION_DEPLOYMENT.md](PRODUCTION_DEPLOYMENT.md). In short: backup and Pro plan (1), SQL (2), administrator (3), sign-in and sender (4), Resend and function (5), worker (6), merging and HTTPS (7), switch (8), trying it live (9). And the lawyer's questions in [PRIVACY_AND_DATA.md](PRIVACY_AND_DATA.md).

## I. Suggested pilot

| When | What | Go on if |
|---|---|---|
| Week 0 | Steps 1 to 9 with a test college. Lawyer, contract, notice | All checks of step 9 pass |
| Week 1 and 2 | One college, one teacher, one section of 20 to 40 students, all 18 or older. Materials, one assignment, one practice quiz | No lost work; marks checked by hand against the automatic ones |
| Week 3 and 4 | A graded quiz; a practice examination in a computer room, with a teacher present and paper at hand | Everybody could submit; results right |
| Week 5 and 6 | A real small examination, final results, files compared with the teacher's own list | College and teacher agree |
| After that | A second course, then a second college | Two weeks without a serious fault |

Keep the college's own record of marks the official one during the pilot. Name one person at the college and yourself as contacts, and agree how fast you answer.

## J. Before inviting the first college

- [ ] Backup of today, and a restore tried once
- [ ] `verify_production_readiness.sql`: every row OK
- [ ] Each phase's verify file: every row OK
- [ ] `http://semitree.in` goes to https
- [ ] An outsider's address gets the confirmation email and the code
- [ ] An invitation arrives by email, or the college knows it gets links
- [ ] Worker online, sandbox checks passed on that machine with gVisor
- [ ] Step 9 done on the live site, with two students who can't see each other
- [ ] Public quiz and a saved Chip Lab design still work on the live site
- [ ] Uptime check set up; who looks at it is clear
- [ ] Two-factor sign-in on Supabase, GitHub, Resend and the domain
- [ ] Lawyer's answers; contract signed; contact in the privacy notice; college confirms that the students are 18 or older
- [ ] Decided: public repository with the answers of the public quizzes
- [ ] Test college suspended
