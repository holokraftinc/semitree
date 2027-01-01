-- Undoes 20270101003400 (examinations). Run it only in the SQL Editor, and before the rollback of migration 33. Stop the evaluation worker first,
-- and if you set up the pg_cron job of docs/EXAMINATIONS.md: select cron.unschedule('close-examinations');
--
-- It DELETES every examination with its sections, coding tasks, attempts, answers, code that was handed in, evaluations, marks, events, column in
-- the gradebook and feedback. Quizzes, question banks, assignments and their submissions, courses and the public quizzes stay. Students keep
-- the code they wrote in an examination as an ordinary saved design.
-- As soon as there is an examination it stops, unless you say that you mean it by running this line first in the same query:
--     set local semitree.delete_exam_data = 'yes';
do $$
begin
  if to_regclass('public.assessment_parts') is null then raise exception 'Examinations aren''t here. Nothing was changed.'; end if;
  if to_regclass('public.course_grading') is not null then raise exception 'Run the rollback of migration 35 (gradebook) first. Nothing was changed.'; end if;
  if exists (select 1 from public.assessments where kind = 'exam') and coalesce(current_setting('semitree.delete_exam_data', true), '') <> 'yes' then
    raise exception 'There are examinations. Nothing was changed. Read the top of this file first.';
  end if;
end $$;

-- ------------------------------------------------------------------ the data, past the triggers that keep it
do $$
declare t text;
begin
  foreach t in array array['assessment_marks', 'assessment_answers', 'assessment_attempts', 'assessment_items', 'assessment_pools', 'assessment_parts', 'assessments', 'teacher_feedback', 'grade_entries', 'grade_items', 'assignments', 'assignment_materials',
                           'assignment_grading', 'assignment_submissions', 'submission_versions', 'submission_evaluations', 'evaluation_configs', 'chip_lab_designs'] loop
    execute format('alter table public.%I disable trigger user', t);
  end loop;
end $$;
create temp table exam_gone on commit drop as select id from public.assessments where kind = 'exam';
create temp table task_gone on commit drop as select id from public.assignments where exam_id is not null;
create temp table try_gone on commit drop as select id from public.assessment_attempts where assessment_id in (select id from exam_gone);
delete from public.teacher_feedback where grade_item_id in (select id from public.grade_items where assessment_id in (select id from exam_gone));
delete from public.grade_entries where grade_item_id in (select id from public.grade_items where assessment_id in (select id from exam_gone));
delete from public.grade_items where assessment_id in (select id from exam_gone);
delete from public.assessment_marks where attempt_id in (select id from try_gone);
delete from public.assessment_results where attempt_id in (select id from try_gone);
delete from public.assessment_answers where attempt_id in (select id from try_gone);
delete from public.attempt_events;
delete from public.submission_evaluations where assignment_id in (select id from task_gone);
delete from public.evaluation_jobs where assignment_id in (select id from task_gone);
delete from public.evaluation_configs where assignment_id in (select id from task_gone);
delete from public.submission_versions where attempt_id is not null;
delete from public.assignment_submissions where assignment_id in (select id from task_gone);
update public.chip_lab_designs set origin = 'chip-lab' where id in (select design_id from public.assignment_workspaces where attempt_id is not null);
delete from public.assignment_workspaces where attempt_id is not null;
delete from public.assessment_attempts where id in (select id from try_gone);
delete from public.assignments where id in (select id from task_gone);
delete from public.assessments where id in (select id from exam_gone);
delete from public.notifications where kind in ('exam_published', 'exam_released');
do $$
declare t text;
begin
  foreach t in array array['assessment_marks', 'assessment_answers', 'assessment_attempts', 'assessment_items', 'assessment_pools', 'assessment_parts', 'assessments', 'teacher_feedback', 'grade_entries', 'grade_items', 'assignments', 'assignment_materials',
                           'assignment_grading', 'assignment_submissions', 'submission_versions', 'submission_evaluations', 'evaluation_configs', 'chip_lab_designs'] loop
    execute format('alter table public.%I enable trigger user', t);
  end loop;
end $$;

-- ------------------------------------------------------------------ triggers and policies
drop trigger b_exam on public.assessments;
drop trigger d_exam_section on public.assessments;
drop trigger zz_audit on public.assessments;
create trigger zz_audit after insert or update or delete on public.assessments for each row execute function private.academic_audit('id', 'kind', 'title', 'section_id', 'status', 'opens_at', 'closes_at', 'duration_minutes', 'max_attempts');
drop trigger a_exam on public.assignments;
drop trigger c_grade_item_gone on public.assignments;
drop trigger chip_lab_designs_a_exam on public.chip_lab_designs;
drop trigger chip_lab_designs_a_exam_gone on public.chip_lab_designs;
drop trigger z_exam on public.submission_evaluations;
drop policy "assessments: students read published ones" on public.assessments;
create policy "assessments: students read published ones" on public.assessments for select to authenticated
  using (status in ('scheduled', 'published', 'closed') and course_id in (select public.academic_my_courses()) and (section_id is null or section_id in (select public.academic_my_sections())));
drop policy "assignments: staff read" on public.assignments;
create policy "assignments: staff read" on public.assignments for select to authenticated
  using (course_id in (select public.academic_courses_with('view')) and (status <> 'draft' or public.academic_can(course_id, section_id, 'manage_activities')));

