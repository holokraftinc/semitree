-- Undoes 20270101003300 (question banks and quizzes of courses). Run it only in the SQL Editor, and before the rollback of migration 32.
--
-- It DELETES every question bank, question, course quiz, attempt, answer and mark in them, with their columns in the gradebook and the
-- feedback on them: what there was before migration 33 can't hold them (new types of question, negative marks, draws). Courses,
-- assignments, submissions, their marks and the public quizzes with their history stay.
-- As soon as there is a question bank or a quiz it stops, unless you say that you mean it by running this line first in the same query:
--     set local semitree.delete_quiz_data = 'yes';
-- The pictures stay in the storage bucket question-images: empty and delete it in the dashboard (Storage).
do $$
begin
  if to_regclass('public.assessment_pools') is null then raise exception 'Course quizzes aren''t here. Nothing was changed.'; end if;
  if to_regclass('public.assessment_parts') is not null then raise exception 'Undo migration 34 (examinations) first. Nothing was changed.'; end if;
  if (exists (select 1 from public.question_banks) or exists (select 1 from public.assessments)) and coalesce(current_setting('semitree.delete_quiz_data', true), '') <> 'yes' then
    raise exception 'There are question banks or quizzes. Nothing was changed. Read the top of this file first.';
  end if;
end $$;

-- ------------------------------------------------------------------ the data, past the triggers that keep it
do $$
declare t text;
begin
  foreach t in array array['assessment_marks', 'assessment_answers', 'assessment_attempts', 'assessment_items', 'assessment_pools', 'assessments', 'bank_question_keys', 'bank_questions', 'question_banks', 'teacher_feedback', 'grade_entries', 'grade_items'] loop
    execute format('alter table public.%I disable trigger user', t);
  end loop;
end $$;
delete from public.teacher_feedback where grade_item_id in (select id from public.grade_items where assessment_id is not null);
delete from public.grade_entries where grade_item_id in (select id from public.grade_items where assessment_id is not null);
delete from public.grade_items where assessment_id is not null;
delete from public.assessment_marks;
delete from public.assessment_results;
delete from public.assessment_answers;
delete from public.assessment_attempts;
delete from public.assessments;
delete from public.question_banks;
delete from public.notifications where kind in ('quiz_published', 'quiz_released');
do $$
declare t text;
begin
  foreach t in array array['assessment_marks', 'assessment_answers', 'assessment_attempts', 'assessment_items', 'assessment_pools', 'assessments', 'bank_question_keys', 'bank_questions', 'question_banks', 'teacher_feedback', 'grade_entries', 'grade_items'] loop
    execute format('alter table public.%I enable trigger user', t);
  end loop;
end $$;

-- ------------------------------------------------------------------ triggers, policies, tables and functions
drop trigger d_version on public.bank_questions;
drop trigger d_version on public.bank_question_keys;
drop trigger b_guard on public.assessments;
drop trigger d_changed on public.assessments;
drop trigger zz_notify on public.assessments;
drop trigger zz_notify_quiz on public.grade_items;
drop policy "question images: staff and who was asked read" on storage.objects;
drop policy "question images: permitted staff upload" on storage.objects;
drop policy "question images: permitted staff delete" on storage.objects;
drop policy "marks: own, once released" on public.assessment_marks;
create policy "marks: own, once released" on public.assessment_marks for select to authenticated
  using (enrolment_id in (select public.academic_my_enrolments())
         and assessment_id in (select g.assessment_id from public.grade_items g where g.assessment_id is not null and g.id in (select public.academic_released_items())));
drop policy "assessments: students read published ones" on public.assessments;
create policy "assessments: students read published ones" on public.assessments for select to authenticated
  using (status in ('published', 'closed') and course_id in (select public.academic_my_courses()) and (section_id is null or section_id in (select public.academic_my_sections())));
-- The functions that were extended in place.
do $$
declare
  r record;
  body text;
