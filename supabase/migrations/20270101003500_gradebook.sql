-- Gradebook, final results and analytics (migration 35). Needs migrations 26 to 34. See docs/GRADEBOOK.md.
--
-- Marks stay where they are: one row of public.grade_entries for each student and column (public.grade_items), written by the automatic marking of
-- quizzes, examinations and code, or by a teacher. This file adds no second copy. Every total, percentage and grade on any page comes from
-- private.academic_standing(), which reads those rows; the gradebook, the student's page, the analytics, the exports and the approval all call it.
--
-- New: rules for a course (course_grading); what kind of work a column is and how much it counts; final results (course_results), copies that are
-- made when a teacher approves them and that never change afterwards; a reason for every change of marks that were final; a history that always
-- has the old and the new marks; "reviewed"; kinds of feedback; analytics for a course and for a college; exports, which are written to the log.
--
-- To undo: supabase/rollback/20270101003500_gradebook_rollback.sql. Check: supabase/verify/verify_gradebook.sql.
do $$
begin
  if to_regclass('public.assessment_parts') is null then
    raise exception 'Run 20270101003400_examinations.sql (migration 34) before this file.';
  end if;
  if to_regclass('public.course_grading') is not null then
    raise exception 'The gradebook is already here. Nothing was changed.';
  end if;
end $$;

-- ------------------------------------------------------------------ tables
-- Null = what the work is anyway: assignment, quiz, exam, practical (an examination of code only), internal (a column the teacher added).
alter table public.grade_items add column category text check (category in ('assignment', 'quiz', 'exam', 'practical', 'internal', 'bonus'));
grant insert (category), update (category) on public.grade_items to authenticated;

alter table public.grade_entries
  add column reviewed_by uuid references auth.users (id) on delete set null,
  add column reviewed_at timestamptz;
create index grade_entries_reviewed_by on public.grade_entries (reviewed_by);

alter table public.teacher_feedback
  add column kind text not null default 'comment' check (kind in ('comment', 'code', 'improvement', 'resubmission')),
  add column file text check (char_length(file) <= 300),
  add column line integer check (line between 1 and 100000),
  add constraint teacher_feedback_place check ((file is null and line is null) or kind = 'code');
grant insert (kind, file, line) on public.teacher_feedback to authenticated;

-- How a course turns marks into a result. Without a row: all marks added up, out of 100, no pass mark, no grades.
create table public.course_grading (
  course_id         uuid primary key,
  institution_id    uuid not null,
  -- points: every mark counts the same. weighted: each kind of work has its share of the result.
  method            text not null default 'points' check (method in ('points', 'weighted')),
  total_marks       numeric(8, 2) not null default 100 check (total_marks > 0 and total_marks <= 100000),
  weight_assignment numeric(5, 2) not null default 0 check (weight_assignment between 0 and 100),
  weight_quiz       numeric(5, 2) not null default 0 check (weight_quiz between 0 and 100),
  weight_exam       numeric(5, 2) not null default 0 check (weight_exam between 0 and 100),
  weight_practical  numeric(5, 2) not null default 0 check (weight_practical between 0 and 100),
  weight_internal   numeric(5, 2) not null default 0 check (weight_internal between 0 and 100),
  passing_marks     numeric(8, 2) check (passing_marks >= 0),
  boundaries        jsonb not null default '[]',
  bonus_max         numeric(8, 2) not null default 0 check (bonus_max >= 0),
  -- Work that wasn't handed in when its time was over: 0 marks, or left out.
  missing_zero      boolean not null default true,
  updated_by        uuid references auth.users (id) on delete set null,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  foreign key (institution_id, course_id) references public.courses (institution_id, id) on delete cascade,
  constraint course_grading_weights check (method = 'points' or weight_assignment + weight_quiz + weight_exam + weight_practical + weight_internal = 100),
  constraint course_grading_pass check (passing_marks <= total_marks),
  constraint course_grading_bonus check (bonus_max <= total_marks)
);
create index course_grading_institution on public.course_grading (institution_id, course_id);
create index course_grading_updated_by on public.course_grading (updated_by);

-- A final result is a copy, with the marks and the rules it was made from. Later marks or rules don't touch it: a correction is a new revision.
create table public.course_results (
  id             uuid primary key default gen_random_uuid(),
  institution_id uuid not null,
  course_id      uuid not null,
  enrolment_id   uuid not null,
  revision       integer not null check (revision > 0),
  total          numeric(8, 2) not null check (total >= 0),
  total_marks    numeric(8, 2) not null check (total_marks > 0),
  percent        numeric(5, 2) not null check (percent between 0 and 100),
  grade          text check (char_length(grade) <= 20),
  passed         boolean,
  rules          jsonb not null,
  breakdown      jsonb not null,
  reason         text check (char_length(reason) between 3 and 1000),
  approved_by    uuid references auth.users (id) on delete set null,
  approved_at    timestamptz not null default now(),
  released_by    uuid references auth.users (id) on delete set null,
  released_at    timestamptz,
  unique (enrolment_id, revision),
  foreign key (institution_id, course_id) references public.courses (institution_id, id),
  foreign key (course_id, enrolment_id) references public.course_enrolments (course_id, id)
);
create index course_results_course on public.course_results (course_id, enrolment_id);
create index course_results_institution on public.course_results (institution_id, course_id);
create index course_results_approved_by on public.course_results (approved_by);
create index course_results_released_by on public.course_results (released_by);

create function private.academic_result_guard() returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then raise exception 'Final results are kept.' using errcode = 'check_violation'; end if;
  -- Releasing once, and forgetting a deleted account, is all that can happen to a result.
  if (to_jsonb(new) - 'released_at' - 'released_by' - 'approved_by') is distinct from (to_jsonb(old) - 'released_at' - 'released_by' - 'approved_by')
     or (new.approved_by is distinct from old.approved_by and new.approved_by is not null)
     or (old.released_at is not null and (new.released_at is distinct from old.released_at or (new.released_by is distinct from old.released_by and new.released_by is not null))) then
    raise exception 'A final result can''t be changed. Approve a corrected one.' using errcode = 'check_violation';
  end if;
  return new;
end
$$;
create trigger b_guard before update or delete on public.course_results for each row execute function private.academic_result_guard();
create trigger z_touch before update on public.course_grading for each row execute function public.touch_updated_at();
create trigger zz_audit after insert or update or delete on public.course_grading for each row
  execute function private.academic_audit('course_id', 'method', 'total_marks', 'weight_assignment', 'weight_quiz', 'weight_exam', 'weight_practical', 'weight_internal', 'passing_marks', 'boundaries', 'bonus_max', 'missing_zero');
create trigger zz_audit after insert or update on public.course_results for each row
  execute function private.academic_audit('id', 'enrolment_id', 'revision', 'total', 'total_marks', 'percent', 'grade', 'passed', 'reason', 'released_at');
drop trigger zz_audit on public.grade_items;
create trigger zz_audit after insert or update or delete on public.grade_items for each row execute function private.academic_audit('id', 'title', 'max_marks', 'weight', 'category', 'released_at');

-- ------------------------------------------------------------------ no mark is replaced in silence
-- The reason travels in a setting of the transaction, because the marks of a question change the total of an attempt, and that changes the gradebook.
create function private.academic_reason(p_reason text) returns void
language sql
set search_path = ''
as $$ select set_config('semitree.grade_reason', coalesce(left(btrim(p_reason), 1000), ''), true) $$;

create function private.academic_need_reason(p_what text) returns void
language plpgsql
set search_path = ''
as $$
begin
  if char_length(coalesce(current_setting('semitree.grade_reason', true), '')) < 3 then
    raise exception '% Give a reason for the change.', p_what using errcode = 'check_violation', hint = 'reason';
  end if;
end
$$;

create function private.academic_mark_guard() returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  if tg_table_name = 'assessment_marks' then
    if new.source = 'teacher' and not old.provisional and new.marks <> old.marks then
      perform private.academic_need_reason('This question already has ' || trim_scale(old.marks) || ' marks.');
    end if;
    return new;
  end if;
  if tg_op = 'UPDATE' and new.source = 'teacher' and old.status <> 'provisional' and (old.marks is not null or old.status = 'excused') and (new.marks, new.status) is distinct from (old.marks, old.status) then
    perform private.academic_need_reason(case when old.status = 'excused' then 'This student is excused from this work.' else 'This student already has ' || trim_scale(old.marks) || ' marks.' end);
  end if;
  -- A teacher who writes marks has looked at the work. Marks that change by themselves have to be looked at again.
  if new.source = 'teacher' then
    if tg_op = 'INSERT' or (new.marks, new.status, new.source) is distinct from (old.marks, old.status, old.source) then new.reviewed_by := new.graded_by; new.reviewed_at := now(); end if;
  elsif tg_op = 'UPDATE' and (new.marks, new.status, new.source) is distinct from (old.marks, old.status, old.source) then
    new.reviewed_by := null; new.reviewed_at := null;
  end if;
  return new;
end
$$;
create trigger b_guard before update on public.assessment_marks for each row execute function private.academic_mark_guard();
create trigger b_guard before insert or update on public.grade_entries for each row execute function private.academic_mark_guard();

