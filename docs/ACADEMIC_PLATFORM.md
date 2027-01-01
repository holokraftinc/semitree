# Academic platform: database and permissions (Phase 1)

The tables, rules and functions that let colleges, teachers and students use Semitree. Phase 1
is the database only, so nothing on the site changes when it is applied. The pages for registering a college and managing its people,
with migration 29, came in Phase 2: see [COLLEGE_ONBOARDING.md](./COLLEGE_ONBOARDING.md). Courses and classrooms, with migration 30, came in Phase 3: see
[COURSES_AND_CLASSROOMS.md](./COURSES_AND_CLASSROOMS.md). Verilog assignments, with migration 31, came in Phase 4: see [ASSIGNMENTS.md](./ASSIGNMENTS.md).
Automatic evaluation, with migration 32 and a separate worker, came in Phase 5: see [AUTOMATIC_EVALUATION.md](./AUTOMATIC_EVALUATION.md).
Question banks and course quizzes, with migration 33, came in Phase 6: see [COURSE_QUIZZES.md](./COURSE_QUIZZES.md).
Examinations, with migration 34, came in Phase 7: see [EXAMINATIONS.md](./EXAMINATIONS.md).
The gradebook, final results and analytics, with migration 35, came in Phase 8: see [GRADEBOOK.md](./GRADEBOOK.md).
Phase 9 checked everything together (migration 36): [PRODUCTION_READINESS.md](./PRODUCTION_READINESS.md), [PRODUCTION_DEPLOYMENT.md](./PRODUCTION_DEPLOYMENT.md), [PRIVACY_AND_DATA.md](./PRIVACY_AND_DATA.md).

| What | Where |
|---|---|
| Colleges, departments, terms, memberships, invitations, audit log | `supabase/migrations/20261231002600_academic_institutions.sql` |
| Courses, sections, staff, enrolments, join codes, announcements, resources | `supabase/migrations/20261231002700_academic_courses.sql` |
| Assignments, submissions, question banks, quizzes, exams, gradebook, feedback | `supabase/migrations/20261231002800_academic_activities.sql` |
| Check after applying (every row must say OK) | `supabase/verify/verify_academic_platform.sql` |
| Undo (all three together) | `supabase/rollback/20261231002800_academic_platform_rollback.sql` |
| Permission tests | `supabase/tests/021_academic_platform.sql` (`npm run db:test`) |
| Rehearsal on a database in use | `scripts/db/test-academic-upgrade.sh` (`npm run db:test-academic-upgrade`) |

Migration number 25 belongs to the sync work in pull request #48. The two are independent and can be applied in either order.

## Principles

* **One sign-in.** A person is the `auth.users` row they already have. What they may do at a college comes only from
  `institution_memberships`. `profiles.user_type` and `profiles.institution` are typed by the person and decide nothing.
* **Roles belong to a college.** One row per person, college and role. Somebody can teach at one college and study at another,
  or be a student and a teaching assistant at the same one. A role is never edited: a row is switched off and another added.
* **The browser is not trusted.** `institution_id` is always taken from the parent row by a trigger. Composite foreign keys
  make it impossible for a row to mix two colleges or two courses. Times, lateness, marks and ownership come from the database.
* **Records that give rights or count for marks change only through functions** that check the caller: memberships,
  invitations, course staff, enrolments, join codes, submissions, attempts, answers, marks. The API has no write right on them.
* **What students must not see has its own table**, because Row Level Security hides rows, not columns: hidden tests and
  solutions (`assignment_materials`), answer keys (`bank_question_keys`), marks (`assessment_marks`, `grade_entries`).
* **A college that isn't approved gives no rights**, and suspending one closes it at once without deleting anything.

## Tables and relationships

