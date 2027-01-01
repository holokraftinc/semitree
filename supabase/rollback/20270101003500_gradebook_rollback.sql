-- Undoes 20270101003500 (gradebook). Run it only in the SQL Editor, and before the rollback of migration 34.
--
-- It DELETES the rules of every course, every approved or released final result, which kind of work a column was given, who reviewed marks, and the kind and place
-- of comments (the comments stay). All marks, attempts, submissions, evaluations, feedback and the log with the history stay as they are.
-- As soon as there are rules or results it stops, unless you say that you mean it by running this line first in the same query:
--     set local semitree.delete_gradebook_data = 'yes';
do $$
begin
  if to_regclass('public.course_grading') is null then raise exception 'The gradebook isn''t here. Nothing was changed.'; end if;
  if (exists (select 1 from public.course_grading) or exists (select 1 from public.course_results)) and coalesce(current_setting('semitree.delete_gradebook_data', true), '') <> 'yes' then
    raise exception 'There are rules or final results. Nothing was changed. Read the top of this file first.';
  end if;
end $$;
delete from public.notifications where kind = 'result_released';

do $$
declare f text;
begin
  for f in select p.oid::regprocedure::text from pg_proc p where (p.pronamespace = 'public'::regnamespace and p.proname = any (array['academic_mark_reviewed', 'academic_use_calculated', 'academic_save_rules', 'academic_gradebook', 'academic_export_gradebook', 'academic_approve_results', 'academic_release_results',
             'academic_grade_history', 'academic_my_performance', 'academic_course_analytics', 'academic_college_analytics', 'academic_export_college', 'academic_record_grade', 'academic_mark_answer', 'academic_review_submission']))
           or (p.pronamespace = 'private'::regnamespace and p.proname = any (array['academic_mark_reviewed_impl', 'academic_use_calculated_impl', 'academic_save_rules_impl', 'academic_gradebook_impl', 'academic_export_gradebook_impl', 'academic_approve_results_impl', 'academic_release_results_impl',
             'academic_my_performance_impl', 'academic_course_analytics_impl', 'academic_export_college_impl', 'academic_record_grade_impl', 'academic_mark_answer_impl', 'academic_review_submission_impl', 'academic_college_rows', 'academic_college_scope', 'academic_runs_college',
             'academic_gradebook_rows', 'academic_gradebook_head', 'academic_result_json', 'academic_columns', 'academic_standing', 'academic_cells', 'academic_category', 'academic_rules'])) loop
    execute 'drop function ' || f;
  end loop;
end $$;