-- Marks in the log: always the old and the new ones, whoever or whatever changed them, and the reason.
create function private.academic_audit_marks() returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  o jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) end;
  n jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) end;
  r jsonb := coalesce(n, o);
  keep text[] := case tg_table_name when 'grade_entries' then array['marks', 'status', 'source'] else array['marks', 'provisional', 'source'] end;
  old_ jsonb := (select jsonb_object_agg(k, o -> k) from unnest(keep) k);
  new_ jsonb := (select jsonb_object_agg(k, n -> k) from unnest(keep) k);
  why text := nullif(current_setting('semitree.grade_reason', true), '');
  c record;
begin
  if tg_op = 'UPDATE' and old_ = new_ then
    if tg_table_name = 'assessment_marks' or o -> 'reviewed_at' is not distinct from n -> 'reviewed_at' then return null; end if;
    old_ := old_ || jsonb_build_object('reviewed', o ->> 'reviewed_at' is not null);
    new_ := new_ || jsonb_build_object('reviewed', n ->> 'reviewed_at' is not null);
  end if;
  if tg_table_name = 'grade_entries' then
    select (r ->> 'institution_id')::uuid as inst, (r ->> 'course_id')::uuid as course into c;
  else
    select a.institution_id as inst, a.course_id as course into c from public.assessments a where a.id = (r ->> 'assessment_id')::uuid;
  end if;
  insert into public.academic_audit_log (institution_id, course_id, actor_id, action, entity, entity_id, detail)
  values (c.inst, c.course, auth.uid(), lower(tg_op), tg_table_name, (r ->> case tg_table_name when 'grade_entries' then 'id' else 'attempt_id' end)::uuid,
          jsonb_strip_nulls(jsonb_build_object('enrolment_id', r -> 'enrolment_id', 'grade_item_id', r -> 'grade_item_id', 'question_id', r -> 'question_id', 'reason', why))
          || case when old_ is not null and o is not null then jsonb_build_object('old', old_) else '{}' end || case when n is not null then jsonb_build_object('new', new_) else '{}' end);
  return null;
end
$$;
drop trigger zz_audit on public.grade_entries;
create trigger zz_audit after insert or update or delete on public.grade_entries for each row execute function private.academic_audit_marks();
-- First marks of a question are in the entry of the paper. Here: what a teacher gives, and every change.
create trigger zz_audit after update on public.assessment_marks for each row execute function private.academic_audit_marks();
create trigger zz_audit_first after insert on public.assessment_marks for each row when (new.source = 'teacher') execute function private.academic_audit_marks();

-- ------------------------------------------------------------------ marking, now with a reason
do $$
declare
  r record;
  body text;
  slow constant text := 'Too many requests in a short time. Please wait a few minutes and try again.';
begin
  for r in select * from (values
    ('academic_record_grade', 'uuid, uuid, numeric, text', $x$p_status text DEFAULT 'final'::text)$x$, $x$p_status text DEFAULT 'final'::text, p_reason text DEFAULT NULL::text)$x$),
    ('academic_mark_answer', 'uuid, uuid, numeric', $x$p_marks numeric)$x$, $x$p_marks numeric, p_reason text DEFAULT NULL::text)$x$),
    ('academic_review_submission', 'uuid, text, text, numeric', $x$p_marks numeric DEFAULT NULL::numeric)$x$, $x$p_marks numeric DEFAULT NULL::numeric, p_reason text DEFAULT NULL::text)$x$)
  ) t (fn, args, spot, instead) loop
    body := pg_get_functiondef(format('private.%s_impl(%s)', r.fn, r.args)::regprocedure);
    if position(r.spot in body) = 0 or position(E'begin\n' in body) = 0 then raise exception '% is not the version this file expects. Nothing was changed.', r.fn; end if;
    body := replace(body, r.spot, r.instead);
    body := regexp_replace(body, E'\nbegin\n', E'\nbegin\n  perform private.academic_reason(p_reason);\n');
    if r.fn = 'academic_review_submission' then
      if position('p_marks, ''final'')' in body) = 0 then raise exception '% is not the version this file expects. Nothing was changed.', r.fn; end if;
      body := replace(body, 'p_marks, ''final'')', 'p_marks, ''final'', p_reason)');
    end if;
    execute format('drop function public.%s(%s)', r.fn, r.args);
    execute format('drop function private.%s_impl(%s)', r.fn, r.args);
    execute replace(body, format('FUNCTION private.%s_impl', r.fn), format('FUNCTION public.%s', r.fn));
    execute format('revoke all on function public.%s(%s, text) from public, anon', r.fn, r.args);
    execute format('grant execute on function public.%s(%s, text) to authenticated', r.fn, r.args);
    perform private.add_rate_limit(format('public.%s(%s, text)', r.fn, r.args)::regprocedure, 'user', 5000, 3600, slow);
  end loop;
end $$;

-- "I have looked at this": for marks that came by themselves and are right.
create function public.academic_mark_reviewed(p_grade_item uuid, p_enrolments uuid[], p_reviewed boolean default true) returns integer
language plpgsql security definer
set search_path = ''
as $$
declare n integer;
begin
  if p_grade_item is null or coalesce(cardinality(p_enrolments), 0) not between 1 and 500 or exists (select 1 from unnest(p_enrolments) e where e is null or e not in (select public.academic_enrolments_with('grade')) or private.academic_is_own_enrolment(e)) then
    perform private.academic_denied();
  end if;
  update public.grade_entries set reviewed_by = case when p_reviewed then auth.uid() end, reviewed_at = case when p_reviewed then now() end
   where grade_item_id = p_grade_item and enrolment_id = any (p_enrolments) and status <> 'provisional' and (reviewed_at is not null) is distinct from p_reviewed;
  get diagnostics n = row_count;
  return n;
end
$$;

-- Back from a teacher's own total of a quiz or examination to what its questions add up to.
create function public.academic_use_calculated(p_grade_item uuid, p_enrolment uuid, p_reason text) returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  g public.grade_items%rowtype;
begin
  select * into g from public.grade_items where id = p_grade_item for share;
  if g.id is null or g.assessment_id is null or p_enrolment is null or p_enrolment not in (select public.academic_enrolments_with('grade')) or private.academic_is_own_enrolment(p_enrolment)
     or not exists (select 1 from public.course_enrolments e where e.id = p_enrolment and e.course_id = g.course_id) then perform private.academic_denied(); end if;
  if not exists (select 1 from public.assessment_results r where r.assessment_id = g.assessment_id and r.enrolment_id = p_enrolment) then raise exception 'There is no finished attempt to calculate from.' using errcode = 'check_violation'; end if;
  perform private.academic_reason(p_reason);
  perform private.academic_need_reason('This replaces the marks a teacher gave.');
  update public.grade_entries set source = 'automatic', graded_by = null where grade_item_id = g.id and enrolment_id = p_enrolment and source = 'teacher';
  perform private.academic_refresh_grade(g.assessment_id, p_enrolment);
end
$$;

-- ------------------------------------------------------------------ rules of a course
create function private.academic_rules(p_course uuid) returns jsonb
language sql stable security definer
set search_path = ''
as $$
  select jsonb_build_object('set', r.course_id is not null, 'method', coalesce(r.method, 'points'), 'total_marks', coalesce(r.total_marks, 100),
           'weights', jsonb_build_object('assignment', coalesce(r.weight_assignment, 0), 'quiz', coalesce(r.weight_quiz, 0), 'exam', coalesce(r.weight_exam, 0), 'practical', coalesce(r.weight_practical, 0), 'internal', coalesce(r.weight_internal, 0)),
           'passing_marks', r.passing_marks, 'boundaries', coalesce(r.boundaries, '[]'), 'bonus_max', coalesce(r.bonus_max, 0), 'missing_zero', coalesce(r.missing_zero, true))
    from (select 1) one left join public.course_grading r on r.course_id = p_course
$$;

create function public.academic_save_rules(p_course uuid, p_rules jsonb) returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  c public.courses%rowtype;
  b jsonb := coalesce(p_rules -> 'boundaries', '[]');
  w jsonb := coalesce(p_rules -> 'weights', '{}');
  many integer;
