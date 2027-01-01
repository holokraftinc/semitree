-- Examinations (migration 34). Needs migrations 26 to 33. See docs/EXAMINATIONS.md.
--
-- An examination is a row of public.assessments with kind = 'exam', so questions, draws, attempts, answers, marks, results, releasing and the
-- column in the gradebook are those of the quizzes (migration 33). A coding task of an examination is a row of public.assignments with
-- exam_id, so its specification, private testbenches, solution, grading settings, the working copy in Chip Lab, the frozen copy of what
-- was handed in and the evaluation worker are those of the assignments (migrations 31 and 32).
--
-- New: sections of an examination (assessment_parts) with their own instructions, marks, time and way of marking; the kind of examination;
-- several sections of a course; the last moment to start; coding tasks in an attempt; what happened during an attempt (attempt_events);
-- marks by section; and examinations whose time is over are closed by the evaluation worker too, not only when somebody looks.
--
-- What keeps a coding task from students: its row in assignments stays a draft for ever, which no student may read, start or hand in. They get
-- the specification from their own paper. Questions of a section with its own time stay in private.attempt_keys until the section is opened.
--
-- To undo: supabase/rollback/20270101003400_examinations_rollback.sql. Check: supabase/verify/verify_examinations.sql.
do $$
begin
  if to_regclass('public.assessment_pools') is null then
    raise exception 'Run 20270101003300_course_quizzes.sql (migration 33) before this file.';
  end if;
  if to_regclass('public.assessment_parts') is not null then
    raise exception 'Examinations are already here. Nothing was changed.';
  end if;
end $$;

-- ------------------------------------------------------------------ tables
alter table public.assessments
  -- mcq: choices only. theory: any questions. practical: coding tasks only. combined: both.
  add column exam_type text check (exam_type in ('mcq', 'theory', 'practical', 'combined')),
  -- Several sections of the course. One section is section_id, as before; neither means everybody.
  add column section_ids uuid[] check (cardinality(section_ids) between 2 and 100 and array_position(section_ids, null) is null),
  -- Minutes after the start of the examination in which a student may begin. Empty: until the end.
  add column late_start_minutes integer check (late_start_minutes between 1 and 1440),
  add constraint assessments_exam_fields check (case when kind = 'exam' then exam_type is not null else exam_type is null and section_ids is null and late_start_minutes is null end) not valid,
  add constraint assessments_one_choice_of_sections check (section_id is null or section_ids is null);
-- Examinations written directly into the table before this file (there was no page for them).
update public.assessments set exam_type = 'theory' where kind = 'exam' and exam_type is null;
alter table public.assessments validate constraint assessments_exam_fields;

create table public.assessment_parts (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null,
  assessment_id uuid not null,
  position integer not null default 0 check (position between 0 and 1000),
  title text not null check (char_length(btrim(title)) between 1 and 200),
  instructions text not null default '' check (char_length(instructions) <= 20000),
  -- Its own time, from the moment the student opens it. Empty: the time of the examination.
  minutes integer check (minutes between 1 and 1440),
  -- What its questions have to add up to, if the teacher fixed it.
  marks numeric(8, 2) check (marks > 0),
  -- automatic: by the answer key and the private testbenches, as far as they reach. manual: a teacher marks every answer.
  marking text not null default 'automatic' check (marking in ('automatic', 'manual')),
  created_at timestamptz not null default now(),
  unique (assessment_id, id),
  foreign key (institution_id, assessment_id) references public.assessments (institution_id, id) on delete cascade
);
create index assessment_parts_exam on public.assessment_parts (assessment_id, position);
create index assessment_parts_institution on public.assessment_parts (institution_id, assessment_id);
alter table public.assessment_items add column part_id uuid, add foreign key (assessment_id, part_id) references public.assessment_parts (assessment_id, id);
alter table public.assessment_pools add column part_id uuid, add foreign key (assessment_id, part_id) references public.assessment_parts (assessment_id, id);
create index assessment_items_part on public.assessment_items (part_id) where part_id is not null;
create index assessment_pools_part on public.assessment_pools (part_id) where part_id is not null;

-- Coding tasks.
alter table public.assignments
  add column exam_id uuid,
  add column part_id uuid,
  add column exam_position integer not null default 0 check (exam_position between 0 and 1000),
  add foreign key (course_id, exam_id) references public.assessments (course_id, id) on delete cascade,
  add foreign key (exam_id, part_id) references public.assessment_parts (assessment_id, id),
  add constraint assignments_exam_task check (case when exam_id is null then part_id is null else part_id is not null and status = 'draft' and submission_format = 'files' and max_marks <= 1000 end);
create index assignments_exam on public.assignments (exam_id, exam_position) where exam_id is not null;
create index assignments_part on public.assignments (part_id) where part_id is not null;
alter table public.assignment_workspaces
  add column attempt_id uuid,
  add foreign key (attempt_id, enrolment_id) references public.assessment_attempts (id, enrolment_id),
  drop constraint assignment_workspaces_assignment_id_enrolment_id_key;
-- One working copy per assignment as before, and for an examination one per attempt.
create unique index assignment_workspaces_one on public.assignment_workspaces (assignment_id, enrolment_id) where attempt_id is null;
create unique index assignment_workspaces_attempt on public.assignment_workspaces (attempt_id, assignment_id) where attempt_id is not null;
alter table public.submission_versions add column attempt_id uuid, add foreign key (attempt_id, enrolment_id) references public.assessment_attempts (id, enrolment_id);
create unique index submission_versions_attempt on public.submission_versions (attempt_id, submission_id) where attempt_id is not null;

alter table public.assessment_attempts
  -- [{ id, title, instructions, minutes, marks, marking, questions, opened_at }] as they were at the start. Empty for a quiz.
  add column parts jsonb check (jsonb_typeof(parts) = 'array'),
  -- The browser that works on it, a random name it gives itself.
  add column client text check (char_length(client) between 8 and 64);
create index assessment_attempts_due on public.assessment_attempts (deadline_at) where status = 'in_progress' and parts is not null;
-- { "<part>": [questions] }: of sections with their own time that the student hasn't opened yet.
alter table private.attempt_keys add column sealed jsonb not null default '{}' check (jsonb_typeof(sealed) = 'object');
-- Given by the tests, which don't cover all marks: a teacher still has to look.
alter table public.assessment_marks add column provisional boolean not null default false;
-- [{ id, title, score, total, waiting }]
alter table public.assessment_results add column parts jsonb check (jsonb_typeof(parts) = 'array');

-- What happened during an attempt. Written by the functions below only. left, offline and paste are what the student's browser reports,
-- which a student who knows how can keep back or make up: hints for a conversation, not proof.
create table public.attempt_events (
  id bigint generated always as identity primary key,
  attempt_id uuid not null,
  enrolment_id uuid not null,
  assessment_id uuid not null references public.assessments (id),
  at timestamptz not null default clock_timestamp(),
  kind text not null check (kind in ('started', 'resumed', 'other_device', 'part_opened', 'code_opened', 'code_submitted', 'submitted', 'time_up', 'closed', 'submitted_again', 'late_answer', 'evaluation_failed', 'left', 'offline', 'paste')),
  detail jsonb not null default '{}' check (jsonb_typeof(detail) = 'object' and pg_column_size(detail) <= 2048),
  foreign key (attempt_id, enrolment_id) references public.assessment_attempts (id, enrolment_id)
);
create index attempt_events_attempt on public.attempt_events (attempt_id, id);
create index attempt_events_assessment on public.attempt_events (assessment_id, kind);
create index attempt_events_enrolment on public.attempt_events (enrolment_id);

-- ------------------------------------------------------------------ small things
-- Is this paper for students of this section?
create or replace function private.academic_for_section(a public.assessments, p_section uuid) returns boolean
language sql immutable
set search_path = ''
as $$ select (a.section_id is null or a.section_id is not distinct from p_section) and (a.section_ids is null or coalesce(p_section = any (a.section_ids), false)) $$;

create or replace function private.academic_event(t public.assessment_attempts, p_kind text, p_detail jsonb default '{}') returns void
language plpgsql security definer
set search_path = ''
as $$
begin
  -- Of quizzes nothing is kept. And nobody can fill the table.
  if t.parts is null or (select count(*) from public.attempt_events where attempt_id = t.id) >= 1000 then return; end if;
  insert into public.attempt_events (attempt_id, enrolment_id, assessment_id, kind, detail) values (t.id, t.enrolment_id, t.assessment_id, p_kind, coalesce(p_detail, '{}'));
end
$$;

-- When the time of a section is over. Null: it hasn't been opened.
create or replace function private.academic_part_ends(t public.assessment_attempts, p_part text) returns timestamptz
language sql stable
set search_path = ''
as $$
  select case when p_part is null then t.deadline_at
              else (select case when x ->> 'minutes' is null then t.deadline_at when x ->> 'opened_at' is not null then least((x ->> 'opened_at')::timestamptz + make_interval(mins => (x ->> 'minutes')::integer), t.deadline_at) end
                      from jsonb_array_elements(t.parts) x where x ->> 'id' = p_part) end
$$;

-- What a student's working copy starts with.
create or replace function private.academic_first_files(a public.assignments) returns jsonb
language sql stable
set search_path = ''
as $$
  select case when a.starter_files <> '{}'::jsonb then a.starter_files else jsonb_build_object(left(coalesce(a.top_module, 'solution'), 100) || '.v', private.academic_empty_module(coalesce(a.top_module, 'solution'), a.ports)) end
$$;
-- A new working copy: an ordinary Chip Lab project of the caller, marked so that it isn't among the saved designs.
create or replace function private.academic_new_copy(a public.assignments, p_name text) returns uuid
language plpgsql security definer
set search_path = ''
as $$
declare
  f jsonb := private.academic_first_files(a);
  d uuid;
