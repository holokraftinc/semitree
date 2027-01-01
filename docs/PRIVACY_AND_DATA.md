# Personal data of the college platform

Written on 1 January 2027 for the person who reviews Semitree against Indian data-protection law. It describes what the software does, checked in
the code and the database. **It is not legal advice and not a statement that Semitree complies with any law.** The open questions at the end need
a qualified lawyer before the first college's students are invited.

The public notice is `src/app/privacy/page.tsx` (semitree.in/privacy/). Its part about colleges appears when colleges are switched on. The quiz and
location part is described in [QUIZ_TRACKING_AND_LOCATION.md](QUIZ_TRACKING_AND_LOCATION.md).

## Who decides what

A college decides whom it invites, what it teaches and how it marks. Semitree stores and computes. In the terms of the Digital Personal Data
Protection Act 2023 (DPDP Act) that suggests the college as Data Fiduciary and Semitree as its Data Processor for course records, and Semitree as Data
Fiduciary for the account itself. **This is a question for the lawyer, not a conclusion**, and it needs a written contract with each college.

## What is collected, and why

| Data | Where | From whom | Why |
|---|---|---|---|
| Email address, password (only as a hash) or Google sign-in | Supabase `auth` | The person | To sign in |
| Profile: username, name, picture, student status, interests | `profiles`, `user_preferences` | The person | The person's account |
| College: name, address, official email, contact person's name and email | `institutions`, `institution_contacts` | Who registers the college | To check the college and reach it |
| Name, email, role, department, roll number, academic year | `institution_invitations` | The college (form or CSV file) | To invite the right person |
| Name, role, roll number, department, academic year, status | `institution_memberships` | The college | Rights, lists, marks |
| Courses, sections, when somebody joined or left | `course_staff`, `course_enrolments` | College, teacher, or the student with a code | Access to the course |
| Materials marked as done | `course_resource_progress` | The student | The student's own overview and the course's numbers |
| Code handed in with every version, time, late or not | `assignment_submissions`, `submission_versions` | The student | Marking, proof of what was handed in |
| Results of automatic tests, compiler messages | `evaluation_jobs`, `submission_evaluations`, `evaluation_log` | The evaluation worker | Marking |
| Quiz and examination answers, start, deadline, hand-in | `assessment_attempts`, `assessment_answers` | The student | Marking, keeping the time |
| During an examination: a random number for the browser, leaving the page or full screen, lost connection, the length of pasted text | `assessment_attempts.client`, `attempt_events` | The student's browser | A hint for the teacher. It never changes marks. Students read this before they start |
| Marks, feedback, final results | `assessment_marks`, `grade_entries`, `teacher_feedback`, `course_results` | Teacher or worker | The purpose of the platform |
| Who changed what, and when | `academic_audit_log` | The database itself | To settle disputes about marks and rights |
| Messages on the site | `notifications` | The database itself | To tell people about invitations, courses and marks |

Not collected: camera, microphone, screen, GPS, government identity numbers, caste or category, health data, payment data, date of birth.
A teacher's feedback, an announcement or an uploaded file can hold anything somebody types into it; tell colleges not to put sensitive data there.

**The worker** gets code and tests with a job number. It gets no name, email address or roll number, and deletes the files after each job.

## Who can read it

Enforced by the database, not by the pages; tested in `supabase/tests/021` to `029`.

| Person | Reads |
|---|---|
| Student | Own records. Marks and answers only after the teacher released them. No other student |
| Teacher, teaching assistant | Their own courses, or only their sections and only what their rights say |
| Department administrator | People, courses and numbers of their department |
| College administrator | People, courses, numbers, activity and the results file of their college |
| Another college | Nothing |
| Semitree administrator (`private.platform_admins`) | Applications of colleges with their contact. No student records through the site |
| Whoever has the Supabase dashboard or a secret key | **Everything.** Keep this to as few people as possible, with two-factor sign-in |
| A visitor without an account | The name and role in an invitation whose secret link they hold. Nothing else |

A student's saved Chip Lab designs and public quizzes outside the course are never shown to the college.

## Other companies that receive data

| Company | Receives | When |
|---|---|---|
| Supabase | The whole database, files and sign-in | Always. Region: India according to the public notice; confirm under Project Settings → General |
| GitHub Pages | The visitor's network address, as any web host | Always |
| Google | Page visits (Analytics, on college pages too: page addresses contain record numbers, never names, and secrets are cut off); sign-in with Google | Always; when chosen |
| Resend | Email address, and the message (college, role, and the secret link of an invitation) | College emails, once set up |
| The sender of sign-in emails (SMTP provider) | Email address, link or code | Every sign-up, code or password reset |
| The host of the evaluation worker | Code and tests without names | Once set up |
| MaxMind | Network address, once | Only when somebody allows the approximate location. Not part of the college platform |

Analytics starts without asking for consent first. Whether it may, and whether it should be off on `/college/` pages, is open question 6.

## How long