begin
  select * into c from public.courses where id = p_course;
  if c.id is null or not public.academic_can(c.id, null, 'manage_course') or not public.academic_can(c.id, null, 'release_grades') then perform private.academic_denied(); end if;
  if jsonb_typeof(p_rules) is distinct from 'object' or jsonb_typeof(b) <> 'array' or jsonb_array_length(b) > 15 then raise exception 'These rules can''t be read.' using errcode = 'check_violation'; end if;
  select count(*) into many from jsonb_array_elements(b);
  if many > 0 then
    if exists (select 1 from jsonb_array_elements(b) x where jsonb_typeof(x -> 'from') is distinct from 'number' or jsonb_typeof(x -> 'grade') is distinct from 'string' or char_length(btrim(x ->> 'grade')) not between 1 and 20) then
      raise exception 'Every grade needs a name of up to 20 characters and a percentage.' using errcode = 'check_violation';
    elsif exists (select 1 from jsonb_array_elements(b) x where (x ->> 'from')::numeric not between 0 and 100) then raise exception 'A grade starts between 0 and 100 per cent.' using errcode = 'check_violation';
    elsif (select count(distinct lower(btrim(x ->> 'grade'))) < many or count(distinct (x ->> 'from')::numeric) < many from jsonb_array_elements(b) x) then raise exception 'Two grades have the same name or the same percentage.' using errcode = 'check_violation';
    elsif (select min((x ->> 'from')::numeric) > 0 from jsonb_array_elements(b) x) then raise exception 'The lowest grade has to start at 0, so that everybody gets one.' using errcode = 'check_violation'; end if;
    select jsonb_agg(jsonb_build_object('grade', btrim(x ->> 'grade'), 'from', round((x ->> 'from')::numeric, 2)) order by (x ->> 'from')::numeric desc) into b from jsonb_array_elements(b) x;
  end if;
  if p_rules ->> 'method' = 'weighted' and (select coalesce(sum(v::numeric), 0) from jsonb_each_text(w) x (k, v) where k in ('assignment', 'quiz', 'exam', 'practical', 'internal')) <> 100 then
    raise exception 'The shares have to add up to 100.' using errcode = 'check_violation';
  end if;
  if (p_rules ->> 'passing_marks')::numeric > coalesce((p_rules ->> 'total_marks')::numeric, 100) then raise exception 'The pass mark is higher than the marks of the course.' using errcode = 'check_violation'; end if;
  if (p_rules ->> 'bonus_max')::numeric > coalesce((p_rules ->> 'total_marks')::numeric, 100) then raise exception 'The bonus is higher than the marks of the course.' using errcode = 'check_violation'; end if;
  insert into public.course_grading as g (course_id, institution_id, method, total_marks, weight_assignment, weight_quiz, weight_exam, weight_practical, weight_internal, passing_marks, boundaries, bonus_max, missing_zero, updated_by)
  values (c.id, c.institution_id, coalesce(p_rules ->> 'method', 'points'), coalesce((p_rules ->> 'total_marks')::numeric, 100), coalesce((w ->> 'assignment')::numeric, 0), coalesce((w ->> 'quiz')::numeric, 0), coalesce((w ->> 'exam')::numeric, 0),
          coalesce((w ->> 'practical')::numeric, 0), coalesce((w ->> 'internal')::numeric, 0), (p_rules ->> 'passing_marks')::numeric, b, coalesce((p_rules ->> 'bonus_max')::numeric, 0), coalesce((p_rules ->> 'missing_zero')::boolean, true), auth.uid())
  on conflict (course_id) do update set method = excluded.method, total_marks = excluded.total_marks, weight_assignment = excluded.weight_assignment, weight_quiz = excluded.weight_quiz, weight_exam = excluded.weight_exam,
    weight_practical = excluded.weight_practical, weight_internal = excluded.weight_internal, passing_marks = excluded.passing_marks, boundaries = excluded.boundaries, bonus_max = excluded.bonus_max, missing_zero = excluded.missing_zero, updated_by = excluded.updated_by;
  return private.academic_rules(c.id);
end
$$;

create function private.academic_category(g public.grade_items) returns text
language sql stable security definer
set search_path = ''
as $$
  select coalesce(g.category, case when g.assignment_id is not null then 'assignment' when g.assessment_id is null then 'internal'
                                   else (select case when a.kind = 'quiz' then 'quiz' when a.exam_type = 'practical' then 'practical' else 'exam' end from public.assessments a where a.id = g.assessment_id) end)
$$;

-- ------------------------------------------------------------------ one place for every total
-- One row for each student and column that concerns them. state:
--   final     has marks that count              excused   doesn't have to do it
--   pending   handed in, not marked completely  returned  sent back to the student
--   missing   its time is over, nothing came    open      there is still time
-- p_released: only what a student may see. Marks that aren't released look like work that waits, and columns a teacher added don't show up before.
create function private.academic_cells(p_course uuid, p_enrolments uuid[], p_released boolean default false)
returns table (enrolment_id uuid, item_id uuid, category text, weight numeric, max_marks numeric, marks numeric, state text, source text, released boolean, reviewed boolean, newer boolean, late boolean,
               handed_in boolean, opened boolean, work_id uuid, by_hand numeric, code_marks numeric, code_max numeric)
language sql stable security definer
set search_path = ''
as $$
  with items as materialized (
    select g.id, g.section_id, g.assignment_id, g.assessment_id, g.weight, g.max_marks, private.academic_category(g) as category, coalesce(g.released_at <= now(), false) as released, a.kind = 'chip_lab' as coding, q.section_ids, q.release_level,
           coalesce(a.status in ('closed', 'archived') or coalesce(a.late_until, a.due_at) < now(), q.status in ('closed', 'archived') or q.closes_at <= now(), false) as over,
           coalesce(a.status, q.status, 'published') <> 'scheduled' and coalesce(a.available_from, q.opens_at, '-infinity') <= now() or coalesce(a.available_from, q.opens_at) <= now() as opened
      from public.grade_items g left join public.assignments a on a.id = g.assignment_id left join public.assessments q on q.id = g.assessment_id
     where g.course_id = p_course and coalesce(a.status, q.status, 'published') <> 'draft'
  ), people as materialized (select e.id, e.section_id from public.course_enrolments e where e.course_id = p_course and e.id = any (p_enrolments)
  ), tries as materialized (
    -- The attempt that counts is the best one.
    select distinct on (t.assessment_id, t.enrolment_id) t.assessment_id, t.enrolment_id, t.id, t.status, t.status = 'in_progress' and t.deadline_at < now() as time_up, t.paper
      from public.assessment_attempts t left join public.assessment_results r on r.attempt_id = t.id
     where t.course_id = p_course and t.enrolment_id = any (p_enrolments) order by t.assessment_id, t.enrolment_id, r.score desc nulls last, t.attempt_number
  ), hand as materialized (
    select m.attempt_id, sum(m.marks) filter (where m.source = 'teacher') as by_hand, sum(m.marks) filter (where i.code) as code_marks, sum(m.max_marks) filter (where i.code) as code_max
      from tries t cross join lateral (select (x ->> 'question_id')::uuid as question_id, x ->> 'kind' in ('rtl', 'code', 'testbench') as code from jsonb_array_elements(t.paper) x) i
      join public.assessment_marks m on m.attempt_id = t.id and m.question_id = i.question_id group by m.attempt_id
  ), cells as (
    select p.id as enrolment_id, i.*, r.marks as given, r.status, r.source, r.reviewed_at, t.id as attempt_id, s.id as submission_id, s.is_late, h.by_hand, h.code_marks, h.code_max,
           coalesce(s.status = 'submitted' and s.submitted_at > r.graded_at, false) as newer, s.id is not null or coalesce(t.status = 'submitted' or t.time_up, false) as handed_in,
           case when s.status = 'returned' then 'returned' when s.id is not null or t.status = 'submitted' or t.time_up then 'pending'
                when i.assignment_id is null and i.assessment_id is null then case when i.category = 'bonus' then 'open' else 'pending' end
                when i.over and t.id is null then 'missing' else 'open' end as natural
      from people p cross join items i
      left join public.grade_entries r on r.grade_item_id = i.id and r.enrolment_id = p.id
      left join public.assignment_submissions s on s.assignment_id = i.assignment_id and s.enrolment_id = p.id and s.current_version > 0
      left join tries t on t.assessment_id = i.assessment_id and t.enrolment_id = p.id left join hand h on h.attempt_id = t.id
     -- Somebody who moved to another section keeps what they have already done.
     where r.marks is not null or s.id is not null or t.id is not null
        or ((i.section_id is null or i.section_id is not distinct from p.section_id) and (i.section_ids is null or coalesce(p.section_id = any (i.section_ids), false)))
  )
  select c.enrolment_id, c.id, c.category, c.weight, c.max_marks, case when x.shown then c.given end,
         case when x.shown and c.status = 'excused' then 'excused' when x.shown and c.status = 'final' and c.given is not null then 'final' when x.shown and c.status = 'provisional' then 'pending' else c.natural end,
         case when x.shown then c.source end, c.released, c.reviewed_at is not null, c.newer, coalesce(c.is_late, false), c.handed_in, c.opened, coalesce(c.submission_id, c.attempt_id),
         case when not x.shown or c.status is distinct from 'final' then null when c.source = 'teacher' then c.given else c.by_hand end,
         case when not x.shown or c.given is null then null when c.assignment_id is not null then case when c.coding then c.given end when not p_released or c.release_level <> 'score' then c.code_marks end,
         case when not x.shown or c.given is null then null when c.assignment_id is not null then case when c.coding then c.max_marks end when not p_released or c.release_level <> 'score' then c.code_max end
    from cells c cross join lateral (select not p_released or c.released as shown) x
   where not p_released or c.released or c.assignment_id is not null or c.assessment_id is not null
$$;

