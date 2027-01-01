-- Academic platform, part 3 of 3 (migration 28): assignments, submissions, question banks, quizzes and exams, gradebook, feedback.
-- Needs part 2 (27). See docs/ACADEMIC_PLATFORM.md. Nothing outside the academic tables is touched.
--
-- Why college quizzes aren't rows of public.quizzes: every signed-in person may read every published quiz there, in full and
-- without starting it, which is right for the open site and wrong for a graded paper. What is reused is the part that fits:
-- public.grade_response() and its answer-key format (quiz_answer_keys), and the way attempts are started and graded by functions.
--
-- What students must not see is kept in tables of its own, because Row Level Security hides rows, not columns:
--   assignment_materials (hidden tests, solution), bank_question_keys (answers), assessment_marks and grade_entries (until released).

do $$
begin
  if to_regclass('public.course_enrolments') is null then
    raise exception 'Run 20261231002700_academic_courses.sql (migration 27) before this file.';
  end if;
  if to_regclass('public.assignments') is not null then
    raise exception 'The activity tables are already here. Nothing was changed.';
  end if;
end $$;

-- ------------------------------------------------------------------ assignments
create table public.assignments (
  id             uuid primary key default gen_random_uuid(),
  institution_id uuid not null,
  course_id      uuid not null,
  section_id     uuid,
  kind           text not null default 'chip_lab' check (kind in ('chip_lab', 'written')),
  title          text not null check (char_length(btrim(title)) between 2 and 200),
  instructions   text not null default '' check (char_length(instructions) <= 50000),
  -- What the student starts from: { "path": "source" }, as in chip_lab_designs.files.
  starter_files  jsonb not null default '{}'::jsonb check (jsonb_typeof(starter_files) = 'object' and pg_column_size(starter_files) <= 1048576),
  top_module     text check (top_module ~ '^[A-Za-z_][A-Za-z0-9_$]{0,127}$'),
  max_marks      numeric(8, 2) not null check (max_marks > 0 and max_marks <= 10000),
  max_versions   integer not null default 20 check (max_versions between 1 and 50),
  status         text not null default 'draft' check (status in ('draft', 'published', 'closed', 'archived')),
  available_from timestamptz,
  due_at         timestamptz,
  -- Handing in is possible until here, marked as late after due_at. Empty = nothing is accepted after due_at.
  late_until     timestamptz,
  created_by     uuid default auth.uid() references auth.users (id) on delete set null,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  unique (course_id, id),
  foreign key (institution_id, course_id) references public.courses (institution_id, id),
  foreign key (course_id, section_id) references public.course_sections (course_id, id),
  constraint assignments_dates check ((available_from is null or due_at is null or due_at > available_from) and (late_until is null or (due_at is not null and late_until > due_at)))
);
create index assignments_course on public.assignments (course_id, due_at);
create index assignments_section on public.assignments (section_id) where section_id is not null;
create index assignments_institution on public.assignments (institution_id);
create index assignments_created_by on public.assignments (created_by);

-- Staff only: never readable by a student, whatever the state of the assignment.
create table public.assignment_materials (
  assignment_id  uuid primary key references public.assignments (id) on delete cascade,
  institution_id uuid not null,
  course_id      uuid not null,
  hidden_files   jsonb not null default '{}'::jsonb check (jsonb_typeof(hidden_files) = 'object' and pg_column_size(hidden_files) <= 1048576),
  solution_files jsonb not null default '{}'::jsonb check (jsonb_typeof(solution_files) = 'object' and pg_column_size(solution_files) <= 1048576),
  marking_notes  text check (char_length(marking_notes) <= 50000),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  foreign key (course_id, assignment_id) references public.assignments (course_id, id) on delete cascade
);
create index assignment_materials_course on public.assignment_materials (course_id);

-- ------------------------------------------------------------------ submissions
create table public.assignment_submissions (
  id              uuid primary key default gen_random_uuid(),
  institution_id  uuid not null,
  course_id       uuid not null,
  assignment_id   uuid not null,
  enrolment_id    uuid not null,
  current_version integer not null default 0 check (current_version >= 0),
  submitted_at    timestamptz,
  is_late         boolean not null default false,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  unique (assignment_id, enrolment_id),
  unique (id, enrolment_id),
  foreign key (course_id, assignment_id) references public.assignments (course_id, id),
  foreign key (course_id, enrolment_id) references public.course_enrolments (course_id, id)
);
create index assignment_submissions_enrolment on public.assignment_submissions (enrolment_id);
create index assignment_submissions_course on public.assignment_submissions (course_id, submitted_at desc);

-- A frozen copy of what was handed in. Editing or deleting the Chip Lab design afterwards doesn't change it.
create table public.submission_versions (
  id               uuid primary key default gen_random_uuid(),
  submission_id    uuid not null,
  enrolment_id     uuid not null,
  version_number   integer not null check (version_number > 0),
  files            jsonb not null default '{}'::jsonb check (jsonb_typeof(files) = 'object' and pg_column_size(files) <= 1048576),
  top_module       text check (char_length(top_module) <= 128),
  answer_text      text check (char_length(answer_text) <= 100000),
  -- Where the files were copied from. Not foreign keys, so that Chip Lab's own tables stay independent of this one.
  design_id        uuid,
  design_revision  integer,
  content_sha256   text not null check (content_sha256 ~ '^[0-9a-f]{64}$'),
  is_late          boolean not null,
  submitted_at     timestamptz not null default clock_timestamp(),
  unique (submission_id, version_number),
  foreign key (submission_id, enrolment_id) references public.assignment_submissions (id, enrolment_id)
);
create index submission_versions_enrolment on public.submission_versions (enrolment_id);

-- ------------------------------------------------------------------ question banks
create table public.question_banks (
  id             uuid primary key default gen_random_uuid(),
  institution_id uuid not null references public.institutions (id),
  -- With a course: its teachers' own bank. Without one: shared by the college (or a department), kept by its administrators.
  course_id      uuid,
  section_id     uuid,
  department_id  uuid,
  name           text not null check (char_length(btrim(name)) between 2 and 150),
  description    text check (char_length(description) <= 2000),
  created_by     uuid default auth.uid() references auth.users (id) on delete set null,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  unique (institution_id, id),
  foreign key (institution_id, course_id) references public.courses (institution_id, id),
  foreign key (course_id, section_id) references public.course_sections (course_id, id),
  foreign key (institution_id, department_id) references public.departments (institution_id, id),
  constraint question_banks_owner check ((course_id is null or department_id is null) and (section_id is null or course_id is not null))
);
create index question_banks_course on public.question_banks (course_id) where course_id is not null;
create index question_banks_section on public.question_banks (section_id) where section_id is not null;
create index question_banks_department on public.question_banks (department_id) where department_id is not null;
create index question_banks_created_by on public.question_banks (created_by);

create table public.bank_questions (
  id             uuid primary key default gen_random_uuid(),
  institution_id uuid not null,
  bank_id        uuid not null,
  -- The kinds public.grade_response() marks by itself, and two that a teacher marks.
  kind           text not null check (kind in ('mcq', 'true-false', 'logic', 'identify', 'model', 'order', 'match', 'calculation', 'text', 'code')),
  prompt         text not null check (char_length(btrim(prompt)) between 1 and 20000),
  -- Options, figures, units and so on, as the student will see them. Answers go in bank_question_keys.
  body           jsonb not null default '{}'::jsonb check (jsonb_typeof(body) = 'object' and pg_column_size(body) <= 65536 and not body ?| array['answer', 'answers', 'key', 'correct', 'tolerance', 'explanation', 'display']),
  topic          text check (char_length(topic) <= 100),
  difficulty     text check (difficulty in ('beginner', 'intermediate', 'advanced')),
  default_marks  numeric(6, 2) not null default 1 check (default_marks > 0 and default_marks <= 1000),
  status         text not null default 'active' check (status in ('active', 'retired')),
  created_by     uuid default auth.uid() references auth.users (id) on delete set null,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  unique (institution_id, id),
  foreign key (institution_id, bank_id) references public.question_banks (institution_id, id) on delete cascade
);
create index bank_questions_bank on public.bank_questions (bank_id, status);
create index bank_questions_created_by on public.bank_questions (created_by);

