# Examinations (academic platform, Phase 7)

Teachers put questions and Verilog coding tasks into one timed examination, students take it on the site and in the Chip Lab editor, and the
database keeps the time, marks what it can and shows the teachers what happened. It builds on [COURSE_QUIZZES.md](./COURSE_QUIZZES.md),
[ASSIGNMENTS.md](./ASSIGNMENTS.md) and [AUTOMATIC_EVALUATION.md](./AUTOMATIC_EVALUATION.md).

**Off by default**, with the same switch as the college pages: `NEXT_PUBLIC_ACADEMIC_ENABLED`.

| What | Where |
|---|---|
| Columns, two tables, functions, rules | `supabase/migrations/20270101003400_examinations.sql` |
| Check after applying (every row must say OK) | `supabase/verify/verify_examinations.sql` |
| Undo | `supabase/rollback/20270101003400_examinations_rollback.sql` |
| Pages | `src/app/college/exam/`, `src/components/college/exams/`, `src/lib/college/exams.ts` |
| Tests | `supabase/tests/027_examinations.sql`, `src/lib/college/exams.test.ts`, `npm run e2e:exams` |

## What is reused

| Part of an examination | Is |
|---|---|
| The examination, its attempts, answers, marks, release, place in the gradebook | a quiz (`assessments` with `kind = 'exam'`) |
| Its questions, answer keys, random draws | the question bank |
| A coding task: statement, ports, starter code, examples, private testbenches, solution, rules for marking | an assignment with `exam_id` |
| The student's code while working | a working copy in Chip Lab, one for each attempt |
| The code that was handed in, and its tests | a submission version, tested by the worker of Phase 5 |

New are only `assessment_parts` (sections), `attempt_events` (what happened), and columns. The forms, the player and the pages for marking are
those of quizzes and assignments with what examinations add.

## Pages

| Address | For |
|---|---|
| `/college/course/?id=&tab=exams` | Teachers: all examinations. Students see theirs on the course's page |
| `/college/exam/edit/?course=` or `?id=` | Writing an examination |
| `/college/assignment/edit/?exam=&part=` | Writing a coding task of it |
| `/college/exam/?id=` | Students: rules, taking it, result. Teachers: students, questions, the examination, one attempt |
| `/chip-lab/design/?id=` | The editor, with a bar above it: time left, the task, submit, and the way back |

## Writing one

* **Types:** multiple choice (only kinds with choices), theory (any questions), practical (coding tasks only), combined.
* **Who:** everybody in the course, or one or several of its sections. College, department and term are those of the course.
* **Time:** start, end and duration are required. "Latest start" stops anybody from beginning later than so many minutes after the start.
  Whoever starts late ends with the examination.
* **Sections** have instructions, a title, marks, and a way of marking: automatic where possible, or by you. Marks that you fix for a section
  have to equal what its questions add up to; a button shares them out evenly. Questions are mixed within a section, never across.
* **A section with its own time** is closed until the student opens it. Its questions aren't in the browser before. Its time then runs even
  if the student goes elsewhere.
* **Coding tasks** are written on the page for assignments. To have them marked by tests: add a private testbench and the expected output,
  add your solution, open "Tests", let the solution pass, and switch grading on. Without that, you mark the code.
* After the first start, sections, questions, tasks and marks are fixed. End, duration, attempts and release rules can change, also for those
  who are at it.

## Taking it

* The server sets the start and the deadline. Saves, code and submitting are refused 15 seconds after the deadline, whatever the browser's
  clock says. Those seconds are for slow connections and aren't shown.
* Answers save themselves, and code in Chip Lab too, even for somebody who turned autosave off for their own designs.
* Pages warn at 10, 5 and 1 minutes.
* "Submit this code" freezes one coding task. Without it, the code that was saved last goes along when the examination is submitted or the time
  is over. Afterwards the project can be read but not changed.
* An examination's project isn't among the saved designs or assignments, and can't be shared, renamed, copied to a new design or deleted.

| If | Then |
|---|---|
| the page is reloaded, or closed and opened | the same attempt goes on, at the same question; the time kept running |
| the connection is lost | answers wait in the browser and are sent when it is back. In Chip Lab the editor keeps the code and tries again |
| the session ends | after signing in, also with a code by email, the student is back in the attempt |
| a save or its reply gets lost, or Submit is pressed twice | it is sent again; twice has the same effect as once |
| the browser is closed when the time is over | the database submits what it has: when anybody looks at the attempt or the worker asks for work, and every minute with the job below. The recorded time is the deadline |
| the evaluation fails | the code is kept, no marks are given or taken, teachers see "Tests failed to run" and can run them again or mark by hand. Students read that it isn't their code's fault |