begin
  for r in select * from (values
    ('private.academic_mark_answer_impl(uuid, uuid, numeric)', $x$perform private.academic_refresh_grade(t.assessment_id, t.enrolment_id);$x$, $x$perform private.academic_total_attempt(t.id);$x$),
    ('private.academic_scope_from_parent()', $x$when 'assessment_items' then$x$, $x$when 'assessment_items', 'assessment_pools' then$x$),
    ('public.academic_student_items(uuid)', $x$a.status = 'published' and (a.opens_at > now() or a.closes_at > now())$x$, $x$a.status in ('published', 'scheduled') and (a.opens_at > now() or a.closes_at > now())$x$),
    ('public.academic_course_overview(uuid)', $x$'materials', (select$x$, $x$'quizzes', (select count(*) from public.assessments where course_id = p_course and kind = 'quiz' and status not in ('draft', 'archived')),
    'materials', (select$x$),
    ('private.academic_label(text, uuid)', $x$when 'grade_items' then$x$, $x$when 'assessments' then (select title from public.assessments where id = p_id)
    when 'assessment_attempts' then (select a.title || ', ' || coalesce(m.display_name, m.roll_number, '') from public.assessment_attempts t join public.assessments a on a.id = t.assessment_id
                                       join public.course_enrolments e on e.id = t.enrolment_id join public.institution_memberships m on m.id = e.membership_id where t.id = p_id)
    when 'grade_items' then$x$)
  ) t (fn, spot, instead) loop
    body := pg_get_functiondef(r.fn::regprocedure);
    if position(r.instead in body) = 0 then raise exception '% is not the version this file expects. Nothing was changed.', r.fn; end if;
    execute replace(body, r.instead, r.spot);
  end loop;
end $$;
create or replace function private.academic_question_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if (new.kind, new.prompt, new.body) is distinct from (old.kind, old.prompt, old.body)
     and exists (select 1 from public.assessment_items i join public.assessment_attempts t on t.assessment_id = i.assessment_id where i.question_id = old.id) then
    raise exception 'Students have already been given this question. Retire it and write a new one.' using errcode = 'check_violation';
  end if;
  return new;
end
$function$;
create or replace function private.academic_items_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  a uuid := case when tg_op = 'DELETE' then old.assessment_id else new.assessment_id end;
begin
  if (tg_op <> 'UPDATE' or new.marks <> old.marks) and exists (select 1 from public.assessment_attempts t where t.assessment_id = a) then
    raise exception 'Students have already started this paper, so its questions and marks can''t change.' using errcode = 'check_violation';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end
$function$;
create or replace function private.academic_sync_grade_item()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
$function$;
create or replace function private.academic_refresh_grade(p_assessment uuid, p_enrolment uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
$function$;
create or replace function private.academic_finish_attempt(p_attempt uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
$function$;
create or replace function private.academic_attempt_json(p_attempt uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object('attempt_id', t.id, 'assessment_id', t.assessment_id, 'attempt_number', t.attempt_number, 'status', t.status, 'started_at', t.started_at,
                            'deadline_at', t.deadline_at, 'submitted_at', t.submitted_at, 'server_time', clock_timestamp(), 'paper', t.paper,
                            'answers', (select coalesce(jsonb_object_agg(r.question_id, r.response), '{}'::jsonb) from public.assessment_answers r where r.attempt_id = t.id))
    from public.assessment_attempts t where t.id = p_attempt
$function$;
create or replace function private.academic_start_attempt_impl(p_assessment uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
$function$;
create or replace function public.academic_release_grades(p_grade_item uuid, p_released boolean DEFAULT true)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  g public.grade_items%rowtype;
begin
  select * into g from public.grade_items where id = p_grade_item for update;
  if not found or not public.academic_can(g.course_id, g.section_id, 'release_grades') then perform private.academic_denied(); end if;
  update public.grade_items set released_at = case when p_released then coalesce(released_at, now()) end where id = g.id;
end
$function$;

drop function public.academic_attempt_result(uuid), public.academic_count_questions(jsonb), public.academic_flag_questions(uuid,uuid[]), public.academic_list_questions(uuid,jsonb,integer,integer),
  public.academic_list_quizzes(uuid), public.academic_may_see_question_image(text), public.academic_may_write_question_image(text,boolean), public.academic_my_quiz(uuid),
  public.academic_quiz_questions(uuid), public.academic_quiz_results(uuid,text,uuid,text,integer,integer), public.academic_remark_question(uuid,uuid), public.academic_review_attempt(uuid),
  public.academic_save_question(uuid,uuid,jsonb), public.academic_save_quiz(uuid,uuid,jsonb), public.academic_student_quizzes(uuid), private.academic_answered(jsonb),
  private.academic_assessment_changed(), private.academic_assessment_guard(), private.academic_attempt_questions(uuid,boolean,boolean), private.academic_close_expired(uuid,uuid[]),
  private.academic_flag_questions_impl(uuid,uuid[]), private.academic_grade(text,jsonb,jsonb,jsonb), private.academic_mark_attempt(uuid,uuid), private.academic_marked_quiz(uuid),
  private.academic_notify_quiz(), private.academic_pool_questions(public.assessment_pools), private.academic_printed(text), private.academic_question_changed(),
  private.academic_question_problem(text,text,jsonb,jsonb), private.academic_question_snapshot(uuid), private.academic_quiz_problem(public.assessments), private.academic_quiz_size(uuid),
  private.academic_quiz_total(uuid), private.academic_remark_question_impl(uuid,uuid), private.academic_reorder_key(jsonb,jsonb), private.academic_same_text(text,text,boolean),
  private.academic_save_question_impl(uuid,uuid,jsonb), private.academic_total_attempt(uuid);
drop table public.assessment_results, public.assessment_pools, public.bank_question_versions;
drop table private.attempt_keys;

alter table public.notifications drop constraint notifications_kind_check, add constraint notifications_kind_check check (kind in (
  'invitation', 'invitation_accepted', 'invitation_declined', 'membership_added', 'membership_changed', 'college_approved', 'college_rejected', 'college_suspended',
  'course_enrolled', 'course_removed', 'course_staff', 'assignment_published', 'submission_returned', 'marks_released'));
alter table public.assessment_marks drop constraint assessment_marks_marks_check, add constraint assessment_marks_marks_check check (marks >= 0);
alter table public.assessment_attempts drop column assessment_version, drop column flagged;
alter table public.assessment_items drop constraint assessment_items_negative, drop column negative_marks;
alter table public.assessments
  drop constraint assessments_scheduled, drop constraint assessments_release, drop constraint assessments_status_check,
  add constraint assessments_status_check check (status in ('draft', 'published', 'closed', 'archived')),
  drop column description, drop column passing_marks, drop column shuffle_options, drop column negative_marking, drop column release_mode, drop column release_at, drop column release_level, drop column version, drop column published_at;
alter table public.bank_questions
  drop constraint bank_questions_negative, drop constraint bank_questions_image, drop constraint bank_questions_kind_check, drop constraint bank_questions_status_check,
  add constraint bank_questions_kind_check check (kind in ('mcq', 'true-false', 'logic', 'identify', 'model', 'order', 'match', 'calculation', 'text', 'code')),
  add constraint bank_questions_status_check check (status in ('active', 'retired')),
  drop column subject, drop column tags, drop column negative_marks, drop column image_path, drop column image_alt;
revoke all on all functions in schema private from public, anon, authenticated;