-- ------------------------------------------------------------------ the functions as they were after migration 33
create or replace function public.academic_my_quiz(p_quiz uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  a public.assessments%rowtype;
  row_ jsonb;
begin
  select * into a from public.assessments where id = p_quiz;
  if a.id is null then return null; end if;
  select x into row_ from jsonb_array_elements(public.academic_student_quizzes(a.course_id)) x where x ->> 'id' = a.id::text;
  if row_ is null then return null; end if;
  return row_ || jsonb_build_object('now', clock_timestamp(), 'instructions', a.instructions, 'negative_marking', a.negative_marking, 'release_mode', a.release_mode, 'release_level', a.release_level, 'version', a.version,
    'release_at', case a.release_mode when 'on_date' then a.release_at when 'after_close' then a.closes_at end, 'course_title', (select title from public.courses where id = a.course_id));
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
    'marks', (select coalesce(jsonb_agg(to_jsonb(x)), '[]') from public.assessment_marks x where x.enrolment_id = any (mine)),
    'grades', (select coalesce(jsonb_agg(to_jsonb(x)), '[]') from public.grade_entries x where x.enrolment_id = any (mine)),
    'feedback', (select coalesce(jsonb_agg(to_jsonb(x)), '[]') from public.teacher_feedback x where x.enrolment_id = any (mine)));