-- { "kind", "answer", "tolerance"?, "explanation"? }: the shape public.grade_response() reads. Staff only.
create table public.bank_question_keys (
  question_id    uuid primary key references public.bank_questions (id) on delete cascade,
  institution_id uuid not null,
  key            jsonb not null check (jsonb_typeof(key) = 'object' and key ? 'answer' and pg_column_size(key) <= 65536),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);

-- ------------------------------------------------------------------ quizzes and examinations
create table public.assessments (
  id                uuid primary key default gen_random_uuid(),
  institution_id    uuid not null,
  course_id         uuid not null,
  section_id        uuid,
  kind              text not null check (kind in ('quiz', 'exam')),
  title             text not null check (char_length(btrim(title)) between 2 and 200),
  instructions      text not null default '' check (char_length(instructions) <= 20000),
  status            text not null default 'draft' check (status in ('draft', 'published', 'closed', 'archived')),
  opens_at          timestamptz,
  closes_at         timestamptz,
  duration_minutes  integer check (duration_minutes between 1 and 1440),
  max_attempts      integer not null default 1 check (max_attempts between 1 and 50),
  shuffle_questions boolean not null default false,
  created_by        uuid default auth.uid() references auth.users (id) on delete set null,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  unique (course_id, id),
  unique (institution_id, id),
  foreign key (institution_id, course_id) references public.courses (institution_id, id),
  foreign key (course_id, section_id) references public.course_sections (course_id, id),
  constraint assessments_dates check (opens_at is null or closes_at is null or closes_at > opens_at),
  constraint assessments_exam_timed check (kind <> 'exam' or status = 'draft' or (opens_at is not null and closes_at is not null and duration_minutes is not null))
);
create index assessments_course on public.assessments (course_id, kind, opens_at);
create index assessments_section on public.assessments (section_id) where section_id is not null;
create index assessments_created_by on public.assessments (created_by);

create table public.assessment_items (
  id             uuid primary key default gen_random_uuid(),
  institution_id uuid not null,
  assessment_id  uuid not null,
  question_id    uuid not null,
  position       integer not null default 0 check (position between 0 and 10000),
  marks          numeric(6, 2) not null default 1 check (marks > 0 and marks <= 1000),
  created_at     timestamptz not null default now(),
  unique (assessment_id, question_id),
  foreign key (institution_id, assessment_id) references public.assessments (institution_id, id) on delete cascade,
  foreign key (institution_id, question_id) references public.bank_questions (institution_id, id)
);
create index assessment_items_question on public.assessment_items (question_id);

create table public.assessment_attempts (
  id             uuid primary key default gen_random_uuid(),
  institution_id uuid not null,
  course_id      uuid not null,
  assessment_id  uuid not null,
  enrolment_id   uuid not null,
  attempt_number integer not null check (attempt_number > 0),
  status         text not null default 'in_progress' check (status in ('in_progress', 'submitted')),
  started_at     timestamptz not null default clock_timestamp(),
  -- Fixed when the attempt starts, from the database's clock. Empty = no time limit.
  deadline_at    timestamptz,
  submitted_at   timestamptz,
  -- The questions as this student got them, without answers. Later edits to the bank don't change it.
  paper          jsonb not null check (jsonb_typeof(paper) = 'array'),
  updated_at     timestamptz not null default now(),
  unique (assessment_id, enrolment_id, attempt_number),
  unique (id, enrolment_id),
  foreign key (course_id, assessment_id) references public.assessments (course_id, id),
  foreign key (course_id, enrolment_id) references public.course_enrolments (course_id, id),
  constraint assessment_attempts_submitted check ((status = 'submitted') = (submitted_at is not null))
);
create unique index assessment_attempts_one_open on public.assessment_attempts (assessment_id, enrolment_id) where status = 'in_progress';
create index assessment_attempts_enrolment on public.assessment_attempts (enrolment_id);

create table public.assessment_answers (
  attempt_id   uuid not null,
  enrolment_id uuid not null,
  question_id  uuid not null,
  response     jsonb not null check (pg_column_size(response) <= 262144),
  saved_at     timestamptz not null default clock_timestamp(),
  primary key (attempt_id, question_id),
  foreign key (attempt_id, enrolment_id) references public.assessment_attempts (id, enrolment_id)
);
create index assessment_answers_enrolment on public.assessment_answers (enrolment_id);

-- Marks per question, apart from the answers because a student may read those before the marks are released.
create table public.assessment_marks (
  attempt_id    uuid not null,
  enrolment_id  uuid not null,
  assessment_id uuid not null references public.assessments (id),
  question_id   uuid not null,
  marks         numeric(6, 2) not null check (marks >= 0),
  max_marks     numeric(6, 2) not null check (max_marks > 0),
  source        text not null check (source in ('automatic', 'teacher')),
  marked_by     uuid references auth.users (id) on delete set null,
  marked_at     timestamptz not null default now(),
  primary key (attempt_id, question_id),
  foreign key (attempt_id, enrolment_id) references public.assessment_attempts (id, enrolment_id),
  constraint assessment_marks_max check (marks <= max_marks)
);
create index assessment_marks_enrolment on public.assessment_marks (enrolment_id);
create index assessment_marks_assessment on public.assessment_marks (assessment_id);
create index assessment_marks_marked_by on public.assessment_marks (marked_by);

-- ------------------------------------------------------------------ gradebook
-- One column of the gradebook. Every assignment, quiz and exam gets one by itself; teachers can add others (viva, attendance).
-- released_at is the release switch: until it is set a student sees neither the column, nor marks, nor feedback.
create table public.grade_items (
  id             uuid primary key default gen_random_uuid(),
  institution_id uuid not null,
  course_id      uuid not null,
  section_id     uuid,
  assignment_id  uuid unique,
  assessment_id  uuid unique,
  title          text not null check (char_length(btrim(title)) between 1 and 200),
  max_marks      numeric(8, 2) not null check (max_marks >= 0 and max_marks <= 100000),
  weight         numeric(6, 2) not null default 1 check (weight >= 0 and weight <= 1000),
  position       integer not null default 0 check (position between 0 and 10000),
  released_at    timestamptz,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  unique (course_id, id),
  foreign key (institution_id, course_id) references public.courses (institution_id, id),
  foreign key (course_id, section_id) references public.course_sections (course_id, id),
  foreign key (course_id, assignment_id) references public.assignments (course_id, id) on delete cascade,
  foreign key (course_id, assessment_id) references public.assessments (course_id, id) on delete cascade,
  constraint grade_items_one_source check (assignment_id is null or assessment_id is null)
);
create index grade_items_course on public.grade_items (course_id, position);
create index grade_items_section on public.grade_items (section_id) where section_id is not null;
create index grade_items_institution on public.grade_items (institution_id);

