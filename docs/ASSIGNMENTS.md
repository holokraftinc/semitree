# Verilog assignments (academic platform, Phase 4)

Teachers write practical Verilog assignments in their courses. Students solve them in the ordinary Chip Lab editor, in a working copy of
their own, and hand in versions that can't be changed afterwards. Teachers read, return, mark and release. It builds on
[ACADEMIC_PLATFORM.md](./ACADEMIC_PLATFORM.md) (tables and rights) and [COURSES_AND_CLASSROOMS.md](./COURSES_AND_CLASSROOMS.md).

**Off by default**, with the same switch as the college pages: `NEXT_PUBLIC_ACADEMIC_ENABLED`.

| What | Where |
|---|---|
| Tables, functions, rules | `supabase/migrations/20261231003100_verilog_assignments.sql` |
| Check after applying (every row must say OK) | `supabase/verify/verify_verilog_assignments.sql` |
| Undo | `supabase/rollback/20261231003100_verilog_assignments_rollback.sql` |
| Pages | `src/app/college/assignment/`, `src/components/college/assignments/`, `src/lib/college/assignments.ts` |
| In Chip Lab | `src/components/chip-lab/ChipLabDesign.tsx` (the bar above the editor), `AssignmentBar.tsx` |
| Tests | `supabase/tests/024_verilog_assignments.sql`, `src/lib/college/assignments.test.ts`, `npm run e2e:assignments` |

## Pages

| Address | For |
|---|---|
| `/college/course/?id=&tab=assignments` | The assignments of a course. Teachers add them here |
| `/college/assignment/edit/?course=` or `?id=` | Writing and editing one |
| `/college/assignment/?id=` | Students: the task, Start Assignment, Submit, their versions, marks and feedback. Teachers: the task, the submissions, the private part |
| `/chip-lab/design/?id=` | The ordinary editor. With a working copy it shows the assignment's bar |

## An assignment

* **Types** are rows of `assignment_types`: write a module, complete missing code, fix a design, write a testbench, predict the output,
  implement a circuit, a complete project. A new type is one `insert`; its `answer_format` sets what students hand in by default.
* **Status:** draft, published, closed, archived, and scheduled: one with a start in the future. It opens by itself at that time (the
  database compares the clock; no job runs), but then nobody is notified. A published one tells its students under My colleges.
* **Public:** problem, module name, ports, behaviour, timing, constraints, starter files, examples.
* **Private:** test cases, testbenches, solution, answer key and notes are in their own table, `assignment_materials`, which only
  teachers with the right to write assignments or to mark can read. No function gives them to a student.

## The working copy

* Start Assignment makes **one** Chip Lab design per student and assignment, with the starter files, marked `origin = 'assignment'` and
  linked in `assignment_workspaces`. Editor, compiler, simulator, waveforms, autosave and version history are the existing ones.
* It isn't listed with Saved Designs, doesn't count towards the 200 designs, and can't be shared, copied or deleted there. No saved
  design is read or changed.
* It stays the student's after the assignment closes, to read and run.
* The Mac and Windows apps read designs directly, so they may show a working copy in their lists. Handing in works only on the website.

## Handing in

The database does all of it in one step (`academic_hand_in`): it takes the user from the session and the time from its own clock, checks
the course, the dates, the attempts and the asked files, and copies the files from the student's saved project. The browser sends only
the assignment, the written answer, and which saved state the student confirmed; if the project was saved again since, it asks again.

* Every version keeps the files, folders and project settings, top module, answer, student, time, a SHA-256 of the content and whether it
  was late. A trigger refuses every change to it.
* **Late work** is refused unless there is a last date for it. The penalty (% for each started day) is shown to the student and worked
  out for the teacher, who enters the marks: nothing is taken off by itself.
* **The same work sent twice** (a double click, or the answer got lost on a bad connection) is one version and uses one attempt (migration 36).
* **Returned for changes:** the student sees the note at once and gets one more attempt if none is left. The dates stay.
* **The last simulation** is what the student's browser reported. A browser can report anything, so it isn't proof. "Try it in Chip Lab"
  gives the teacher an own copy, with the private testbenches if wanted, to run.
* **Marks and feedback** are invisible to students until released for the whole assignment, and can be hidden again.

## Who may do what

| | Write, publish, close | Read submissions, mark, return | Release marks |
|---|---|---|---|
| College or department administrator, teacher of the course | yes | yes | yes |
| Teacher of one section | in that section | that section | in that section's assignments |
| Teaching assistant | if ticked | if ticked | if ticked |
| Student | no | only the own work | no |

The database decides this; the pages only hide buttons.

## Turning it on

1. Back up ([BACKUP_AND_RECOVERY.md](./BACKUP_AND_RECOVERY.md)).
2. In the SQL Editor, after migrations 26 to 30: `20261231003100_verilog_assignments.sql`, then `verify_verilog_assignments.sql`. Every
   row must say OK. Run it **before** deploying this code with the switch on: a course's page needs it.
3. No new bucket, secret, Edge Function or variable.
4. Check with two accounts: as a teacher write an assignment and publish it; as a student start it, change a line, submit; as the
   teacher open the submission and return it; as the student submit again. The first version must be unchanged.

## Turning it off

Comment the flag out and deploy. The rollback file removes the database part, before Phase 3's. It deletes the specifications, private
tests and keys, and who was returned or reviewed; assignments, submissions, versions, marks and feedback stay, and working copies become
ordinary saved designs. If there are assignments it asks for a confirmation in its first lines.

## Not in Phase 4

Automatic grading and running private tests on a server came in Phase 5 ([AUTOMATIC_EVALUATION.md](./AUTOMATIC_EVALUATION.md)). Quizzes came in Phase 6
([COURSE_QUIZZES.md](./COURSE_QUIZZES.md)). Examinations, whose coding tasks are
assignments, came in Phase 7 ([EXAMINATIONS.md](./EXAMINATIONS.md)). The gradebook page came in Phase 8
([GRADEBOOK.md](./GRADEBOOK.md)). Plagiarism checks.
