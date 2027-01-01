-- Checks for migrations 26 to 28 (the academic platform). Every row should say OK. It changes nothing.
with t as (
  select c.oid, c.relname, c.relrowsecurity from pg_class c
   where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and c.relname = any (array[
     'institutions', 'departments', 'academic_terms', 'institution_memberships', 'institution_invitations', 'academic_audit_log',
     'courses', 'course_sections', 'course_staff', 'course_enrolments', 'course_join_codes', 'course_announcements', 'course_resources',
     'assignments', 'assignment_materials', 'assignment_submissions', 'submission_versions', 'question_banks', 'bank_questions', 'bank_question_keys',
     'assessments', 'assessment_items', 'assessment_attempts', 'assessment_answers', 'assessment_marks', 'grade_items', 'grade_entries', 'teacher_feedback'])
), f as (
  select p.oid, p.proname, n.nspname, p.prosecdef, p.proconfig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public', 'private') and p.proname like 'academic\_%'
)
select 'all 28 academic tables exist' as "check", case when (select count(*) from t) = 28 and to_regclass('private.platform_admins') is not null then 'OK' else 'FAIL: ' || (select count(*) from t) end as result
union all
select 'Row Level Security is on for each of them', coalesce('FAIL: ' || (select string_agg(relname, ', ') from t where not relrowsecurity), 'OK')
union all
select 'each of them has a read policy', coalesce('FAIL: ' || (select string_agg(relname, ', ') from t where not exists (select 1 from pg_policies p where p.schemaname = 'public' and p.tablename = t.relname and p.cmd = 'SELECT')), 'OK')
union all
select 'every policy is for signed-in users only', coalesce('FAIL: ' || (select string_agg(tablename || ': ' || policyname, ', ') from pg_policies p where p.schemaname = 'public' and p.tablename in (select relname from t) and p.roles <> array['authenticated']::name[]), 'OK')
union all
select 'visitors have no right on any of them', coalesce('FAIL: ' || (select string_agg(relname, ', ') from t where has_table_privilege('anon', oid, 'select, insert, update, delete') or has_any_column_privilege('anon', oid, 'select, insert, update')), 'OK')
union all
select 'roles, enrolments, submissions, attempts, marks and the log can''t be written through the API', coalesce('FAIL: ' || (select string_agg(relname, ', ') from t
  where relname in ('institution_memberships', 'institution_invitations', 'academic_audit_log', 'course_staff', 'course_enrolments', 'course_join_codes', 'assignment_submissions', 'submission_versions',
                    'assessment_attempts', 'assessment_answers', 'assessment_marks', 'grade_entries')
    and (has_table_privilege('authenticated', oid, 'delete') or has_any_column_privilege('authenticated', oid, 'insert, update'))), 'OK')
union all
select 'the name, domain and status of a college, and the release of marks, can''t be written through the API', case when not has_column_privilege('authenticated', 'public.institutions', 'status', 'update')
  and not has_column_privilege('authenticated', 'public.institutions', 'name', 'update') and not has_column_privilege('authenticated', 'public.institutions', 'email_domain', 'update')
  and not has_any_column_privilege('authenticated', 'public.institutions', 'insert') and not has_column_privilege('authenticated', 'public.grade_items', 'released_at', 'insert, update') then 'OK' else 'FAIL' end
union all
select 'nobody can read the list of Semitree administrators', case when not has_table_privilege('authenticated', 'private.platform_admins', 'select') and not has_schema_privilege('authenticated', 'private', 'usage') then 'OK' else 'FAIL' end
union all
-- academic_open_invitation (migration 29) is the page behind an invitation link, which works before signing in.
select 'visitors can call none of the functions, and nobody the private ones', coalesce('FAIL: ' || (select string_agg(nspname || '.' || proname, ', ') from f where (has_function_privilege('anon', oid, 'execute') and proname <> 'academic_open_invitation') or (nspname = 'private' and has_function_privilege('authenticated', oid, 'execute'))), 'OK')
union all
select 'every function pins an empty search_path', coalesce('FAIL: ' || (select string_agg(nspname || '.' || proname, ', ') from f where not coalesce(proconfig @> array['search_path=""'], false)), 'OK')
union all
select 'changes are logged', case when (select count(*) from pg_trigger where tgname = 'zz_audit' and tgrelid in (select oid from t) and tgenabled <> 'D') >= 17 then 'OK' else 'FAIL' end
union all
select 'the functions can see past Row Level Security', case when not exists (select 1 from f join pg_proc p on p.oid = f.oid join pg_roles r on r.oid = p.proowner where p.prosecdef and not (r.rolbypassrls or r.rolsuper))
  then 'OK' else 'FAIL' end
union all
select 'designs, profiles and public quizzes still have Row Level Security', case when (select bool_and(relrowsecurity) from pg_class where oid in ('public.chip_lab_designs'::regclass, 'public.profiles'::regclass, 'public.quizzes'::regclass, 'public.quiz_answer_keys'::regclass)) then 'OK' else 'FAIL' end;