create table public.grade_entries (
  id             uuid primary key default gen_random_uuid(),
  institution_id uuid not null,
  course_id      uuid not null,
  grade_item_id  uuid not null,
  enrolment_id   uuid not null,
  marks          numeric(8, 2) check (marks >= 0),
  -- provisional: something still has to be marked. excused: doesn't count.
  status         text not null default 'final' check (status in ('provisional', 'final', 'excused')),
  source         text not null default 'teacher' check (source in ('automatic', 'teacher')),
  graded_by      uuid references auth.users (id) on delete set null,
  graded_at      timestamptz not null default now(),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  unique (grade_item_id, enrolment_id),
  foreign key (course_id, grade_item_id) references public.grade_items (course_id, id),
  foreign key (course_id, enrolment_id) references public.course_enrolments (course_id, id)
);
create index grade_entries_enrolment on public.grade_entries (enrolment_id);
create index grade_entries_course on public.grade_entries (course_id);
create index grade_entries_graded_by on public.grade_entries (graded_by);

create table public.teacher_feedback (
  id                    uuid primary key default gen_random_uuid(),
  institution_id        uuid not null,
  course_id             uuid not null,
  grade_item_id         uuid not null,
  enrolment_id          uuid not null,
  -- Optional: the exact version or attempt it is about.
  submission_version_id uuid references public.submission_versions (id),
  attempt_id            uuid references public.assessment_attempts (id),
  body                  text not null check (char_length(btrim(body)) between 1 and 20000),
  -- A student sees it once it is published and the column of the gradebook is released.
  status                text not null default 'draft' check (status in ('draft', 'published')),
  created_by            uuid default auth.uid() references auth.users (id) on delete set null,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),
  foreign key (course_id, grade_item_id) references public.grade_items (course_id, id),
  foreign key (course_id, enrolment_id) references public.course_enrolments (course_id, id)
);
create index teacher_feedback_enrolment on public.teacher_feedback (enrolment_id);
create index teacher_feedback_item on public.teacher_feedback (grade_item_id);
create index teacher_feedback_course on public.teacher_feedback (course_id);
create index teacher_feedback_version on public.teacher_feedback (submission_version_id) where submission_version_id is not null;
create index teacher_feedback_attempt on public.teacher_feedback (attempt_id) where attempt_id is not null;
create index teacher_feedback_created_by on public.teacher_feedback (created_by);

-- ------------------------------------------------------------------ triggers: scope, checks, gradebook columns
-- The college (and course) of a row comes from its parent, not from the browser.
create or replace function private.academic_scope_from_parent() returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  case tg_table_name
    when 'assignment_materials' then
      select a.institution_id, a.course_id into new.institution_id, new.course_id from public.assignments a where a.id = new.assignment_id;
    when 'question_banks' then
      if new.course_id is not null then
        select c.institution_id into new.institution_id from public.courses c where c.id = new.course_id;
      end if;
    when 'bank_questions' then
      select b.institution_id into new.institution_id from public.question_banks b where b.id = new.bank_id;
    when 'bank_question_keys' then
      select q.institution_id into new.institution_id from public.bank_questions q where q.id = new.question_id;
    when 'assessment_items' then
      select a.institution_id into new.institution_id from public.assessments a where a.id = new.assessment_id;
    when 'teacher_feedback' then
      select g.institution_id, g.course_id into new.institution_id, new.course_id from public.grade_items g where g.id = new.grade_item_id;
  end case;
  return new;
end
$$;

-- The same file rules as a Chip Lab project (1 to 64 files, safe paths), or no files at all.
create or replace function private.academic_check_files() returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  r jsonb := to_jsonb(new);
  c text;
begin
  foreach c in array tg_argv loop
    if r -> c <> '{}'::jsonb and not public.chip_lab_files_ok(r -> c) then
      raise exception 'Files must be 1 to 64 text files with simple names.' using errcode = 'check_violation';
    end if;
  end loop;
  return new;
end
$$;

-- A paper is fixed once a student has started it: no question added, removed or worth something else.
create or replace function private.academic_items_guard() returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  a uuid := case when tg_op = 'DELETE' then old.assessment_id else new.assessment_id end;
begin
  if (tg_op <> 'UPDATE' or new.marks <> old.marks) and exists (select 1 from public.assessment_attempts t where t.assessment_id = a) then
    raise exception 'Students have already started this paper, so its questions and marks can''t change.' using errcode = 'check_violation';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end
$$;

-- Automatic marking and hand marking both read the question's kind, so it stays what the students were given.
create or replace function private.academic_question_guard() returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  if (new.kind, new.prompt, new.body) is distinct from (old.kind, old.prompt, old.body)
     and exists (select 1 from public.assessment_items i join public.assessment_attempts t on t.assessment_id = i.assessment_id where i.question_id = old.id) then
    raise exception 'Students have already been given this question. Retire it and write a new one.' using errcode = 'check_violation';
  end if;
  return new;
end
$$;

create or replace function private.academic_sync_grade_item() returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  if tg_table_name = 'assignments' then
    insert into public.grade_items (institution_id, course_id, section_id, assignment_id, title, max_marks)
    values (new.institution_id, new.course_id, new.section_id, new.id, new.title, new.max_marks)
    on conflict (assignment_id) do update set title = excluded.title, section_id = excluded.section_id, max_marks = excluded.max_marks;
  elsif tg_table_name = 'assessments' then
    insert into public.grade_items (institution_id, course_id, section_id, assessment_id, title, max_marks)
    values (new.institution_id, new.course_id, new.section_id, new.id, new.title, 0)
    on conflict (assessment_id) do update set title = excluded.title, section_id = excluded.section_id;
  else
    update public.grade_items g
       set max_marks = (select coalesce(sum(i.marks), 0) from public.assessment_items i where i.assessment_id = g.assessment_id)
     where g.assessment_id = case when tg_op = 'DELETE' then old.assessment_id else new.assessment_id end;
  end if;
  return null;
end
$$;

create or replace function private.academic_grade_item_guard() returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  -- pg_trigger_depth() = 1: a direct edit, not the one that follows an edit of the assignment or paper.
  if pg_trigger_depth() = 1 and (old.assignment_id is not null or old.assessment_id is not null) and (new.title, new.max_marks) is distinct from (old.title, old.max_marks) then
    raise exception 'Change the title and marks on the assignment or paper itself.' using errcode = 'check_violation';
  end if;
  if new.max_marks < old.max_marks and exists (select 1 from public.grade_entries e where e.grade_item_id = old.id and e.marks > new.max_marks) then
    raise exception 'A student already has more marks than that.' using errcode = 'check_violation';
  end if;
  return new;
end
$$;

-- Feedback about a version or an attempt has to be about this student's version or attempt, for this activity.
create or replace function private.academic_feedback_guard() returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  if new.submission_version_id is not null and not exists (
       select 1 from public.submission_versions v join public.assignment_submissions s on s.id = v.submission_id join public.grade_items g on g.assignment_id = s.assignment_id
        where v.id = new.submission_version_id and v.enrolment_id = new.enrolment_id and g.id = new.grade_item_id)
     or new.attempt_id is not null and not exists (
       select 1 from public.assessment_attempts t join public.grade_items g on g.assessment_id = t.assessment_id
        where t.id = new.attempt_id and t.enrolment_id = new.enrolment_id and g.id = new.grade_item_id) then
    raise exception 'That submission doesn''t belong to this student and activity.' using errcode = 'check_violation';
  end if;
  return new;
end
$$;