-- What the cells of a student add up to, by the rules of the course. Work that is open, waits or was returned is left out, and counted.
create function private.academic_standing(p_course uuid, p_enrolments uuid[], p_released boolean default false) returns table (enrolment_id uuid, standing jsonb, cells jsonb)
language sql stable security definer
set search_path = ''
as $$
  with rule as materialized (select r, r ->> 'method' = 'weighted' as weighted, (r ->> 'total_marks')::numeric as top, (r ->> 'missing_zero')::boolean as zero from (select private.academic_rules(p_course) as r) x
  ), cell as materialized (
    select c.*, c.weight > 0 and c.category <> 'bonus' and c.max_marks > 0 and (not u.weighted or (u.r -> 'weights' ->> c.category)::numeric > 0) as matters,
           -- To a student only released work counts, missing work too.
           (not p_released or c.released) and (c.state = 'final' or (c.state = 'missing' and u.zero)) as counts
      from private.academic_cells(p_course, p_enrolments, p_released) c cross join rule u
  ), kind as (
    select c.enrolment_id, c.category, count(*) as items, count(*) filter (where c.counts) as counted, count(*) filter (where c.state = 'excused') as excused, coalesce(sum(c.marks) filter (where c.counts), 0) as marks, coalesce(sum(c.max_marks) filter (where c.counts), 0) as top,
           sum(coalesce(c.marks, 0) * c.weight) filter (where c.counts and c.matters) / nullif(sum(c.max_marks * c.weight) filter (where c.counts and c.matters), 0) as part, sum(c.max_marks * c.weight) filter (where c.counts and c.matters) as weight
      from cell c group by 1, 2
  ), sums as (
    select e.id as enrolment_id, k.by_kind, k.part, least(coalesce(k.bonus, 0), (u.r ->> 'bonus_max')::numeric) as bonus, c.*, u.*,
           case when u.weighted then (select coalesce(jsonb_agg(w.key order by w.key), '[]') from jsonb_each_text(u.r -> 'weights') w where w.value::numeric > 0 and not exists (select 1 from cell x where x.enrolment_id = e.id and x.matters and x.category = w.key)) else '[]' end as empty
      from unnest(p_enrolments) e (id) cross join rule u
      left join lateral (select jsonb_object_agg(k.category, jsonb_build_object('marks', k.marks, 'max', k.top, 'percent', round(k.part * 100, 2), 'items', k.items, 'counted', k.counted, 'weight', case when u.weighted then u.r -> 'weights' -> k.category end, 'weighted', case when u.weighted then round(k.part * (u.r -> 'weights' ->> k.category)::numeric, 2) end)) as by_kind,
                                -- Shares of kinds without marks yet, or with excused work only, go to the others.
                                case when u.weighted then sum(k.part * (u.r -> 'weights' ->> k.category)::numeric) / nullif(sum((u.r -> 'weights' ->> k.category)::numeric) filter (where k.part is not null), 0)
                                     else sum(k.part * k.weight) / nullif(sum(k.weight), 0) end as part, sum(k.marks) filter (where k.category = 'bonus') as bonus
                           from kind k where k.enrolment_id = e.id) k on true
      left join lateral (select coalesce(sum(c.marks) filter (where c.counts and c.category <> 'bonus'), 0) as raw, coalesce(sum(c.max_marks) filter (where c.counts and c.category <> 'bonus'), 0) as raw_max, sum(c.by_hand) as by_hand, sum(c.code_marks) as code_marks, sum(c.code_max) as code_max,
                                count(*) filter (where c.state = 'pending' or c.newer) as pending, count(*) filter (where c.state = 'missing') as missing, count(*) filter (where c.state = 'open' and c.category <> 'bonus') as open, count(*) filter (where c.state = 'returned') as returned,
                                count(*) filter (where c.matters and (c.state in ('pending', 'open', 'returned') or c.newer)) as blocking, count(*) filter (where c.state in ('final', 'excused') and not c.released) as unreleased,
                                jsonb_object_agg(c.item_id, jsonb_strip_nulls(jsonb_build_object('m', c.marks, 's', c.state, 'src', c.source, 'rel', nullif(c.released, false), 'rev', nullif(c.reviewed, false), 'new', nullif(c.newer, false), 'late', nullif(c.late, false), 'w', c.work_id))) filter (where c.item_id is not null) as cells
                           from cell c where c.enrolment_id = e.id) c on true
  ), final as (select s.*, case when s.part is not null then least(s.top, round(s.part * s.top + s.bonus, 2)) end as total from sums s)
  select f.enrolment_id,
         jsonb_build_object('marks', f.raw, 'max', f.raw_max, 'base', round(f.part * 100, 2), 'bonus', f.bonus, 'total', f.total, 'total_marks', f.top, 'percent', round(f.total / f.top * 100, 2),
           'grade', (select b ->> 'grade' from jsonb_array_elements(f.r -> 'boundaries') b where (b ->> 'from')::numeric <= round(f.total / f.top * 100, 2) order by (b ->> 'from')::numeric desc limit 1),
           'passed', f.total >= (f.r ->> 'passing_marks')::numeric, 'categories', coalesce(f.by_kind, '{}'), 'coding', case when f.code_max > 0 then jsonb_build_object('marks', f.code_marks, 'max', f.code_max) end, 'by_hand', f.by_hand,
           'pending', f.pending, 'missing', f.missing, 'open', f.open, 'returned', f.returned, 'unreleased', f.unreleased, 'empty', f.empty, 'complete', f.total is not null and f.blocking = 0 and f.empty = '[]'),
         coalesce(f.cells, '{}')
    from final f
$$;

-- The functions that read a whole course have just-in-time compilation off: for queries like these, compiling takes longer than running.

-- ------------------------------------------------------------------ the gradebook
-- The columns of a course, for somebody who marks.
create function private.academic_columns(p_course uuid) returns jsonb
language sql stable security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', g.id, 'title', g.title, 'max', g.max_marks, 'weight', g.weight, 'category', private.academic_category(g), 'own', g.assignment_id is null and g.assessment_id is null, 'chosen', g.category,
             'kind', case when g.assignment_id is not null then 'assignment' when g.assessment_id is not null then q.kind else 'column' end, 'activity_id', coalesce(g.assignment_id, g.assessment_id), 'section_id', g.section_id, 'section', s.name,
             'released', coalesce(g.released_at <= now(), false), 'release_at', case when g.released_at > now() then g.released_at end, 'due', coalesce(a.due_at, q.closes_at), 'position', g.position,
             'can_edit', public.academic_can(g.course_id, g.section_id, 'manage_activities'), 'can_release', public.academic_can(g.course_id, g.section_id, 'release_grades'))
           order by array_position(array['assignment', 'quiz', 'practical', 'exam', 'internal', 'bonus'], private.academic_category(g)), g.position, coalesce(a.due_at, q.closes_at), g.created_at, g.id), '[]')
    from public.grade_items g left join public.assignments a on a.id = g.assignment_id left join public.assessments q on q.id = g.assessment_id left join public.course_sections s on s.id = g.section_id
   where g.course_id = p_course and coalesce(a.status, q.status, 'published') <> 'draft'
     and exists (select 1 from public.course_enrolments e where e.course_id = g.course_id and e.id in (select public.academic_enrolments_with('grade')) and (g.section_id is null or e.section_id = g.section_id)
                 union all select 1 where public.academic_can(g.course_id, g.section_id, 'grade') or public.academic_can(g.course_id, g.section_id, 'manage_activities'))
$$;

create function private.academic_result_json(r public.course_results, p_names boolean) returns jsonb
language sql stable security definer
set search_path = ''
as $$
  select case when r.id is null then null else jsonb_build_object('revision', r.revision, 'total', r.total, 'total_marks', r.total_marks, 'percent', r.percent, 'grade', r.grade, 'passed', r.passed, 'approved_at', r.approved_at, 'released_at', r.released_at, 'reason', case when p_names then r.reason end,
    'categories', r.breakdown -> 'categories', 'bonus', r.breakdown -> 'bonus', 'weighted', r.rules ->> 'method' = 'weighted', 'passing_marks', r.rules -> 'passing_marks') end
$$;

create function private.academic_gradebook_rows(p_course uuid, p_section uuid, p_search text, p_enrolment uuid, p_limit integer, p_offset integer) returns jsonb
language sql stable security definer
set search_path = ''
as $$
  with rule as materialized (select private.academic_rules(p_course) as r
  ), hit as materialized (
    select e.id, e.section_id, e.status, m.display_name as name, m.roll_number, sec.name as section, lower(coalesce(m.roll_number, m.display_name, '')) as sort
      from public.course_enrolments e join public.institution_memberships m on m.id = e.membership_id left join public.course_sections sec on sec.id = e.section_id
     where e.course_id = p_course and e.status in ('active', 'completed') and e.id in (select public.academic_enrolments_with('grade')) and (p_section is null or e.section_id = p_section) and (p_enrolment is null or e.id = p_enrolment)
       and (nullif(btrim(p_search), '') is null or position(lower(btrim(p_search)) in lower(concat_ws(' ', m.display_name, m.roll_number))) > 0)
  ), page as materialized (select * from hit order by sort, id limit p_limit offset greatest(p_offset, 0))
  select jsonb_build_object('total', (select count(*) from hit), 'rows', coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'roll_number', p.roll_number, 'section', p.section, 'section_id', p.section_id, 'status', p.status, 'cells', s.cells,
             'result', private.academic_result_json(l, true), 'visible', case when l.released_at is null then private.academic_result_json(v, true) end,
             -- The marks or the rules changed since the result was approved.
             'outdated', l.id is not null and (l.total, l.total_marks, l.percent, l.grade, l.passed) is distinct from ((s.standing ->> 'total')::numeric, (s.standing ->> 'total_marks')::numeric, (s.standing ->> 'percent')::numeric, s.standing ->> 'grade', (s.standing ->> 'passed')::boolean),
             'can_approve', public.academic_can(p_course, p.section_id, 'release_grades') and not private.academic_is_own_enrolment(p.id)) || s.standing order by p.sort, p.id), '[]'))
    from page p join private.academic_standing(p_course, array(select id from page), false) s on s.enrolment_id = p.id
    left join lateral (select x.* from public.course_results x where x.enrolment_id = p.id order by x.revision desc limit 1) l on true
    left join lateral (select x.* from public.course_results x where x.enrolment_id = p.id and x.released_at is not null order by x.revision desc limit 1) v on true