-- ------------------------------------------------------------------ the functions as they were after migration 34
create or replace function public.academic_record_grade(p_grade_item uuid, p_enrolment uuid, p_marks numeric, p_status text DEFAULT 'final'::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
$function$;
create or replace function public.academic_mark_answer(p_attempt uuid, p_question uuid, p_marks numeric)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
  on conflict (attempt_id, question_id) do update set marks = excluded.marks, source = 'teacher', provisional = false, marked_by = excluded.marked_by, marked_at = now();
  perform private.academic_total_attempt(t.id);
end
$function$;
create or replace function public.academic_review_submission(p_submission uuid, p_status text, p_note text DEFAULT NULL::text, p_marks numeric DEFAULT NULL::numeric)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  s public.assignment_submissions%rowtype;
  a public.assignments%rowtype;
  who uuid;
begin
  select * into s from public.assignment_submissions where id = p_submission for update;
  if not found or s.enrolment_id not in (select public.academic_enrolments_with('grade')) or private.academic_is_own_enrolment(s.enrolment_id) then perform private.academic_denied(); end if;
  if p_status is null or p_status not in ('submitted', 'reviewed', 'returned') then raise exception 'Choose reviewed or returned.' using errcode = 'check_violation'; end if;
  if exists (select 1 from public.assignments t where t.id = s.assignment_id and t.exam_id is not null) then raise exception 'Mark the code on the page of the examination.' using errcode = 'check_violation'; end if;
  if p_status = 'returned' and nullif(btrim(p_note), '') is null then raise exception 'Say what the student should change.' using errcode = 'check_violation'; end if;
  select * into a from public.assignments where id = s.assignment_id;
  if p_marks is not null then
    perform private.academic_record_grade_impl((select g.id from public.grade_items g where g.assignment_id = a.id), s.enrolment_id, p_marks, 'final');
  end if;
  update public.assignment_submissions
     set status = p_status, return_note = case when p_status = 'returned' then btrim(p_note) end,
         extra_versions = case when p_status = 'returned' and s.status <> 'returned' and s.current_version >= a.max_versions + s.extra_versions then least(s.extra_versions + 1, 100) else s.extra_versions end
   where id = s.id;
  if p_status = 'returned' and s.status <> 'returned' then
    select m.user_id into who from public.course_enrolments e join public.institution_memberships m on m.id = e.membership_id where e.id = s.enrolment_id;
    perform private.academic_notify(who, 'submission_returned', s.institution_id, jsonb_build_object('assignment', a.title, 'assignment_id', a.id, 'course_id', a.course_id), false);
  end if;
end
$function$;
create or replace function private.academic_remark_question_impl(p_quiz uuid, p_question uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  a public.assessments%rowtype;
  now_ public.bank_question_versions%rowtype;
  t record;
  n integer := 0;
begin
  select * into a from public.assessments where id = p_quiz for update;
  if a.id is null or not public.academic_can(a.course_id, a.section_id, 'grade') or not public.academic_can(a.course_id, a.section_id, 'manage_activities') then perform private.academic_denied(); end if;
  select * into now_ from public.bank_question_versions where question_id = p_question order by version desc limit 1;
  if not found or now_.key is null then raise exception 'This question isn''t in the bank any more.' using errcode = 'check_violation'; end if;
  for t in select x.id, k.keys -> p_question::text as had from public.assessment_attempts x join private.attempt_keys k on k.attempt_id = x.id
            join public.bank_question_versions v on v.question_id = p_question and v.version = (k.keys -> p_question::text ->> 'version')::integer
           where x.assessment_id = a.id and x.status = 'submitted' and (v.kind, v.prompt, v.body) = (now_.kind, now_.prompt, now_.body) for update of x loop
    if (t.had ->> 'version')::integer < now_.version then
      update private.attempt_keys set keys = keys || jsonb_build_object(p_question::text, jsonb_build_object('version', now_.version, 'order', t.had -> 'order', 'key', private.academic_reorder_key(now_.key, nullif(t.had -> 'order', 'null'))))
       where attempt_id = t.id;
      -- An answer that can't be marked by the new key waits for a teacher.
      delete from public.assessment_marks where attempt_id = t.id and question_id = p_question and source = 'automatic';
      perform private.academic_mark_attempt(t.id, p_question);
      perform private.academic_total_attempt(t.id);
      n := n + 1;
    end if;
  end loop;
  return n;
end
$function$;
create or replace function private.academic_label(p_entity text, p_id uuid)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case p_entity
    when 'institutions' then (select name from public.institutions where id = p_id)
    when 'departments' then (select name from public.departments where id = p_id)
    when 'academic_terms' then (select name || ', ' || academic_year from public.academic_terms where id = p_id)
    when 'institution_memberships' then (select coalesce(display_name, roll_number) from public.institution_memberships where id = p_id)
    when 'institution_invitations' then (select coalesce(display_name || ' (' || email || ')', email) from public.institution_invitations where id = p_id)
    when 'courses' then (select code || ' ' || title from public.courses where id = p_id)
    when 'course_sections' then (select name from public.course_sections where id = p_id)
    when 'course_staff' then (select coalesce(m.display_name, m.roll_number) from public.course_staff s join public.institution_memberships m on m.id = s.membership_id where s.id = p_id)
    when 'course_enrolments' then (select coalesce(m.display_name, m.roll_number) from public.course_enrolments e join public.institution_memberships m on m.id = e.membership_id where e.id = p_id)
    when 'assignments' then (select title from public.assignments where id = p_id)
    when 'assignment_submissions' then (select a.title || ', ' || coalesce(m.display_name, m.roll_number, '') from public.assignment_submissions s join public.assignments a on a.id = s.assignment_id
                                          join public.course_enrolments e on e.id = s.enrolment_id join public.institution_memberships m on m.id = e.membership_id where s.id = p_id)
    when 'assessments' then (select title from public.assessments where id = p_id)
    when 'assessment_attempts' then (select a.title || ', ' || coalesce(m.display_name, m.roll_number, '') from public.assessment_attempts t join public.assessments a on a.id = t.assessment_id
                                       join public.course_enrolments e on e.id = t.enrolment_id join public.institution_memberships m on m.id = e.membership_id where t.id = p_id)
    when 'grade_items' then (select title from public.grade_items where id = p_id)
    when 'grade_entries' then (select g.title || ', ' || coalesce(m.display_name, m.roll_number, '') from public.grade_entries r join public.grade_items g on g.id = r.grade_item_id
                                 join public.course_enrolments e on e.id = r.enrolment_id join public.institution_memberships m on m.id = e.membership_id where r.id = p_id)
    when 'teacher_feedback' then (select g.title || ', ' || coalesce(m.display_name, m.roll_number, '') from public.teacher_feedback f join public.grade_items g on g.id = f.grade_item_id
                                    join public.course_enrolments e on e.id = f.enrolment_id join public.institution_memberships m on m.id = e.membership_id where f.id = p_id)
    when 'course_topics' then (select title from public.course_topics where id = p_id)
    when 'course_announcements' then (select title from public.course_announcements where id = p_id)
    when 'course_resources' then (select title from public.course_resources where id = p_id)
  end
$function$;
create or replace function public.academic_my_assignment(p_assignment uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select jsonb_build_object(
      'assignment', to_jsonb(a) - 'created_by' - 'kind',
      'type', (select t.name from public.assignment_types t where t.id = a.type_id),
      'topic', (select t.title from public.course_topics t where t.id = a.topic_id),
      'course', jsonb_build_object('id', c.id, 'code', c.code, 'title', c.title, 'status', c.status),
      'now', now(),
      'open', a.status in ('published', 'scheduled') and c.status = 'active' and now() <= coalesce(a.late_until, a.due_at, 'infinity'),
      'closes_at', coalesce(a.late_until, a.due_at),
      'workspace', (select jsonb_build_object('design_id', d.id, 'revision', d.revision, 'saved_at', d.updated_at, 'started_at', w.started_at, 'files', (select jsonb_agg(k order by k) from jsonb_object_keys(d.files) k))
                      from public.assignment_workspaces w join public.chip_lab_designs d on d.id = w.design_id where w.assignment_id = a.id and w.enrolment_id in (select public.academic_my_enrolments())),
      'submission', (select jsonb_build_object('id', s.id, 'status', s.status, 'return_note', s.return_note, 'versions', s.current_version, 'allowed', a.max_versions + s.extra_versions, 'submitted_at', s.submitted_at, 'is_late', s.is_late)
                       from public.assignment_submissions s where s.assignment_id = a.id and s.enrolment_id in (select public.academic_my_enrolments())),
      'versions', (select coalesce(jsonb_agg(jsonb_build_object('id', v.id, 'version_number', v.version_number, 'submitted_at', v.submitted_at, 'is_late', v.is_late,
                                                                 'files', (select count(*) from jsonb_object_keys(v.files)), 'practice_run', v.practice_run) order by v.version_number desc), '[]')
                     from public.submission_versions v join public.assignment_submissions s on s.id = v.submission_id where s.assignment_id = a.id and v.enrolment_id in (select public.academic_my_enrolments())),
      'released', exists (select 1 from public.grade_items g where g.assignment_id = a.id and g.id in (select public.academic_released_items())),
      'marks', (select r.marks from public.grade_entries r join public.grade_items g on g.id = r.grade_item_id
                 where g.assignment_id = a.id and g.id in (select public.academic_released_items()) and r.enrolment_id in (select public.academic_my_enrolments())),
      'feedback', (select coalesce(jsonb_agg(jsonb_build_object('id', f.id, 'body', f.body, 'at', f.updated_at, 'version_id', f.submission_version_id) order by f.created_at), '[]')
                     from public.teacher_feedback f join public.grade_items g on g.id = f.grade_item_id
                    where g.assignment_id = a.id and f.status = 'published' and g.id in (select public.academic_released_items()) and f.enrolment_id in (select public.academic_my_enrolments())))
    from public.assignments a join public.courses c on c.id = a.course_id
   where a.id = p_assignment and a.course_id in (select public.academic_my_courses())
$function$;
create or replace function public.academic_attempt_result(p_attempt uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  t public.assessment_attempts%rowtype;
  a public.assessments%rowtype;
  g public.grade_items%rowtype;
  r public.assessment_results%rowtype;
  out_ jsonb;
  ended boolean;
  solved boolean;
begin
  select * into t from public.assessment_attempts where id = p_attempt and enrolment_id in (select public.academic_my_enrolments());
  if not found then perform private.academic_denied(); end if;
  perform private.academic_close_expired(t.assessment_id, array[t.enrolment_id]);
  select * into t from public.assessment_attempts where id = p_attempt;
  select * into a from public.assessments where id = t.assessment_id;
  select * into g from public.grade_items where assessment_id = a.id;
  select * into r from public.assessment_results where attempt_id = t.id;
  out_ := jsonb_build_object('attempt_id', t.id, 'quiz_id', a.id, 'title', a.title, 'course_id', a.course_id, 'number', t.attempt_number, 'status', t.status, 'started_at', t.started_at, 'submitted_at', t.submitted_at, 'seconds', r.seconds,
                             'released', false, 'release_mode', a.release_mode, 'release_at', case when g.released_at > now() then g.released_at end);
  if t.status <> 'submitted' or g.released_at is null or g.released_at > now() then return out_; end if;
  ended := a.status in ('closed', 'archived') or coalesce(a.closes_at <= now(), false);
  solved := a.release_level in ('answers', 'explanations', 'full') and (ended or (select count(*) from public.assessment_attempts x where x.assessment_id = a.id and x.enrolment_id = t.enrolment_id and x.status = 'submitted') >= a.max_attempts);
  out_ := out_ || jsonb_build_object('released', true, 'level', a.release_level, 'score', r.score, 'total_marks', r.total_marks, 'waiting', r.waiting, 'passing_marks', a.passing_marks,
    -- Right answers wait for the last attempt, or for the end of the quiz.
    'answers_later', a.release_level in ('answers', 'explanations', 'full') and not solved,
    'feedback', (select coalesce(jsonb_agg(jsonb_build_object('id', f.id, 'body', f.body, 'at', f.updated_at) order by f.created_at), '[]') from public.teacher_feedback f
                  where f.grade_item_id = g.id and f.enrolment_id = t.enrolment_id and f.status = 'published' and (f.attempt_id is null or f.attempt_id = t.id)));
  if t.parts is not null then
    out_ := out_ || jsonb_build_object('parts', r.parts, 'code', case when a.release_level <> 'score' then private.academic_code_feedback(t.id) else '{}' end);
  end if;
  if a.release_level <> 'score' then
    out_ := out_ || jsonb_build_object('correct', r.correct, 'partly', r.partly, 'incorrect', r.incorrect, 'unanswered', r.unanswered,
                                       'questions', private.academic_attempt_questions(t.id, solved, solved and a.release_level in ('explanations', 'full')));
  end if;
  if a.release_level = 'full' then
    -- Of a few students an average would give away single results.
    out_ := out_ || (select case when count(*) >= 5 then jsonb_build_object('class', jsonb_build_object('average', round(avg(x.best), 2), 'students', count(*))) else '{}' end
                       from (select max(o.score) as best from public.assessment_results o where o.assessment_id = a.id group by o.enrolment_id) x);
  end if;
  return out_;
end
$function$;
create or replace function public.academic_export_my_data()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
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
    'notifications', (select coalesce(jsonb_agg(jsonb_build_object('kind', x.kind, 'data', x.data, 'created_at', x.created_at)), '[]') from public.notifications x where x.user_id = me),
    'applications', (select coalesce(jsonb_agg(to_jsonb(x)), '[]') from public.institutions x where x.created_by = me),
    'materials_done', (select coalesce(jsonb_agg(to_jsonb(x)), '[]') from public.course_resource_progress x where x.enrolment_id = any (mine)),
    'enrolments', (select coalesce(jsonb_agg(to_jsonb(x)), '[]') from public.course_enrolments x where x.id = any (mine)),
    'assignment_workspaces', (select coalesce(jsonb_agg(to_jsonb(x)), '[]') from public.assignment_workspaces x where x.enrolment_id = any (mine)),
    'evaluations', public.academic_my_evaluations(),
    'submissions', (select coalesce(jsonb_agg(to_jsonb(x)), '[]') from public.assignment_submissions x where x.enrolment_id = any (mine)),
    'submission_versions', (select coalesce(jsonb_agg(to_jsonb(x)), '[]') from public.submission_versions x where x.enrolment_id = any (mine)),
    'attempts', (select coalesce(jsonb_agg(to_jsonb(x) - 'paper'), '[]') from public.assessment_attempts x where x.enrolment_id = any (mine)),
    'answers', (select coalesce(jsonb_agg(to_jsonb(x)), '[]') from public.assessment_answers x where x.enrolment_id = any (mine)),
    'examination_events', (select coalesce(jsonb_agg(to_jsonb(x)), '[]') from public.attempt_events x where x.enrolment_id = any (mine)),
    'marks', (select coalesce(jsonb_agg(to_jsonb(x)), '[]') from public.assessment_marks x where x.enrolment_id = any (mine)),
    'grades', (select coalesce(jsonb_agg(to_jsonb(x)), '[]') from public.grade_entries x where x.enrolment_id = any (mine)),
    'feedback', (select coalesce(jsonb_agg(to_jsonb(x)), '[]') from public.teacher_feedback x where x.enrolment_id = any (mine)));
end
$function$;
drop function public.academic_my_results();

-- ------------------------------------------------------------------ triggers, tables and columns
drop trigger b_guard on public.grade_entries;
drop trigger b_guard on public.assessment_marks;
drop trigger zz_audit on public.assessment_marks;
drop trigger zz_audit_first on public.assessment_marks;
drop trigger zz_audit on public.grade_entries;
create trigger zz_audit after insert or update or delete on public.grade_entries for each row execute function private.academic_audit('id', 'grade_item_id', 'enrolment_id', 'marks', 'status', 'source');
drop trigger zz_audit on public.grade_items;
create trigger zz_audit after insert or update or delete on public.grade_items for each row execute function private.academic_audit('id', 'title', 'max_marks', 'weight', 'released_at');
drop table public.course_results, public.course_grading;
drop function private.academic_result_guard(), private.academic_mark_guard(), private.academic_audit_marks(), private.academic_need_reason(text), private.academic_reason(text);
alter table public.grade_items drop column category;
alter table public.grade_entries drop column reviewed_by, drop column reviewed_at;
alter table public.teacher_feedback drop constraint teacher_feedback_place, drop column kind, drop column file, drop column line;
alter table public.notifications drop constraint notifications_kind_check, add constraint notifications_kind_check check (kind in (
  'invitation', 'invitation_accepted', 'invitation_declined', 'membership_added', 'membership_changed', 'college_approved', 'college_rejected', 'college_suspended',
  'course_enrolled', 'course_removed', 'course_staff', 'assignment_published', 'submission_returned', 'marks_released', 'quiz_published', 'quiz_released', 'exam_published', 'exam_released'));

do $$
declare f text;
begin
  foreach f in array array['public.academic_record_grade(uuid, uuid, numeric, text)', 'public.academic_mark_answer(uuid, uuid, numeric)', 'public.academic_review_submission(uuid, text, text, numeric)'] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
    perform private.add_rate_limit(f::regprocedure, 'user', 5000, 3600, 'Too many requests in a short time. Please wait a few minutes and try again.');
  end loop;
end $$;
revoke all on all functions in schema private from public, anon, authenticated;