do $$
declare t text;
begin
  foreach t in array array['assignments', 'assessments', 'grade_items'] loop
    execute format('create trigger a_scope before insert on public.%I for each row execute function private.academic_scope_from_course()', t);
  end loop;
  foreach t in array array['assignment_materials', 'question_banks', 'bank_questions', 'bank_question_keys', 'assessment_items', 'teacher_feedback'] loop
    execute format('create trigger a_scope before insert on public.%I for each row execute function private.academic_scope_from_parent()', t);
  end loop;
  foreach t in array array['assignments', 'assignment_materials', 'assignment_submissions', 'question_banks', 'bank_questions', 'bank_question_keys', 'assessments',
                           'assessment_attempts', 'grade_items', 'grade_entries', 'teacher_feedback'] loop
    execute format('create trigger z_touch before update on public.%I for each row execute function public.touch_updated_at()', t);
  end loop;
end $$;
create trigger b_files before insert or update on public.assignments for each row execute function private.academic_check_files('starter_files');
create trigger b_files before insert or update on public.assignment_materials for each row execute function private.academic_check_files('hidden_files', 'solution_files');
create trigger b_guard before insert or update or delete on public.assessment_items for each row execute function private.academic_items_guard();
create trigger b_guard before update on public.bank_questions for each row execute function private.academic_question_guard();
create trigger b_guard before update on public.grade_items for each row execute function private.academic_grade_item_guard();
create trigger b_guard before insert or update on public.teacher_feedback for each row execute function private.academic_feedback_guard();
create trigger c_grade_item after insert or update on public.assignments for each row execute function private.academic_sync_grade_item();
create trigger c_grade_item after insert or update on public.assessments for each row execute function private.academic_sync_grade_item();
create trigger c_grade_item after insert or update or delete on public.assessment_items for each row execute function private.academic_sync_grade_item();

create trigger zz_audit after insert or update or delete on public.assignments for each row execute function private.academic_audit('id', 'title', 'section_id', 'max_marks', 'max_versions', 'status', 'available_from', 'due_at', 'late_until');
create trigger zz_audit after insert or update or delete on public.assignment_submissions for each row execute function private.academic_audit('id', 'assignment_id', 'enrolment_id', 'current_version', 'is_late');
create trigger zz_audit after insert or update or delete on public.assessments for each row execute function private.academic_audit('id', 'kind', 'title', 'section_id', 'status', 'opens_at', 'closes_at', 'duration_minutes', 'max_attempts');
create trigger zz_audit after insert or update or delete on public.assessment_attempts for each row execute function private.academic_audit('id', 'assessment_id', 'enrolment_id', 'attempt_number', 'status', 'deadline_at', 'submitted_at');
create trigger zz_audit after insert or update or delete on public.grade_items for each row execute function private.academic_audit('id', 'title', 'max_marks', 'weight', 'released_at');
create trigger zz_audit after insert or update or delete on public.grade_entries for each row execute function private.academic_audit('id', 'grade_item_id', 'enrolment_id', 'marks', 'status', 'source');
create trigger zz_audit after insert or update or delete on public.teacher_feedback for each row execute function private.academic_audit('id', 'grade_item_id', 'enrolment_id', 'status');

-- ------------------------------------------------------------------ helpers for the policies
-- Question banks the caller may read (p_write false) or change (true). Never one that belongs to a course they only study in.
create or replace function public.academic_question_banks(p_write boolean default false) returns setof uuid
language sql stable security definer
set search_path = ''
as $$
  select b.id from public.question_banks b
   where case when b.course_id is not null then b.course_id in (select public.academic_courses_with('manage_activities')) and public.academic_can(b.course_id, b.section_id, 'manage_activities')
              else b.institution_id in (select public.academic_my_institutions(array['institution_admin']))
                or b.department_id in (select public.academic_managed_departments())
                or (not p_write and b.institution_id in (select public.academic_my_institutions(array['faculty']))) end
$$;

-- Gradebook columns released to the caller as a student.
create or replace function public.academic_released_items() returns setof uuid
language sql stable security definer
set search_path = ''
as $$
  select g.id from public.grade_items g
   where g.released_at is not null and g.released_at <= now() and g.course_id in (select public.academic_my_courses())
     and (g.section_id is null or g.section_id in (select public.academic_my_sections()))
$$;