$$;

create function private.academic_gradebook_head(p_course uuid) returns jsonb
language sql stable security definer
set search_path = ''
as $$
  select jsonb_build_object('course', jsonb_build_object('id', c.id, 'code', c.code, 'title', c.title), 'now', now(), 'rules', private.academic_rules(c.id), 'items', private.academic_columns(c.id),
                            'can_rules', public.academic_can(c.id, null, 'manage_course') and public.academic_can(c.id, null, 'release_grades'),
                            'can_columns', (select coalesce(jsonb_agg(s.id), '[]') from public.course_sections s where s.course_id = c.id and public.academic_can(c.id, s.id, 'manage_activities')), 'can_add', public.academic_can(c.id, null, 'manage_activities'))
    from public.courses c where c.id = p_course
$$;

create function public.academic_gradebook(p_course uuid, p_section uuid default null, p_search text default null, p_limit integer default 50, p_offset integer default 0, p_enrolment uuid default null) returns jsonb
language plpgsql security definer
set search_path = ''
set jit = off
as $$
begin
  if p_course is null or p_course not in (select public.academic_courses_with('grade')) then perform private.academic_denied(); end if;
  return private.academic_gradebook_head(p_course) || private.academic_gradebook_rows(p_course, p_section, p_search, p_enrolment, least(greatest(p_limit, 1), 200), p_offset);
end
$$;

-- All rows at once, and a line in the log: an export leaves the site.
create function public.academic_export_gradebook(p_course uuid, p_section uuid default null) returns jsonb
language plpgsql security definer
set search_path = ''
set jit = off
as $$
declare
  got jsonb;
begin
  if p_course is null or p_course not in (select public.academic_courses_with('grade')) then perform private.academic_denied(); end if;
  got := private.academic_gradebook_head(p_course) || private.academic_gradebook_rows(p_course, p_section, null, null, null, 0);
  insert into public.academic_audit_log (institution_id, course_id, actor_id, action, entity, entity_id, detail)
  select c.institution_id, c.id, auth.uid(), 'insert', 'grade_export', c.id, jsonb_build_object('new', jsonb_build_object('what', 'gradebook', 'students', got -> 'total', 'section', (select s.name from public.course_sections s where s.id = p_section))) from public.courses c where c.id = p_course;
  return got;
end
$$;

-- ------------------------------------------------------------------ final results
create function public.academic_approve_results(p_course uuid, p_enrolments uuid[], p_reason text default null) returns jsonb
language plpgsql security definer
set search_path = ''
set jit = off
as $$
declare
  r record;
  rules jsonb;
  done integer := 0;
  same integer := 0;
  waits integer := 0;
  why text := nullif(btrim(p_reason), '');
begin
  if p_course is null or coalesce(cardinality(p_enrolments), 0) not between 1 and 1000 or p_course not in (select public.academic_courses_with('release_grades')) then perform private.academic_denied(); end if;
  -- One approval at a time: revisions are numbered.
  perform 1 from public.courses where id = p_course for update;
  if exists (select 1 from unnest(p_enrolments) x left join public.course_enrolments e on e.id = x and e.course_id = p_course
              where e.id is null or not public.academic_can(p_course, e.section_id, 'release_grades') or private.academic_is_own_enrolment(e.id)) then perform private.academic_denied(); end if;
  rules := private.academic_rules(p_course);
  for r in select s.enrolment_id, s.standing as x, s.cells, c.institution_id, l.id as had, l.revision, l.total, l.total_marks, l.percent, l.grade, l.passed, v.id as visible
             from private.academic_standing(p_course, array(select distinct x from unnest(p_enrolments) x), false) s join public.courses c on c.id = p_course
             left join lateral (select y.* from public.course_results y where y.enrolment_id = s.enrolment_id order by y.revision desc limit 1) l on true
             left join lateral (select y.id from public.course_results y where y.enrolment_id = s.enrolment_id and y.released_at is not null limit 1) v on true loop
    if not (r.x ->> 'complete')::boolean then waits := waits + 1; continue; end if;
    if r.had is not null and (r.total, r.total_marks, r.percent, r.grade, r.passed) is not distinct from ((r.x ->> 'total')::numeric, (r.x ->> 'total_marks')::numeric, (r.x ->> 'percent')::numeric, r.x ->> 'grade', (r.x ->> 'passed')::boolean) then same := same + 1; continue; end if;
    if r.visible is not null and char_length(coalesce(why, '')) < 3 then
      raise exception 'A student already has a released result. Give a reason for the correction.' using errcode = 'check_violation', hint = 'reason';
    end if;
    insert into public.course_results (institution_id, course_id, enrolment_id, revision, total, total_marks, percent, grade, passed, rules, breakdown, reason, approved_by)
    values (r.institution_id, p_course, r.enrolment_id, coalesce(r.revision, 0) + 1, (r.x ->> 'total')::numeric, (r.x ->> 'total_marks')::numeric, (r.x ->> 'percent')::numeric, r.x ->> 'grade', (r.x ->> 'passed')::boolean, rules,
            (r.x - 'pending' - 'open' - 'returned' - 'unreleased' - 'empty' - 'complete') || jsonb_build_object('cells', r.cells), case when char_length(why) >= 3 then left(why, 1000) end, auth.uid());
    done := done + 1;
  end loop;
  return jsonb_build_object('approved', done, 'unchanged', same, 'incomplete', waits);
end
$$;

create function public.academic_release_results(p_course uuid, p_enrolments uuid[]) returns integer
language plpgsql security definer
set search_path = ''
as $$
declare
  n integer;
begin
  if p_course is null or coalesce(cardinality(p_enrolments), 0) not between 1 and 1000 or exists (select 1 from unnest(p_enrolments) x left join public.course_enrolments e on e.id = x and e.course_id = p_course
       where e.id is null or not public.academic_can(p_course, e.section_id, 'release_grades') or private.academic_is_own_enrolment(e.id)) then perform private.academic_denied(); end if;
  with last_ as (select distinct on (r.enrolment_id) r.id, r.released_at from public.course_results r where r.course_id = p_course and r.enrolment_id = any (p_enrolments) order by r.enrolment_id, r.revision desc),
  out_ as (update public.course_results r set released_at = now(), released_by = auth.uid() from last_ l where r.id = l.id and l.released_at is null returning r.enrolment_id, r.institution_id, r.revision)
  select count(private.academic_notify(m.user_id, 'result_released', o.institution_id, jsonb_build_object('course', c.code || ' ' || c.title, 'course_id', c.id, 'corrected', o.revision > 1 and exists (select 1 from public.course_results x where x.enrolment_id = o.enrolment_id and x.revision < o.revision and x.released_at is not null)), false)::text)
    into n from out_ o join public.course_enrolments e on e.id = o.enrolment_id join public.institution_memberships m on m.id = e.membership_id join public.courses c on c.id = p_course;
  return n;
end
$$;

-- ------------------------------------------------------------------ history
-- From the log, which nobody can change: marks, marks of questions, releasing, rules, final results, exports. Newest first.
create function public.academic_grade_history(p_course uuid, p_enrolment uuid default null, p_grade_item uuid default null, p_before bigint default null, p_limit integer default 50) returns jsonb
language plpgsql stable security definer
set search_path = ''
set jit = off
as $$
declare
  inst uuid := (select institution_id from public.courses where id = p_course);
