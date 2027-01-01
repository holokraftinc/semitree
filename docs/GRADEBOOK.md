# Gradebook, results and analytics (academic platform, Phase 8)

One place for the marks of a course: assignments, quizzes, examinations, code, and what teachers mark by hand. Teachers set how a result is
made, approve and release it, and see how the class is doing; students see what was released; administrators see their own college. It builds
on [ASSIGNMENTS.md](./ASSIGNMENTS.md), [COURSE_QUIZZES.md](./COURSE_QUIZZES.md), [AUTOMATIC_EVALUATION.md](./AUTOMATIC_EVALUATION.md) and
[EXAMINATIONS.md](./EXAMINATIONS.md).

**Off by default**, with the same switch as the college pages: `NEXT_PUBLIC_ACADEMIC_ENABLED`.

| What | Where |
|---|---|
| Columns, two tables, functions, rules | `supabase/migrations/20270101003500_gradebook.sql` |
| Check after applying (every row must say OK) | `supabase/verify/verify_gradebook.sql` |
| Undo | `supabase/rollback/20270101003500_gradebook_rollback.sql` |
| Pages | `src/app/college/performance/`, `src/components/college/grades/`, `src/components/college/manage/AnalyticsTab.tsx`, `src/lib/college/grades.ts`, `src/lib/college/xlsx.ts` |
| Tests | `supabase/tests/028_gradebook.sql`, `src/lib/college/grades.test.ts`, `src/lib/college/xlsx.test.ts`, `npm run e2e:gradebook` |

## One calculation

Marks stay where they were: one row of `grade_entries` for each student and column, written by the automatic marking or by a teacher. Nothing
copies them. `private.academic_standing()` reads those rows and makes every total, percentage and grade. The gradebook, the approval of results,
the student's page, both analytics and the exports all call it. The browser never adds up marks.

New tables: `course_grading` (the rules of a course) and `course_results` (final results). New columns: what kind of work a gradebook column is, who
reviewed marks and when, and the kind and place of a comment.

## Pages

| Address | For |
|---|---|
| `/college/course/?id=&tab=gradebook` | Marks, Final results, Grading rules, History |
| `/college/course/?id=&tab=analytics` | How the class is doing |
| `/college/manage/?id=&tab=analytics` | The college, or the departments somebody runs |
| `/college/performance/` | A student's own marks in all courses |
| the page of a course, for students | The same marks for that course |

## How a result is made

Without rules, all marks are added up, out of 100, with no pass mark and no grades. In "Grading rules" a teacher chooses:

* **All marks added up:** raw marks reached / raw marks possible. A column can count several times, or not at all.
* **Shares:** assignments, quizzes, examinations, practical examinations and internal assessment get shares that add up to 100.
  Percentage = the sum of (share x marks reached / marks possible in that kind), divided by the shares of the kinds that have marks so far.
* **Marks of the course:** the percentage becomes marks out of this number, for example 200.
* **Bonus:** columns of the kind "Bonus" are added on top, up to the highest bonus, and never above the marks of the course.
* **Pass mark** and **grades** (from which percentage). The example scale is only a start; use your college's.
* **Work that isn't handed in** counts as 0 once its time is over, or is left out.

Example, tested: shares 40, 20, 40; 16 of 20, 3.5 of 5 and 8 of 10 make 32 + 14 + 32 = 78 %, 156 of 200 marks; 3 bonus marks make 159, 79.5 %.

An examination with only coding tasks is a practical one by itself, and a column added by a teacher is internal assessment. Both can be changed by
selecting the heading of the column. Work that waits for marks, is open, was returned, or is excused is left out of the total, and the gradebook says so. Raw marks
and weighted shares are shown side by side.

The late penalty of an assignment is still only shown, not taken off. Teachers decide.

## Marking, and changing marks

* Select a mark to see where it comes from, change it, excuse the student, mark it as reviewed, or read its history. "Open the work" leads to the
  submission or attempt. Returning a submission for another version works there, as before.
* **First marks need no reason. Changing final marks does**, wherever it happens: gradebook, assignment, question, or total of a quiz. The database refuses it
  otherwise. Marks that were only preliminary, because tests don't cover everything, can be completed without one.
