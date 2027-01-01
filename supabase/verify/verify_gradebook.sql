-- Checks for migration 35 (gradebook). Every row should say OK. It changes nothing.
select 'the new tables exist, with Row Level Security' as "check", case when (select count(*) from pg_class c where c.oid in (to_regclass('public.course_grading'), to_regclass('public.course_results')) and c.relrowsecurity) = 2 then 'OK' else 'FAIL' end as result
union all
select 'rules and final results are written by functions only', case when not exists (select 1 from unnest(array['anon', 'authenticated']) r, unnest(array['public.course_grading', 'public.course_results', 'public.grade_entries', 'public.assessment_marks']) t
  where has_any_column_privilege(r, t, 'insert, update') or has_table_privilege(r, t, 'delete')) then 'OK' else 'FAIL' end
union all
select 'no student reads a final result past the functions', case when (select count(*) = 1 and bool_and(qual like '%academic_enrolments_with%') from pg_policies where tablename = 'course_results') then 'OK' else 'FAIL' end
union all
select 'the triggers for reasons, the history and unchangeable results are on', case when (select count(*) from pg_trigger where tgenabled = 'O' and not tgisinternal and (tgrelid, tgname::text) in (('public.grade_entries'::regclass, 'b_guard'), ('public.assessment_marks'::regclass, 'b_guard'), ('public.grade_entries'::regclass, 'zz_audit'),
  ('public.assessment_marks'::regclass, 'zz_audit'), ('public.assessment_marks'::regclass, 'zz_audit_first'), ('public.course_results'::regclass, 'b_guard'), ('public.course_results'::regclass, 'zz_audit'), ('public.course_grading'::regclass, 'zz_audit'))) = 8 then 'OK' else 'FAIL' end
union all
select 'the log can''t be changed', case when (select count(*) = 2 from pg_trigger where tgrelid = 'public.academic_audit_log'::regclass and tgname like 'a_append_only%' and tgenabled = 'O') then 'OK' else 'FAIL' end
union all
select 'the new functions are for signed-in people only, with a fixed search_path', case when (select count(*) = 16 and bool_and(has_function_privilege('authenticated', p.oid, 'execute') and not has_function_privilege('anon', p.oid, 'execute') and 'search_path=""' = any (p.proconfig)) from pg_proc p
  where p.pronamespace = 'public'::regnamespace and p.proname in ('academic_mark_reviewed', 'academic_use_calculated', 'academic_save_rules', 'academic_gradebook', 'academic_export_gradebook', 'academic_approve_results', 'academic_release_results', 'academic_grade_history', 'academic_my_performance',
    'academic_my_results', 'academic_course_analytics', 'academic_college_analytics', 'academic_export_college', 'academic_record_grade', 'academic_mark_answer', 'academic_review_submission')) then 'OK' else 'FAIL' end
union all
select 'marks are changed with a reason: the old functions without one are gone', case when to_regprocedure('public.academic_record_grade(uuid, uuid, numeric, text)') is null and to_regprocedure('public.academic_mark_answer(uuid, uuid, numeric)') is null and to_regprocedure('public.academic_review_submission(uuid, text, text, numeric)') is null then 'OK' else 'FAIL' end
union all
select 'every total comes from one function', case when (select count(*) = 4 from pg_proc p where p.pronamespace = 'private'::regnamespace and p.proname in ('academic_gradebook_rows', 'academic_approve_results_impl', 'academic_my_performance_impl', 'academic_course_analytics_impl') and p.prosrc like '%private.academic_standing(%') then 'OK' else 'FAIL' end
union all
select 'nobody can call the private functions', case when not exists (select 1 from pg_proc p, unnest(array['anon', 'authenticated']) r where p.pronamespace = 'private'::regnamespace and p.proname like 'academic\_%' and has_function_privilege(r, p.oid, 'execute')) then 'OK' else 'FAIL' end;