begin
  if p_course is null or p_course not in (select public.academic_courses_with('grade')) or (p_enrolment is not null and p_enrolment not in (select public.academic_enrolments_with('grade'))) then perform private.academic_denied(); end if;
  return (
    with mine as materialized (select e.id, m.display_name, m.roll_number, m.user_id from public.course_enrolments e join public.institution_memberships m on m.id = e.membership_id where e.course_id = p_course and e.id in (select public.academic_enrolments_with('grade'))
    ), line as (
      select l.*, coalesce(r.enrolment_id, t.enrolment_id, f.enrolment_id) as who, coalesce(r.grade_item_id, g.id, case when l.entity = 'grade_items' then l.entity_id end) as item, g.assessment_id as quiz, t.paper
        from public.academic_audit_log l
        left join public.grade_entries r on l.entity = 'grade_entries' and r.id = l.entity_id
        left join public.assessment_attempts t on l.entity = 'assessment_marks' and t.id = l.entity_id left join public.grade_items g on g.assessment_id = t.assessment_id
        left join public.course_results f on l.entity = 'course_results' and f.id = l.entity_id
       where l.course_id = p_course and l.entity in ('grade_entries', 'assessment_marks', 'grade_items', 'course_grading', 'course_results', 'grade_export') and (p_before is null or l.id < p_before)
    ), hit as (
      select x.* from line x
       where (x.who in (select id from mine) or (x.who is null and p_enrolment is null and x.entity in ('grade_items', 'course_grading', 'grade_export')
                and (x.entity <> 'grade_items' or not exists (select 1 from public.grade_items i where i.id = x.item and i.section_id is not null and not public.academic_can(p_course, i.section_id, 'grade')))))
         and (p_enrolment is null or x.who = p_enrolment) and (p_grade_item is null or x.item = p_grade_item)
       order by x.id desc limit least(greatest(p_limit, 1), 200))
    select coalesce(jsonb_agg(jsonb_build_object('id', h.id, 'at', h.occurred_at, 'action', h.action, 'entity', h.entity, 'old', h.detail -> 'old', 'new', h.detail -> 'new', 'reason', coalesce(h.detail ->> 'reason', h.detail -> 'new' ->> 'reason'),
             'student', m.display_name, 'roll_number', m.roll_number, 'item', coalesce(i.title, h.detail -> 'old' ->> 'title', h.detail -> 'new' ->> 'title'), 'max', i.max_marks,
             'question', (select left(q ->> 'prompt', 200) from jsonb_array_elements(h.paper) q where q ->> 'question_id' = h.detail ->> 'question_id'), 'question_max', (select q -> 'marks' from jsonb_array_elements(h.paper) q where q ->> 'question_id' = h.detail ->> 'question_id'),
             -- Automatic marks are written while the student or the evaluation is at work. Neither gave them.
             'actor', case when h.actor_id is null or h.actor_id = m.user_id then null when h.actor_id = auth.uid() then 'You'
                           else coalesce((select p.display_name from public.institution_memberships p where p.institution_id = inst and p.user_id = h.actor_id and p.display_name is not null order by p.created_at limit 1), 'Somebody who left') end) order by h.id desc), '[]')
      from hit h left join mine m on m.id = h.who left join public.grade_items i on i.id = h.item);
end
$$;

-- ------------------------------------------------------------------ a student's own page
create function public.academic_my_performance(p_course uuid default null) returns jsonb
language plpgsql security definer
set search_path = ''
set jit = off
as $$
begin
  perform private.academic_close_expired(null, array(select public.academic_my_enrolments()));
  return jsonb_build_object('now', now(), 'courses', (
    select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'code', c.code, 'title', c.title, 'status', c.status, 'section', sec.name, 'college', n.name, 'rules', private.academic_rules(c.id) - 'set',
        -- So far, from marks that are released. Pass and grade are for the final result.
        'so_far', s.standing - 'grade' - 'passed' - 'complete' - 'empty' - 'unreleased' - 'by_hand', 'result', private.academic_result_json(v, false),
        'corrected', v.id is not null and exists (select 1 from public.course_results x where x.enrolment_id = e.id and x.released_at is not null and x.revision < v.revision), 'result_reason', case when v.revision > 1 then v.reason end,
        'items', (select coalesce(jsonb_agg(jsonb_build_object('id', g.id, 'title', g.title, 'category', private.academic_category(g), 'kind', case when g.assignment_id is not null then 'assignment' when g.assessment_id is not null then q.kind else 'column' end,
                     'activity_id', coalesce(g.assignment_id, g.assessment_id), 'max', g.max_marks, 'state', s.cells -> g.id::text -> 's', 'marks', s.cells -> g.id::text -> 'm', 'released', coalesce((s.cells -> g.id::text ->> 'rel')::boolean, false), 'late', s.cells -> g.id::text ? 'late', 'due', coalesce(a.due_at, q.closes_at),
                     'counts', g.weight > 0) order by coalesce(a.due_at, q.closes_at) desc nulls last, g.created_at desc), '[]')
                    from public.grade_items g left join public.assignments a on a.id = g.assignment_id left join public.assessments q on q.id = g.assessment_id
                   where g.course_id = c.id and s.cells ? g.id::text and (g.released_at <= now() or coalesce(a.status, q.status) <> 'scheduled' or coalesce(a.available_from, q.opens_at) <= now() or g.assessment_id is not null)),
        'feedback', (select coalesce(jsonb_agg(to_jsonb(f) order by f.at desc), '[]') from (select f.id, f.body, f.kind, f.file, f.line, f.updated_at as at, g.title as item, case when g.assignment_id is not null then 'assignment' else q.kind end as item_kind, coalesce(g.assignment_id, g.assessment_id) as activity_id, f.attempt_id
                       from public.teacher_feedback f join public.grade_items g on g.id = f.grade_item_id left join public.assessments q on q.id = g.assessment_id
                      where f.enrolment_id = e.id and f.status = 'published' and g.released_at <= now() order by f.updated_at desc limit 20) f)) order by c.status, c.code), '[]')
      from private.academic_my_enrolment_rows() e join public.courses c on c.id = e.course_id join public.institutions n on n.id = c.institution_id left join public.course_sections sec on sec.id = e.section_id
      cross join lateral private.academic_standing(c.id, array[e.id], true) s
      left join lateral (select x.* from public.course_results x where x.enrolment_id = e.id and x.released_at is not null order by x.revision desc limit 1) v on true
     where p_course is null or c.id = p_course));
end
$$;

-- Released results, for "Download my data".
create function public.academic_my_results() returns jsonb
language sql stable security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(private.academic_result_json(r, false) || jsonb_build_object('course', c.code || ' ' || c.title) order by r.released_at), '[]')
    from public.course_results r join public.course_enrolments e on e.id = r.enrolment_id join public.institution_memberships m on m.id = e.membership_id join public.courses c on c.id = r.course_id
   where m.user_id = auth.uid() and r.released_at is not null
$$;

-- ------------------------------------------------------------------ analytics of a course
create function public.academic_course_analytics(p_course uuid, p_section uuid default null) returns jsonb
language plpgsql security definer
set search_path = ''
set jit = off
as $$
declare
  ids uuid[];
  rules jsonb := private.academic_rules(p_course);
  pass numeric;