* The log keeps old marks, new marks, teacher, reason and time. Nobody can change or delete it from the site. Automatic changes are in it as well.
* A teacher's own total of a quiz replaces the sum of its questions. "Back to the sum of the questions" undoes that, with a reason.
* Comments can be a code review (with file and line), a suggested improvement, or for the next version. Students read comments when the marks of
  that work are released. Only the note of "Return for changes" reaches them straight away.

## Final results

1. **Approve**, when everything that counts is marked. This makes a copy of the result with the rules and marks it came from.
2. **Release.** The student sees it and gets a notification on the site.

Later marks or rules don't change an approved result. The gradebook shows that it would be different now, and a teacher can approve again. If the
student has already seen a result, this needs a reason, the student sees the old result until the correction is released, and then reads
that it was corrected and why. Every earlier result is kept. A release can't be taken back.

## Who may do what

| | See and mark | Release, approve results | Change the rules |
|---|---|---|---|
| Teacher of the course | yes | yes | yes |
| Teacher or assistant of a section | their section, with the right to mark | their section, with the right to release | no |
| Department administrator | courses of the department | yes | yes |
| College administrator | courses of the college | yes | yes |
| Student | own marks, once released | no | reads them |

Nobody marks or approves their own enrolment. Students can't read `grade_entries` that aren't released, `course_results`, or anybody else's; the pages
call functions that leave such things out, so they never reach the browser. Administrators of another college or department are refused
by the database, not only by the pages.

## Files

**Excel** (.xlsx, with a second sheet for the rules or the courses) and **CSV** (the first table only). The gradebook export has the selected section or the
whole course, as far as the teacher may see it. The college export has final results and the numbers of every course, of the selected term.

* Columns that aren't released say NOT RELEASED, and marks that wait say "pending" instead of standing there as a plain number.
* "So far" and the final result are separate columns. Only results with the state "released" are what students were told.
* Roll number, name and section are in the file; email addresses are not. Names that look like formulas can't run as formulas.
* Every export is in the history, with who and when. What happens to a file afterwards is up to the person who has it.

## Analytics

All numbers are counted when the page is opened. Nothing is stored, estimated or made up; where there is no data the page says so.

* **Course:** participation, completion, averages, distribution of scores (for the course or one piece of work), topics, questions, what waits, and students
  who may need support: below the pass mark (40 % if none is set), two or more pieces of work missing, or nothing handed in.
* **Topics** come from the topic or subject of each question in the bank, and from the course topic of an assignment. Without them there is less to see.
* **College:** students, teachers and courses, participation by department and course, and hand-ins of the last twelve weeks. No marks of single
  students on the page; they are in the courses and in the export.

## Turning it on

1. Back up ([BACKUP_AND_RECOVERY.md](./BACKUP_AND_RECOVERY.md)).
2. In the SQL Editor, after migrations 26 to 34: `20270101003500_gradebook.sql`, then `verify_gradebook.sql`. Every row must say OK.
   Run it **before** deploying this code with the switch on: the pages for marking and the page of a course need it too.
3. No new secret, bucket, Edge Function, variable or worker update. The switch is Phase 2's ([COLLEGE_ONBOARDING.md](./COLLEGE_ONBOARDING.md)).
4. In each course a teacher sets the grading rules **before** the first result is approved.
5. Try it with a teacher and a student account: mark one assignment, release it, change the marks with a reason, approve, release, export.

Marks that exist already appear by themselves.

## Turning it off

Comment the flag out and deploy. The rollback file removes the database part, before Phase 7's. It deletes **rules and final results**, so it refuses to
run until its first lines are confirmed. Marks, submissions, attempts, comments and the history stay.

## Limits

* Approving doesn't need a second person. Who approved and who released is in the history.
* One set of rules for a course, not one for each section.
* No rounding rule: percentages have two decimals, and 49.99 is not 50.
* Final results aren't combined over courses: no semester average, no transcript, no certificates.
* Marks can't be imported from a file.
* Measured on a local PostgreSQL with 100 courses, 2,400 students and 12,000 enrolments: gradebook 0.14 s, course analytics 0.21 s, college
  analytics 0.64 s. Not measured on the live project.
* The Excel files were opened with one independent reader (openpyxl), not with Excel itself.