-- ------------------------------------------------------------------ actions: handing in an assignment
-- Either p_design (one of the caller's own Chip Lab projects; its files are copied from the database) or p_files / p_text.
-- The student, course, time and lateness all come from the database.
create or replace function public.academic_submit_assignment(p_assignment uuid, p_design uuid default null, p_files jsonb default null, p_top_module text default null, p_text text default null)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  a public.assignments%rowtype;
  e public.course_enrolments%rowtype;
  s public.assignment_submissions%rowtype;
  d public.chip_lab_designs%rowtype;
  f jsonb := coalesce(p_files, '{}'::jsonb);
  top text := nullif(btrim(p_top_module), '');
  t timestamptz := clock_timestamp();
  late boolean;
begin
  select * into a from public.assignments where id = p_assignment and status in ('published', 'closed') and (available_from is null or available_from <= t);
  select * into e from private.academic_my_enrolment_rows() x where x.course_id = a.course_id and x.status = 'active' and (a.section_id is null or x.section_id = a.section_id);
  if a.id is null or e.id is null then perform private.academic_denied(); end if;
  if a.status <> 'published' or t > coalesce(a.late_until, a.due_at, 'infinity'::timestamptz)
     or not exists (select 1 from public.courses c where c.id = a.course_id and c.status = 'active') then
    raise exception 'This assignment is closed.' using errcode = 'check_violation';
  end if;
  late := a.due_at is not null and t > a.due_at;
  if p_design is not null then
    select * into d from public.chip_lab_designs where id = p_design and user_id = auth.uid();
    if not found then perform private.academic_denied(); end if;
    f := d.files;
    top := coalesce(top, d.top_module);
  end if;
  if f <> '{}'::jsonb and (pg_column_size(f) > 1048576 or not public.chip_lab_files_ok(f)) then
    raise exception 'Files must be 1 to 64 text files, under 1 MB together.' using errcode = 'check_violation';
  end if;
  if (a.kind = 'chip_lab' and f = '{}'::jsonb) or (f = '{}'::jsonb and nullif(btrim(p_text), '') is null) then
    raise exception 'There is nothing to hand in yet.' using errcode = 'check_violation';
  end if;
  insert into public.assignment_submissions (institution_id, course_id, assignment_id, enrolment_id)
  values (a.institution_id, a.course_id, a.id, e.id) on conflict (assignment_id, enrolment_id) do nothing;
  select * into s from public.assignment_submissions where assignment_id = a.id and enrolment_id = e.id for update;
  if s.current_version >= a.max_versions then
    raise exception 'You have handed this in % times, which is the limit.', a.max_versions using errcode = 'check_violation';
  end if;
  insert into public.submission_versions (submission_id, enrolment_id, version_number, files, top_module, answer_text, design_id, design_revision, content_sha256, is_late, submitted_at)
  values (s.id, e.id, s.current_version + 1, f, top, nullif(p_text, ''), d.id, d.revision,
          encode(extensions.digest(f::text || chr(10) || coalesce(p_text, ''), 'sha256'), 'hex'), late, t);
  update public.assignment_submissions set current_version = s.current_version + 1, submitted_at = t, is_late = late where id = s.id;
  return jsonb_build_object('submission_id', s.id, 'version_number', s.current_version + 1, 'submitted_at', t, 'is_late', late);
end
$$;

-- ------------------------------------------------------------------ quizzes and exams: marking
-- The gradebook entry of one student for one paper: the best submitted attempt. An entry a teacher typed in is left alone.
create or replace function private.academic_refresh_grade(p_assessment uuid, p_enrolment uuid) returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  g public.grade_items%rowtype;
  total numeric;
  open_items boolean;
begin
  select * into g from public.grade_items where assessment_id = p_assessment;
  select max(x.sum) into total from (
    select coalesce(sum(m.marks), 0) as sum from public.assessment_attempts t left join public.assessment_marks m on m.attempt_id = t.id
     where t.assessment_id = p_assessment and t.enrolment_id = p_enrolment and t.status = 'submitted' group by t.id) x;
  if total is null then return; end if;
  -- An answered question without a mark is waiting for a teacher.
  select exists (select 1 from public.assessment_attempts t join public.assessment_answers r on r.attempt_id = t.id
                  where t.assessment_id = p_assessment and t.enrolment_id = p_enrolment and t.status = 'submitted'
                    and not exists (select 1 from public.assessment_marks m where m.attempt_id = t.id and m.question_id = r.question_id)) into open_items;
  insert into public.grade_entries as x (institution_id, course_id, grade_item_id, enrolment_id, marks, status, source)
  values (g.institution_id, g.course_id, g.id, p_enrolment, total, case when open_items then 'provisional' else 'final' end, 'automatic')
  on conflict (grade_item_id, enrolment_id) do update set marks = excluded.marks, status = excluded.status, graded_at = now() where x.source = 'automatic';
end
$$;

-- Closes an attempt and marks what can be marked by itself. Only the functions below call it.
create or replace function private.academic_finish_attempt(p_attempt uuid) returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  a public.assessment_attempts%rowtype;
begin
  select * into a from public.assessment_attempts where id = p_attempt for update;
  if a.status <> 'in_progress' then return; end if;
  update public.assessment_attempts set status = 'submitted', submitted_at = least(clock_timestamp(), coalesce(deadline_at, 'infinity'::timestamptz)) where id = a.id;
  insert into public.assessment_marks (attempt_id, enrolment_id, assessment_id, question_id, marks, max_marks, source)
  select a.id, a.enrolment_id, a.assessment_id, (i ->> 'question_id')::uuid,
         case when r.response is not null and public.grade_response(k.key || jsonb_build_object('kind', i ->> 'kind'), r.response) then (i ->> 'marks')::numeric else 0 end,
         (i ->> 'marks')::numeric, 'automatic'
    from jsonb_array_elements(a.paper) i
    left join public.assessment_answers r on r.attempt_id = a.id and r.question_id = (i ->> 'question_id')::uuid
    left join public.bank_question_keys k on k.question_id = (i ->> 'question_id')::uuid
   -- Unanswered is zero. Answered text and code, and questions without a key, wait for a teacher.
   where r.response is null or ((i ->> 'kind') not in ('text', 'code') and k.key is not null)
  on conflict (attempt_id, question_id) do nothing;
  perform private.academic_refresh_grade(a.assessment_id, a.enrolment_id);
end
$$;

create or replace function private.academic_attempt_json(p_attempt uuid) returns jsonb
language sql stable security definer
set search_path = ''
as $$
  select jsonb_build_object('attempt_id', t.id, 'assessment_id', t.assessment_id, 'attempt_number', t.attempt_number, 'status', t.status, 'started_at', t.started_at,
                            'deadline_at', t.deadline_at, 'submitted_at', t.submitted_at, 'server_time', clock_timestamp(), 'paper', t.paper,
                            'answers', (select coalesce(jsonb_object_agg(r.question_id, r.response), '{}'::jsonb) from public.assessment_answers r where r.attempt_id = t.id))
    from public.assessment_attempts t where t.id = p_attempt
$$;

-- The caller's own attempt, locked, or a refusal.
create or replace function private.academic_own_attempt(p_attempt uuid) returns public.assessment_attempts
language plpgsql security definer
set search_path = ''
as $$
declare
  t public.assessment_attempts%rowtype;
begin
  select * into t from public.assessment_attempts where id = p_attempt and enrolment_id in (select public.academic_my_enrolments()) for update;
  if not found then perform private.academic_denied(); end if;
  return t;
end
$$;

-- Starts a quiz or exam, or carries on with the open attempt. This is the only way a student gets the questions.
create or replace function public.academic_start_attempt(p_assessment uuid) returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  a public.assessments%rowtype;
  e public.course_enrolments%rowtype;
  t public.assessment_attempts%rowtype;
  n integer;
  questions jsonb;
  started timestamptz := clock_timestamp();
begin
  select * into a from public.assessments where id = p_assessment and status in ('published', 'closed');
  select * into e from private.academic_my_enrolment_rows() x where x.course_id = a.course_id and x.status = 'active' and (a.section_id is null or x.section_id = a.section_id);
  if a.id is null or e.id is null then perform private.academic_denied(); end if;
  -- One start at a time per student (two tabs).
  perform 1 from public.course_enrolments where id = e.id for update;
  select * into t from public.assessment_attempts where assessment_id = a.id and enrolment_id = e.id and status = 'in_progress';
  if found then
    if t.deadline_at is null or started <= t.deadline_at then return private.academic_attempt_json(t.id) || jsonb_build_object('resumed', true); end if;
    perform private.academic_finish_attempt(t.id);
    -- Returned, not raised, so that closing it isn't undone.
    return private.academic_attempt_json(t.id) || jsonb_build_object('resumed', false);
  end if;
  if a.status <> 'published' or started < coalesce(a.opens_at, '-infinity'::timestamptz) or started >= coalesce(a.closes_at, 'infinity'::timestamptz)
     or not exists (select 1 from public.courses c where c.id = a.course_id and c.status = 'active') then
    raise exception 'This isn''t open now.' using errcode = 'check_violation';
  end if;
  select count(*) into n from public.assessment_attempts where assessment_id = a.id and enrolment_id = e.id;
  if n >= a.max_attempts then raise exception 'You have no attempts left.' using errcode = 'check_violation'; end if;
  select jsonb_agg(jsonb_build_object('question_id', q.id, 'kind', q.kind, 'prompt', q.prompt, 'body', q.body, 'marks', i.marks)
                   order by case when a.shuffle_questions then random() else 0 end, i.position, i.id)
    into questions from public.assessment_items i join public.bank_questions q on q.id = i.question_id where i.assessment_id = a.id;
  if questions is null then raise exception 'This paper has no questions yet.' using errcode = 'check_violation'; end if;
  insert into public.assessment_attempts (institution_id, course_id, assessment_id, enrolment_id, attempt_number, started_at, deadline_at, paper)
  values (a.institution_id, a.course_id, a.id, e.id, n + 1, started, least(started + make_interval(mins => a.duration_minutes), a.closes_at), questions)
  returning * into t;
  return private.academic_attempt_json(t.id) || jsonb_build_object('resumed', false);
end
$$;

-- Saves answers: { "<question id>": <response> }; null clears one. Returns { "status": "saved" }, or "closed" when the time is up:
-- the attempt is then closed with the answers saved before that. 15 seconds are allowed for a slow connection.
create or replace function public.academic_save_answers(p_attempt uuid, p_answers jsonb) returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  t public.assessment_attempts%rowtype;
begin
  t := private.academic_own_attempt(p_attempt);
  if t.status <> 'in_progress' then return jsonb_build_object('status', 'closed', 'submitted_at', t.submitted_at); end if;
  if clock_timestamp() > t.deadline_at + interval '15 seconds' then
    perform private.academic_finish_attempt(t.id);
    return jsonb_build_object('status', 'closed', 'submitted_at', t.deadline_at);
  end if;
  if p_answers is null or jsonb_typeof(p_answers) <> 'object' or pg_column_size(p_answers) > 1048576 then
    raise exception 'Answers must be an object under 1 MB.' using errcode = 'check_violation';
  end if;
  -- Only questions on this student's paper; anything else in the object is ignored.
  delete from public.assessment_answers r where r.attempt_id = t.id and p_answers -> r.question_id::text = 'null'::jsonb;
  insert into public.assessment_answers (attempt_id, enrolment_id, question_id, response, saved_at)
  select t.id, t.enrolment_id, (i ->> 'question_id')::uuid, p_answers -> (i ->> 'question_id'), clock_timestamp()
    from jsonb_array_elements(t.paper) i where jsonb_typeof(p_answers -> (i ->> 'question_id')) <> 'null'
  on conflict (attempt_id, question_id) do update set response = excluded.response, saved_at = excluded.saved_at;
  return jsonb_build_object('status', 'saved', 'server_time', clock_timestamp(), 'deadline_at', t.deadline_at);
end
$$;

-- Hands the attempt in. Doing it twice is safe. It says nothing about marks: those appear when the teacher releases them.
create or replace function public.academic_submit_attempt(p_attempt uuid, p_answers jsonb default null) returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  t public.assessment_attempts%rowtype;
begin
  t := private.academic_own_attempt(p_attempt);
  if t.status = 'in_progress' then
    -- private.…_impl: the version without the rate limit (migration 16's wrappers).
    if p_answers is not null then perform private.academic_save_answers_impl(p_attempt, p_answers); end if;
    perform private.academic_finish_attempt(p_attempt);
  end if;
  select * into t from public.assessment_attempts where id = p_attempt;
  return jsonb_build_object('attempt_id', t.id, 'status', t.status, 'submitted_at', t.submitted_at);
end
$$;

-- ------------------------------------------------------------------ actions: marks
-- Marks one question of a handed-in attempt by hand.
create or replace function public.academic_mark_answer(p_attempt uuid, p_question uuid, p_marks numeric) returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  t public.assessment_attempts%rowtype;
  top numeric;
begin
  select * into t from public.assessment_attempts where id = p_attempt for update;
  if not found or t.enrolment_id not in (select public.academic_enrolments_with('grade')) or private.academic_is_own_enrolment(t.enrolment_id) then perform private.academic_denied(); end if;
  if t.status = 'in_progress' then
    if t.deadline_at is null or clock_timestamp() <= t.deadline_at + interval '15 seconds' then
      raise exception 'The student hasn''t handed this in yet.' using errcode = 'check_violation';
    end if;
    perform private.academic_finish_attempt(t.id);
  end if;
  select (i ->> 'marks')::numeric into top from jsonb_array_elements(t.paper) i where i ->> 'question_id' = p_question::text;
  if top is null then raise exception 'This question isn''t on the paper.' using errcode = 'check_violation'; end if;
  if p_marks is null or p_marks < 0 or p_marks > top then raise exception 'Marks must be between 0 and %.', top using errcode = 'check_violation'; end if;
  insert into public.assessment_marks (attempt_id, enrolment_id, assessment_id, question_id, marks, max_marks, source, marked_by)
  values (t.id, t.enrolment_id, t.assessment_id, p_question, p_marks, top, 'teacher', auth.uid())
  on conflict (attempt_id, question_id) do update set marks = excluded.marks, source = 'teacher', marked_by = excluded.marked_by, marked_at = now();
  perform private.academic_refresh_grade(t.assessment_id, t.enrolment_id);
end
$$;

-- Types a mark into the gradebook. It replaces an automatic one and is not replaced by one.
create or replace function public.academic_record_grade(p_grade_item uuid, p_enrolment uuid, p_marks numeric, p_status text default 'final') returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  g public.grade_items%rowtype;
begin
  select * into g from public.grade_items where id = p_grade_item for share;
  if not found or p_enrolment is null or p_enrolment not in (select public.academic_enrolments_with('grade')) or private.academic_is_own_enrolment(p_enrolment)
     or not exists (select 1 from public.course_enrolments e where e.id = p_enrolment and e.course_id = g.course_id and (g.section_id is null or e.section_id = g.section_id)) then
    perform private.academic_denied();
  end if;
  if p_marks < 0 or p_marks > g.max_marks then raise exception 'Marks must be between 0 and %.', g.max_marks using errcode = 'check_violation'; end if;
  insert into public.grade_entries (institution_id, course_id, grade_item_id, enrolment_id, marks, status, source, graded_by)
  values (g.institution_id, g.course_id, g.id, p_enrolment, p_marks, coalesce(p_status, 'final'), 'teacher', auth.uid())
  on conflict (grade_item_id, enrolment_id) do update set marks = excluded.marks, status = excluded.status, source = 'teacher', graded_by = excluded.graded_by, graded_at = now();
end
$$;

-- Shows a column of the gradebook to the students, or hides it again.
create or replace function public.academic_release_grades(p_grade_item uuid, p_released boolean default true) returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  g public.grade_items%rowtype;
begin
  select * into g from public.grade_items where id = p_grade_item for update;
  if not found or not public.academic_can(g.course_id, g.section_id, 'release_grades') then perform private.academic_denied(); end if;
  update public.grade_items set released_at = case when p_released then coalesce(released_at, now()) end where id = g.id;
end
$$;

-- ------------------------------------------------------------------ a student's own copy
-- Everything the college part holds about the caller, limited by the same policies as every other read (so unreleased marks
-- aren't in it). export_my_data() is left as it is; the page "Download my data" adds this once colleges are switched on.
create or replace function public.academic_export_my_data() returns jsonb
language plpgsql stable security invoker
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  mine uuid[];
begin
  if me is null then raise exception 'Not signed in' using errcode = '42501'; end if;
  select coalesce(array_agg(e.id), '{}') into mine
    from public.course_enrolments e join public.institution_memberships m on m.id = e.membership_id where m.user_id = me;
  return jsonb_build_object(
    'format', 'semitree.academic-export', 'version', 1, 'exported_at', now(),
    'memberships', (select coalesce(jsonb_agg(to_jsonb(x)), '[]') from public.institution_memberships x where x.user_id = me),
    'enrolments', (select coalesce(jsonb_agg(to_jsonb(x)), '[]') from public.course_enrolments x where x.id = any (mine)),
    'submissions', (select coalesce(jsonb_agg(to_jsonb(x)), '[]') from public.assignment_submissions x where x.enrolment_id = any (mine)),
    'submission_versions', (select coalesce(jsonb_agg(to_jsonb(x)), '[]') from public.submission_versions x where x.enrolment_id = any (mine)),
    'attempts', (select coalesce(jsonb_agg(to_jsonb(x) - 'paper'), '[]') from public.assessment_attempts x where x.enrolment_id = any (mine)),
    'answers', (select coalesce(jsonb_agg(to_jsonb(x)), '[]') from public.assessment_answers x where x.enrolment_id = any (mine)),
    'marks', (select coalesce(jsonb_agg(to_jsonb(x)), '[]') from public.assessment_marks x where x.enrolment_id = any (mine)),
    'grades', (select coalesce(jsonb_agg(to_jsonb(x)), '[]') from public.grade_entries x where x.enrolment_id = any (mine)),
    'feedback', (select coalesce(jsonb_agg(to_jsonb(x)), '[]') from public.teacher_feedback x where x.enrolment_id = any (mine)));
end
$$;

-- ------------------------------------------------------------------ rights
do $$
declare t text;
begin
  foreach t in array array['assignments', 'assignment_materials', 'assignment_submissions', 'submission_versions', 'question_banks', 'bank_questions', 'bank_question_keys', 'assessments',
                           'assessment_items', 'assessment_attempts', 'assessment_answers', 'assessment_marks', 'grade_items', 'grade_entries', 'teacher_feedback'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
  end loop;
end $$;
-- No write grant on submissions, versions, attempts, answers, marks and grade entries: only the functions above write them.
grant insert (id, institution_id, course_id, section_id, kind, title, instructions, starter_files, top_module, max_marks, max_versions, status, available_from, due_at, late_until),
      update (section_id, title, instructions, starter_files, top_module, max_marks, max_versions, status, available_from, due_at, late_until), delete on public.assignments to authenticated;
grant insert (assignment_id, institution_id, course_id, hidden_files, solution_files, marking_notes), update (hidden_files, solution_files, marking_notes), delete on public.assignment_materials to authenticated;
grant insert (id, institution_id, course_id, section_id, department_id, name, description), update (name, description), delete on public.question_banks to authenticated;
grant insert (id, institution_id, bank_id, kind, prompt, body, topic, difficulty, default_marks, status), update (kind, prompt, body, topic, difficulty, default_marks, status), delete on public.bank_questions to authenticated;
grant insert (question_id, institution_id, key), update (key), delete on public.bank_question_keys to authenticated;
grant insert (id, institution_id, course_id, section_id, kind, title, instructions, status, opens_at, closes_at, duration_minutes, max_attempts, shuffle_questions),
      update (section_id, title, instructions, status, opens_at, closes_at, duration_minutes, max_attempts, shuffle_questions), delete on public.assessments to authenticated;
grant insert (id, institution_id, assessment_id, question_id, position, marks), update (position, marks), delete on public.assessment_items to authenticated;
grant insert (id, institution_id, course_id, section_id, title, max_marks, weight, position), update (title, max_marks, weight, position), delete on public.grade_items to authenticated;
grant insert (id, institution_id, course_id, grade_item_id, enrolment_id, submission_version_id, attempt_id, body, status), update (body, status), delete on public.teacher_feedback to authenticated;

create policy "assignments: staff read" on public.assignments for select to authenticated
  using (course_id in (select public.academic_courses_with('view')) and (status <> 'draft' or public.academic_can(course_id, section_id, 'manage_activities')));
create policy "assignments: students read published ones" on public.assignments for select to authenticated
  using (status in ('published', 'closed') and (available_from is null or available_from <= now()) and course_id in (select public.academic_my_courses())
         and (section_id is null or section_id in (select public.academic_my_sections())));
create policy "assignments: permitted staff add" on public.assignments for insert to authenticated with check (public.academic_can(course_id, section_id, 'manage_activities'));
create policy "assignments: permitted staff update" on public.assignments for update to authenticated
  using (public.academic_can(course_id, section_id, 'manage_activities')) with check (public.academic_can(course_id, section_id, 'manage_activities'));
create policy "assignments: permitted staff delete" on public.assignments for delete to authenticated using (public.academic_can(course_id, section_id, 'manage_activities'));

-- The subquery reads assignments (assessments, below) under their own policies, which don't read this table back.
create policy "materials: permitted staff read" on public.assignment_materials for select to authenticated
  using (exists (select 1 from public.assignments a where a.id = assignment_id and (public.academic_can(a.course_id, a.section_id, 'manage_activities') or public.academic_can(a.course_id, a.section_id, 'grade'))));
create policy "materials: permitted staff add" on public.assignment_materials for insert to authenticated
  with check (exists (select 1 from public.assignments a where a.id = assignment_id and public.academic_can(a.course_id, a.section_id, 'manage_activities')));
create policy "materials: permitted staff update" on public.assignment_materials for update to authenticated
  using (exists (select 1 from public.assignments a where a.id = assignment_id and public.academic_can(a.course_id, a.section_id, 'manage_activities')))
  with check (exists (select 1 from public.assignments a where a.id = assignment_id and public.academic_can(a.course_id, a.section_id, 'manage_activities')));
create policy "materials: permitted staff delete" on public.assignment_materials for delete to authenticated
  using (exists (select 1 from public.assignments a where a.id = assignment_id and public.academic_can(a.course_id, a.section_id, 'manage_activities')));

create policy "submissions: own" on public.assignment_submissions for select to authenticated using (enrolment_id in (select public.academic_my_enrolments()));
create policy "submissions: markers read" on public.assignment_submissions for select to authenticated using (enrolment_id in (select public.academic_enrolments_with('grade')));
create policy "submission versions: own" on public.submission_versions for select to authenticated using (enrolment_id in (select public.academic_my_enrolments()));
create policy "submission versions: markers read" on public.submission_versions for select to authenticated using (enrolment_id in (select public.academic_enrolments_with('grade')));

create policy "banks: permitted staff read" on public.question_banks for select to authenticated using (id in (select public.academic_question_banks(false)));
-- By its columns too, so that whoever adds a bank gets it back.
create policy "banks: owners read" on public.question_banks for select to authenticated
  using (case when course_id is not null then course_id in (select public.academic_courses_with('manage_activities')) and public.academic_can(course_id, section_id, 'manage_activities')
              else institution_id in (select public.academic_my_institutions(array['institution_admin'])) or department_id in (select public.academic_managed_departments()) end);
create policy "banks: owners add" on public.question_banks for insert to authenticated
  with check (case when course_id is not null then public.academic_can(course_id, section_id, 'manage_activities')
                   else institution_id in (select public.academic_my_institutions(array['institution_admin'])) or department_id in (select public.academic_managed_departments()) end);
create policy "banks: owners update" on public.question_banks for update to authenticated
  using (id in (select public.academic_question_banks(true))) with check (id in (select public.academic_question_banks(true)));
create policy "banks: owners delete" on public.question_banks for delete to authenticated using (id in (select public.academic_question_banks(true)));

create policy "questions: permitted staff read" on public.bank_questions for select to authenticated using (bank_id in (select public.academic_question_banks(false)));
create policy "questions: owners add" on public.bank_questions for insert to authenticated with check (bank_id in (select public.academic_question_banks(true)));
create policy "questions: owners update" on public.bank_questions for update to authenticated
  using (bank_id in (select public.academic_question_banks(true))) with check (bank_id in (select public.academic_question_banks(true)));
create policy "questions: owners delete" on public.bank_questions for delete to authenticated using (bank_id in (select public.academic_question_banks(true)));

create policy "question keys: permitted staff read" on public.bank_question_keys for select to authenticated
  using (exists (select 1 from public.bank_questions q where q.id = question_id and q.bank_id in (select public.academic_question_banks(false))));
create policy "question keys: owners add" on public.bank_question_keys for insert to authenticated
  with check (exists (select 1 from public.bank_questions q where q.id = question_id and q.bank_id in (select public.academic_question_banks(true))));
create policy "question keys: owners update" on public.bank_question_keys for update to authenticated
  using (exists (select 1 from public.bank_questions q where q.id = question_id and q.bank_id in (select public.academic_question_banks(true))))
  with check (exists (select 1 from public.bank_questions q where q.id = question_id and q.bank_id in (select public.academic_question_banks(true))));
create policy "question keys: owners delete" on public.bank_question_keys for delete to authenticated
  using (exists (select 1 from public.bank_questions q where q.id = question_id and q.bank_id in (select public.academic_question_banks(true))));

create policy "assessments: staff read" on public.assessments for select to authenticated
  using (course_id in (select public.academic_courses_with('view')) and (status <> 'draft' or public.academic_can(course_id, section_id, 'manage_activities')));
-- Title, dates and duration only: the questions come from academic_start_attempt().
create policy "assessments: students read published ones" on public.assessments for select to authenticated
  using (status in ('published', 'closed') and course_id in (select public.academic_my_courses()) and (section_id is null or section_id in (select public.academic_my_sections())));
create policy "assessments: permitted staff add" on public.assessments for insert to authenticated with check (public.academic_can(course_id, section_id, 'manage_activities'));
create policy "assessments: permitted staff update" on public.assessments for update to authenticated
  using (public.academic_can(course_id, section_id, 'manage_activities')) with check (public.academic_can(course_id, section_id, 'manage_activities'));
create policy "assessments: permitted staff delete" on public.assessments for delete to authenticated using (public.academic_can(course_id, section_id, 'manage_activities'));

create policy "paper: permitted staff read" on public.assessment_items for select to authenticated
  using (exists (select 1 from public.assessments a where a.id = assessment_id and public.academic_can(a.course_id, a.section_id, 'manage_activities')));
-- The question too has to be one the caller may read, or a paper would be a way to look at another course's bank.
create policy "paper: permitted staff add" on public.assessment_items for insert to authenticated
  with check (exists (select 1 from public.assessments a where a.id = assessment_id and public.academic_can(a.course_id, a.section_id, 'manage_activities'))
              and exists (select 1 from public.bank_questions q where q.id = question_id and q.bank_id in (select public.academic_question_banks(false))));
create policy "paper: permitted staff update" on public.assessment_items for update to authenticated
  using (exists (select 1 from public.assessments a where a.id = assessment_id and public.academic_can(a.course_id, a.section_id, 'manage_activities')))
  with check (exists (select 1 from public.assessments a where a.id = assessment_id and public.academic_can(a.course_id, a.section_id, 'manage_activities')));
create policy "paper: permitted staff delete" on public.assessment_items for delete to authenticated
  using (exists (select 1 from public.assessments a where a.id = assessment_id and public.academic_can(a.course_id, a.section_id, 'manage_activities')));

create policy "attempts: own" on public.assessment_attempts for select to authenticated using (enrolment_id in (select public.academic_my_enrolments()));
create policy "attempts: markers read" on public.assessment_attempts for select to authenticated using (enrolment_id in (select public.academic_enrolments_with('grade')));
create policy "answers: own" on public.assessment_answers for select to authenticated using (enrolment_id in (select public.academic_my_enrolments()));
create policy "answers: markers read" on public.assessment_answers for select to authenticated using (enrolment_id in (select public.academic_enrolments_with('grade')));
create policy "marks: own, once released" on public.assessment_marks for select to authenticated
  using (enrolment_id in (select public.academic_my_enrolments())
         and assessment_id in (select g.assessment_id from public.grade_items g where g.assessment_id is not null and g.id in (select public.academic_released_items())));
create policy "marks: markers read" on public.assessment_marks for select to authenticated using (enrolment_id in (select public.academic_enrolments_with('grade')));

create policy "grade items: staff read" on public.grade_items for select to authenticated
  using (course_id in (select public.academic_courses_with('grade'))
         or (course_id in (select public.academic_courses_with('manage_activities')) and public.academic_can(course_id, section_id, 'manage_activities')));
create policy "grade items: students read released ones" on public.grade_items for select to authenticated using (id in (select public.academic_released_items()));
create policy "grade items: permitted staff add" on public.grade_items for insert to authenticated with check (public.academic_can(course_id, section_id, 'manage_activities'));
create policy "grade items: permitted staff update" on public.grade_items for update to authenticated
  using (public.academic_can(course_id, section_id, 'manage_activities')) with check (public.academic_can(course_id, section_id, 'manage_activities'));
-- The column of an assignment or paper goes with it, not by itself.
create policy "grade items: permitted staff delete their own columns" on public.grade_items for delete to authenticated
  using (assignment_id is null and assessment_id is null and public.academic_can(course_id, section_id, 'manage_activities'));

create policy "grades: own, once released" on public.grade_entries for select to authenticated
  using (enrolment_id in (select public.academic_my_enrolments()) and grade_item_id in (select public.academic_released_items()));
create policy "grades: markers read" on public.grade_entries for select to authenticated using (enrolment_id in (select public.academic_enrolments_with('grade')));

create policy "feedback: own, once published and released" on public.teacher_feedback for select to authenticated
  using (status = 'published' and enrolment_id in (select public.academic_my_enrolments()) and grade_item_id in (select public.academic_released_items()));
create policy "feedback: markers read" on public.teacher_feedback for select to authenticated using (enrolment_id in (select public.academic_enrolments_with('grade')));
create policy "feedback: markers add" on public.teacher_feedback for insert to authenticated
  with check (enrolment_id in (select public.academic_enrolments_with('grade')) and enrolment_id not in (select public.academic_my_enrolments()));
create policy "feedback: authors update" on public.teacher_feedback for update to authenticated
  using (created_by = (select auth.uid()) and enrolment_id in (select public.academic_enrolments_with('grade'))) with check (enrolment_id in (select public.academic_enrolments_with('grade')));
create policy "feedback: authors delete" on public.teacher_feedback for delete to authenticated
  using (created_by = (select auth.uid()) and enrolment_id in (select public.academic_enrolments_with('grade')));

create trigger zz_rate_limit before insert on public.assignments for each row execute function private.rate_limit_insert('200', '3600');
create trigger zz_rate_limit before insert on public.question_banks for each row execute function private.rate_limit_insert('100', '3600');
create trigger zz_rate_limit before insert on public.bank_questions for each row execute function private.rate_limit_insert('3000', '3600');
create trigger zz_rate_limit before insert on public.assessments for each row execute function private.rate_limit_insert('200', '3600');
create trigger zz_rate_limit before insert on public.assessment_items for each row execute function private.rate_limit_insert('3000', '3600');
create trigger zz_rate_limit before insert on public.teacher_feedback for each row execute function private.rate_limit_insert('3000', '3600');

do $$
declare
  f text;
  slow constant text := 'Too many requests in a short time. Please wait a few minutes and try again.';
begin
  foreach f in array array[
    'public.academic_question_banks(boolean)', 'public.academic_released_items()', 'public.academic_submit_assignment(uuid, uuid, jsonb, text, text)',
    'public.academic_start_attempt(uuid)', 'public.academic_save_answers(uuid, jsonb)', 'public.academic_submit_attempt(uuid, jsonb)',
    'public.academic_mark_answer(uuid, uuid, numeric)', 'public.academic_record_grade(uuid, uuid, numeric, text)', 'public.academic_release_grades(uuid, boolean)',
    'public.academic_export_my_data()'
  ] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
  perform private.add_rate_limit('public.academic_submit_assignment(uuid, uuid, jsonb, text, text)'::regprocedure, 'user', 60, 3600, 'You have handed in a lot in the last hour. Please wait a few minutes.');
  perform private.add_rate_limit('public.academic_start_attempt(uuid)'::regprocedure, 'user', 240, 3600, slow);
  -- Saving every 3 seconds for an hour.
  perform private.add_rate_limit('public.academic_save_answers(uuid, jsonb)'::regprocedure, 'user', 1200, 3600, 'Saving too often just now. Wait a minute and save again.');
  perform private.add_rate_limit('public.academic_mark_answer(uuid, uuid, numeric)'::regprocedure, 'user', 5000, 3600, slow);
  perform private.add_rate_limit('public.academic_record_grade(uuid, uuid, numeric, text)'::regprocedure, 'user', 5000, 3600, slow);
end $$;
revoke all on all functions in schema private from public, anon, authenticated;
