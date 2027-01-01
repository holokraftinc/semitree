# Courses and classrooms (academic platform, Phase 3)

Teachers create courses and sections, add their students, share materials by topic and write announcements. Students get a dashboard
with their courses. It builds on [ACADEMIC_PLATFORM.md](./ACADEMIC_PLATFORM.md) (tables and rights) and
[COLLEGE_ONBOARDING.md](./COLLEGE_ONBOARDING.md) (colleges and their people).

**Off by default**, with the same switch as the college pages: `NEXT_PUBLIC_ACADEMIC_ENABLED`.

| What | Where |
|---|---|
| Tables, functions, rules, storage bucket | `supabase/migrations/20261231003000_course_classrooms.sql` |
| Check after applying (every row must say OK) | `supabase/verify/verify_course_classrooms.sql` |
| Undo | `supabase/rollback/20261231003000_course_classrooms_rollback.sql` |
| Pages | `src/app/college/{courses,course,join}/`, `src/components/college/courses/`, `src/lib/college/{courses,course-files}.ts` |
| Tests | `supabase/tests/023_course_classrooms.sql`, `src/lib/college/courses.test.ts`, `npm run e2e:classroom` |

## Pages

| Address | For |
|---|---|
| `/college/courses/` | Teachers: their courses, with search and filters. Students: the dashboard. Somebody who is both switches between them |
| `/college/courses/new/` | Adding a course |
| `/college/course/?id=&tab=` | One course. Staff get overview, sections, teachers, students, topics and materials, announcements, activity and settings; students get the reading view |
| `/college/join/#c=` | Joining with a code |
| `/college/manage/?id=&tab=courses` | Every course of the college, for its administrators |

## Who may do what

The database decides (Row Level Security and `academic_can`). The pages ask `academic_course_rights` only to know which buttons to show.

| | Course details, sections, topics, activity | Teachers | Students, materials, announcements |
|---|---|---|---|
| College or department administrator | yes | yes | yes |
| Teacher of the whole course | yes | yes, but the last one stays | yes |
| Teacher of one section | reads | assistants of the section | in that section |
| Teaching assistant | reads | no | what was ticked for them |
| Student | reads what is published, in the own section | names | marks materials as done |
| Another college, or removed | nothing | nothing | nothing |

* **Teachers create courses** in their own department (a teacher without a department: in the whole college) and become the course's
  teacher. A college can leave this to its administrators under Details and settings.
* **Drafts** are invisible to students, whether it is the course, a topic, a material or an announcement. An unpublished topic hides
  everything in it. Archived courses stay readable and take nobody new.
* **A course's code, semester and department** are changed by administrators. Whoever created a course may correct its code and semester while it is a draft.

## Adding students

* **From the college's list:** search, filter by department and year, tick, add. Addresses are masked until the student is in the course.
* **From a pasted list or CSV file** of roll numbers or email addresses: a check that saves nothing, then the enrolment. At most 1,000.
* **Joining codes** belong to a course or to one section, last 1 to 180 days, can be limited in number, need the teacher's approval if
  wanted (the default), and can be switched off at any time. They only ever make students. Members of the college can use them.
  Somebody who isn't a member gets in only with a confirmed address of the college's own email domain; **if the college has no email
  domain, it has to invite them first**. Before this phase such a college let anybody with a code in.
* A removed student keeps the record and can be put back by a teacher, not by a code.

## Files

Private bucket `course-files`: PDF, images, presentations, documents, spreadsheets, CSV, text, Verilog and VHDL sources, ZIP. Source
files are stored as plain text, and web pages, SVG and scripts are refused, so nothing uploaded can run in a browser. Limits: 25 MB for
one file, 500 files and about 500 MB in one course. Links to files work for ten minutes and are made only for people who may see the material.

Supabase's plan limits storage for the whole project. Look at **Project Settings → Usage** before many courses upload files.

## The student's dashboard

Everything comes from the database: progress is the share of published materials the student ticked as done; "Upcoming" reads the tables
of assignments ([ASSIGNMENTS.md](./ASSIGNMENTS.md)), quizzes ([COURSE_QUIZZES.md](./COURSE_QUIZZES.md)) and examinations ([EXAMINATIONS.md](./EXAMINATIONS.md)). Notices about joining and leaving a course appear under My colleges and aren't emailed.

## Turning it on

1. Back up ([BACKUP_AND_RECOVERY.md](./BACKUP_AND_RECOVERY.md)).
2. In the SQL Editor, after migrations 26 to 29: `20261231003000_course_classrooms.sql`, then `verify_course_classrooms.sql`,
   `verify_college_onboarding.sql` and `verify_academic_platform.sql`. Every row must say OK.
3. The migration makes the bucket and its rules. Check **Storage → course-files**: it must not be public. If **Storage → Settings** has a
   global limit below 25 MB, that one counts.
4. The switch, email and sign-in settings are Phase 2's (COLLEGE_ONBOARDING.md). There is no new secret, function or variable.
5. Check: as a teacher add a course, a section, a student and a PDF. As that student open the PDF. As somebody else open the course's
   address: "You can't open this course".

If the flag is on before migration 30 has run, the course pages say that this isn't available yet, and the college pages work, except
saving "Joining and courses".

## Turning it off

Comment the flag out and deploy. To remove the database part, run the rollback file, before Phase 2's. It keeps courses, sections,
teachers, students, notes, links and announcements, deletes topics, files' records, code and progress, and asks for a confirmation in
its first lines. The files stay in the bucket until you empty it.

## Not in Phase 3

Assignments (Phase 4, [ASSIGNMENTS.md](./ASSIGNMENTS.md)), quizzes (Phase 6, [COURSE_QUIZZES.md](./COURSE_QUIZZES.md)), examinations (Phase 7, [EXAMINATIONS.md](./EXAMINATIONS.md)); announcements that publish themselves at a set time; emails about courses; opening a code
example straight in Chip Lab.