begin
  insert into public.chip_lab_designs (user_id, client_id, name, description, kind, language, files, top_module, origin, client_updated_at)
  values (auth.uid(), 'a-' || replace(gen_random_uuid()::text, '-', ''), left(btrim(p_name), 120), '', 'hdl',
          case when exists (select 1 from jsonb_object_keys(f) k where k ~* '\.svh?$') then 'systemverilog' else 'verilog' end, f,
          case when char_length(a.top_module) <= 64 then a.top_module end, 'assignment', now())
  returning id into d;
  return d;
end
$$;

-- ------------------------------------------------------------------ rules of the tables
-- Before the other triggers of assessments.
create or replace function private.academic_exam_guard() returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and new.kind <> old.kind then raise exception 'A quiz can''t become an examination.' using errcode = 'check_violation'; end if;
  if new.kind <> 'exam' then return new; end if;
  new.exam_type := coalesce(new.exam_type, 'combined');
  if new.section_ids is not null and (tg_op = 'INSERT' or new.section_ids is distinct from old.section_ids) then
    new.section_ids := array(select distinct x from unnest(new.section_ids) x order by x);
    if exists (select 1 from unnest(new.section_ids) x where not exists (select 1 from public.course_sections s where s.id = x and s.course_id = new.course_id)) then
      raise exception 'Choose sections of this course.' using errcode = 'check_violation';
    end if;
  end if;
  if tg_op = 'UPDATE' and exists (select 1 from public.assessment_attempts t where t.assessment_id = old.id) then
    if new.exam_type <> old.exam_type then raise exception 'Students have already started this examination, so its type can''t change.' using errcode = 'check_violation'; end if;
    -- More students may come in, nobody is put out.
    if new.section_ids is distinct from old.section_ids and new.section_ids is not null and not coalesce(new.section_ids @> coalesce(old.section_ids, array[old.section_id]), false) then
      raise exception 'Students have already started this examination, so a section can only be added.' using errcode = 'check_violation';
    end if;
  end if;
  return new;
end
$$;
create trigger b_exam before insert or update on public.assessments for each row execute function private.academic_exam_guard();

create or replace function private.academic_parts_guard() returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  a uuid := case when tg_op = 'DELETE' then old.assessment_id else new.assessment_id end;
begin
  if tg_op = 'DELETE' and exists (select 1 from public.assignments where part_id = old.id) and exists (select 1 from public.assessments where id = a) then
    raise exception 'There are coding tasks in this section. Delete them or move them to another section first.' using errcode = 'check_violation';
  end if;
  if tg_op <> 'DELETE' and not exists (select 1 from public.assessments where id = a and kind = 'exam') then raise exception 'Only an examination has sections.' using errcode = 'check_violation'; end if;
  if exists (select 1 from public.assessment_attempts t where t.assessment_id = a) then
    raise exception 'Students have already started this examination, so its sections can''t change.' using errcode = 'check_violation';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end
$$;
create trigger a_scope before insert on public.assessment_parts for each row execute function private.academic_scope_from_parent();
create trigger b_guard before insert or update or delete on public.assessment_parts for each row execute function private.academic_parts_guard();

-- Coding tasks: they belong to their examination in everything, and are fixed once a student has started it. Their private tests aren't,
-- so that a mistake in a test can be put right and the work evaluated again.
create or replace function private.academic_task_guard() returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  x public.assessments%rowtype;
  loose constant text[] := array['updated_at', 'created_by', 'section_id', 'exam_position', 'topic_id', 'difficulty', 'learning_objective', 'published_at'];
begin
  if tg_op = 'UPDATE' and new.exam_id is distinct from old.exam_id then raise exception 'An assignment can''t move in or out of an examination.' using errcode = 'check_violation'; end if;
  if (case when tg_op = 'DELETE' then old.exam_id else new.exam_id end) is null then return case when tg_op = 'DELETE' then old else new end; end if;
  select * into x from public.assessments where id = case when tg_op = 'DELETE' then old.exam_id else new.exam_id end;
  if tg_op <> 'DELETE' then
    if x.id is null or x.kind <> 'exam' then perform private.academic_denied(); end if;
    new.course_id := x.course_id; new.institution_id := x.institution_id; new.section_id := x.section_id;
    new.status := 'draft'; new.available_from := null; new.due_at := null; new.late_until := null; new.late_penalty := 0; new.max_versions := 1;
    new.submission_format := 'files'; new.submission_files := '{}';
    if new.max_marks > 1000 then raise exception 'A coding task can have 1000 marks at most.' using errcode = 'check_violation'; end if;
  end if;
  if (tg_op <> 'UPDATE' or (to_jsonb(new) - loose) is distinct from (to_jsonb(old) - loose)) and exists (select 1 from public.assessment_attempts t where t.assessment_id = x.id) then
    raise exception 'Students have already started this examination, so its coding tasks can''t change. Their private tests can.' using errcode = 'check_violation';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end
$$;
create trigger a_exam before insert or update or delete on public.assignments for each row execute function private.academic_task_guard();
create or replace function private.academic_exam_section() returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  update public.assignments set section_id = new.section_id where exam_id = new.id and section_id is distinct from new.section_id;
  return null;
end
$$;
create trigger d_exam_section after update of section_id on public.assessments for each row when (new.kind = 'exam' and new.section_id is distinct from old.section_id) execute function private.academic_exam_section();

-- The column in the gradebook: one for the examination, none for its tasks.
create or replace function private.academic_sync_grade_item() returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  if tg_table_name = 'assignments' then
    if (case when tg_op = 'DELETE' then old.exam_id else new.exam_id end) is not null then
      update public.grade_items g set max_marks = private.academic_quiz_total(g.assessment_id) where g.assessment_id = case when tg_op = 'DELETE' then old.exam_id else new.exam_id end;
    elsif tg_op <> 'DELETE' then
      insert into public.grade_items (institution_id, course_id, section_id, assignment_id, title, max_marks)
      values (new.institution_id, new.course_id, new.section_id, new.id, new.title, new.max_marks)
      on conflict (assignment_id) do update set title = excluded.title, section_id = excluded.section_id, max_marks = excluded.max_marks;
    end if;
  elsif tg_table_name = 'assessments' then
    insert into public.grade_items (institution_id, course_id, section_id, assessment_id, title, max_marks)
    values (new.institution_id, new.course_id, new.section_id, new.id, new.title, 0)
    on conflict (assessment_id) do update set title = excluded.title, section_id = excluded.section_id;
  else
    update public.grade_items g set max_marks = private.academic_quiz_total(g.assessment_id)
     where g.assessment_id = case when tg_op = 'DELETE' then old.assessment_id else new.assessment_id end;
  end if;
  return null;
end
$$;
create trigger c_grade_item_gone after delete on public.assignments for each row when (old.exam_id is not null) execute function private.academic_sync_grade_item();

-- Code of an examination can't change any more once it is submitted or its time is over, whoever asks: the editor, its autosave, a restored
-- version or a direct request. So the copy taken at the end is what was there in time.
create or replace function private.academic_code_guard() returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  w public.assignment_workspaces%rowtype;
  t public.assessment_attempts%rowtype;
begin
  select * into w from public.assignment_workspaces where design_id = old.id and attempt_id is not null;
  if not found then return case when tg_op = 'DELETE' then old else new end; end if;
  if tg_op = 'UPDATE' and (new.files, new.top_module, new.deleted_at) is not distinct from (old.files, old.top_module, old.deleted_at) then return new; end if;
  select * into t from public.assessment_attempts where id = w.attempt_id;
  if t.status <> 'in_progress' or exists (select 1 from public.submission_versions v where v.attempt_id = t.id and v.design_id = old.id)
     or clock_timestamp() > coalesce(private.academic_part_ends(t, (select i ->> 'part' from jsonb_array_elements(t.paper) i where i ->> 'question_id' = w.assignment_id::text)), '-infinity') + interval '15 seconds' then
    raise exception 'This code is from an examination and is already handed in, so it can''t change any more.' using errcode = 'check_violation';
  end if;
  if tg_op = 'DELETE' or new.deleted_at is not null then raise exception 'This project belongs to your examination.' using errcode = 'check_violation'; end if;
  return new;
end
$$;
create trigger chip_lab_designs_a_exam before update on public.chip_lab_designs for each row when (old.origin = 'assignment') execute function private.academic_code_guard();
-- Only what comes from the browser's own role: deleting an account takes the project along.
create trigger chip_lab_designs_a_exam_gone before delete on public.chip_lab_designs for each row when (old.origin = 'assignment' and current_user = 'authenticated') execute function private.academic_code_guard();

-- ------------------------------------------------------------------ building a paper
create or replace function private.academic_quiz_total(p_assessment uuid) returns numeric
language sql stable security definer
set search_path = ''
as $$
  select coalesce((select sum(marks) from public.assessment_items where assessment_id = p_assessment), 0) + coalesce((select sum(pick * marks) from public.assessment_pools where assessment_id = p_assessment), 0)
       + coalesce((select sum(max_marks) from public.assignments where exam_id = p_assessment), 0)
$$;
create or replace function private.academic_quiz_size(p_assessment uuid) returns integer
language sql stable security definer
set search_path = ''
as $$
  select ((select count(*) from public.assessment_items where assessment_id = p_assessment) + coalesce((select sum(pick) from public.assessment_pools where assessment_id = p_assessment), 0)
        + (select count(*) from public.assignments where exam_id = p_assessment))::integer
$$;
-- The sections as a student sees them before the start, and as an attempt keeps them.
create or replace function private.academic_exam_parts(p_exam uuid) returns jsonb
language sql stable security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'title', p.title, 'instructions', p.instructions, 'minutes', p.minutes, 'marking', p.marking,
           'marks', coalesce(i.marks, 0) + coalesce(d.marks, 0) + coalesce(c.marks, 0), 'questions', i.n + coalesce(d.n, 0) + c.n, 'tasks', c.n) order by p.position, p.created_at, p.id), '[]')
    from public.assessment_parts p
    cross join lateral (select count(*) as n, sum(x.marks) as marks from public.assessment_items x where x.part_id = p.id) i
    cross join lateral (select sum(x.pick) as n, sum(x.pick * x.marks) as marks from public.assessment_pools x where x.part_id = p.id) d
    cross join lateral (select count(*) as n, sum(x.max_marks) as marks from public.assignments x where x.part_id = p.id) c
   where p.assessment_id = p_exam