begin
  if p_course is null or p_course not in (select public.academic_courses_with('grade')) then perform private.academic_denied(); end if;
  select coalesce(array_agg(e.id), '{}') into ids from public.course_enrolments e where e.course_id = p_course and e.status in ('active', 'completed') and e.id in (select public.academic_enrolments_with('grade')) and (p_section is null or e.section_id = p_section);
  pass := coalesce((rules ->> 'passing_marks')::numeric / (rules ->> 'total_marks')::numeric * 100, 40);
  return (
    with cell as materialized (select * from private.academic_cells(p_course, ids, false)
    ), person as materialized (
      select s.enrolment_id, (s.standing ->> 'percent')::numeric as percent, (s.standing ->> 'missing')::integer as missing, m.display_name as name, m.roll_number, sec.name as section, lower(coalesce(m.roll_number, m.display_name, '')) as sort,
             (select count(*) from cell c where c.enrolment_id = s.enrolment_id and c.handed_in) as done, (select count(*) from cell c where c.enrolment_id = s.enrolment_id and c.state = 'missing') as gone,
             (select count(*) from cell c where c.enrolment_id = s.enrolment_id and c.state = 'final' and c.max_marks > 0 and c.category <> 'bonus' and c.marks < c.max_marks * pass / 100) as low
        from private.academic_standing(p_course, ids, false) s join public.course_enrolments e on e.id = s.enrolment_id join public.institution_memberships m on m.id = e.membership_id left join public.course_sections sec on sec.id = e.section_id
    ), item as (
      select c.item_id, count(*) as students, count(*) filter (where c.handed_in) as handed_in, count(*) filter (where c.state = 'final') as marked, count(*) filter (where c.state = 'pending' or c.newer) as pending, count(*) filter (where c.state = 'missing') as missing, count(*) filter (where c.state = 'open') as open,
             count(*) filter (where c.state = 'returned') as returned, count(*) filter (where c.state = 'excused') as excused, count(*) filter (where c.late) as late, bool_or(c.opened) as opened,
             round(avg(c.marks / nullif(c.max_marks, 0) * 100) filter (where c.state = 'final'), 2) as average, round(max(c.marks / nullif(c.max_marks, 0) * 100) filter (where c.state = 'final'), 2) as best, round(min(c.marks / nullif(c.max_marks, 0) * 100) filter (where c.state = 'final'), 2) as lowest,
             (select jsonb_agg((select count(*) from cell x where x.item_id = c.item_id and x.state = 'final' and x.max_marks > 0 and least(floor(x.marks / x.max_marks * 10), 9) = b) order by b) from generate_series(0, 9) b) as bands
        from cell c group by c.item_id
    ), answered as materialized (
      -- Every question of the attempt that counts. One without an answer is a 0; one that waits for a teacher is left out.
      select t.assessment_id, i ->> 'question_id' as question_id, i ->> 'kind' as kind, i ->> 'prompt' as prompt, t.started_at, (i ->> 'marks')::numeric as top, greatest(coalesce(m.marks, 0), 0) as marks, a.given
        from cell c join public.assessment_attempts t on t.id = c.work_id and t.status = 'submitted' cross join lateral jsonb_array_elements(t.paper) i
        left join public.assessment_marks m on m.attempt_id = t.id and m.question_id = (i ->> 'question_id')::uuid
        left join public.assessment_answers r on r.attempt_id = t.id and r.question_id = (i ->> 'question_id')::uuid cross join lateral (select coalesce(private.academic_answered(r.response), false) as given) a
       where not (a.given and (m.marks is null or m.provisional))
    ), topic as (
      select coalesce(w.title, q.topic) as name, case when w.title is null and q.topic is null then coalesce(q.subject, 'other') end as subject, x.top, x.marks
        from answered x left join public.bank_questions q on q.id = x.question_id::uuid left join public.assignments a on a.id = x.question_id::uuid left join public.course_topics w on w.id = a.topic_id
      union all
      select w.title, null, c.max_marks, c.marks from cell c join public.grade_items g on g.id = c.item_id join public.assignments a on a.id = g.assignment_id join public.course_topics w on w.id = a.topic_id where c.state = 'final' and c.max_marks > 0
    )
    select jsonb_build_object('now', now(), 'rules', rules, 'students', cardinality(ids), 'pass_percent', round(pass, 2), 'pass_set', rules ->> 'passing_marks' is not null,
      'taking_part', (select count(*) from person where done > 0), 'average', (select round(avg(percent), 2) from person), 'with_marks', (select count(percent) from person),
      'bands', (select jsonb_agg((select count(*) from person p where least(floor(p.percent / 10), 9) = b) order by b) from generate_series(0, 9) b),
      -- Of work that has started and that the student isn't excused from.
      'kinds', (select coalesce(jsonb_object_agg(k.kind, jsonb_build_object('expected', k.expected, 'done', k.done, 'students', k.students, 'average', k.average)), '{}') from (
                  select case when g.assignment_id is not null then 'assignment' else q.kind end as kind, count(*) filter (where c.opened and c.state <> 'excused') as expected, count(*) filter (where c.handed_in and c.opened and c.state <> 'excused') as done,
                         count(distinct c.enrolment_id) filter (where c.handed_in) as students, round(avg(c.marks / nullif(c.max_marks, 0) * 100) filter (where c.state = 'final'), 2) as average
                    from cell c join public.grade_items g on g.id = c.item_id left join public.assessments q on q.id = g.assessment_id where g.assignment_id is not null or g.assessment_id is not null group by 1) k),
      'submissions', (select jsonb_build_object('handed_in', count(*) filter (where c.handed_in), 'late', count(*) filter (where c.late), 'pending', count(*) filter (where c.state = 'pending' or c.newer), 'returned', count(*) filter (where c.state = 'returned'), 'marked', count(*) filter (where c.state = 'final' and c.handed_in), 'missing', count(*) filter (where c.state = 'missing'), 'open', count(*) filter (where c.state = 'open' and c.opened))
                        from cell c join public.grade_items g on g.id = c.item_id where g.assignment_id is not null or g.assessment_id is not null),
      'items', (select coalesce(jsonb_agg(x || (to_jsonb(i) - 'item_id') order by n), '[]') from jsonb_array_elements(private.academic_columns(p_course)) with ordinality o (x, n) join item i on i.item_id = (x ->> 'id')::uuid),
      'topics', (select coalesce(jsonb_agg(to_jsonb(t) order by t.percent, t.name), '[]') from (select min(name) as name, min(subject) as subject, count(*) as answers, round(sum(marks) / sum(top) * 100, 2) as percent from topic group by lower(coalesce(name, subject)) order by 4 limit 50) t),
      'questions', (select coalesce(jsonb_agg(to_jsonb(q) order by q.percent, q.question_id), '[]') from (
                      select x.question_id, x.assessment_id as activity_id, g.title as item, min(x.kind) as kind, (array_agg(left(x.prompt, 300) order by x.started_at desc))[1] as prompt, count(*) as answers, count(*) filter (where x.marks >= x.top) as full_marks, count(*) filter (where not x.given) as blank, round(sum(x.marks) / sum(x.top) * 100, 2) as percent
                        from answered x join public.grade_items g on g.assessment_id = x.assessment_id group by x.question_id, x.assessment_id, g.title order by 9 limit 100) q),
      'support', (select coalesce(jsonb_agg(jsonb_build_object('id', p.enrolment_id, 'name', p.name, 'roll_number', p.roll_number, 'section', p.section, 'percent', p.percent, 'missing', p.gone, 'low', p.low, 'nothing', p.done = 0 and p.gone > 0) order by p.done = 0 desc, p.percent nulls first, p.sort), '[]')
                    from person p where p.percent < pass or p.gone >= 2 or (p.done = 0 and p.gone > 0))));
end
$$;

-- ------------------------------------------------------------------ analytics of a college
create function private.academic_college_scope(p_institution uuid, p_term uuid) returns setof public.courses
language sql stable security definer
set search_path = ''
as $$ select c.* from public.courses c where c.institution_id = p_institution and c.status <> 'draft' and (p_term is null or c.term_id = p_term) and c.id in (select private.academic_managed_courses()) $$;

create function private.academic_runs_college(p_institution uuid) returns boolean
language sql stable security definer
set search_path = ''
as $$ select coalesce(p_institution in (select public.academic_my_institutions(array['institution_admin'])) or exists (select 1 from public.departments d where d.institution_id = p_institution and d.id in (select public.academic_managed_departments())), false) $$;

create function private.academic_college_rows(p_institution uuid, p_term uuid) returns table (course_id uuid, department_id uuid, code text, title text, status text, term text, teachers bigint, students bigint, expected_a bigint, done_a bigint, expected_q bigint, done_q bigint, expected_e bigint, done_e bigint, pending bigint, approved bigint, released bigint)
language sql stable security definer
set search_path = ''
as $$
  select c.id, c.department_id, c.code, c.title, c.status, t.name || ', ' || t.academic_year,
         (select count(distinct s.membership_id) from public.course_staff s join public.institution_memberships m on m.id = s.membership_id where s.course_id = c.id and s.status = 'active' and m.status = 'active' and s.role = 'instructor'), coalesce(cardinality(e.ids), 0), x.*,
         (select count(distinct r.enrolment_id) from public.course_results r where r.course_id = c.id), (select count(distinct r.enrolment_id) from public.course_results r where r.course_id = c.id and r.released_at is not null)
    from private.academic_college_scope(p_institution, p_term) c left join public.academic_terms t on t.id = c.term_id
    cross join lateral (select array_agg(y.id) as ids from public.course_enrolments y where y.course_id = c.id and y.status in ('active', 'completed')) e
    cross join lateral (select count(*) filter (where k.kind = 'a' and k.due), count(*) filter (where k.kind = 'a' and k.due and k.handed_in), count(*) filter (where k.kind = 'quiz' and k.due), count(*) filter (where k.kind = 'quiz' and k.due and k.handed_in),
                               count(*) filter (where k.kind = 'exam' and k.due), count(*) filter (where k.kind = 'exam' and k.due and k.handed_in), count(*) filter (where k.state = 'pending' or k.newer)
                          from (select case when g.assignment_id is not null then 'a' else q.kind end as kind, v.opened and v.state <> 'excused' as due, v.handed_in, v.state, v.newer
                                  from private.academic_cells(c.id, e.ids, false) v join public.grade_items g on g.id = v.item_id left join public.assessments q on q.id = g.assessment_id where g.assignment_id is not null or g.assessment_id is not null) k) x
$$;

create function public.academic_college_analytics(p_institution uuid, p_term uuid default null) returns jsonb
language plpgsql stable security definer
set search_path = ''
set jit = off
as $$
begin
  if not private.academic_runs_college(p_institution) then perform private.academic_denied(); end if;
  return (
    with c as materialized (select * from private.academic_college_rows(p_institution, p_term)),
    e as materialized (select distinct x.membership_id, x.course_id from public.course_enrolments x join public.institution_memberships m on m.id = x.membership_id where x.course_id in (select course_id from c) and x.status in ('active', 'completed') and m.status = 'active'),
    s as materialized (select distinct x.membership_id, x.course_id from public.course_staff x join public.institution_memberships m on m.id = x.membership_id where x.course_id in (select course_id from c where status = 'active') and x.status = 'active' and m.status = 'active' and x.role = 'instructor')
    select jsonb_build_object('now', now(), 'whole', p_institution in (select public.academic_my_institutions(array['institution_admin'])), 'students', (select count(distinct membership_id) from e), 'teachers', (select count(distinct membership_id) from s), 'courses', (select count(*) from c where status = 'active'), 'all_courses', (select count(*) from c),
      'work', (select jsonb_build_object('assignment', jsonb_build_array(coalesce(sum(done_a), 0), coalesce(sum(expected_a), 0)), 'quiz', jsonb_build_array(coalesce(sum(done_q), 0), coalesce(sum(expected_q), 0)), 'exam', jsonb_build_array(coalesce(sum(done_e), 0), coalesce(sum(expected_e), 0)), 'pending', coalesce(sum(pending), 0)) from c),
      'departments', (select coalesce(jsonb_agg(to_jsonb(d) order by d.name nulls last), '[]') from (
          select c.department_id as id, max(d.name) as name, count(*) filter (where c.status = 'active') as active, count(*) as courses, (select count(distinct e.membership_id) from e join c y on y.course_id = e.course_id where y.department_id is not distinct from c.department_id) as students,
                 (select count(distinct s.membership_id) from s join c y on y.course_id = s.course_id where y.department_id is not distinct from c.department_id) as teachers,
                 jsonb_build_array(sum(done_a), sum(expected_a)) as assignment, jsonb_build_array(sum(done_q), sum(expected_q)) as quiz, jsonb_build_array(sum(done_e), sum(expected_e)) as exam
            from c left join public.departments d on d.id = c.department_id group by c.department_id) d),
      -- Work that was handed in, week by week (weeks start on Monday, in UTC).
      'weeks', (select jsonb_agg(jsonb_build_object('week', w::date, 'assignment', (select count(*) from public.submission_versions v join public.assignment_submissions b on b.id = v.submission_id where b.course_id in (select course_id from c) and v.attempt_id is null and v.submitted_at >= w and v.submitted_at < w + interval '7 days'),
                   'quiz', (select count(*) from public.assessment_attempts t join public.assessments q on q.id = t.assessment_id where t.course_id in (select course_id from c) and q.kind = 'quiz' and t.submitted_at >= w and t.submitted_at < w + interval '7 days'),
                   'exam', (select count(*) from public.assessment_attempts t join public.assessments q on q.id = t.assessment_id where t.course_id in (select course_id from c) and q.kind = 'exam' and t.submitted_at >= w and t.submitted_at < w + interval '7 days')) order by w)
                  from generate_series(date_trunc('week', now() at time zone 'utc') - interval '77 days', date_trunc('week', now() at time zone 'utc'), interval '7 days') g (x) cross join lateral (select x at time zone 'utc' as w) y),
      'list', (select coalesce(jsonb_agg(to_jsonb(c) order by c.status, c.code), '[]') from c)));