## For teachers

* **Students:** not started, in progress with time left and answers given, submitted, to mark; state of the tests; anything unusual. The list
  looks again every 15 seconds while somebody is at it.
* **One attempt:** every answer and file by section, the tests, Chip Lab with your private testbench, marks by hand, feedback, and what happened
  and when. Answers of a running attempt aren't shown, only how many there are.
* A mark that you gave is never replaced by a test. If the tests don't cover all marks of a task, theirs count as preliminary until you mark it.
* **Results** come out on your word, after submitting, at the end, or on a date. Students then see score, passed or not, marks by section,
  their answers and code as far as the chosen level allows, the results of tests marked "students see this", and your feedback. They never
  see private testbenches, expected outputs or your solution.

## What the platform can and can't detect

No software in a browser can guarantee that nobody cheats. An examination that counts needs people in the room.

**Certain, because the server decides or records it:** start, deadline and submission; one open attempt at a time, and no more than allowed;
opening sections and tasks; refused late answers; coming back to an attempt; a second browser that says so of itself; which questions were drawn. Keys,
private tests and questions of closed sections aren't sent to students.

**Only reported by the student's own browser:** leaving the page or the editor for 3 seconds or more, and how long; lost connections; pasting 20
characters or more, and how many. A student with some knowledge can withhold or fake these reports, and honest reasons exist for all of
them. Pasting one's own code counts too. They are a reason to ask, never proof, and they don't change marks.

**Not detected:** a phone or second computer; a person beside the student, or in the student's place; a book; a browser extension; windows
side by side; screenshots or photos of the questions. There is no camera, microphone, screen recording, locked browser, check
of identity, limit to a network, or comparison of students' code.

Students read before the start what is recorded. Keep your college's privacy notice in line with it.

## Who may do what

As for quizzes: who may write quizzes may write examinations, and who may mark may see attempts, mark and release, in the whole course or
in their section. Examinations for several sections or everybody are written and released by those with rights for the whole course.

## Turning it on

1. Back up ([BACKUP_AND_RECOVERY.md](./BACKUP_AND_RECOVERY.md)).
2. In the SQL Editor, after migrations 26 to 33: `20270101003400_examinations.sql`, then `verify_examinations.sql`. Every row must say OK.
   Run it **before** deploying this code with the switch on: the pages of quizzes and courses need it too.
3. For automatic tests the worker of [AUTOMATIC_EVALUATION.md](./AUTOMATIC_EVALUATION.md) has to run. It needs no update. Without it, code
   waits, and teachers mark it by hand.
4. Optional, so that attempts are submitted within a minute even if no worker runs and nobody looks: in **Database, Extensions** turn on
   `pg_cron`, then in the SQL Editor:

   ```sql
   select cron.schedule('close-examinations', '* * * * *', 'select private.academic_close_due()');
   ```

   Nobody gets more time without it: late answers are refused either way.
5. No new secret, bucket, Edge Function or variable. The switch is Phase 2's ([COLLEGE_ONBOARDING.md](./COLLEGE_ONBOARDING.md)).
6. Try it with a teacher and a student account before the first real one: two sections, one coding task, ten minutes. Start, answer, open Chip
   Lab, reload, submit, mark, release.

Before a real examination: let students sign in once the day before, check that the worker shows as running on the page "Tests" of a task, and have
a plan for a power or network failure in the room. To give everybody more time, edit the end and the duration.

## Turning it off

Comment the flag out and deploy. The rollback file removes the database part, before Phase 6's. It deletes **all examinations with attempts, code,
marks and events**, so it refuses to run until its first lines are confirmed. Quizzes, banks and assignments stay. First remove the job:
`select cron.unschedule('close-examinations');`

## Limits

* More time is for everybody in an examination. For one student, write a second examination for a section of their own.
* A submitted attempt can't be opened again. Allow a second attempt for the whole examination, or mark by hand.
* Coming back to an open attempt is always possible, from any device. There is no setting against it.
* Random draws come from question banks; coding tasks are the same for everybody.
* After the first start only the private tests and the rules for marking of a task can change, not its statement or starter code.
* Students are notified on the site when an examination is published and when results are released by hand. No email is sent.
* How many students can start in the same minute wasn't measured on the live project.

## Not in Phase 7

A gradebook page and analytics (they came in Phase 8, [GRADEBOOK.md](./GRADEBOOK.md)), certificates, and supervising with a camera or a locked browser.