$$;
-- What keeps an examination from being published, besides what academic_quiz_problem() says of every paper.
create or replace function private.academic_exam_problem(a public.assessments) returns text
language plpgsql stable security definer
set search_path = ''
as $$
declare
  p record;
  choices constant text[] := array['mcq', 'multi', 'true-false'];
  tasks integer := (select count(*) from public.assignments where exam_id = a.id);
  questions integer := private.academic_quiz_size(a.id) - (select count(*) from public.assignments where exam_id = a.id);
  bad text;
begin
  if a.opens_at is null or a.closes_at is null or a.duration_minutes is null then return 'An examination needs a start, an end and a duration.'; end if;
  if a.closes_at < a.opens_at + make_interval(mins => a.duration_minutes) then return 'The time from the start to the end is shorter than the duration.'; end if;
  if exists (select 1 from public.assessment_items where assessment_id = a.id and part_id is null) or exists (select 1 from public.assessment_pools where assessment_id = a.id and part_id is null) then
    return 'Put every question into a section.';
  end if;
  for p in select y.*, x ->> 'marks' as has, (x ->> 'questions')::integer as n from jsonb_array_elements(private.academic_exam_parts(a.id)) x join public.assessment_parts y on y.id = (x ->> 'id')::uuid loop
    if p.n = 0 then return format('"%s" has no questions yet.', p.title); end if;
    if p.marks is not null and p.marks <> p.has::numeric then return format('"%s" should have %s marks, and its questions add up to %s.', p.title, trim_scale(p.marks), trim_scale(p.has::numeric)); end if;
    if p.minutes > a.duration_minutes then return format('"%s" has more time than the whole examination.', p.title); end if;
  end loop;
  if a.exam_type = 'practical' and (tasks = 0 or questions > 0) then return 'A practical examination has coding tasks only. Choose "Combined" to ask questions too.'; end if;
  if a.exam_type in ('mcq', 'theory') and tasks > 0 then return 'Coding tasks need a practical or a combined examination.'; end if;
  if a.exam_type = 'mcq' then
    select left(q.prompt, 80) into bad from (select i.question_id from public.assessment_items i where i.assessment_id = a.id
      union select d from public.assessment_pools l cross join lateral private.academic_pool_questions(l) d where l.assessment_id = a.id) u
      join public.bank_questions q on q.id = u.question_id where q.kind <> all (choices) limit 1;
    if bad is not null then return format('An MCQ examination has only questions with choices, and this one isn''t: %s. Choose "Theory" for other questions.', rtrim(bad, '.')); end if;
  end if;
  select title into bad from public.assignments where exam_id = a.id and (btrim(instructions) = '' or nullif(btrim(top_module), '') is null and type_id <> 'write_testbench') order by exam_position limit 1;
  if bad is not null then return format('The coding task "%s" needs a problem statement and a module name.', bad); end if;
  return null;
end
$$;

-- Saves a quiz or an examination with its sections, questions and draws in one go, with the rights of whoever saves it. Coding tasks are saved
-- with their own form; here they only get their place.
create or replace function public.academic_save_quiz(p_course uuid, p_quiz uuid, p_data jsonb) returns uuid
language plpgsql security invoker
set search_path = ''
as $$
declare
  id_ uuid := p_quiz;
  want text := coalesce(p_data ->> 'status', 'draft');
  kind_ text := case when p_data ->> 'kind' = 'exam' then 'exam' else 'quiz' end;
  d public.assessments;
begin
  d := jsonb_populate_record(null::public.assessments, p_data - 'items' - 'pools' - 'parts' - 'tasks');
  if id_ is null then
    insert into public.assessments (course_id, institution_id, section_id, kind, title, exam_type) values (p_course, null, d.section_id, kind_, btrim(d.title), case when kind_ = 'exam' then d.exam_type end) returning id into id_;
  end if;
  update public.assessments a set
      section_id = d.section_id, title = btrim(d.title), description = coalesce(d.description, ''), instructions = coalesce(d.instructions, ''), opens_at = d.opens_at, closes_at = d.closes_at,
      duration_minutes = d.duration_minutes, max_attempts = coalesce(d.max_attempts, 1), passing_marks = d.passing_marks, shuffle_questions = coalesce(d.shuffle_questions, false), shuffle_options = coalesce(d.shuffle_options, false),
      negative_marking = coalesce(d.negative_marking, false), release_mode = coalesce(d.release_mode, 'manual'), release_at = d.release_at, release_level = coalesce(d.release_level, 'correctness'),
      exam_type = case when kind_ = 'exam' then d.exam_type end, section_ids = case when kind_ = 'exam' then d.section_ids end, late_start_minutes = case when kind_ = 'exam' then d.late_start_minutes end
   where a.id = id_ and a.kind = kind_;
  if not found then raise exception 'You don''t have permission to do that.' using errcode = 'insufficient_privilege'; end if;
  if kind_ = 'exam' and p_data ? 'parts' then
    update public.assessment_parts p set position = r.position, title = btrim(r.title), instructions = coalesce(r.instructions, ''), minutes = r.minutes, marks = r.marks, marking = coalesce(r.marking, 'automatic')
      from jsonb_array_elements(p_data -> 'parts') x cross join lateral jsonb_populate_record(null::public.assessment_parts, x) r
     where p.assessment_id = id_ and p.id = r.id and (p.position, p.title, p.instructions, p.minutes, p.marks, p.marking) is distinct from (r.position, btrim(r.title), coalesce(r.instructions, ''), r.minutes, r.marks, coalesce(r.marking, 'automatic'));
    insert into public.assessment_parts (id, institution_id, assessment_id, position, title, instructions, minutes, marks, marking)
    select r.id, null, id_, r.position, btrim(r.title), coalesce(r.instructions, ''), r.minutes, r.marks, coalesce(r.marking, 'automatic')
      from jsonb_array_elements(p_data -> 'parts') x cross join lateral jsonb_populate_record(null::public.assessment_parts, x) r where not exists (select 1 from public.assessment_parts p where p.assessment_id = id_ and p.id = r.id);
  end if;
  if p_data ? 'items' then
    delete from public.assessment_items i where i.assessment_id = id_ and not exists (select 1 from jsonb_array_elements(p_data -> 'items') x where (x ->> 'question_id')::uuid = i.question_id);
    update public.assessment_items i set position = (x ->> 'position')::integer, marks = (x ->> 'marks')::numeric, negative_marks = coalesce((x ->> 'negative_marks')::numeric, 0), part_id = (x ->> 'part_id')::uuid
      from jsonb_array_elements(p_data -> 'items') x where i.assessment_id = id_ and i.question_id = (x ->> 'question_id')::uuid
       and (i.position, i.marks, i.negative_marks, i.part_id) is distinct from ((x ->> 'position')::integer, (x ->> 'marks')::numeric, coalesce((x ->> 'negative_marks')::numeric, 0), (x ->> 'part_id')::uuid);
    insert into public.assessment_items (assessment_id, institution_id, question_id, position, marks, negative_marks, part_id)
    select id_, null, (x ->> 'question_id')::uuid, (x ->> 'position')::integer, (x ->> 'marks')::numeric, coalesce((x ->> 'negative_marks')::numeric, 0), (x ->> 'part_id')::uuid
      from jsonb_array_elements(p_data -> 'items') x where not exists (select 1 from public.assessment_items i where i.assessment_id = id_ and i.question_id = (x ->> 'question_id')::uuid);
  end if;
  if p_data ? 'pools' and (select coalesce(jsonb_agg(jsonb_build_array(bank_id, pick, marks, negative_marks, position, subject, topic, difficulty, kind, tag, part_id) order by position, id), '[]') from public.assessment_pools where assessment_id = id_)
       is distinct from (select coalesce(jsonb_agg(jsonb_build_array(r.bank_id, r.pick, r.marks, r.negative_marks, r.position, nullif(r.subject, ''), nullif(r.topic, ''), nullif(r.difficulty, ''), nullif(r.kind, ''), nullif(r.tag, ''), r.part_id) order by r.position, n), '[]')
                           from jsonb_array_elements(p_data -> 'pools') with ordinality o (x, n) cross join lateral jsonb_populate_record(null::public.assessment_pools, '{"negative_marks": 0}' || x) r) then
    delete from public.assessment_pools where assessment_id = id_;
    insert into public.assessment_pools (assessment_id, institution_id, bank_id, pick, marks, negative_marks, position, subject, topic, difficulty, kind, tag, part_id)
    select id_, null, r.bank_id, r.pick, r.marks, r.negative_marks, r.position, nullif(r.subject, ''), nullif(r.topic, ''), nullif(r.difficulty, ''), nullif(r.kind, ''), nullif(r.tag, ''), r.part_id
      from jsonb_array_elements(p_data -> 'pools') with ordinality o (x, n) cross join lateral jsonb_populate_record(null::public.assessment_pools, '{"negative_marks": 0}' || x) r order by n;
  end if;
  if kind_ = 'exam' and p_data ? 'parts' then
    update public.assignments t set part_id = (x ->> 'part_id')::uuid, exam_position = (x ->> 'position')::integer
      from jsonb_array_elements(coalesce(p_data -> 'tasks', '[]')) x where t.exam_id = id_ and t.id = (x ->> 'id')::uuid and (t.part_id, t.exam_position) is distinct from ((x ->> 'part_id')::uuid, (x ->> 'position')::integer);
    -- Last of these, when nothing is in them any more.
    delete from public.assessment_parts p where p.assessment_id = id_ and not exists (select 1 from jsonb_array_elements(p_data -> 'parts') x where (x ->> 'id')::uuid = p.id);
  end if;
  -- Last, so that what is checked before publishing is there.
  update public.assessments a set status = want where a.id = id_ and a.status <> want;
  return id_;
