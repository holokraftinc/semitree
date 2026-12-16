-- Checks for migration 17 (quiz login, attempt tracking, approximate location). Every row should say OK.
select 'quizzes are readable only when signed in', case when not has_table_privilege('anon', 'public.quizzes', 'select')
  and has_table_privilege('authenticated', 'public.quizzes', 'select') then 'OK' else 'FAIL' end
union all
select 'quiz attempt tables exist with RLS on', case when (select count(*) from pg_class where oid in (to_regclass('public.quiz_attempts'), to_regclass('public.quiz_attempt_answers'), to_regclass('public.student_locations')) and relrowsecurity) = 3 then 'OK' else 'FAIL' end
union all
select 'students cannot write attempts, answers or locations directly', case when not exists (
  select 1 from unnest(array['public.quiz_attempts', 'public.quiz_attempt_answers', 'public.student_locations']) t, unnest(array['insert', 'update', 'delete']) p
   where has_table_privilege('authenticated', t, p) or has_table_privilege('anon', t, p)) then 'OK' else 'FAIL' end
union all
select 'attempt functions are for signed-in users only', case when has_function_privilege('authenticated', 'public.start_quiz_attempt(text,boolean)', 'execute')
  and has_function_privilege('authenticated', 'public.submit_quiz_attempt(uuid,jsonb,boolean)', 'execute')
  and has_function_privilege('authenticated', 'public.get_quiz_attempt_result(uuid)', 'execute')
  and not has_function_privilege('anon', 'public.start_quiz_attempt(text,boolean)', 'execute')
  and not has_function_privilege('anon', 'public.submit_quiz_attempt(uuid,jsonb,boolean)', 'execute') then 'OK' else 'FAIL' end
union all
select 'only the server can record an IP-based location', case when has_function_privilege('service_role', 'public.record_ip_location(uuid,text,text,text,text,text,text,boolean)', 'execute')
  and not has_function_privilege('authenticated', 'public.record_ip_location(uuid,text,text,text,text,text,text,boolean)', 'execute')
  and not has_function_privilege('anon', 'public.record_ip_location(uuid,text,text,text,text,text,text,boolean)', 'execute') then 'OK' else 'FAIL' end
union all
select 'no IP address or coordinate column is stored', case when not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'student_locations'
  and column_name ~ '(ip|lat|lon|lng|coord|address)') then 'OK' else 'FAIL' end
union all
select 'reporting views are closed to the API', case when to_regnamespace('reporting') is not null
  and not has_schema_privilege('anon', 'reporting', 'usage') and not has_schema_privilege('authenticated', 'reporting', 'usage') then 'OK' else 'FAIL' end
union all
select 'quizzes carry a version', case when exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'quizzes' and column_name = 'version') then 'OK' else 'FAIL' end;