end
$$;

-- Final results of the courses somebody administers. Students without an approved result are in the list, marked as such; no addresses.
create function public.academic_export_college(p_institution uuid, p_term uuid default null) returns jsonb
language plpgsql security definer
set search_path = ''
set jit = off
as $$
declare
  got jsonb;
begin
  if not private.academic_runs_college(p_institution) then perform private.academic_denied(); end if;
  got := jsonb_build_object('courses', (select coalesce(jsonb_agg(to_jsonb(c) || jsonb_build_object('department', (select d.name from public.departments d where d.id = c.department_id)) order by c.code), '[]') from private.academic_college_rows(p_institution, p_term) c),
    'results', (select coalesce(jsonb_agg(jsonb_build_object('course', c.code, 'title', c.title, 'name', m.display_name, 'roll_number', m.roll_number, 'section', s.name, 'result', private.academic_result_json(r, false)) order by c.code, lower(coalesce(m.roll_number, m.display_name, '')), e.id), '[]')
                  from private.academic_college_scope(p_institution, p_term) c join public.course_enrolments e on e.course_id = c.id and e.status in ('active', 'completed') join public.institution_memberships m on m.id = e.membership_id left join public.course_sections s on s.id = e.section_id
                  left join lateral (select x.* from public.course_results x where x.enrolment_id = e.id order by x.revision desc limit 1) r on true));
  insert into public.academic_audit_log (institution_id, actor_id, action, entity, entity_id, detail)
  values (p_institution, auth.uid(), 'insert', 'grade_export', p_institution, jsonb_build_object('new', jsonb_build_object('what', 'college', 'courses', jsonb_array_length(got -> 'courses'), 'students', jsonb_array_length(got -> 'results'))));
  return got;
end
$$;

-- ------------------------------------------------------------------ functions of earlier migrations, extended in place
do $$
declare
  r record;
  body text;
begin
  for r in select * from (values
    ('private.academic_remark_question_impl(uuid, uuid)', $x$  select * into a from public.assessments where id = p_quiz for update;$x$, $x$  perform private.academic_reason('The answer key was corrected.');
  select * into a from public.assessments where id = p_quiz for update;$x$),
    ('private.academic_label(text, uuid)', $x$when 'teacher_feedback' then$x$, $x$when 'course_grading' then (select code || ' ' || title from public.courses where id = p_id)
    when 'grade_export' then coalesce((select code || ' ' || title from public.courses where id = p_id), (select name from public.institutions where id = p_id))
    when 'course_results' then (select coalesce(m.display_name, m.roll_number, '') from public.course_results r join public.course_enrolments e on e.id = r.enrolment_id join public.institution_memberships m on m.id = e.membership_id where r.id = p_id)
    when 'assessment_marks' then (select a.title || ', ' || coalesce(m.display_name, m.roll_number, '') from public.assessment_attempts t join public.assessments a on a.id = t.assessment_id
                                    join public.course_enrolments e on e.id = t.enrolment_id join public.institution_memberships m on m.id = e.membership_id where t.id = p_id)
    when 'teacher_feedback' then$x$),
    ('public.academic_my_assignment(uuid)', $x$'body', f.body, $x$, $x$'body', f.body, 'kind', f.kind, 'file', f.file, 'line', f.line, $x$),
    ('public.academic_attempt_result(uuid)', $x$'body', f.body, $x$, $x$'body', f.body, 'kind', f.kind, 'file', f.file, 'line', f.line, $x$),
    ('public.academic_export_my_data()', $x$'feedback', (select$x$, $x$'results', public.academic_my_results(),
    'feedback', (select$x$)
  ) t (fn, spot, instead) loop
    body := pg_get_functiondef(r.fn::regprocedure);
    if position(r.spot in body) = 0 then raise exception '% is not the version this file expects. Nothing was changed.', r.fn; end if;
    execute replace(body, r.spot, r.instead);
  end loop;
end $$;

alter table public.notifications drop constraint notifications_kind_check, add constraint notifications_kind_check check (kind in (
  'invitation', 'invitation_accepted', 'invitation_declined', 'membership_added', 'membership_changed', 'college_approved', 'college_rejected', 'college_suspended',
  'course_enrolled', 'course_removed', 'course_staff', 'assignment_published', 'submission_returned', 'marks_released', 'quiz_published', 'quiz_released', 'exam_published', 'exam_released', 'result_released'));

-- ------------------------------------------------------------------ rights
alter table public.course_grading enable row level security;
alter table public.course_results enable row level security;
revoke all on public.course_grading, public.course_results from anon, authenticated;
grant select on public.course_grading, public.course_results to authenticated;
-- The rules are no secret: a student should know how the result is made. Written by academic_save_rules() only.
create policy "course grading: staff read" on public.course_grading for select to authenticated using (course_id in (select public.academic_courses_with('view')));
create policy "course grading: students read" on public.course_grading for select to authenticated using (course_id in (select public.academic_my_courses()));
-- Students get their released results from functions: a row also holds marks of work that may not be released.
create policy "course results: markers read" on public.course_results for select to authenticated using (enrolment_id in (select public.academic_enrolments_with('grade')));

do $$
declare
  f text;
  slow constant text := 'Too many requests in a short time. Please wait a few minutes and try again.';
begin
  foreach f in array array['public.academic_mark_reviewed(uuid, uuid[], boolean)', 'public.academic_use_calculated(uuid, uuid, text)', 'public.academic_save_rules(uuid, jsonb)', 'public.academic_gradebook(uuid, uuid, text, integer, integer, uuid)',
                           'public.academic_export_gradebook(uuid, uuid)', 'public.academic_approve_results(uuid, uuid[], text)', 'public.academic_release_results(uuid, uuid[])', 'public.academic_grade_history(uuid, uuid, uuid, bigint, integer)',
                           'public.academic_my_performance(uuid)', 'public.academic_my_results()', 'public.academic_course_analytics(uuid, uuid)', 'public.academic_college_analytics(uuid, uuid)', 'public.academic_export_college(uuid, uuid)'] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
  perform private.add_rate_limit('public.academic_mark_reviewed(uuid, uuid[], boolean)'::regprocedure, 'user', 3000, 3600, slow);
  perform private.add_rate_limit('public.academic_use_calculated(uuid, uuid, text)'::regprocedure, 'user', 1000, 3600, slow);
  perform private.add_rate_limit('public.academic_save_rules(uuid, jsonb)'::regprocedure, 'user', 300, 3600, slow);
  perform private.add_rate_limit('public.academic_gradebook(uuid, uuid, text, integer, integer, uuid)'::regprocedure, 'user', 3000, 3600, slow);
  perform private.add_rate_limit('public.academic_export_gradebook(uuid, uuid)'::regprocedure, 'user', 120, 3600, slow);
  perform private.add_rate_limit('public.academic_approve_results(uuid, uuid[], text)'::regprocedure, 'user', 600, 3600, slow);
  perform private.add_rate_limit('public.academic_release_results(uuid, uuid[])'::regprocedure, 'user', 600, 3600, slow);
  perform private.add_rate_limit('public.academic_my_performance(uuid)'::regprocedure, 'user', 1200, 3600, slow);
  perform private.add_rate_limit('public.academic_course_analytics(uuid, uuid)'::regprocedure, 'user', 600, 3600, slow);
  perform private.add_rate_limit('public.academic_export_college(uuid, uuid)'::regprocedure, 'user', 60, 3600, slow);
end $$;
revoke all on all functions in schema private from public, anon, authenticated;