end
$$;

-- ------------------------------------------------------------------ taking an examination
-- Starts a quiz or an examination, or carries on with the open attempt. This is the only way a student gets the questions.
create or replace function private.academic_start_attempt_impl(p_assessment uuid) returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  a public.assessments%rowtype;
  e public.course_enrolments%rowtype;
  t public.assessment_attempts%rowtype;
  v public.bank_question_versions%rowtype;
  p public.assessment_pools%rowtype;
  s public.assignments%rowtype;
  n integer;
  at_ integer := 0;
  used uuid[];
  got uuid[];
  -- [{ "q" or "task", "marks", "negative", "at", "part" }]
  chosen jsonb;
  c jsonb;
  b jsonb;
  q jsonb;
  ord jsonb;
  questions jsonb := '[]';
  keys jsonb := '{}';
  parts_ jsonb;
  part_ jsonb;
  sealed_ jsonb := '{}';
  started timestamptz := clock_timestamp();
begin
  select * into a from public.assessments where id = p_assessment and status in ('scheduled', 'published', 'closed');
  select * into e from private.academic_my_enrolment_rows() x where x.course_id = a.course_id and x.status = 'active' and private.academic_for_section(a, x.section_id);
  if a.id is null or e.id is null then perform private.academic_denied(); end if;
  -- One start at a time per student (two tabs).
  perform 1 from public.course_enrolments where id = e.id for update;
  select * into t from public.assessment_attempts where assessment_id = a.id and enrolment_id = e.id and status = 'in_progress';
  if found then
    if t.deadline_at is null or started <= t.deadline_at then
      perform private.academic_event(t, 'resumed');
      return private.academic_attempt_json(t.id) || jsonb_build_object('resumed', true);
    end if;
    perform private.academic_finish_attempt(t.id);
    -- Returned, not raised, so that closing it isn't undone.
    return private.academic_attempt_json(t.id) || jsonb_build_object('resumed', false);
  end if;
  if a.status = 'closed' or started < coalesce(a.opens_at, '-infinity'::timestamptz) or started >= coalesce(a.closes_at, 'infinity'::timestamptz)
     or not exists (select 1 from public.courses c where c.id = a.course_id and c.status = 'active') then
    raise exception 'This isn''t open now.' using errcode = 'check_violation';
  end if;
  select count(*) into n from public.assessment_attempts where assessment_id = a.id and enrolment_id = e.id;
  if n >= a.max_attempts then raise exception 'You have no attempts left.' using errcode = 'check_violation'; end if;
  if n = 0 and started > a.opens_at + make_interval(mins => a.late_start_minutes) then
    raise exception 'This examination could be started in the first % minutes only.', a.late_start_minutes using errcode = 'check_violation';
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('q', i.question_id, 'marks', i.marks, 'negative', i.negative_marks, 'at', i.position, 'part', i.part_id) order by i.position, i.id), '[]'), coalesce(array_agg(i.question_id), '{}')
    into chosen, used from public.assessment_items i where i.assessment_id = a.id;
  -- The draws with the smallest choice first, as academic_quiz_problem() counted.
  for p in select x.* from public.assessment_pools x where x.assessment_id = a.id order by (select count(*) from private.academic_pool_questions(x)), x.id loop
    got := array(select x from private.academic_pool_questions(p) x where x <> all (used) order by random() limit p.pick);
    if cardinality(got) < p.pick then raise exception 'There are too few questions at the moment. Tell your teacher.' using errcode = 'check_violation'; end if;
    used := used || got;
    chosen := chosen || (select jsonb_agg(jsonb_build_object('q', x, 'marks', p.marks, 'negative', p.negative_marks, 'at', p.position, 'part', p.part_id)) from unnest(got) x);
  end loop;
  if a.kind = 'exam' then
    parts_ := private.academic_exam_parts(a.id);
    chosen := chosen || (select coalesce(jsonb_agg(jsonb_build_object('task', x.id, 'marks', x.max_marks, 'at', x.exam_position, 'part', x.part_id) order by x.exam_position, x.created_at), '[]') from public.assignments x where x.exam_id = a.id);
  end if;
  if chosen = '[]' then raise exception 'This paper has no questions yet.' using errcode = 'check_violation'; end if;
  -- Section by section, and within one mixed if the teacher wants it.
  for c, part_ in select o.x, y.v from jsonb_array_elements(chosen) with ordinality o (x, i) left join jsonb_array_elements(parts_) with ordinality y (v, i) on y.v ->> 'id' = o.x ->> 'part'
            order by y.i, case when a.shuffle_questions then random() else 0 end, (o.x ->> 'at')::integer, o.i loop
    if c ? 'task' then
      select * into s from public.assignments where id = (c ->> 'task')::uuid;
      q := jsonb_build_object('question_id', s.id, 'version', 1, 'kind', 'rtl', 'prompt', s.title, 'marks', c -> 'marks', 'negative', 0, 'image', null, 'image_alt', null,
             'body', jsonb_build_object('type', s.type_id, 'statement', s.instructions, 'top_module', s.top_module, 'ports', s.ports, 'behaviour', s.expected_behaviour, 'timing', s.timing_requirements, 'constraints', s.design_constraints,
                                        'examples', s.sample_tests, 'starter', s.starter_files <> '{}'::jsonb));
    else
      select * into v from public.bank_question_versions where question_id = (c ->> 'q')::uuid order by version desc limit 1;
      b := v.body - 'keep_order';
      ord := null;
      if a.shuffle_options and v.kind in ('mcq', 'multi') and not coalesce((v.body ->> 'keep_order')::boolean, false) then
        select jsonb_agg(i order by random()) into ord from generate_series(0, jsonb_array_length(b -> 'options') - 1) i;
        b := b || jsonb_build_object('options', (select jsonb_agg(v.body -> 'options' -> (o.x #>> '{}')::integer order by o.i) from jsonb_array_elements(ord) with ordinality o (x, i)));
      end if;
      q := jsonb_build_object('question_id', v.question_id, 'version', v.version, 'kind', v.kind, 'prompt', v.prompt, 'body', b, 'marks', c -> 'marks',
                              'negative', case when a.negative_marking and v.kind not in ('text', 'code', 'testbench') then c -> 'negative' else '0' end, 'image', v.image_path, 'image_alt', v.image_alt);
      keys := keys || jsonb_build_object(v.question_id::text, jsonb_build_object('version', v.version, 'key', private.academic_reorder_key(v.key, ord), 'order', ord));
    end if;
    if part_ is not null then
      at_ := at_ + 1;
      q := q || jsonb_build_object('part', part_ -> 'id', 'n', at_) || case when part_ ->> 'marking' = 'manual' then '{"by_hand": true}'::jsonb else '{}' end;
    end if;
    if part_ ->> 'minutes' is not null then
      sealed_ := sealed_ || jsonb_build_object(part_ ->> 'id', coalesce(sealed_ -> (part_ ->> 'id'), '[]') || q);
    else
      questions := questions || q;
    end if;
  end loop;
  insert into public.assessment_attempts (institution_id, course_id, assessment_id, enrolment_id, attempt_number, started_at, deadline_at, paper, parts, assessment_version)
  values (a.institution_id, a.course_id, a.id, e.id, n + 1, started, least(started + make_interval(mins => a.duration_minutes), a.closes_at), questions, parts_, a.version)
  returning * into t;
  insert into private.attempt_keys (attempt_id, keys, sealed) values (t.id, keys, sealed_);
  perform private.academic_event(t, 'started');
  return private.academic_attempt_json(t.id) || jsonb_build_object('resumed', false);
end
$$;

-- Puts the questions of one section, or of all that are left, onto the paper.
create or replace function private.academic_unseal(p_attempt uuid, p_part text default null) returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  more jsonb;
begin
  select coalesce(jsonb_agg(q), '[]') into more from private.attempt_keys k cross join lateral jsonb_each(k.sealed) s (part, list) cross join lateral jsonb_array_elements(s.list) q where k.attempt_id = p_attempt and (p_part is null or s.part = p_part);
  if more = '[]' then return; end if;
  update public.assessment_attempts t set paper = (select jsonb_agg(q order by (q ->> 'n')::integer) from jsonb_array_elements(t.paper || more) q) where t.id = p_attempt;
  update private.attempt_keys set sealed = case when p_part is null then '{}' else sealed - p_part end where attempt_id = p_attempt;
end
$$;

-- The frozen copy of a coding task in an attempt: as many as one, and none when there is nothing but the starter code.
create or replace function private.academic_take_code(p_attempt uuid, p_task uuid) returns uuid
language plpgsql security definer
set search_path = ''
as $$
declare
  t public.assessment_attempts%rowtype;
  a public.assignments%rowtype;
  s public.assignment_submissions%rowtype;
  d public.chip_lab_designs%rowtype;
  settings constant text := 'chiplab.project.json';
  run jsonb;
  r uuid;
  at_ timestamptz;
begin
  select * into t from public.assessment_attempts where id = p_attempt;
  select * into a from public.assignments where id = p_task;
  select v.id into r from public.submission_versions v join public.assignment_submissions x on x.id = v.submission_id where v.attempt_id = t.id and x.assignment_id = a.id;
  if r is not null then return r; end if;
  select x.* into d from public.assignment_workspaces w join public.chip_lab_designs x on x.id = w.design_id where w.attempt_id = t.id and w.assignment_id = a.id;
  if d.id is null or d.files - settings = private.academic_first_files(a) - settings or not exists (select 1 from jsonb_each_text(d.files - settings) x where btrim(x.value, E' \n\r\t') <> '') then return null; end if;
  select jsonb_build_object('verdict', x.verdict, 'status', x.status, 'testbench', x.testbench, 'at', x.created_at, 'errors', x.errors, 'warnings', x.warnings, 'same_version', x.design_revision = d.revision,
                            'passed', x.summary -> 'passed', 'failed', x.summary -> 'failed')
    into run from public.chip_lab_runs x where x.design_id = d.id and x.user_id = d.user_id and x.kind = 'simulate' order by x.created_at desc limit 1;
  at_ := least(clock_timestamp(), t.deadline_at);
  insert into public.assignment_submissions (institution_id, course_id, assignment_id, enrolment_id) values (a.institution_id, a.course_id, a.id, t.enrolment_id) on conflict (assignment_id, enrolment_id) do nothing;
  select * into s from public.assignment_submissions where assignment_id = a.id and enrolment_id = t.enrolment_id for update;
  -- The evaluation is queued by the trigger on this table, as for every submission.
  insert into public.submission_versions (submission_id, enrolment_id, version_number, files, top_module, design_id, design_revision, content_sha256, is_late, submitted_at, submitted_by, practice_run, attempt_id)
  values (s.id, t.enrolment_id, s.current_version + 1, d.files, d.top_module, d.id, d.revision, encode(extensions.digest(d.files::text || chr(10), 'sha256'), 'hex'), false, at_, d.user_id, run, t.id) returning id into r;
  update public.assignment_submissions set current_version = s.current_version + 1, submitted_at = at_, is_late = false, status = 'submitted', return_note = null where id = s.id;
  insert into public.assessment_answers (attempt_id, enrolment_id, question_id, response, saved_at) values (t.id, t.enrolment_id, a.id, jsonb_build_object('version_id', r), at_)
  on conflict (attempt_id, question_id) do update set response = excluded.response, saved_at = excluded.saved_at;
  return r;
end
$$;

create or replace function private.academic_finish_attempt(p_attempt uuid) returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  a public.assessment_attempts%rowtype;
  i jsonb;
begin
  select * into a from public.assessment_attempts where id = p_attempt for update;
  if a.status <> 'in_progress' then return; end if;
  if a.parts is not null then
    perform private.academic_unseal(a.id);
    select * into a from public.assessment_attempts where id = a.id;
    for i in select x from jsonb_array_elements(a.paper) x where x ->> 'kind' = 'rtl' loop
      perform private.academic_take_code(a.id, (i ->> 'question_id')::uuid);
    end loop;
    perform private.academic_event(a, case when clock_timestamp() > a.deadline_at then 'time_up' when private.academic_is_own_enrolment(a.enrolment_id) then 'submitted' else 'closed' end);
  end if;
  update public.assessment_attempts set status = 'submitted', submitted_at = least(clock_timestamp(), coalesce(deadline_at, 'infinity'::timestamptz)) where id = a.id;
  perform private.academic_mark_attempt(a.id);
  perform private.academic_total_attempt(a.id);
end
$$;
-- Examinations whose time is over and that nobody has looked at since. Called by the evaluation worker every time it asks for work, and by
-- pg_cron if you set that up (docs/EXAMINATIONS.md). Without either they are closed as soon as the student or a teacher opens a page.
-- It changes nothing about the time: answers and code are refused from the deadline on, whether the attempt is closed or not.
create or replace function private.academic_close_due() returns integer
language plpgsql security definer
set search_path = ''
as $$
declare
  t uuid;
  n integer := 0;
begin
  for t in select id from public.assessment_attempts where status = 'in_progress' and parts is not null and deadline_at < clock_timestamp() - interval '15 seconds' order by deadline_at limit 50 for update skip locked loop
    begin
      perform private.academic_finish_attempt(t);
      n := n + 1;
    exception when others then
      raise warning 'attempt % could not be closed: %', t, sqlerrm;
    end;
  end loop;
  return n;
end
$$;

create or replace function private.academic_attempt_json(p_attempt uuid) returns jsonb
language sql stable security definer
set search_path = ''
as $$
  select jsonb_build_object('attempt_id', t.id, 'assessment_id', t.assessment_id, 'attempt_number', t.attempt_number, 'status', t.status, 'started_at', t.started_at,
                            'deadline_at', t.deadline_at, 'submitted_at', t.submitted_at, 'server_time', clock_timestamp(), 'paper', t.paper, 'flagged', to_jsonb(t.flagged),
                            'answers', (select coalesce(jsonb_object_agg(r.question_id, r.response), '{}'::jsonb) from public.assessment_answers r where r.attempt_id = t.id))
      || case when t.parts is null then '{}' else jsonb_build_object(
           'parts', (select jsonb_agg(x || jsonb_build_object('ends_at', private.academic_part_ends(t, x ->> 'id')) order by n) from jsonb_array_elements(t.parts) with ordinality o (x, n)),
           'code', (select coalesce(jsonb_object_agg(w.assignment_id, jsonb_build_object('design_id', d.id, 'revision', d.revision, 'saved_at', d.updated_at, 'submitted_at', v.submitted_at,
                                                                                          'changed', d.files - 'chiplab.project.json' <> private.academic_first_files(a) - 'chiplab.project.json')), '{}')
                      from public.assignment_workspaces w join public.assignments a on a.id = w.assignment_id join public.chip_lab_designs d on d.id = w.design_id
                      left join public.submission_versions v on v.attempt_id = t.id and v.design_id = d.id where w.attempt_id = t.id)) end
    from public.assessment_attempts t where t.id = p_attempt
$$;

-- Saves answers. In an examination also: nothing for a section whose time is over ("refused" has those questions), and coding tasks are
-- answered with their code only.
create or replace function private.academic_save_answers_impl(p_attempt uuid, p_answers jsonb) returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  t public.assessment_attempts%rowtype;
  locked jsonb := '[]';
begin
  t := private.academic_own_attempt(p_attempt);
  if t.status <> 'in_progress' then
    if p_answers <> '{}'::jsonb then perform private.academic_event(t, 'late_answer'); end if;
    return jsonb_build_object('status', 'closed', 'submitted_at', t.submitted_at);
  end if;
  if clock_timestamp() > t.deadline_at + interval '15 seconds' then
    perform private.academic_event(t, 'late_answer');
    perform private.academic_finish_attempt(t.id);
    return jsonb_build_object('status', 'closed', 'submitted_at', t.deadline_at);
  end if;
  if p_answers is null or jsonb_typeof(p_answers) <> 'object' or pg_column_size(p_answers) > 1048576 then
    raise exception 'Answers must be an object under 1 MB.' using errcode = 'check_violation';
  end if;
  if t.parts is not null then
    select coalesce(jsonb_agg(i -> 'question_id'), '[]') into locked from jsonb_array_elements(t.paper) i
     where p_answers ? (i ->> 'question_id') and (i ->> 'kind' = 'rtl' or clock_timestamp() > coalesce(private.academic_part_ends(t, i ->> 'part'), '-infinity') + interval '15 seconds');
    if locked <> '[]' then perform private.academic_event(t, 'late_answer', jsonb_build_object('questions', jsonb_array_length(locked))); end if;
  end if;
  -- Only questions on this student's paper; anything else in the object is ignored.
  delete from public.assessment_answers r where r.attempt_id = t.id and p_answers -> r.question_id::text = 'null'::jsonb and not locked @> to_jsonb(r.question_id);
  insert into public.assessment_answers (attempt_id, enrolment_id, question_id, response, saved_at)
  select t.id, t.enrolment_id, (i ->> 'question_id')::uuid, p_answers -> (i ->> 'question_id'), clock_timestamp()
    from jsonb_array_elements(t.paper) i where jsonb_typeof(p_answers -> (i ->> 'question_id')) <> 'null' and not locked @> (i -> 'question_id')
  on conflict (attempt_id, question_id) do update set response = excluded.response, saved_at = excluded.saved_at;
  return jsonb_build_object('status', 'saved', 'server_time', clock_timestamp(), 'deadline_at', t.deadline_at, 'refused', locked);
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
  else
    perform private.academic_event(t, 'submitted_again');
  end if;
  select * into t from public.assessment_attempts where id = p_attempt;
  return jsonb_build_object('attempt_id', t.id, 'status', t.status, 'submitted_at', t.submitted_at);
end
$$;

-- Opens a section with its own time: its questions come onto the paper and its time starts. Returns the attempt as academic_start_attempt().
create or replace function public.academic_open_part(p_attempt uuid, p_part uuid) returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  t public.assessment_attempts%rowtype := private.academic_own_attempt(p_attempt);
  p jsonb;
begin
  select x into p from jsonb_array_elements(t.parts) x where x ->> 'id' = p_part::text;
  if p is null then perform private.academic_denied(); end if;
  if t.status = 'in_progress' and clock_timestamp() > t.deadline_at then
    perform private.academic_finish_attempt(t.id);
  elsif t.status = 'in_progress' and p ->> 'minutes' is not null and p ->> 'opened_at' is null then
    update public.assessment_attempts x set parts = (select jsonb_agg(case when y ->> 'id' = p_part::text then y || jsonb_build_object('opened_at', clock_timestamp()) else y end order by n) from jsonb_array_elements(x.parts) with ordinality o (y, n)) where x.id = t.id;
    perform private.academic_unseal(t.id, p_part::text);
    perform private.academic_event(t, 'part_opened', jsonb_build_object('part', p -> 'title'));
  end if;
  return private.academic_attempt_json(t.id) || jsonb_build_object('resumed', true);
end
$$;

-- The caller's open attempt, with a coding task on it whose time isn't over, or a refusal in words.
create or replace function private.academic_coding(p_attempt uuid, p_task uuid) returns public.assessment_attempts
language plpgsql security definer
set search_path = ''
as $$
declare
  t public.assessment_attempts%rowtype := private.academic_own_attempt(p_attempt);
  i jsonb;
begin
  select x into i from jsonb_array_elements(t.paper) x where x ->> 'question_id' = p_task::text and x ->> 'kind' = 'rtl';
  if i is null then perform private.academic_denied(); end if;
  if t.status <> 'in_progress' or clock_timestamp() > t.deadline_at + interval '15 seconds' then raise exception 'The time of this examination is over.' using errcode = 'check_violation'; end if;
  if clock_timestamp() > private.academic_part_ends(t, i ->> 'part') + interval '15 seconds' then raise exception 'The time of this section is over.' using errcode = 'check_violation'; end if;
  return t;
end
$$;
-- Opens the working copy of a coding task, and makes it the first time. It belongs to this attempt only.
create or replace function public.academic_open_code(p_attempt uuid, p_task uuid) returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  t public.assessment_attempts%rowtype := private.academic_coding(p_attempt, p_task);
  a public.assignments%rowtype;
  w public.assignment_workspaces%rowtype;
  d uuid;
begin
  -- academic_own_attempt() holds the attempt, so that two tabs don't make two copies.
  select * into w from public.assignment_workspaces where attempt_id = t.id and assignment_id = p_task;
  if w.design_id is not null then return jsonb_build_object('design_id', w.design_id, 'created', false); end if;
  select * into a from public.assignments where id = p_task;
  d := private.academic_new_copy(a, (select title from public.assessments where id = t.assessment_id) || ': ' || a.title);
  insert into public.assignment_workspaces (institution_id, course_id, assignment_id, enrolment_id, design_id, attempt_id) values (a.institution_id, a.course_id, a.id, t.enrolment_id, d, t.id)
  on conflict (attempt_id, assignment_id) where attempt_id is not null do update set design_id = excluded.design_id;
  perform private.academic_event(t, 'code_opened', jsonb_build_object('task', a.title));
  return jsonb_build_object('design_id', d, 'created', true);
end
$$;
-- Submits the code of one task before the end: the copy is frozen and can't change any more. What isn't submitted is taken at the end.
create or replace function public.academic_submit_code(p_attempt uuid, p_task uuid, p_revision integer) returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  t public.assessment_attempts%rowtype := private.academic_own_attempt(p_attempt);
  had public.submission_versions%rowtype;
  now_at integer;
  v uuid;
begin
  select x.* into had from public.submission_versions x join public.assignment_submissions s on s.id = x.submission_id where x.attempt_id = t.id and s.assignment_id = p_task;
  -- Twice is safe.
  if had.id is not null then return jsonb_build_object('submitted_at', had.submitted_at, 'again', true); end if;
  t := private.academic_coding(p_attempt, p_task);
  select d.revision into now_at from public.assignment_workspaces w join public.chip_lab_designs d on d.id = w.design_id where w.attempt_id = t.id and w.assignment_id = p_task for share of d;
  if now_at is null then raise exception 'Open the task in Chip Lab first.' using errcode = 'check_violation'; end if;
  if p_revision is distinct from now_at then raise exception 'Your code was saved again in the meantime. Look at it once more, then submit it.' using errcode = 'check_violation'; end if;
  v := private.academic_take_code(t.id, p_task);
  if v is null then raise exception 'There is only the starter code so far. Write your solution first.' using errcode = 'check_violation'; end if;
  perform private.academic_event(t, 'code_submitted', jsonb_build_object('task', (select title from public.assignments where id = p_task)));
  return jsonb_build_object('submitted_at', (select submitted_at from public.submission_versions where id = v), 'again', false);
end
$$;
-- For the bar above the editor: the task and the time. Null when the project isn't from an examination of the caller.
create or replace function public.academic_exam_of_design(p_design uuid) returns jsonb
language sql stable security definer
set search_path = ''
as $$
  select jsonb_build_object('attempt_id', t.id, 'exam_id', x.id, 'title', x.title, 'course', c.code, 'status', t.status, 'deadline_at', t.deadline_at, 'ends_at', private.academic_part_ends(t, i ->> 'part'), 'server_time', clock_timestamp(),
                            'task', i, 'starter', private.academic_first_files(a), 'submitted_at', v.submitted_at)
    from public.assignment_workspaces w join public.assessment_attempts t on t.id = w.attempt_id join public.assessments x on x.id = t.assessment_id join public.courses c on c.id = x.course_id join public.assignments a on a.id = w.assignment_id
    cross join lateral (select y as i from jsonb_array_elements(t.paper) y where y ->> 'question_id' = w.assignment_id::text) p
    left join public.submission_versions v on v.attempt_id = t.id and v.design_id = w.design_id
   where w.design_id = p_design and w.enrolment_id in (select public.academic_my_enrolments())
$$;

-- What the student's browser noticed: [{ kind: left | offline | paste, seconds, characters }]. Only numbers are kept, never text.
create or replace function public.academic_report_events(p_attempt uuid, p_client text, p_events jsonb default '[]') returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  t public.assessment_attempts%rowtype := private.academic_own_attempt(p_attempt);
  e jsonb;
begin
  if t.parts is null or t.status <> 'in_progress' then return; end if;
  if p_client ~ '^[A-Za-z0-9-]{8,64}$' and p_client is distinct from t.client then
    if t.client is not null then perform private.academic_event(t, 'other_device'); end if;
    update public.assessment_attempts set client = p_client where id = t.id;
  end if;
  if jsonb_typeof(p_events) <> 'array' then return; end if;
  for e in select x from jsonb_array_elements(p_events) x where jsonb_typeof(x) = 'object' and x ->> 'kind' in ('left', 'offline', 'paste') limit 50 loop
    perform private.academic_event(t, e ->> 'kind', jsonb_strip_nulls(jsonb_build_object(
      'seconds', case when e ->> 'seconds' ~ '^[0-9]{1,6}$' then (e ->> 'seconds')::integer end, 'characters', case when e ->> 'characters' ~ '^[0-9]{1,8}$' then (e ->> 'characters')::integer end)));
  end loop;
end
$$;

-- ------------------------------------------------------------------ marks
create or replace function private.academic_mark_attempt(p_attempt uuid, p_question uuid default null) returns void
language sql security definer
set search_path = ''
as $$
  insert into public.assessment_marks as m (attempt_id, enrolment_id, assessment_id, question_id, marks, max_marks, source)
  select t.id, t.enrolment_id, t.assessment_id, (i ->> 'question_id')::uuid,
         case when g.part = 0 and private.academic_answered(r.response) then - coalesce((i ->> 'negative')::numeric, 0) else round(g.part * (i ->> 'marks')::numeric, 2) end, (i ->> 'marks')::numeric, 'automatic'
    from public.assessment_attempts t
    cross join lateral jsonb_array_elements(t.paper) i
    left join private.attempt_keys s on s.attempt_id = t.id
    left join public.bank_question_keys k on k.question_id = (i ->> 'question_id')::uuid
    left join public.assessment_answers r on r.attempt_id = t.id and r.question_id = (i ->> 'question_id')::uuid
    -- Attempts from before migration 33 have no copy of the keys.
    cross join lateral (select private.academic_grade(i ->> 'kind', i -> 'body', case when s.attempt_id is not null then s.keys -> (i ->> 'question_id') -> 'key' else k.key end, r.response) as part) g
   where t.id = p_attempt and g.part is not null and (p_question is null or i ->> 'question_id' = p_question::text)
     -- In a section that a teacher marks, only a missing answer gets its 0 by itself.
     and not (coalesce((i ->> 'by_hand')::boolean, false) and coalesce(private.academic_answered(r.response), false))
  on conflict (attempt_id, question_id) do update set marks = excluded.marks, marked_at = now() where m.source = 'automatic'
$$;
create or replace function private.academic_total_attempt(p_attempt uuid) returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  t public.assessment_attempts%rowtype;
begin
  select * into t from public.assessment_attempts where id = p_attempt and status = 'submitted';
  if not found then return; end if;
  insert into public.assessment_results as r (attempt_id, enrolment_id, assessment_id, score, total_marks, correct, partly, incorrect, unanswered, waiting, seconds, parts)
  with each as materialized (
    select i ->> 'part' as part, (i ->> 'marks')::numeric as top, m.marks, m.max_marks, s.answered, s.answered and (m.marks is null or m.provisional) as waits
      from jsonb_array_elements(t.paper) i
      left join public.assessment_answers a on a.attempt_id = t.id and a.question_id = (i ->> 'question_id')::uuid
      left join public.assessment_marks m on m.attempt_id = t.id and m.question_id = (i ->> 'question_id')::uuid
      cross join lateral (select coalesce(private.academic_answered(a.response), false) as answered) s)
  select t.id, t.enrolment_id, t.assessment_id, greatest(coalesce(sum(marks), 0), 0), sum(top),
         count(*) filter (where answered and marks >= max_marks), count(*) filter (where answered and marks > 0 and marks < max_marks), count(*) filter (where answered and marks <= 0),
         count(*) filter (where not answered), count(*) filter (where waits), greatest(0, extract(epoch from t.submitted_at - t.started_at))::integer,
         case when t.parts is not null then (select jsonb_agg(jsonb_build_object('id', p -> 'id', 'title', p -> 'title', 'score', coalesce(x.score, 0), 'total', coalesce(x.total, 0), 'waiting', coalesce(x.waiting, 0)) order by n)
            from jsonb_array_elements(t.parts) with ordinality o (p, n)
            left join (select y.part, sum(y.marks) as score, sum(y.top) as total, count(*) filter (where y.waits) as waiting from each y group by y.part) x on x.part = p ->> 'id') end
    from each
  on conflict (attempt_id) do update set score = excluded.score, total_marks = excluded.total_marks, correct = excluded.correct, partly = excluded.partly, incorrect = excluded.incorrect,
     unanswered = excluded.unanswered, waiting = excluded.waiting, parts = excluded.parts, updated_at = now();
  perform private.academic_refresh_grade(t.assessment_id, t.enrolment_id);
end
$$;
-- The result of an evaluation goes to the attempt: never over a teacher's marks, and not in a section that a teacher marks. A failure of our
-- own machinery is noted as an event and gives no marks at all, so the answer waits for a teacher or for another run.
create or replace function private.academic_exam_evaluated() returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  t public.assessment_attempts%rowtype;
  i jsonb;
begin
  select x.* into t from public.submission_versions v join public.assessment_attempts x on x.id = v.attempt_id where v.id = new.submission_version_id;
  if t.id is null then return null; end if;
  select x into i from jsonb_array_elements(t.paper) x where x ->> 'question_id' = new.assignment_id::text;
  if new.marks is null then
    perform private.academic_event(t, 'evaluation_failed', jsonb_build_object('task', i -> 'prompt'));
  elsif not coalesce((i ->> 'by_hand')::boolean, false) then
    insert into public.assessment_marks as m (attempt_id, enrolment_id, assessment_id, question_id, marks, max_marks, source, provisional)
    values (t.id, t.enrolment_id, t.assessment_id, new.assignment_id, least(new.marks, (i ->> 'marks')::numeric), (i ->> 'marks')::numeric, 'automatic', new.auto_marks < new.max_marks)
    on conflict (attempt_id, question_id) do update set marks = excluded.marks, provisional = excluded.provisional, marked_at = now() where m.source = 'automatic';
    perform private.academic_total_attempt(t.id);
  end if;
  return null;
end
$$;
create trigger z_exam after insert on public.submission_evaluations for each row when (new.kind = 'submission') execute function private.academic_exam_evaluated();

-- ------------------------------------------------------------------ what teachers and students read
-- Beside academic_quiz_results(): for each attempt what is unusual, how far it is, and where its code stands.
create or replace function public.academic_exam_watch(p_exam uuid) returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  a public.assessments%rowtype := private.academic_marked_quiz(p_exam);
begin
  perform private.academic_close_expired(a.id);
  return (
    select jsonb_build_object('now', clock_timestamp(), 'attempts', coalesce(jsonb_object_agg(t.id, jsonb_build_object('deadline_at', t.deadline_at, 'questions', (select sum((p ->> 'questions')::integer) from jsonb_array_elements(t.parts) p),
        'answered', (select count(*) from public.assessment_answers r where r.attempt_id = t.id and private.academic_answered(r.response)),
        'saved_at', greatest((select max(r.saved_at) from public.assessment_answers r where r.attempt_id = t.id), (select max(d.updated_at) from public.assignment_workspaces w join public.chip_lab_designs d on d.id = w.design_id where w.attempt_id = t.id)),
        'events', (select coalesce(jsonb_object_agg(x.kind, x.n), '{}') from (select v.kind, count(*) as n from public.attempt_events v where v.attempt_id = t.id group by v.kind) x),
        'away', (select coalesce(sum((v.detail ->> 'seconds')::integer), 0) from public.attempt_events v where v.attempt_id = t.id and v.kind = 'left'),
        'time_up', exists (select 1 from public.attempt_events v where v.attempt_id = t.id and v.kind = 'time_up'),
        'code', (select coalesce(jsonb_object_agg(x.state, x.n), '{}') from (select case when j.status in ('queued', 'running') then 'running' when j.status = 'failed' or o.outcome in ('platform_failure', 'setup_error') then 'failed' when j.status is null then 'none' else 'done' end as state, count(*) as n
                   from public.submission_versions s left join lateral (select * from public.evaluation_jobs y where y.submission_version_id = s.id order by y.created_at desc limit 1) j on true
                   left join public.submission_evaluations o on o.job_id = j.id where s.attempt_id = t.id group by 1) x))), '{}'))
      from public.assessment_attempts t where t.assessment_id = a.id and t.enrolment_id in (select public.academic_enrolments_with('grade')));
end
$$;
-- One attempt for its marker: as academic_review_attempt(), with the sections, what happened, and the code that was handed in.
create or replace function public.academic_review_exam(p_attempt uuid) returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  -- Checks the rights, and closes the attempt if its time is over.
  r jsonb := public.academic_review_attempt(p_attempt);
begin
  return r || (select jsonb_build_object('parts', t.parts, 'time_up', exists (select 1 from public.attempt_events v where v.attempt_id = t.id and v.kind = 'time_up'),
      'events', (select coalesce(jsonb_agg(jsonb_build_object('at', v.at, 'kind', v.kind, 'detail', v.detail) order by v.id), '[]') from public.attempt_events v where v.attempt_id = t.id),
      'code', (select coalesce(jsonb_object_agg(s.assignment_id, jsonb_build_object('submission_id', s.id, 'version_id', v.id, 'version_number', v.version_number, 'submitted_at', v.submitted_at, 'top_module', v.top_module, 'files', v.files, 'practice_run', v.practice_run)), '{}')
                 from public.submission_versions v join public.assignment_submissions s on s.id = v.submission_id where v.attempt_id = t.id))
    from public.assessment_attempts t where t.id = p_attempt);
end
$$;

-- The tests of a student's code as far as the teacher shows them: what academic_my_evaluations() says of an assignment.
create or replace function private.academic_code_feedback(p_attempt uuid) returns jsonb
language sql stable security definer
set search_path = ''
as $$
  select coalesce(jsonb_object_agg(s.assignment_id, jsonb_build_object('version_id', v.id, 'submitted_at', v.submitted_at, 'files', v.files,
      'state', case when j.id is null then 'none' when j.status in ('queued', 'running') then j.status when e.outcome in ('graded', 'compile_error') then 'done' else 'delayed' end,
      'compiled', case when g.show_compile and e.outcome in ('graded', 'compile_error') then e.outcome = 'graded' end, 'message', case when g.show_compile and e.outcome in ('graded', 'compile_error') then e.student_message end,
      'tests', case when e.outcome = 'graded' then (select coalesce(jsonb_agg(jsonb_build_object('name', x -> 'name', 'status', x -> 'status', 'marks', x -> 'marks', 'max', x -> 'max') order by (x ->> 'n')::int), '[]')
                                                      from jsonb_array_elements(e.results) x where (x ->> 'show')::boolean) end)), '{}')
    from public.submission_versions v join public.assignment_submissions s on s.id = v.submission_id left join public.assignment_grading g on g.assignment_id = s.assignment_id
    left join lateral (select * from public.evaluation_jobs x where x.submission_version_id = v.id order by x.created_at desc limit 1) j on true left join public.submission_evaluations e on e.job_id = j.id
   where v.attempt_id = p_attempt
$$;

-- ------------------------------------------------------------------ functions of earlier migrations, extended in place
-- The lists of quizzes give the examinations too, when asked for them. Another argument makes another function, so the old one goes.
do $$
declare
  f text;
  body text;
begin
  foreach f in array array['academic_list_quizzes', 'academic_student_quizzes'] loop
    body := pg_get_functiondef(('public.' || f || '(uuid)')::regprocedure);
    if position('a.kind = ''quiz''' in body) = 0 or position('p_course uuid' in body) = 0 then raise exception '% is not the version this file expects. Nothing was changed.', f; end if;
    execute format('drop function public.%I(uuid)', f);
    body := regexp_replace(body, '\(p_course uuid( DEFAULT NULL::uuid)?\)', '(p_course uuid DEFAULT NULL::uuid, p_kind text DEFAULT ''quiz''::text)');
    execute replace(body, 'a.kind = ''quiz''', 'a.kind = p_kind');
    execute format('revoke all on function public.%I(uuid, text) from public, anon', f);
    execute format('grant execute on function public.%I(uuid, text) to authenticated', f);
  end loop;
end $$;
do $$
declare
  r record;
  body text;
begin
  for r in select * from (values
    ('private.academic_scope_from_parent()', $x$when 'assessment_items', 'assessment_pools' then$x$, $x$when 'assessment_items', 'assessment_pools', 'assessment_parts' then$x$),
    ('private.academic_start_assignment_impl(uuid)', $x$  top := coalesce(a.top_module, 'solution');
  f := case when a.starter_files <> '{}'::jsonb then a.starter_files else jsonb_build_object(left(top, 100) || '.v', private.academic_empty_module(top, a.ports)) end;
  insert into public.chip_lab_designs (user_id, client_id, name, description, kind, language, files, top_module, origin, client_updated_at)
  values (auth.uid(), 'a-' || replace(gen_random_uuid()::text, '-', ''), left(btrim(a.title), 120), '', 'hdl',
          case when exists (select 1 from jsonb_object_keys(f) k where k ~* '\.svh?$') then 'systemverilog' else 'verilog' end, f,
          case when char_length(a.top_module) <= 64 then a.top_module end, 'assignment', now())
  returning id into d;$x$, $x$  d := private.academic_new_copy(a, a.title);$x$),
    ('private.academic_start_assignment_impl(uuid)', $x$  d uuid;
  f jsonb;
  top text;$x$, $x$  d uuid;$x$),
    ('private.academic_start_assignment_impl(uuid)', $x$on conflict (assignment_id, enrolment_id) do update$x$, $x$on conflict (assignment_id, enrolment_id) where attempt_id is null do update$x$),
    ('private.academic_mark_answer_impl(uuid, uuid, numeric)', $x$source = 'teacher', marked_by$x$, $x$source = 'teacher', provisional = false, marked_by$x$),
    ('private.academic_attempt_questions(uuid, boolean, boolean)', $x$'source', m.source)$x$, $x$'source', m.source, 'provisional', coalesce(m.provisional, false))$x$),
    ('private.academic_quiz_problem(public.assessments)', $x$  if a.passing_marks > private$x$, $x$  if a.kind = 'exam' then
    bad := private.academic_exam_problem(a);
    if bad is not null then return bad; end if;
  end if;
  if a.passing_marks > private$x$),
    ('private.academic_notify_quiz()', $x$new.kind <> 'quiz' or $x$, ''),
    ('private.academic_notify_quiz()', $x$case tg_table_name when 'assessments' then 'quiz_published' else 'quiz_released' end$x$, $x$a.kind || case tg_table_name when 'assessments' then '_published' else '_released' end$x$),
    ('private.academic_notify_quiz()', $x$(a.section_id is null or e.section_id = a.section_id)$x$, $x$private.academic_for_section(a, e.section_id)$x$),
    ('public.academic_quiz_results(uuid, text, uuid, text, integer, integer)', $x$(a.section_id is null or e.section_id = a.section_id)$x$, $x$private.academic_for_section(a, e.section_id)$x$),
    ('public.academic_list_quizzes(uuid, text)', $x$where a.section_id is null or m.section_id = a.section_id)$x$, $x$where private.academic_for_section(a, m.section_id))$x$),
    ('public.academic_list_quizzes(uuid, text)', $x$'section', s.name,$x$, $x$'section', coalesce(s.name, (select string_agg(x.name, ', ' order by x.name) from public.course_sections x where x.id = any (a.section_ids))), 'exam_type', a.exam_type,$x$),
    ('public.academic_student_quizzes(uuid, text)', $x$(a.section_id is null or a.section_id = e.section_id)$x$, $x$private.academic_for_section(a, e.section_id)$x$),
    ('public.academic_student_quizzes(uuid, text)', $x$'max_attempts', a.max_attempts,$x$, $x$'exam_type', a.exam_type, 'late_until', a.opens_at + make_interval(mins => a.late_start_minutes), 'max_attempts', a.max_attempts,$x$),
    ('public.academic_my_quiz(uuid)', $x$public.academic_student_quizzes(a.course_id)$x$, $x$public.academic_student_quizzes(a.course_id, a.kind)$x$),
    ('public.academic_my_quiz(uuid)', $x$jsonb_build_object('now', clock_timestamp(),$x$, $x$jsonb_build_object('now', clock_timestamp(), 'parts', case when a.kind = 'exam' then private.academic_exam_parts(a.id) end,$x$),
    ('public.academic_attempt_result(uuid)', $x$  if a.release_level <> 'score' then$x$, $x$  if t.parts is not null then
    out_ := out_ || jsonb_build_object('parts', r.parts, 'code', case when a.release_level <> 'score' then private.academic_code_feedback(t.id) else '{}' end);
  end if;
  if a.release_level <> 'score' then$x$),
    ('public.academic_released_items()', $x$(g.section_id is null or g.section_id in (select public.academic_my_sections()))$x$, $x$(g.section_id is null or g.section_id in (select public.academic_my_sections()))
     and not exists (select 1 from public.assessments a where a.id = g.assessment_id and a.section_ids is not null and not a.section_ids && array(select public.academic_my_sections()))$x$),
    ('public.academic_list_assignments(uuid)', $x$where a.course_id = p_course and$x$, $x$where a.course_id = p_course and a.exam_id is null and$x$),
    ('public.academic_my_evaluations(uuid)', $x$and (p_assignment is null or s.assignment_id = p_assignment)$x$, $x$and (p_assignment is null or s.assignment_id = p_assignment) and v.attempt_id is null$x$),
    ('private.academic_review_submission_impl(uuid, text, text, numeric)', $x$  if p_status = 'returned' and nullif$x$, $x$  if exists (select 1 from public.assignments t where t.id = s.assignment_id and t.exam_id is not null) then raise exception 'Mark the code on the page of the examination.' using errcode = 'check_violation'; end if;
  if p_status = 'returned' and nullif$x$),
    -- All attempts of an examination are evaluated again, not only the last one.
    ('private.academic_evaluate_impl(uuid, uuid)', $x$v.version_number = s.current_version)$x$, $x$(v.version_number = s.current_version or v.attempt_id is not null))$x$),
    ('private.evaluation_catch_up(uuid)', $x$and v.version_number = s.current_version$x$, $x$and (v.version_number = s.current_version or v.attempt_id is not null)$x$),
    ('public.evaluation_worker_claim(text, jsonb)', $x$perform private.evaluation_sweep();$x$, $x$perform private.evaluation_sweep();
  perform private.academic_close_due();$x$),
    ('public.academic_course_overview(uuid)', $x$where course_id = p_course and status not in ('draft', 'archived')),
    'quizzes'$x$, $x$where course_id = p_course and exam_id is null and status not in ('draft', 'archived')),
    'exams', (select count(*) from public.assessments where course_id = p_course and kind = 'exam' and status not in ('draft', 'archived')),
    'quizzes'$x$),
    ('public.academic_export_my_data()', $x$'marks', (select$x$, $x$'examination_events', (select coalesce(jsonb_agg(to_jsonb(x)), '[]') from public.attempt_events x where x.enrolment_id = any (mine)),
    'marks', (select$x$)
  ) t (fn, spot, instead) loop
    body := pg_get_functiondef(r.fn::regprocedure);
    if position(r.spot in body) = 0 then raise exception '% is not the version this file expects. Nothing was changed.', r.fn; end if;
    execute replace(body, r.spot, r.instead);
  end loop;
end $$;

-- ------------------------------------------------------------------ notifications, on the site only
alter table public.notifications drop constraint notifications_kind_check, add constraint notifications_kind_check check (kind in (
  'invitation', 'invitation_accepted', 'invitation_declined', 'membership_added', 'membership_changed', 'college_approved', 'college_rejected', 'college_suspended',
  'course_enrolled', 'course_removed', 'course_staff', 'assignment_published', 'submission_returned', 'marks_released', 'quiz_published', 'quiz_released', 'exam_published', 'exam_released'));

-- ------------------------------------------------------------------ rights
drop trigger zz_audit on public.assessments;
create trigger zz_audit after insert or update or delete on public.assessments for each row
  execute function private.academic_audit('id', 'kind', 'title', 'section_id', 'section_ids', 'status', 'opens_at', 'closes_at', 'duration_minutes', 'late_start_minutes', 'max_attempts');
create trigger zz_rate_limit before insert on public.assessment_parts for each row execute function private.rate_limit_insert('2000', '3600');

alter table public.assessment_parts enable row level security;
alter table public.attempt_events enable row level security;
revoke all on public.assessment_parts, public.attempt_events from anon, authenticated;
grant select on public.assessment_parts, public.attempt_events to authenticated;
grant insert (id, institution_id, assessment_id, position, title, instructions, minutes, marks, marking), update (position, title, instructions, minutes, marks, marking), delete on public.assessment_parts to authenticated;
grant insert (exam_type, section_ids, late_start_minutes), update (exam_type, section_ids, late_start_minutes) on public.assessments to authenticated;
grant insert (part_id), update (part_id) on public.assessment_items, public.assessment_pools to authenticated;
grant insert (exam_id, part_id, exam_position), update (part_id, exam_position) on public.assignments to authenticated;

create policy "parts: permitted staff read" on public.assessment_parts for select to authenticated
  using (exists (select 1 from public.assessments a where a.id = assessment_id and (public.academic_can(a.course_id, a.section_id, 'manage_activities') or public.academic_can(a.course_id, a.section_id, 'grade'))));
create policy "parts: permitted staff add" on public.assessment_parts for insert to authenticated
  with check (exists (select 1 from public.assessments a where a.id = assessment_id and public.academic_can(a.course_id, a.section_id, 'manage_activities')));
create policy "parts: permitted staff update" on public.assessment_parts for update to authenticated
  using (exists (select 1 from public.assessments a where a.id = assessment_id and public.academic_can(a.course_id, a.section_id, 'manage_activities')))
  with check (exists (select 1 from public.assessments a where a.id = assessment_id and public.academic_can(a.course_id, a.section_id, 'manage_activities')));
create policy "parts: permitted staff delete" on public.assessment_parts for delete to authenticated
  using (exists (select 1 from public.assessments a where a.id = assessment_id and public.academic_can(a.course_id, a.section_id, 'manage_activities')));
-- A student may read what was noted about them: it is no secret, and it goes into "Download my data".
create policy "attempt events: own" on public.attempt_events for select to authenticated using (enrolment_id in (select public.academic_my_enrolments()));
create policy "attempt events: markers read" on public.attempt_events for select to authenticated using (enrolment_id in (select public.academic_enrolments_with('grade')));

-- Students: only those of the chosen sections.
drop policy "assessments: students read published ones" on public.assessments;
create policy "assessments: students read published ones" on public.assessments for select to authenticated
  using (status in ('scheduled', 'published', 'closed') and course_id in (select public.academic_my_courses()) and (section_id is null or section_id in (select public.academic_my_sections()))
         and (section_ids is null or section_ids && array(select public.academic_my_sections())));
-- A coding task is a draft for ever, and whoever marks it has to read it. Other staff see it only with the right to write activities.
drop policy "assignments: staff read" on public.assignments;
create policy "assignments: staff read" on public.assignments for select to authenticated
  using (course_id in (select public.academic_courses_with('view')) and (status <> 'draft' or public.academic_can(course_id, section_id, 'manage_activities') or (exam_id is not null and public.academic_can(course_id, section_id, 'grade'))));

do $$
declare
  f text;
  slow constant text := 'Too many requests in a short time. Please wait a few minutes and try again.';
begin
  foreach f in array array['public.academic_open_part(uuid, uuid)', 'public.academic_open_code(uuid, uuid)', 'public.academic_submit_code(uuid, uuid, integer)', 'public.academic_exam_of_design(uuid)',
                           'public.academic_report_events(uuid, text, jsonb)', 'public.academic_exam_watch(uuid)', 'public.academic_review_exam(uuid)'] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
  perform private.add_rate_limit('public.academic_open_part(uuid, uuid)'::regprocedure, 'user', 240, 3600, slow);
  perform private.add_rate_limit('public.academic_open_code(uuid, uuid)'::regprocedure, 'user', 600, 3600, slow);
  perform private.add_rate_limit('public.academic_submit_code(uuid, uuid, integer)'::regprocedure, 'user', 240, 3600, slow);
  perform private.add_rate_limit('public.academic_report_events(uuid, text, jsonb)'::regprocedure, 'user', 600, 3600, slow);
end $$;
revoke all on all functions in schema private from public, anon, authenticated;
