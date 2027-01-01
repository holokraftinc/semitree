-- Checks for migration 33 (question banks and quizzes of courses). Every row should say OK. It changes nothing.
with fns as (select p.oid, p.proname, p.prosecdef, p.proconfig from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('academic_save_question', 'academic_save_quiz', 'academic_flag_questions', 'academic_list_questions',
       'academic_count_questions', 'academic_list_quizzes', 'academic_quiz_results', 'academic_quiz_questions', 'academic_review_attempt', 'academic_remark_question', 'academic_student_quizzes', 'academic_my_quiz', 'academic_attempt_result',
       'academic_may_write_question_image', 'academic_may_see_question_image'))
select 'the new tables exist, with Row Level Security' as "check", case when (select count(*) from unnest(array['public.bank_question_versions', 'public.assessment_pools', 'public.assessment_results', 'private.attempt_keys']) t join pg_class c on c.oid = to_regclass(t) where c.relrowsecurity) = 4 then 'OK' else 'FAIL' end as result
union all
select 'the answer keys of attempts are out of reach of the API', case when not exists (select 1 from unnest(array['anon', 'authenticated']) r where has_any_column_privilege(r, 'private.attempt_keys', 'select, insert, update') or has_schema_privilege(r, 'private', 'usage') and has_table_privilege(r, 'private.attempt_keys', 'select')) then 'OK' else 'FAIL' end
union all
select 'answer keys and versions of questions: for staff with the bank only', case when (select count(*) from pg_policies where schemaname = 'public' and tablename in ('bank_question_versions', 'bank_question_keys') and cmd = 'SELECT' and position('academic_question_banks' in qual) > 0) = 2
  and not has_table_privilege('anon', 'public.bank_question_keys', 'select') and not has_table_privilege('anon', 'public.bank_question_versions', 'select') then 'OK' else 'FAIL' end
union all
select 'nobody can write attempts, answers, marks, results or versions directly', case when not exists (select 1 from unnest(array['assessment_attempts', 'assessment_answers', 'assessment_marks', 'assessment_results', 'bank_question_versions']) t, unnest(array['anon', 'authenticated']) r
  where has_any_column_privilege(r, 'public.' || t, 'insert, update') or has_table_privilege(r, 'public.' || t, 'delete')) then 'OK' else 'FAIL' end
union all
select 'students read marks of single questions only after the release, and not with "score only"', case when exists (select 1 from pg_policies where tablename = 'assessment_marks' and policyname = 'marks: own, once released' and qual like '%release_level%' and qual like '%academic_released_items%') then 'OK' else 'FAIL' end
union all
select 'the fifteen functions are for signed-in people only, with a fixed search_path', case when (select count(*) = 15 and bool_and(has_function_privilege('authenticated', oid, 'execute') and not has_function_privilege('anon', oid, 'execute') and 'search_path=""' = any (proconfig)) from fns) then 'OK' else 'FAIL' end
union all
select 'a quiz is saved with the rights of whoever saves it', case when (select not prosecdef from fns where proname = 'academic_save_quiz') then 'OK' else 'FAIL' end
union all
select 'the triggers for versions, publishing, closing and notifications are on', case when (select count(*) from pg_trigger where tgenabled = 'O' and not tgisinternal and (tgrelid, tgname::text) in (('public.bank_questions'::regclass, 'd_version'), ('public.bank_question_keys'::regclass, 'd_version'),
  ('public.assessments'::regclass, 'b_guard'), ('public.assessments'::regclass, 'd_changed'), ('public.assessments'::regclass, 'zz_notify'), ('public.grade_items'::regclass, 'zz_notify_quiz'), ('public.assessment_items'::regclass, 'b_guard'), ('public.assessment_pools'::regclass, 'b_guard'))) = 8 then 'OK' else 'FAIL' end
union all
select 'pictures of questions are in a private bucket with its three rules', case when exists (select 1 from storage.buckets where id = 'question-images' and not public and file_size_limit = 5242880)
  and (select count(*) from pg_policies where schemaname = 'storage' and policyname like 'question images:%') = 3 then 'OK' else 'FAIL' end
union all
select 'nobody can call the private functions', case when not exists (select 1 from pg_proc p, unnest(array['anon', 'authenticated']) r where p.pronamespace = 'private'::regnamespace and p.proname like 'academic\_%' and has_function_privilege(r, p.oid, 'execute')) then 'OK' else 'FAIL' end
union all
select 'the public quizzes are untouched', case when to_regclass('public.quizzes') is not null and to_regclass('public.quiz_attempts') is not null and to_regprocedure('public.grade_response(jsonb, jsonb)') is not null then 'OK' else 'FAIL' end;
