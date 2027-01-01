-- Checks for migration 36, and the whole database before the first college. It changes nothing.
-- "OK" and "FAIL" are about the database itself: every one must say OK. "TO DO" is a step of docs/PRODUCTION_DEPLOYMENT.md that is still open.
select 'migration 36: the indexes and the faster totals are there' as "check", case when to_regclass('public.chip_lab_jobs_design') is not null and to_regclass('public.chip_lab_git_audit_design') is not null and to_regclass('public.chip_lab_artifacts_source_run') is not null
  and to_regprocedure('private.academic_cells(uuid, uuid[], boolean, boolean)') is not null then 'OK' else 'FAIL' end as result
union all
select 'the tables of every earlier migration are there' || coalesce(', but not ' || string_agg(t, ', '), ''), case when count(*) = 0 then 'OK' else 'FAIL' end
  from unnest(array['profiles', 'project_progress', 'quizzes', 'quiz_attempts', 'student_locations', 'chip_lab_designs', 'chip_lab_verification_reports', 'chip_lab_repo_links', 'chip_lab_specs', 'institutions', 'courses', 'assignments', 'notifications', 'course_topics', 'assignment_grading', 'evaluation_jobs', 'assessment_pools', 'assessment_parts', 'course_results']) t where to_regclass('public.' || t) is null
union all
select 'every table has access rules (Row Level Security)', case when not exists (select 1 from pg_class where relnamespace = 'public'::regnamespace and relkind in ('r', 'p') and not relrowsecurity) then 'OK' else 'FAIL' end
union all
select 'tables without a rule are the six that are closed to everybody on purpose', case when (select array_agg(relname::text order by relname) from pg_class c where relnamespace = 'public'::regnamespace and relkind = 'r' and not exists (select 1 from pg_policy p where p.polrelid = c.oid))
  <@ array['assignment_grading', 'evaluation_configs', 'evaluation_jobs', 'evaluation_log', 'quiz_answer_keys', 'submission_evaluations'] then 'OK' else 'FAIL' end
union all
select 'a visitor reads public lessons only, and writes nothing', case when not exists (select 1 from pg_class c, unnest(array['select', 'insert', 'update', 'delete']) p where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p', 'v', 'm')
  and has_table_privilege('anon', c.oid, p) and not (p = 'select' and c.relname in ('learning_paths', 'lessons', 'project_templates'))) then 'OK' else 'FAIL' end
union all
select 'a visitor can''t call a function of the college part, except to open an invitation and the worker''s with its token', case when not exists (select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and has_function_privilege('anon', p.oid, 'execute') and p.prorettype <> 'trigger'::regtype
  and (p.proname like 'academic\_%' and p.proname <> 'academic_open_invitation' or p.proname like 'evaluation\_%' and p.proname not like 'evaluation\_worker\_%')) then 'OK' else 'FAIL' end
union all
select 'the functions of the email service are closed to everybody signed in', case when not exists (select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like 'academic\_mail\_%' and has_function_privilege('authenticated', p.oid, 'execute')) then 'OK' else 'FAIL' end
union all
select 'nobody can call the functions in private', case when not has_schema_privilege('anon', 'private', 'usage') and (not has_schema_privilege('authenticated', 'private', 'usage') or not exists (select 1 from pg_proc p where p.pronamespace = 'private'::regnamespace and p.proname like any (array['academic\_%', 'evaluation\_%']) and has_function_privilege('authenticated', p.oid, 'execute'))) then 'OK' else 'FAIL' end
union all
select 'every function that runs with higher rights has a fixed search path', case when not exists (select 1 from pg_proc p where p.pronamespace in ('public'::regnamespace, 'private'::regnamespace) and p.prosecdef and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) x where x like 'search_path=%')) then 'OK' else 'FAIL' end
union all
select 'files of courses, questions and designs are private', case when (select count(*) = 2 from storage.buckets where id in ('course-files', 'question-images') and not public) and not exists (select 1 from storage.buckets where public and id not in ('avatars', 'model-assets')) then 'OK' else 'FAIL' end
union all
select 'the data of lessons and quizzes is loaded (supabase/seed/course_content.sql)', case when exists (select 1 from public.lessons) and exists (select 1 from public.quizzes) then 'OK' else 'TO DO' end
union all
select 'somebody can approve colleges (docs/PRODUCTION_DEPLOYMENT.md, platform administrator)', case when exists (select 1 from private.platform_admins) then 'OK' else 'TO DO' end
union all
select 'an evaluation worker is registered and was seen in the last 5 minutes', case when exists (select 1 from private.evaluation_workers where last_seen_at > now() - interval '5 minutes') then 'OK' else 'TO DO' end;