| Data | Kept |
|---|---|
| Account, profile, designs, public quizzes | Until the person deletes the account |
| College records | Until somebody deletes them. **There is no automatic end**, because no period was decided |
| Invitations | The secret link works for 30 days or what the college set; the row stays |
| Security counters and events | 90 days |
| Supabase backups | 7 days on the Pro plan. Your own dumps: as long as you keep them |
| Resend, Google Analytics, GitHub | Their own settings; look them up and write them into the notice |

To decide with each college: how long marks, handed-in code, examination events and the log stay after a course ends. Results often have to be kept for
years, code and examination events rarely. Deleting a whole college is a task for the SQL Editor and has to be asked for in writing.

## When somebody deletes their account

Settings → Delete account. It works at once and can't be undone. Settings says so before.

* **Goes:** sign-in, email address, profile, saved designs, runs, public quizzes, location, notifications, uploaded pictures. The name on the
  college's membership. The name and address on the invitation the person had accepted (fixed in migration 36; they used to stay).
* **Stays with the college:** roll number, role, department, courses, handed-in work, answers, marks, feedback, results, the log. Somebody with the
  college's own list can still tell whose they are. So this data is pseudonymous, not anonymous.
* **Can stay:** an invitation the person never accepted (an administrator can cancel it, the row stays); the name in a message that an administrator
  got ("… accepted your invitation"); text in which a teacher wrote the name; backups until they expire.
* **Teachers:** their courses and the marks they gave stay, without their name.

A student who wants the college's copy corrected or erased asks the college. The college can correct names and roll numbers itself. Erasing one student's records
completely has no button; it is done in the SQL Editor after the college agreed, because marks and results are protected against changes on purpose.

## A copy of one's data

Settings → Your data → Download my data gives one JSON file with the account and, since this phase, the college records: memberships, courses, handed-in code,
attempts, answers, examination events, released marks, feedback and results. Not in it: marks that aren't released, the right answers, private tests, and what
the log says. Course materials belong to the college and aren't in it either. A college exports its marks as CSV or Excel (`docs/GRADEBOOK.md`).

## Emails

| Email | When |
|---|---|
| Confirm the address, code, password reset | The person asks for it on the sign-in page |
| Invitation to a college | The college invites somebody. At most once a minute and five times a day for each invitation |
| Membership added, changed or ended | When the college does that |
| Invitation accepted or declined | To the person who invited, not for students |
| College approved, refused, suspended | To the person who registered it |

No advertising. New marks, courses and announcements appear only on the site. These emails can't be switched off one by one; an invited person who doesn't
want them has to ask the college.

## Consent today

* Signing up needs a tick: "I agree that Semitree stores my account details to run my account", with a link to the privacy notice.
* An invited person sees the college and role and accepts or declines. Nothing of the person's account is shown to the college before that.
* Before an examination the page lists what is recorded.
* **Before that, the college has already uploaded the name, address and roll number.** The college has to be allowed to do so.
* **Age is not asked.** Some first-year students are under 18, and the Act calls everybody under 18 a child.

## Questions for the lawyer

What the law says is quoted here from secondary sources and has to be checked in the official text. The Rules were notified on 14 November 2025. Most duties start
18 months later, in May 2027 by most sources (one names March 2027); the ministry has also discussed shortening this.

1. **Roles and contract.** Is the college the Data Fiduciary for course records? Semitree needs a contract with each college that covers instructions, deletion, breaches, sub-processors.
2. **Basis.** Consent, or another ground, for a college uploading its student list? What must the notice to these students say (Rule 3), and in which languages?
3. **Under 18.** Parental consent in a verifiable form (section 9, Rule 10). The Fourth Schedule has an exemption for educational institutions limited to tracking
   for their educational activities or for the safety of enrolled children. Does it cover Semitree, which isn't a college? Do examination events
   count as behavioural monitoring? **Until this is answered: no students under 18 in the pilot**, and the college confirms that in writing.
4. **Periods.** See "How long". Rule 8 is reported to ask for certain logs to be kept for at least a year.
5. **Erasure.** Is "the college keeps it under the roll number" acceptable, and who answers a student within the time allowed (reported as at most 90 days)?
6. **Google Analytics** without prior consent, above all for students.
7. **Breach.** Reported as: tell the people concerned and the Data Protection Board without delay, and give the Board details within 72 hours. `docs/INCIDENT_RESPONSE.md` has the technical steps, without named persons.
8. **Contact.** The notice has to name somebody for questions and complaints. **It names nobody today.** Needs a real address from Ankur.
9. **Transfers abroad** through Google, GitHub and Resend.
10. **Terms of use** for colleges and students. There are none.

Sources: [official summary by the Press Information Bureau](https://static.pib.gov.in/WriteReadData/specificdocs/documents/2025/nov/doc20251117695301.pdf),
[Fourth Schedule](https://www.dpdpa.com/schedule/schedule4.html), [overview of the Rules](https://www.mondaq.com/india/data-protection/1706890/a-closer-look-at-the-dpdp-rules-2025),
[order of October 2026](https://www.india-briefing.com/news/dpdp-removal-of-difficulties-order-2026-consent-data-audit-47274.html/),
[talk of a shorter timeline](https://ssrana.in/articles/meity-plans-to-cut-short-dpdp-compliance-timeline-and-notify-cross-border-restrictions-for-sdfs/).
