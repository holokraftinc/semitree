-- Checks for migration 34 (examinations). Every row should say OK. It changes nothing.
select 'the new tables exist, with Row Level Security' as "check", case when (select count(*) from pg_class c where c.oid in (to_regclass('public.assessment_parts'), to_regclass('public.attempt_events')) and c.relrowsecurity) = 2 then 'OK' else 'FAIL' end as result
union all
select 'sections of an examination are for its staff; events are written by the database only', case when not exists (select 1 from pg_policies where tablename = 'assessment_parts' and position('academic_can' in coalesce(qual, '') || coalesce(with_check, '')) = 0)
  and not exists (select 1 from unnest(array['anon', 'authenticated']) r where has_any_column_privilege(r, 'public.attempt_events', 'insert, update') or has_table_privilege(r, 'public.attempt_events', 'delete')) then 'OK' else 'FAIL' end
union all
select 'a coding task is a draft for ever, which no student can read', case when exists (select 1 from pg_constraint where conname = 'assignments_exam_task' and convalidated)
  and not exists (select 1 from pg_policies where tablename = 'assignments' and cmd = 'SELECT' and policyname like '%students%' and qual like '%draft%') and not exists (select 1 from public.assignments where exam_id is not null and status <> 'draft') then 'OK' else 'FAIL' end
union all
select 'private tests and solutions stay for staff', case when not exists (select 1 from pg_policies where tablename = 'assignment_materials' and position('academic_can' in coalesce(qual, '') || coalesce(with_check, '')) = 0) and not has_any_column_privilege('anon', 'public.assignment_materials', 'select') then 'OK' else 'FAIL' end
union all
select 'questions of closed sections and the answer keys are out of reach of the API', case when not exists (select 1 from unnest(array['anon', 'authenticated']) r where has_any_column_privilege(r, 'private.attempt_keys', 'select, insert, update')) then 'OK' else 'FAIL' end
union all
select 'the triggers for rules, totals, frozen code and results of tests are on', case when (select count(*) from pg_trigger where tgenabled = 'O' and not tgisinternal and (tgrelid, tgname::text) in (('public.assessments'::regclass, 'b_exam'), ('public.assessments'::regclass, 'd_exam_section'),
  ('public.assessment_parts'::regclass, 'b_guard'), ('public.assignments'::regclass, 'a_exam'), ('public.assignments'::regclass, 'c_grade_item_gone'), ('public.chip_lab_designs'::regclass, 'chip_lab_designs_a_exam'), ('public.chip_lab_designs'::regclass, 'chip_lab_designs_a_exam_gone'),
  ('public.submission_evaluations'::regclass, 'z_exam'))) = 8 then 'OK' else 'FAIL' end
union all
select 'the new functions are for signed-in people only, with a fixed search_path', case when (select count(*) = 9 and bool_and(has_function_privilege('authenticated', p.oid, 'execute') and not has_function_privilege('anon', p.oid, 'execute') and 'search_path=""' = any (p.proconfig)) from pg_proc p
  where p.pronamespace = 'public'::regnamespace and p.proname in ('academic_open_part', 'academic_open_code', 'academic_submit_code', 'academic_exam_of_design', 'academic_report_events', 'academic_exam_watch', 'academic_review_exam', 'academic_list_quizzes', 'academic_student_quizzes')) then 'OK' else 'FAIL' end
union all
select 'the evaluation worker closes examinations whose time is over', case when (select prosrc like '%academic_close_due%' from pg_proc where oid = 'public.evaluation_worker_claim(text, jsonb)'::regprocedure) then 'OK' else 'FAIL' end
union all
select 'nobody can call the private functions', case when not exists (select 1 from pg_proc p, unnest(array['anon', 'authenticated']) r where p.pronamespace = 'private'::regnamespace and p.proname like 'academic\_%' and has_function_privilege(r, p.oid, 'execute')) then 'OK' else 'FAIL' end
union all
select 'only students of the chosen sections see an examination', case when exists (select 1 from pg_policies where tablename = 'assessments' and policyname = 'assessments: students read published ones' and qual like '%section_ids%') then 'OK' else 'FAIL' end;