```mermaid
erDiagram
  INSTITUTIONS ||--o{ DEPARTMENTS : has
  INSTITUTIONS ||--o{ ACADEMIC_TERMS : has
  INSTITUTIONS ||--o{ INSTITUTION_MEMBERSHIPS : has
  INSTITUTIONS ||--o{ INSTITUTION_INVITATIONS : sends
  INSTITUTIONS ||--o{ ACADEMIC_AUDIT_LOG : records
  AUTH_USERS |o--o{ INSTITUTION_MEMBERSHIPS : "is a member through"
  INSTITUTIONS ||--o{ COURSES : offers
  DEPARTMENTS |o--o{ COURSES : runs
  ACADEMIC_TERMS |o--o{ COURSES : "takes place in"
  COURSES ||--o{ COURSE_SECTIONS : "is split into"
  COURSES ||--o{ COURSE_STAFF : "is taught by"
  COURSES ||--o{ COURSE_ENROLMENTS : has
  COURSES ||--o{ COURSE_JOIN_CODES : "is joined with"
  COURSES ||--o{ COURSE_ANNOUNCEMENTS : has
  COURSES ||--o{ COURSE_RESOURCES : has
  INSTITUTION_MEMBERSHIPS ||--o{ COURSE_STAFF : teaches
  INSTITUTION_MEMBERSHIPS ||--o{ COURSE_ENROLMENTS : studies
  COURSES ||--o{ ASSIGNMENTS : sets
  ASSIGNMENTS ||--o| ASSIGNMENT_MATERIALS : "hidden tests and solution"
  ASSIGNMENTS ||--o{ ASSIGNMENT_SUBMISSIONS : receives
  COURSE_ENROLMENTS ||--o{ ASSIGNMENT_SUBMISSIONS : "hands in"
  ASSIGNMENT_SUBMISSIONS ||--o{ SUBMISSION_VERSIONS : "keeps every"
  INSTITUTIONS ||--o{ QUESTION_BANKS : has
  COURSES |o--o{ QUESTION_BANKS : has
  QUESTION_BANKS ||--o{ BANK_QUESTIONS : holds
  BANK_QUESTIONS ||--o| BANK_QUESTION_KEYS : "is answered by"
  COURSES ||--o{ ASSESSMENTS : "sets (quiz or exam)"
  ASSESSMENTS ||--o{ ASSESSMENT_ITEMS : "is made of"
  BANK_QUESTIONS ||--o{ ASSESSMENT_ITEMS : "is used in"
  ASSESSMENTS ||--o{ ASSESSMENT_ATTEMPTS : has
  COURSE_ENROLMENTS ||--o{ ASSESSMENT_ATTEMPTS : makes
  ASSESSMENT_ATTEMPTS ||--o{ ASSESSMENT_ANSWERS : has
  ASSESSMENT_ATTEMPTS ||--o{ ASSESSMENT_MARKS : gets
  COURSES ||--o{ GRADE_ITEMS : "gradebook columns"
  GRADE_ITEMS ||--o{ GRADE_ENTRIES : has
  COURSE_ENROLMENTS ||--o{ GRADE_ENTRIES : gets
  GRADE_ITEMS ||--o{ TEACHER_FEEDBACK : has
  COURSE_ENROLMENTS ||--o{ TEACHER_FEEDBACK : gets
```

28 tables in `public`, and `private.platform_admins` (who may approve colleges).

A student's work and marks point at their **enrolment**, the enrolment points at the **membership**, and only the membership points
at the account. So a policy never needs a user id from the browser, and the college's records survive a deleted account.

### Why college quizzes are not rows of `quizzes`

`public.quizzes` holds the open site's quizzes: any signed-in person may read every published one in full, without starting it,
each question is worth one mark, and attempts are deleted with the account. All of that is right there and wrong for a graded
paper. Changing its policies would risk the existing quizzes, so college papers have `assessments` (quizzes and examinations are
the same thing with a different `kind`; an examination must have opening, closing and duration). What is reused: the marking function
`public.grade_response()`, its answer-key format, and the pattern of attempts that only functions write. `lessons` can be linked as
a course resource. `chip_lab_designs` is what a student hands in, copied by the database into `submission_versions`.

## Who may do what

| | Semitree admin | College admin | Department admin | Teacher (assigned) | Teaching assistant (assigned) | Student (enrolled) |
|---|---|---|---|---|---|---|
| Approve or suspend a college | yes | | | | | |
| College address, website, logo | | yes | | | | |
| College name, email domain | SQL Editor | | | | | |
| Departments | | all | edit own | | | |
| Terms | | yes | | | | |
| Invite and switch off people | | any role | teachers, assistants, students of own department | | | |
| Courses: add, delete, code, department, term | | yes | own department | since migration 30: add, unless the college switches it off; correct and delete own drafts | | |
| Course title, description, status, sections | | yes | own department | yes | | |
| Assign teachers | | yes | own department | since migration 30: the teacher of the whole course | | |
| Assign teaching assistants | | yes | own department | yes | | |
| Enrol, approve, move students; join codes | | yes | own department | yes | `manage_enrolments` | join with a code |
| Announcements / resources | | yes | own department | yes | `manage_announcements` / `manage_resources` | read published |
| Assignments, papers, question banks, gradebook columns | | yes | own department | yes | `manage_activities` | read published assignments; see that a paper exists |
| Read submissions and attempts, give marks and feedback | | yes | own department | yes | `grade` | own only |
| Release marks | | yes | own department | yes | | |
| See marks and feedback | | yes | own department | yes | `grade` | own, once released |
| Audit log | | read | | | | |

* A teacher or assistant can be assigned to one **section**; everything above then covers that section only.
* An assistant with none of the permissions sees the course, its sections and what is published, and no students.
* Nobody marks their own enrolment. A college always keeps at least one administrator.
* A Semitree administrator sees the list of colleges, not their people or records.

## Row Level Security

Every table has it, every policy is for `authenticated` only, and visitors have no right on any table or function.