end
$function$;
create or replace function public.academic_released_items()
 RETURNS SETOF uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select g.id from public.grade_items g
   where g.released_at is not null and g.released_at <= now() and g.course_id in (select public.academic_my_courses())
     and (g.section_id is null or g.section_id in (select public.academic_my_sections()))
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
create or replace function public.academic_my_evaluations(p_assignment uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(jsonb_agg(jsonb_build_object('version_id', v.id, 'version_number', v.version_number, 'assignment_id', s.assignment_id,
      'state', case when j.status in ('queued', 'running') then j.status when e.outcome in ('graded', 'compile_error') then 'done' else 'delayed' end,
      'at', e.completed_at,
      'compiled', case when g.show_compile and e.outcome in ('graded', 'compile_error') then e.outcome = 'graded' end,
      'message', case when g.show_compile and e.outcome in ('graded', 'compile_error') then e.student_message end,
      'score', case when o.open then e.marks end, 'out_of', case when o.open and e.marks is not null then e.auto_marks end,
      'tests', case when o.open and e.outcome = 'graded' then (select coalesce(jsonb_agg(jsonb_build_object('name', x -> 'name', 'status', x -> 'status', 'marks', x -> 'marks', 'max', x -> 'max') order by (x ->> 'n')::int), '[]')
                                                                 from jsonb_array_elements(e.results) x where (x ->> 'show')::boolean) end)
      order by s.assignment_id, v.version_number desc), '[]')
    from public.assignment_submissions s join public.submission_versions v on v.submission_id = s.id
    join public.assignment_grading g on g.assignment_id = s.assignment_id
    join lateral (select * from public.evaluation_jobs x where x.submission_version_id = v.id order by x.created_at desc limit 1) j on true
    left join public.submission_evaluations e on e.job_id = j.id
    cross join lateral (select g.show_results = 'at_once' or exists (select 1 from public.grade_items i where i.assignment_id = s.assignment_id and i.id in (select public.academic_released_items())) as open) o
   where s.enrolment_id in (select public.academic_my_enrolments()) and (p_assignment is null or s.assignment_id = p_assignment)
$function$;
create or replace function public.academic_course_overview(p_course uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if p_course is null or p_course not in (select public.academic_courses_with('view')) then perform private.academic_denied(); end if;
  return (with mine as (select e.* from public.course_enrolments e where e.course_id = p_course and e.id in (select public.academic_enrolments_with('view_students')))
  select jsonb_build_object(
    'sections', (select count(*) from public.course_sections where course_id = p_course and status = 'active'),
    'teachers', (select count(distinct s.membership_id) from public.course_staff s join public.institution_memberships m on m.id = s.membership_id where s.course_id = p_course and s.status = 'active' and m.status = 'active'),
    'students', (select count(*) from mine where status = 'active'),
    'requests', (select count(*) from mine where status = 'pending'),
    'topics', (select count(*) from public.course_topics where course_id = p_course),
    'assignments', (select count(*) from public.assignments where course_id = p_course and status not in ('draft', 'archived')),
    'quizzes', (select count(*) from public.assessments where course_id = p_course and kind = 'quiz' and status not in ('draft', 'archived')),
    'materials', (select count(*) from public.course_resources where course_id = p_course and status = 'published'),
    'announcements', (select count(*) from public.course_announcements where course_id = p_course and status = 'published')));
end
$function$;
create or replace function private.academic_notify_quiz()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  a public.assessments%rowtype;
begin
  if tg_table_name = 'assessments' then
    if new.kind <> 'quiz' or new.status not in ('scheduled', 'published') or (tg_op = 'UPDATE' and old.published_at is not null) then return null; end if;
    a := new;
  else
    -- A release that is set for a later date appears on the students' pages then, without a notification.
    if new.assessment_id is null or new.released_at is null or new.released_at > now() or old.released_at <= now() then return null; end if;
    select * into a from public.assessments where id = new.assessment_id;
  end if;
  if not exists (select 1 from public.courses c where c.id = a.course_id and c.status = 'active') then return null; end if;
  perform private.academic_notify(m.user_id, case tg_table_name when 'assessments' then 'quiz_published' else 'quiz_released' end, a.institution_id,
                                  jsonb_build_object('quiz', a.title, 'quiz_id', a.id, 'course_id', a.course_id, 'opens_at', a.opens_at, 'closes_at', a.closes_at), false)
     from public.course_enrolments e join public.institution_memberships m on m.id = e.membership_id
    where e.course_id = a.course_id and e.status = 'active' and m.status = 'active' and (a.section_id is null or e.section_id = a.section_id)
      and (tg_table_name = 'assessments' or exists (select 1 from public.assessment_results r where r.assessment_id = a.id and r.enrolment_id = e.id));
  return null;
end
$function$;
create or replace function public.academic_list_assignments(p_course uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if p_course is null or p_course not in (select public.academic_courses_with('view')) then perform private.academic_denied(); end if;
  return (
    with mine as (select e.id, e.section_id from public.course_enrolments e where e.course_id = p_course and e.status = 'active' and e.id in (select public.academic_enrolments_with('grade')))
    select jsonb_build_object('now', now(), 'rows', coalesce(jsonb_agg(jsonb_build_object(
        'id', a.id, 'title', a.title, 'type', t.name, 'difficulty', a.difficulty, 'status', a.status, 'section_id', a.section_id, 'section', s.name, 'topic', p.title, 'max_marks', a.max_marks,
        'available_from', a.available_from, 'due_at', a.due_at, 'late_until', a.late_until, 'released', coalesce(g.released_at <= now(), false),
        'can_edit', public.academic_can(a.course_id, a.section_id, 'manage_activities'), 'can_grade', exists (select 1 from mine) or public.academic_can(a.course_id, a.section_id, 'grade'),
        'students', (select count(*) from mine m where a.section_id is null or m.section_id = a.section_id),
        'handed_in', (select count(*) from public.assignment_submissions x where x.assignment_id = a.id and x.current_version > 0 and x.enrolment_id in (select id from mine)),
        'waiting', (select count(*) from public.assignment_submissions x where x.assignment_id = a.id and x.current_version > 0 and x.status = 'submitted' and x.enrolment_id in (select id from mine)))
        order by a.due_at desc nulls first, a.created_at desc), '[]'))
      from public.assignments a join public.assignment_types t on t.id = a.type_id left join public.course_sections s on s.id = a.section_id left join public.course_topics p on p.id = a.topic_id
      left join public.grade_items g on g.assignment_id = a.id
     where a.course_id = p_course and (a.status <> 'draft' or public.academic_can(a.course_id, a.section_id, 'manage_activities')));
end
$function$;
create or replace function private.academic_quiz_size(p_assessment uuid)
 RETURNS integer
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select ((select count(*) from public.assessment_items where assessment_id = p_assessment) + coalesce((select sum(pick) from public.assessment_pools where assessment_id = p_assessment), 0))::integer
$function$;
create or replace function private.academic_quiz_total(p_assessment uuid)
 RETURNS numeric
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce((select sum(marks) from public.assessment_items where assessment_id = p_assessment), 0) + coalesce((select sum(pick * marks) from public.assessment_pools where assessment_id = p_assessment), 0)
$function$;
create or replace function private.evaluation_catch_up(p_assignment uuid)
 RETURNS integer
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select count(private.evaluation_enqueue(p_assignment, v.id, 'hand_in'))::integer
    from public.assignment_grading g join public.assignment_submissions s on s.assignment_id = g.assignment_id
    join public.submission_versions v on v.submission_id = s.id and v.version_number = s.current_version
   where g.assignment_id = p_assignment and g.enabled and v.submitted_at >= g.enabled_at and not exists (select 1 from public.evaluation_jobs j where j.submission_version_id = v.id)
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
    update public.grade_items g set max_marks = private.academic_quiz_total(g.assessment_id)
     where g.assessment_id = case when tg_op = 'DELETE' then old.assessment_id else new.assessment_id end;
  end if;
  return null;
end
$function$;
create or replace function public.academic_save_quiz(p_course uuid, p_quiz uuid, p_data jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  id_ uuid := p_quiz;
  want text := coalesce(p_data ->> 'status', 'draft');
  d public.assessments;
begin
  d := jsonb_populate_record(null::public.assessments, p_data - 'items' - 'pools');
  if id_ is null then
    insert into public.assessments (course_id, institution_id, section_id, kind, title) values (p_course, null, d.section_id, 'quiz', btrim(d.title)) returning id into id_;
  end if;
  update public.assessments a set
      section_id = d.section_id, title = btrim(d.title), description = coalesce(d.description, ''), instructions = coalesce(d.instructions, ''), opens_at = d.opens_at, closes_at = d.closes_at,
      duration_minutes = d.duration_minutes, max_attempts = coalesce(d.max_attempts, 1), passing_marks = d.passing_marks, shuffle_questions = coalesce(d.shuffle_questions, false), shuffle_options = coalesce(d.shuffle_options, false),
      negative_marking = coalesce(d.negative_marking, false), release_mode = coalesce(d.release_mode, 'manual'), release_at = d.release_at, release_level = coalesce(d.release_level, 'correctness')
   where a.id = id_ and a.kind = 'quiz';
  if not found then raise exception 'You don''t have permission to do that.' using errcode = 'insufficient_privilege'; end if;
  if p_data ? 'items' then
    delete from public.assessment_items i where i.assessment_id = id_ and not exists (select 1 from jsonb_array_elements(p_data -> 'items') x where (x ->> 'question_id')::uuid = i.question_id);
    update public.assessment_items i set position = (x ->> 'position')::integer, marks = (x ->> 'marks')::numeric, negative_marks = coalesce((x ->> 'negative_marks')::numeric, 0)
      from jsonb_array_elements(p_data -> 'items') x where i.assessment_id = id_ and i.question_id = (x ->> 'question_id')::uuid
       and (i.position, i.marks, i.negative_marks) is distinct from ((x ->> 'position')::integer, (x ->> 'marks')::numeric, coalesce((x ->> 'negative_marks')::numeric, 0));
    insert into public.assessment_items (assessment_id, institution_id, question_id, position, marks, negative_marks)
    select id_, null, (x ->> 'question_id')::uuid, (x ->> 'position')::integer, (x ->> 'marks')::numeric, coalesce((x ->> 'negative_marks')::numeric, 0)
      from jsonb_array_elements(p_data -> 'items') x where not exists (select 1 from public.assessment_items i where i.assessment_id = id_ and i.question_id = (x ->> 'question_id')::uuid);
  end if;
  if p_data ? 'pools' and (select coalesce(jsonb_agg(jsonb_build_array(bank_id, pick, marks, negative_marks, position, subject, topic, difficulty, kind, tag) order by position, id), '[]') from public.assessment_pools where assessment_id = id_)
       is distinct from (select coalesce(jsonb_agg(jsonb_build_array(r.bank_id, r.pick, r.marks, r.negative_marks, r.position, nullif(r.subject, ''), nullif(r.topic, ''), nullif(r.difficulty, ''), nullif(r.kind, ''), nullif(r.tag, '')) order by r.position, n), '[]')
                           from jsonb_array_elements(p_data -> 'pools') with ordinality o (x, n) cross join lateral jsonb_populate_record(null::public.assessment_pools, '{"negative_marks": 0}' || x) r) then
    delete from public.assessment_pools where assessment_id = id_;
    insert into public.assessment_pools (assessment_id, institution_id, bank_id, pick, marks, negative_marks, position, subject, topic, difficulty, kind, tag)
    select id_, null, r.bank_id, r.pick, r.marks, r.negative_marks, r.position, nullif(r.subject, ''), nullif(r.topic, ''), nullif(r.difficulty, ''), nullif(r.kind, ''), nullif(r.tag, '')
      from jsonb_array_elements(p_data -> 'pools') with ordinality o (x, n) cross join lateral jsonb_populate_record(null::public.assessment_pools, '{"negative_marks": 0}' || x) r order by n;
  end if;
  -- Last, so that what is checked before publishing is there.
  update public.assessments a set status = want where a.id = id_ and a.status <> want;
  return id_;
end
$function$;
create or replace function public.academic_submit_attempt(p_attempt uuid, p_answers jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
$function$;
create or replace function public.evaluation_worker_claim(p_token text, p_info jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  w uuid := private.evaluation_worker(p_token, p_info);
  j public.evaluation_jobs%rowtype;
  c public.evaluation_configs%rowtype;
begin
  perform private.evaluation_sweep();
  select * into j from public.evaluation_jobs where status = 'queued' and run_after <= clock_timestamp() order by run_after, created_at limit 1 for update skip locked;
  if not found then return null; end if;
  select * into c from public.evaluation_configs where id = j.config_id;
  update public.evaluation_jobs set status = 'running', attempts = attempts + 1, lease = gen_random_uuid(), lease_until = clock_timestamp() + interval '2 minutes', worker_id = w, started_at = clock_timestamp(), error = null
   where id = j.id returning * into j;
  perform private.evaluation_note(j.id, 'claimed', w, 'Attempt ' || j.attempts);
  return jsonb_build_object('job', j.id, 'lease', j.lease, 'top_module', c.top_module, 'testbenches', c.files,
    'files', case when j.kind = 'solution' then j.files else (select v.files from public.submission_versions v where v.id = j.submission_version_id) end,
    'tests', (select jsonb_agg(jsonb_build_object('n', x -> 'n', 'testbench', x -> 'testbench', 'args', x -> 'args', 'seconds', x -> 'seconds') order by (x ->> 'n')::int) from jsonb_array_elements(c.tests) x));
end
$function$;
create or replace function private.academic_attempt_json(p_attempt uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object('attempt_id', t.id, 'assessment_id', t.assessment_id, 'attempt_number', t.attempt_number, 'status', t.status, 'started_at', t.started_at,
                            'deadline_at', t.deadline_at, 'submitted_at', t.submitted_at, 'server_time', clock_timestamp(), 'paper', t.paper, 'flagged', to_jsonb(t.flagged),
                            'answers', (select coalesce(jsonb_object_agg(r.question_id, r.response), '{}'::jsonb) from public.assessment_answers r where r.attempt_id = t.id))
    from public.assessment_attempts t where t.id = p_attempt
$function$;
create or replace function private.academic_scope_from_parent()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
    when 'assessment_items', 'assessment_pools' then
      select a.institution_id into new.institution_id from public.assessments a where a.id = new.assessment_id;
    when 'teacher_feedback' then
      select g.institution_id, g.course_id into new.institution_id, new.course_id from public.grade_items g where g.id = new.grade_item_id;
  end case;
  return new;
end
$function$;
create or replace function private.academic_total_attempt(p_attempt uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  t public.assessment_attempts%rowtype;
begin
  select * into t from public.assessment_attempts where id = p_attempt and status = 'submitted';
  if not found then return; end if;
  insert into public.assessment_results as r (attempt_id, enrolment_id, assessment_id, score, total_marks, correct, partly, incorrect, unanswered, waiting, seconds)
  select t.id, t.enrolment_id, t.assessment_id, greatest(coalesce(sum(m.marks), 0), 0), sum((i ->> 'marks')::numeric),
         count(*) filter (where s.answered and m.marks >= m.max_marks), count(*) filter (where s.answered and m.marks > 0 and m.marks < m.max_marks), count(*) filter (where s.answered and m.marks <= 0),
         count(*) filter (where not s.answered), count(*) filter (where s.answered and m.marks is null),
         greatest(0, extract(epoch from t.submitted_at - t.started_at))::integer
    from jsonb_array_elements(t.paper) i
    left join public.assessment_answers a on a.attempt_id = t.id and a.question_id = (i ->> 'question_id')::uuid
    left join public.assessment_marks m on m.attempt_id = t.id and m.question_id = (i ->> 'question_id')::uuid
    cross join lateral (select coalesce(private.academic_answered(a.response), false) as answered) s
  on conflict (attempt_id) do update set score = excluded.score, total_marks = excluded.total_marks, correct = excluded.correct, partly = excluded.partly, incorrect = excluded.incorrect,
     unanswered = excluded.unanswered, waiting = excluded.waiting, updated_at = now();
  perform private.academic_refresh_grade(t.assessment_id, t.enrolment_id);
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
  perform private.academic_mark_attempt(a.id);
  perform private.academic_total_attempt(a.id);
end
$function$;
create or replace function private.academic_mark_attempt(p_attempt uuid, p_question uuid DEFAULT NULL::uuid)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
  on conflict (attempt_id, question_id) do update set marks = excluded.marks, marked_at = now() where m.source = 'automatic'
$function$;
create or replace function private.academic_evaluate_impl(p_assignment uuid, p_version uuid DEFAULT NULL::uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  a public.assignments%rowtype := private.evaluation_staff(p_assignment, array['grade']);
  p text[] := private.evaluation_problems(a.id);
  r record;
  n integer := 0;
begin
  if cardinality(p) > 0 then raise exception '%', array_to_string(p, ' ') using errcode = 'check_violation'; end if;
  if not private.evaluation_ready(a.id) then raise exception 'The tests have changed. Try them with your own solution first.' using errcode = 'check_violation'; end if;
  for r in select v.id from public.submission_versions v join public.assignment_submissions s on s.id = v.submission_id
            where s.assignment_id = a.id and (v.id = p_version or (p_version is null and v.version_number = s.current_version))
              and v.enrolment_id in (select public.academic_enrolments_with('grade')) and not private.academic_is_own_enrolment(v.enrolment_id) loop
    n := n + 1;
    if private.evaluation_enqueue(a.id, r.id, 'rerun') is null then n := n - 1; end if;
  end loop;
  if p_version is not null and n = 0 and not exists (select 1 from public.evaluation_jobs j where j.submission_version_id = p_version and j.status in ('queued', 'running') and j.enrolment_id in (select public.academic_enrolments_with('grade'))) then
    perform private.academic_denied();
  end if;
  return n;
end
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
  v public.bank_question_versions%rowtype;
  p public.assessment_pools%rowtype;
  n integer;
  used uuid[];
  got uuid[];
  -- [{ "q", "marks", "negative", "at" }]
  chosen jsonb;
  c jsonb;
  b jsonb;
  ord jsonb;
  questions jsonb := '[]';
  keys jsonb := '{}';
  started timestamptz := clock_timestamp();
begin
  select * into a from public.assessments where id = p_assessment and status in ('scheduled', 'published', 'closed');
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
  if a.status = 'closed' or started < coalesce(a.opens_at, '-infinity'::timestamptz) or started >= coalesce(a.closes_at, 'infinity'::timestamptz)
     or not exists (select 1 from public.courses c where c.id = a.course_id and c.status = 'active') then
    raise exception 'This isn''t open now.' using errcode = 'check_violation';
  end if;
  select count(*) into n from public.assessment_attempts where assessment_id = a.id and enrolment_id = e.id;
  if n >= a.max_attempts then raise exception 'You have no attempts left.' using errcode = 'check_violation'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('q', i.question_id, 'marks', i.marks, 'negative', i.negative_marks, 'at', i.position) order by i.position, i.id), '[]'), coalesce(array_agg(i.question_id), '{}')
    into chosen, used from public.assessment_items i where i.assessment_id = a.id;
  -- The draws with the smallest choice first, as academic_quiz_problem() counted.
  for p in select x.* from public.assessment_pools x where x.assessment_id = a.id order by (select count(*) from private.academic_pool_questions(x)), x.id loop
    got := array(select q from private.academic_pool_questions(p) q where q <> all (used) order by random() limit p.pick);
    if cardinality(got) < p.pick then raise exception 'This quiz has too few questions at the moment. Tell your teacher.' using errcode = 'check_violation'; end if;
    used := used || got;
    chosen := chosen || (select jsonb_agg(jsonb_build_object('q', q, 'marks', p.marks, 'negative', p.negative_marks, 'at', p.position)) from unnest(got) q);
  end loop;
  if chosen = '[]' then raise exception 'This paper has no questions yet.' using errcode = 'check_violation'; end if;
  for c in select x from jsonb_array_elements(chosen) with ordinality o (x, i) order by case when a.shuffle_questions then random() else 0 end, (x ->> 'at')::integer, i loop
    select * into v from public.bank_question_versions where question_id = (c ->> 'q')::uuid order by version desc limit 1;
    b := v.body - 'keep_order';
    ord := null;
    if a.shuffle_options and v.kind in ('mcq', 'multi') and not coalesce((v.body ->> 'keep_order')::boolean, false) then
      select jsonb_agg(i order by random()) into ord from generate_series(0, jsonb_array_length(b -> 'options') - 1) i;
      b := b || jsonb_build_object('options', (select jsonb_agg(v.body -> 'options' -> (o.x #>> '{}')::integer order by o.i) from jsonb_array_elements(ord) with ordinality o (x, i)));
    end if;
    questions := questions || jsonb_build_object('question_id', v.question_id, 'version', v.version, 'kind', v.kind, 'prompt', v.prompt, 'body', b, 'marks', c -> 'marks',
                                                 'negative', case when a.negative_marking and v.kind not in ('text', 'code', 'testbench') then c -> 'negative' else '0' end, 'image', v.image_path, 'image_alt', v.image_alt);
    keys := keys || jsonb_build_object(v.question_id::text, jsonb_build_object('version', v.version, 'key', private.academic_reorder_key(v.key, ord), 'order', ord));
  end loop;
  insert into public.assessment_attempts (institution_id, course_id, assessment_id, enrolment_id, attempt_number, started_at, deadline_at, paper, assessment_version)
  values (a.institution_id, a.course_id, a.id, e.id, n + 1, started, least(started + make_interval(mins => a.duration_minutes), a.closes_at), questions, a.version)
  returning * into t;
  insert into private.attempt_keys (attempt_id, keys) values (t.id, keys);
  return private.academic_attempt_json(t.id) || jsonb_build_object('resumed', false);
end
$function$;
create or replace function private.academic_quiz_problem(a assessments)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  p record;
  earlier uuid[] := '{}';
  ids uuid[];
  fixed uuid[] := (select coalesce(array_agg(question_id), '{}') from public.assessment_items where assessment_id = a.id);
  taken integer;
  bad text;
  seen jsonb := '[]';
  e jsonb;
begin
  if private.academic_quiz_size(a.id) = 0 then return 'Add at least one question before you publish.'; end if;
  if private.academic_quiz_size(a.id) > 300 then return 'A quiz can have 300 questions at most.'; end if;
  select left(q.prompt, 80) into bad from public.assessment_items i join public.bank_questions q on q.id = i.question_id left join public.bank_question_keys k on k.question_id = q.id
   where i.assessment_id = a.id and (q.status = 'draft' or private.academic_question_problem(q.kind, q.prompt, q.body, coalesce(k.key, '{}')) is not null) limit 1;
  if bad is not null then return format('This question isn''t finished: %s.', rtrim(bad, '.')); end if;
  for p in select x as pool, (select count(*) from private.academic_pool_questions(x)) as n from public.assessment_pools x where x.assessment_id = a.id order by n, x.id loop
    ids := array(select q from private.academic_pool_questions(p.pool) q where q <> all (fixed));
    taken := 0;
    for e in select * from jsonb_array_elements(seen) loop
      taken := taken + least((e ->> 'pick')::integer, (select count(*) from jsonb_array_elements_text(e -> 'ids') x where x::uuid = any (ids))::integer);
    end loop;
    if cardinality(ids) - taken < (p.pool).pick then
      return format('There aren''t enough questions to draw %s from: %s left.', (p.pool).pick, greatest(cardinality(ids) - taken, 0));
    end if;
    seen := seen || jsonb_build_object('pick', (p.pool).pick, 'ids', to_jsonb(ids));
  end loop;
  if a.passing_marks > private.academic_quiz_total(a.id) then return 'The passing marks are more than the total.'; end if;
  if a.closes_at <= now() then return 'The end is already over, so nobody could take this quiz.'; end if;
  if a.release_mode = 'after_close' and a.closes_at is null then return 'Results come out after the end, so the quiz needs an end.'; end if;
  if a.release_mode = 'on_date' and (a.release_at is null or a.release_at < a.closes_at) then return 'Results can''t come out before the quiz ends. Choose a later date.'; end if;
  return null;
end
$function$;
create or replace function private.academic_start_assignment_impl(p_assignment uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  a public.assignments%rowtype;
  e public.course_enrolments%rowtype := private.academic_assignment_enrolment(p_assignment);
  w public.assignment_workspaces%rowtype;
  d uuid;
  f jsonb;
  top text;
begin
  select * into a from public.assignments where id = p_assignment;
  if a.submission_format = 'text' then
    raise exception 'This assignment is answered in writing on its own page.' using errcode = 'check_violation';
  end if;
  -- One start at a time per student (two tabs).
  perform 1 from public.course_enrolments where id = e.id for update;
  select * into w from public.assignment_workspaces where assignment_id = a.id and enrolment_id = e.id;
  if w.design_id is not null then
    -- Out of the trash, if it was put there.
    update public.chip_lab_designs set deleted_at = null, client_updated_at = greatest(client_updated_at, now()) where id = w.design_id and user_id = auth.uid() and deleted_at is not null;
    return jsonb_build_object('design_id', w.design_id, 'created', false);
  end if;
  if not private.academic_assignment_open(a, clock_timestamp()) then
    raise exception 'This assignment is closed.' using errcode = 'check_violation';
  end if;
  top := coalesce(a.top_module, 'solution');
  f := case when a.starter_files <> '{}'::jsonb then a.starter_files else jsonb_build_object(left(top, 100) || '.v', private.academic_empty_module(top, a.ports)) end;
  insert into public.chip_lab_designs (user_id, client_id, name, description, kind, language, files, top_module, origin, client_updated_at)
  values (auth.uid(), 'a-' || replace(gen_random_uuid()::text, '-', ''), left(btrim(a.title), 120), '', 'hdl',
          case when exists (select 1 from jsonb_object_keys(f) k where k ~* '\.svh?$') then 'systemverilog' else 'verilog' end, f,
          case when char_length(a.top_module) <= 64 then a.top_module end, 'assignment', now())
  returning id into d;
  insert into public.assignment_workspaces (institution_id, course_id, assignment_id, enrolment_id, design_id) values (a.institution_id, a.course_id, a.id, e.id, d)
  on conflict (assignment_id, enrolment_id) do update set design_id = excluded.design_id;
  return jsonb_build_object('design_id', d, 'created', true);
end
$function$;
create or replace function private.academic_save_answers_impl(p_attempt uuid, p_answers jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
$function$;
create or replace function private.academic_mark_answer_impl(p_attempt uuid, p_question uuid, p_marks numeric)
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
  on conflict (attempt_id, question_id) do update set marks = excluded.marks, source = 'teacher', marked_by = excluded.marked_by, marked_at = now();
  perform private.academic_total_attempt(t.id);
end
$function$;
create or replace function private.academic_attempt_questions(p_attempt uuid, p_answers boolean, p_explanations boolean)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_agg(i || jsonb_build_object('response', r.response, 'answered', coalesce(private.academic_answered(r.response), false), 'awarded', m.marks, 'source', m.source)
           || case when p_answers then jsonb_build_object('answer', x.key -> 'answer', 'tolerance', x.key -> 'tolerance', 'accepted', x.key -> 'accepted') else '{}' end
           || case when p_explanations then jsonb_build_object('explanation', x.key -> 'explanation') else '{}' end order by n)
    from public.assessment_attempts t cross join lateral jsonb_array_elements(t.paper) with ordinality p (i, n)
    left join private.attempt_keys s on s.attempt_id = t.id left join public.bank_question_keys k on k.question_id = (i ->> 'question_id')::uuid
    left join public.assessment_answers r on r.attempt_id = t.id and r.question_id = (i ->> 'question_id')::uuid
    left join public.assessment_marks m on m.attempt_id = t.id and m.question_id = (i ->> 'question_id')::uuid
    cross join lateral (select case when s.attempt_id is not null then s.keys -> (i ->> 'question_id') -> 'key' else k.key end as key) x
   where t.id = p_attempt
$function$;
create or replace function public.academic_quiz_results(p_quiz uuid, p_state text DEFAULT NULL::text, p_section uuid DEFAULT NULL::uuid, p_search text DEFAULT NULL::text, p_limit integer DEFAULT 50, p_offset integer DEFAULT 0)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  a public.assessments%rowtype := private.academic_marked_quiz(p_quiz);
  q text := lower(nullif(btrim(p_search), ''));
begin
  perform private.academic_close_expired(a.id);
  return (
    with tries as materialized (
      select t.enrolment_id, jsonb_agg(jsonb_build_object('id', t.id, 'number', t.attempt_number, 'status', t.status, 'started_at', t.started_at, 'submitted_at', t.submitted_at, 'score', r.score, 'total', r.total_marks, 'waiting', r.waiting, 'seconds', r.seconds) order by t.attempt_number) as attempts,
             max(r.score) as best, bool_or(t.status = 'in_progress') as busy, coalesce(sum(r.waiting), 0) as waiting
        from public.assessment_attempts t left join public.assessment_results r on r.attempt_id = t.id where t.assessment_id = a.id and t.enrolment_id in (select public.academic_enrolments_with('grade')) group by t.enrolment_id
    ), everybody as materialized (
      select e.id, e.section_id, s.name as section, m.display_name as name, m.roll_number, coalesce(t.attempts, '[]') as attempts, t.best, x.marks, x.source as marks_source,
             case when t.enrolment_id is null then 'not_started' when t.busy then 'in_progress' when t.waiting > 0 then 'waiting' else 'marked' end as state, lower(coalesce(m.roll_number, m.display_name, '')) as sort
        from public.course_enrolments e join public.institution_memberships m on m.id = e.membership_id left join public.course_sections s on s.id = e.section_id left join tries t on t.enrolment_id = e.id
        left join public.grade_items g on g.assessment_id = a.id left join public.grade_entries x on x.grade_item_id = g.id and x.enrolment_id = e.id
       where e.course_id = a.course_id and e.id in (select public.academic_enrolments_with('grade')) and ((e.status = 'active' and (a.section_id is null or e.section_id = a.section_id)) or t.enrolment_id is not null)
    ), hit as (
      select * from everybody x where (p_state is null or x.state = p_state) and (p_section is null or x.section_id = p_section) and (q is null or position(q in lower(concat_ws(' ', x.name, x.roll_number))) > 0 or x.id::text = q)
    )
    select jsonb_build_object('total', (select count(*) from hit),
      'counts', (select jsonb_build_object('all', count(*), 'not_started', count(*) filter (where state = 'not_started'), 'in_progress', count(*) filter (where state = 'in_progress'), 'waiting', count(*) filter (where state = 'waiting'), 'marked', count(*) filter (where state = 'marked')) from everybody),
      'summary', (select jsonb_build_object('students', count(*), 'took_part', count(*) filter (where state <> 'not_started'), 'attempts', coalesce(sum(jsonb_array_length(attempts)), 0), 'average', round(avg(best), 2), 'highest', max(best), 'lowest', min(best),
                                            'passed', case when a.passing_marks is not null then count(*) filter (where best >= a.passing_marks) end) from everybody),
      'total_marks', (select max_marks from public.grade_items where assessment_id = a.id), 'grade_item_id', (select id from public.grade_items where assessment_id = a.id), 'released_at', (select released_at from public.grade_items where assessment_id = a.id),
      'can_release', public.academic_can(a.course_id, a.section_id, 'release_grades'),
      'rows', coalesce((select jsonb_agg(to_jsonb(h) - 'sort' order by h.sort, h.id) from (select * from hit order by sort, id limit least(greatest(p_limit, 1), 200) offset greatest(p_offset, 0)) h), '[]')));
end
$function$;
create or replace function private.academic_review_submission_impl(p_submission uuid, p_status text, p_note text DEFAULT NULL::text, p_marks numeric DEFAULT NULL::numeric)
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
create or replace function public.academic_list_quizzes(p_course uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if p_course is null or p_course not in (select public.academic_courses_with('view')) then perform private.academic_denied(); end if;
  perform private.academic_close_expired(a.id) from public.assessments a where a.course_id = p_course and a.status in ('scheduled', 'published');
  return (
    with mine as (select e.id, e.section_id from public.course_enrolments e where e.course_id = p_course and e.status = 'active' and e.id in (select public.academic_enrolments_with('grade')))
    select jsonb_build_object('now', now(), 'rows', coalesce(jsonb_agg(jsonb_build_object(
        'id', a.id, 'title', a.title, 'status', a.status, 'section_id', a.section_id, 'section', s.name, 'opens_at', a.opens_at, 'closes_at', a.closes_at, 'duration_minutes', a.duration_minutes, 'max_attempts', a.max_attempts,
        'questions', private.academic_quiz_size(a.id), 'total_marks', g.max_marks, 'released', coalesce(g.released_at <= now(), false),
        'can_edit', public.academic_can(a.course_id, a.section_id, 'manage_activities'), 'can_grade', exists (select 1 from mine) or public.academic_can(a.course_id, a.section_id, 'grade'),
        'students', (select count(*) from mine m where a.section_id is null or m.section_id = a.section_id),
        'took_part', (select count(distinct t.enrolment_id) from public.assessment_attempts t where t.assessment_id = a.id and t.enrolment_id in (select id from mine)),
        'attempts', (select count(*) from public.assessment_attempts t where t.assessment_id = a.id and t.enrolment_id in (select id from mine)),
        'waiting', (select count(*) from public.assessment_results r where r.assessment_id = a.id and r.waiting > 0 and r.enrolment_id in (select id from mine)),
        'average', (select round(avg(x.best), 2) from (select max(r.score) as best from public.assessment_results r where r.assessment_id = a.id and r.enrolment_id in (select id from mine) group by r.enrolment_id) x))
        order by a.opens_at desc nulls first, a.created_at desc), '[]'))
      from public.assessments a left join public.course_sections s on s.id = a.section_id left join public.grade_items g on g.assessment_id = a.id
     where a.course_id = p_course and a.kind = 'quiz' and (a.status <> 'draft' or public.academic_can(a.course_id, a.section_id, 'manage_activities')));
end
$function$;
create or replace function public.academic_student_quizzes(p_course uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.academic_close_expired(null, array(select public.academic_my_enrolments()));
  return (
    with mine as materialized (select * from private.academic_my_enrolment_rows() x where p_course is null or x.course_id = p_course)
    select coalesce(jsonb_agg(jsonb_build_object(
        'id', a.id, 'course_id', a.course_id, 'course', c.code, 'title', a.title, 'description', a.description, 'opens_at', a.opens_at, 'closes_at', a.closes_at, 'duration_minutes', a.duration_minutes,
        'open', a.status in ('scheduled', 'published') and c.status = 'active' and now() >= coalesce(a.opens_at, '-infinity') and now() < coalesce(a.closes_at, 'infinity'),
        'upcoming', a.status in ('scheduled', 'published') and a.opens_at > now(),
        'max_attempts', a.max_attempts, 'questions', private.academic_quiz_size(a.id), 'total_marks', g.max_marks, 'passing_marks', a.passing_marks, 'released', x.released,
        'marks', case when x.released then (select r.marks from public.grade_entries r where r.grade_item_id = g.id and r.enrolment_id = e.id) end, 'provisional', x.released and exists (select 1 from public.assessment_results r where r.assessment_id = a.id and r.enrolment_id = e.id and r.waiting > 0),
        'attempts', (select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'number', t.attempt_number, 'status', t.status, 'started_at', t.started_at, 'submitted_at', t.submitted_at, 'score', case when x.released then r.score end) order by t.attempt_number), '[]')
                       from public.assessment_attempts t left join public.assessment_results r on r.attempt_id = t.id where t.assessment_id = a.id and t.enrolment_id = e.id))
        order by coalesce(a.closes_at, a.opens_at) desc nulls first, a.created_at desc), '[]')
      from mine e join public.assessments a on a.course_id = e.course_id and a.kind = 'quiz' join public.courses c on c.id = a.course_id left join public.grade_items g on g.assessment_id = a.id
      cross join lateral (select coalesce(g.released_at <= now(), false) as released) x
     where ((a.section_id is null or a.section_id = e.section_id) and a.status in ('scheduled', 'published', 'closed'))
        or (a.status <> 'draft' and exists (select 1 from public.assessment_attempts t where t.assessment_id = a.id and t.enrolment_id = e.id)));
end
$function$;

revoke all on function public.academic_list_quizzes(uuid), public.academic_student_quizzes(uuid) from public, anon;
grant execute on function public.academic_list_quizzes(uuid), public.academic_student_quizzes(uuid) to authenticated;

-- ------------------------------------------------------------------ what is new
drop table public.attempt_events;
drop function public.academic_exam_watch(uuid), public.academic_review_exam(uuid), private.academic_close_due(), public.academic_exam_of_design(uuid), public.academic_open_code(uuid,uuid), public.academic_open_part(uuid,uuid),
  private.academic_code_guard(), private.academic_exam_guard(), private.academic_task_guard(), private.academic_exam_section(), public.academic_list_quizzes(uuid,text), private.academic_exam_evaluated(),
  private.academic_exam_parts(uuid), private.academic_coding(uuid,uuid), private.academic_unseal(uuid,text), public.academic_student_quizzes(uuid,text), private.academic_code_feedback(uuid),
  private.academic_take_code(uuid,uuid), public.academic_report_events(uuid,text,jsonb), public.academic_submit_code(uuid,uuid,integer), private.academic_first_files(public.assignments),
  private.academic_exam_problem(public.assessments), private.academic_open_code_impl(uuid,uuid), private.academic_open_part_impl(uuid,uuid), private.academic_new_copy(public.assignments,text),
  private.academic_for_section(public.assessments,uuid), private.academic_part_ends(public.assessment_attempts,text), private.academic_report_events_impl(uuid,text,jsonb),
  private.academic_submit_code_impl(uuid,uuid,integer), private.academic_event(public.assessment_attempts,text,jsonb);
alter table public.notifications drop constraint notifications_kind_check, add constraint notifications_kind_check check (kind in (
  'invitation', 'invitation_accepted', 'invitation_declined', 'membership_added', 'membership_changed', 'college_approved', 'college_rejected', 'college_suspended',
  'course_enrolled', 'course_removed', 'course_staff', 'assignment_published', 'submission_returned', 'marks_released', 'quiz_published', 'quiz_released'));
alter table public.assessment_results drop column parts;
alter table public.assessment_marks drop column provisional;
alter table private.attempt_keys drop column sealed;
alter table public.submission_versions drop column attempt_id;
alter table public.assignment_workspaces drop column attempt_id;
drop index if exists public.assignment_workspaces_one;
alter table public.assignment_workspaces add constraint assignment_workspaces_assignment_id_enrolment_id_key unique (assignment_id, enrolment_id);
alter table public.assessment_attempts drop column parts, drop column client;
alter table public.assignments drop constraint assignments_exam_task, drop column part_id, drop column exam_id, drop column exam_position;
alter table public.assessment_items drop column part_id;
alter table public.assessment_pools drop column part_id;
drop table public.assessment_parts;
drop function private.academic_parts_guard();
alter table public.assessments drop constraint assessments_exam_fields, drop constraint assessments_one_choice_of_sections, drop column exam_type, drop column section_ids, drop column late_start_minutes;
revoke all on all functions in schema private from public, anon, authenticated;
