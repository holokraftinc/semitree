-- Checks for migration 32 (automatic evaluation). Every row should say OK. It changes nothing.
with tables as (select unnest(array['assignment_grading', 'evaluation_configs', 'evaluation_jobs', 'evaluation_log', 'submission_evaluations']) as t),
     worker as (select p.oid, p.proname, p.prosecdef, p.proconfig from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like 'evaluation\_worker\_%'),
     staff as (select p.oid, p.proname from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('academic_grading', 'academic_save_grading', 'academic_check_solution', 'academic_evaluate', 'academic_evaluations', 'academic_evaluation_list', 'academic_my_evaluations'))
select 'the five tables exist, with Row Level Security' as "check", case when (select count(*) from tables join pg_class c on c.oid = to_regclass('public.' || t) where c.relrowsecurity) = 5 then 'OK' else 'FAIL' end as result
union all
select 'nobody can read or write them through the API', case when not exists (select 1 from tables, unnest(array['anon', 'authenticated']) r
    where has_any_column_privilege(r, 'public.' || t, 'select, insert, update') or has_table_privilege(r, 'public.' || t, 'select, insert, update, delete')) then 'OK' else 'FAIL' end
union all
select 'workers'' tokens are kept as SHA-256 only, out of reach of the API', case when to_regclass('private.evaluation_workers') is not null and not has_table_privilege('authenticated', 'private.evaluation_workers', 'select') and not has_table_privilege('anon', 'private.evaluation_workers', 'select')
  and not exists (select 1 from private.evaluation_workers where token_sha256 !~ '^[0-9a-f]{64}$') then 'OK' else 'FAIL' end
union all
select 'a worker has exactly four functions, each asking for its token, with a fixed search_path', case when (select string_agg(proname, ',' order by proname) from worker) = 'evaluation_worker_claim,evaluation_worker_complete,evaluation_worker_fail,evaluation_worker_heartbeat'
  and (select bool_and(prosecdef and 'search_path=""' = any (proconfig) and pg_get_functiondef(oid) like '%private.evaluation_worker(p_token%' and has_function_privilege('anon', oid, 'execute') and not has_function_privilege('authenticated', oid, 'execute')) from worker) then 'OK' else 'FAIL' end
union all
select 'the other functions are for signed-in people only', case when (select count(*) = 7 and bool_and(has_function_privilege('authenticated', oid, 'execute') and not has_function_privilege('anon', oid, 'execute')) from staff) then 'OK' else 'FAIL' end
union all
select 'handing in queues an evaluation', case when exists (select 1 from pg_trigger where tgrelid = 'public.submission_versions'::regclass and tgname = 'y_evaluate' and tgenabled = 'O') then 'OK' else 'FAIL' end
union all
select 'results and the tests they were made with are frozen', case when (select count(*) from pg_trigger where tgname = 'a_frozen' and tgenabled = 'O' and tgrelid in ('public.submission_evaluations'::regclass, 'public.evaluation_configs'::regclass)) = 2 then 'OK' else 'FAIL' end
union all
select 'one waiting or running job per submitted version', case when to_regclass('public.evaluation_jobs_one_active') is not null and to_regclass('public.evaluation_jobs_one_solution') is not null then 'OK' else 'FAIL' end
union all
select 'nobody can call the private functions', case when not exists (select 1 from pg_proc p, unnest(array['anon', 'authenticated']) r where p.pronamespace = 'private'::regnamespace and p.proname like 'evaluation\_%' and has_function_privilege(r, p.oid, 'execute')) then 'OK' else 'FAIL' end;