| Table | SELECT | INSERT | UPDATE | DELETE |
|---|---|---|---|---|
| `institutions` | active members; Semitree admins | function | college admin (address, country, website, logo) | none |
| `departments` | members | college admin | college admin; own department's admin | college admin, if unused |
| `academic_terms` | members | college admin | college admin | college admin, if unused |
| `institution_memberships` | own; college and department admins; staff for the people in their courses | function | function | none |
| `institution_invitations` | college and department admins (the invited person asks `academic_my_invitations()`) | function | function | none |
| `academic_audit_log` | college admin | trigger | nobody, not even the owner | nobody |
| `courses` | admins; staff; enrolled students, unless draft | admins | admins and whole-course teachers | admins, if it has no students or activities |
| `course_sections` | staff; own section | course managers | course managers | course managers, if unused |
| `course_staff` | staff of the course | function | function | none |
| `course_enrolments` | own; staff for their students | function | function | none |
| `course_join_codes` | staff who enrol | function | function | none |
| `course_announcements`, `course_resources` | permitted staff; students when published for them | permitted staff | permitted staff | permitted staff |
| `assignments`, `assessments` | permitted staff; students when published for them | permitted staff | permitted staff | permitted staff, if nothing was handed in |
| `assignment_materials` | `manage_activities` or `grade` | `manage_activities` | `manage_activities` | `manage_activities` |
| `assignment_submissions`, `submission_versions` | own; markers | function | function / never | none |
| `question_banks`, `bank_questions`, `bank_question_keys` | bank's staff; all teachers for a shared bank | owners | owners | owners, if unused |
| `assessment_items` | `manage_activities` | same, with a question the caller may read | same, until the first attempt | same, until the first attempt |
| `assessment_attempts`, `assessment_answers` | own; markers | function | function | none |
| `assessment_marks`, `grade_entries` | own once released; markers | function | function | none |
| `grade_items` | staff; students once released | permitted staff (own columns) | permitted staff (not `released_at`) | permitted staff (own columns, if empty) |
| `teacher_feedback` | own once published and released; markers | markers | its author | its author |

**No recursion.** A policy asks helper functions (`academic_can`, `academic_courses_with`, `academic_enrolments_with`,
`academic_my_courses` …) instead of reading other tables whose policies read back. The helpers run with owner rights, have an empty
`search_path`, take no user id and answer only about the caller.

**Write functions** (all check the caller, all refuse visitors, most are rate limited with migration 16's wrapper):
`academic_apply_institution`, `academic_review_institution`, `academic_invite_member`, `academic_revoke_invitation`,
`academic_answer_invitation`, `academic_add_role`, `academic_update_membership`, `academic_assign_staff`, `academic_remove_staff`,
`academic_enrol_student`, `academic_update_enrolment`, `academic_create_join_code`, `academic_revoke_join_code`, `academic_join_course`,
`academic_submit_assignment`, `academic_start_attempt`, `academic_save_answers`, `academic_submit_attempt`, `academic_mark_answer`,
`academic_record_grade`, `academic_release_grades`. A refusal reads the same for "not yours" and "doesn't exist", so ids can't be tested.

## Behaviour worth knowing

* **Invitations** carry no secret link. The person signs in with the invited, confirmed address and accepts. This rests on
  Supabase's **Confirm email** setting: with it off, anybody could sign up as `teacher@college.edu`.
* **Join codes** can only make students. If the college has an email domain, only confirmed addresses on it can join that way.
  Wrong tries count towards the limit of 20 an hour.
* **Papers.** The deadline is fixed when the attempt starts, at the latest when the paper closes. Answers sent more than 15 seconds
  after it don't count; saved ones do. Once somebody has started, questions and marks can't change.
* **Release.** `grade_items.released_at` is the one switch for marks, marks per question and feedback. A teacher can set it before
  a quiz for immediate results. Students never get the answer keys.
* **Deleting an account** still works for everybody. The college keeps the submissions and marks under the roll number; the
  link to the account and the name on the membership are removed. Say so in the privacy policy, and in the wording of the "Delete
  account" page, before the first college starts.
* **Data export.** `academic_export_my_data()` gives a student their college records. `export_my_data()` is untouched; the page
  "Download my data" puts both in one file when colleges are switched on.

## Applying it

Back up first (`docs/BACKUP_AND_RECOVERY.md`). Either:

* **SQL Editor:** paste and run the three migration files in order (or the single combined copy), then `verify_academic_platform.sql`.
  Each file runs as one transaction: if anything fails, nothing is changed. A second run is refused and changes nothing.
* **Command line**, only if the project's migration history is in step (`supabase migration list`), because `db push` applies every
  file it thinks is missing. Look at the list from `--dry-run` first:

  ```bash
  supabase link --project-ref attmgzuwwedbbctgarau
  supabase db push --dry-run
  supabase db push
  ```

Then make yourself a Semitree administrator (SQL Editor, with the address you sign in with):

```sql
insert into private.platform_admins (user_id) select id from auth.users where email = 'you@example.com';
```

and check in the dashboard that **Authentication → Sign In / Providers → Email → Confirm email** is on.

To undo, run the rollback file. It refuses as soon as one college exists, unless told that deleting everything is meant.

No Edge Function, storage bucket, secret or environment variable is needed for Phase 1.

## Not in Phase 1

Pages for courses, work and exams; file uploads for resources (they are web addresses for now); invitation emails and logo uploads (both came in Phase 2); running hidden tests on
submissions (needs a server, since results from the browser can be forged); extensions for one student; analytics; exam monitoring.
`academic_record_grade` and `grade_entries.source` are where automatic results will go.
