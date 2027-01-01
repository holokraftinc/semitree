# Question banks and course quizzes (academic platform, Phase 6)

Teachers write questions once, keep them in banks, and build quizzes for their courses or sections. Students take them on the site, the
database times and marks them, and teachers mark what a program can't and decide what comes out when. It builds on
[ACADEMIC_PLATFORM.md](./ACADEMIC_PLATFORM.md) (tables and rights) and [COURSES_AND_CLASSROOMS.md](./COURSES_AND_CLASSROOMS.md).

**Off by default**, with the same switch as the college pages: `NEXT_PUBLIC_ACADEMIC_ENABLED`.

| What | Where |
|---|---|
| Columns, tables, functions, rules, bucket | `supabase/migrations/20270101003300_course_quizzes.sql` |
| Check after applying (every row must say OK) | `supabase/verify/verify_course_quizzes.sql` |
| Undo | `supabase/rollback/20270101003300_course_quizzes_rollback.sql` |
| Pages | `src/app/college/{quiz,quiz/edit,question}/`, `src/components/college/quizzes/`, `src/lib/college/quizzes.ts` |
| Tests | `supabase/tests/026_course_quizzes.sql`, `src/lib/college/quizzes.test.ts`, `npm run e2e:course-quizzes` |

## What was there, and what was extended

Semitree had one working quiz system (`quizzes`, `quiz_answer_keys`, `quiz_attempts`) for the public lessons, and empty tables for
college papers from Phase 1 (`question_banks`, `assessments` and so on). Phase 6 extends the second and shares the working parts of the
first:

* **Shared:** the marking function `grade_response()` and the format of answer keys; the components for choices and numbers
  (`src/components/quizzes/AnswerInput.tsx`); the page My quizzes, which now lists course quizzes above the public ones.
* **Separate:** the rows. Any signed-in person may read each published public quiz in full, without starting it. A college paper must
  not be readable before its start, or by another college. Loosening one or tightening the other would break one of them.
* **Untouched:** the public quizzes, their keys, attempts and history. Migration 33 doesn't change a row or a rule of theirs.

## Pages

| Address | For |
|---|---|
| `/college/course/?id=&tab=questions` | Teachers: the question bank |
| `/college/question/?course=&id=` | Writing a question; `&bank=` starts a new one there |
| `/college/course/?id=&tab=quizzes` | Teachers: all quizzes with participation, attempts and average. Students: their quizzes |
| `/college/quiz/edit/?course=` or `?id=` | Building a quiz |
| `/college/quiz/?id=` | Students: rules, taking it, attempts, results. Teachers: results, questions, the quiz, one attempt |
| `/dashboard/quizzes/` | My quizzes: also those of all courses, when the switch is on |

## Questions

A bank belongs to a course (its teachers edit it) or to the whole college (all its teachers use it, only administrators change it). A
teacher of one section gets banks of that section.

| Type | Marked by |
|---|---|
| Multiple choice, multiple select, true or false, fill in the blanks, number, code output, line with the error | the database |
| Short text | the database if it is on the list of accepted answers, otherwise the teacher |
| RTL code, testbench | the teacher |

* Every question has a subject (the 13 of the brief and "other"), topic, difficulty, tags, marks, negative marks, author, status (draft,
  in use, retired), and optionally a picture, code with highlighting, and an explanation.
* **Versions:** a change to the text, code, picture or answer makes a new one; the old ones stay readable. A student keeps the version
  they got. The type of a used question can't change, and a used question can't be deleted, only retired.
* **Code written by students isn't run**, neither in the browser nor on a server. Phase 5's worker only knows assignments.

## A quiz

* **Questions:** chosen ones, which everybody gets, and random draws from a bank by subject, topic, difficulty, type and tag. Each
  attempt draws its own. Publishing checks that the draws have enough questions even if they overlap.
* **Status:** draft, scheduled, published, closed, archived. A scheduled one opens by itself, because the database compares the clock; no
  job runs. Students are notified on the site when a teacher publishes or schedules it, not again when it opens. No email is sent.
* After the first start, questions and marks are fixed. Dates, time limit and release rules can still change, also for open attempts.
* **Marking:** negative marks count only if the quiz has them on, never for text or code, and no attempt goes below 0. Multiple select
  and blanks can give part of the marks. The best attempt goes into the gradebook. A mark a teacher typed there is never replaced.
* **A wrong answer key:** correct the question, then use the quiz's Questions view and "Mark again". Only then do marks change.

## Taking it

* The server starts the attempt, sets the deadline, and refuses answers 15 seconds after it. The clock on the page only shows it.
* Answers are saved a moment after they are given. Without a connection they stay in the browser and are sent later. A reload carries on
  with the same questions in the same order.
* If the browser is closed when the time ends, the attempt is handed in with what was saved as soon as anybody next looks at it.
* A second hand-in changes nothing. One attempt at a time can be open.

## Who sees what

Answer keys and explanations are in tables students can't read, and the keys of a running attempt are in `private.attempt_keys`, which
the API can't reach at all. The paper a student gets has no answers in it. Results come out on the teacher's word, right after handing in,
at the end, or on a date; a teacher can always release earlier, or hide them again. What comes out is one of five levels:

| Level | Adds |
|---|---|
| Score | the marks |
| Right or wrong | the verdict for each question |
| Right answers | the key |
| Explanations | the explanation |
| Full report | the class average, if at least 5 students took it |

Right answers and explanations also wait until the student has no attempt left, or the quiz is over.

| | Write banks and quizzes | Read attempts, mark, release |
|---|---|---|
| College or department administrator, teacher of the course | yes | yes |
| Teacher of one section | for that section | that section; releasing only in that section's quizzes |
| Teaching assistant | if ticked | if ticked |
| Student | no | the own attempts, and results when released |

The database decides this; the pages only hide buttons.

## Turning it on

1. Back up ([BACKUP_AND_RECOVERY.md](./BACKUP_AND_RECOVERY.md)).
2. In the SQL Editor, after migrations 26 to 32: `20270101003300_course_quizzes.sql`, then `verify_course_quizzes.sql`. Every row must
   say OK. Run it **before** deploying this code with the switch on: a course's page needs it.
3. The migration makes the private bucket `question-images` (PNG, JPEG, WebP, 5 MB). Check in **Storage** that it isn't public.
4. No new secret, Edge Function, worker or variable. The switch is Phase 2's ([COLLEGE_ONBOARDING.md](./COLLEGE_ONBOARDING.md)).
5. Check with two accounts: as a teacher add a bank and two questions, build a quiz and publish it. As the student start it, answer,
   reload, hand in: no score may show. As the teacher release the results. As the student look again.

## Turning it off

Comment the flag out and deploy. The rollback file removes the database part, before Phase 5's. It deletes **all question banks, course
quizzes, attempts, their marks and feedback**, so it refuses to run until its first lines are confirmed. Public quizzes stay. Pictures
stay in the bucket until you empty it.

## Limits

* The site can't stop a student from using another device, a book or another person. A quiz at home isn't a supervised examination.
* Nobody is reminded at the moment a scheduled quiz opens, or when results set for a date come out. Nothing is emailed.
* If questions are retired after publishing, a draw can run short. The student is then told to ask the teacher, and no attempt is used.
* Spaces at the end of lines don't count in "code output"; everything else must match.
* Students can be given different time only by an own quiz for their section.

## Not in Phase 6

Examinations (they came in Phase 7, [EXAMINATIONS.md](./EXAMINATIONS.md)), a gradebook page (Phase 8, [GRADEBOOK.md](./GRADEBOOK.md)), importing questions from files, automatic marking of quiz code, extra time for one student.
