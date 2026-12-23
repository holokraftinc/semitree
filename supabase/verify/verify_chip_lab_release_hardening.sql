-- Checks for migration 24 (Chip Lab release hardening). Every row should say OK.
select 'each recorded run is logged for monitoring', case when exists (select 1 from pg_trigger where tgrelid = 'public.chip_lab_runs'::regclass and tgname = 'zz_log_job' and tgenabled <> 'D') then 'OK' else 'FAIL' end
union all
select 'the job log holds no code, names, output or email', case when not exists (select 1 from information_schema.columns where table_schema = 'private' and table_name = 'chip_lab_job_events'
  and column_name in ('files', 'summary', 'config', 'log', 'email', 'name', 'top_module', 'testbench')) then 'OK' else 'FAIL' end
union all
select 'no student or visitor can read the job log or the monitoring functions', case when not has_schema_privilege('anon', 'private', 'usage')
  and not has_schema_privilege('authenticated', 'private', 'usage')
  and not has_table_privilege('authenticated', 'private.chip_lab_job_events', 'select') and not has_table_privilege('anon', 'private.chip_lab_job_events', 'select')
  and not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'private' and p.proname like 'chip\_lab%'
                    and (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute'))) then 'OK' else 'FAIL' end
union all
select 'the monitoring functions answer', case when (select count(*) >= 0 from private.chip_lab_health(24)) and (select count(*) >= 4 from private.chip_lab_storage_report()) then 'OK' else 'FAIL' end
union all
select 'uploads are held to the account''s storage limit, on top of the owner rules', case when exists (select 1 from pg_policies where schemaname = 'storage' and tablename = 'objects'
  and policyname = 'chip lab storage: within the account''s limit' and permissive = 'RESTRICTIVE' and cmd = 'INSERT') then 'OK' else 'FAIL' end
union all
select 'the limit can see the stored files', case when (select rolbypassrls or rolsuper from pg_roles r join pg_proc p on p.proowner = r.oid where p.oid = 'private.chip_lab_storage_used(uuid)'::regprocedure) then 'OK' else 'FAIL' end
union all
select 'signed-out visitors can''t call the new functions', case when not has_function_privilege('anon', 'public.chip_lab_storage_ok()', 'execute')
  and not has_function_privilege('anon', 'public.chip_lab_unused_files()', 'execute') and has_function_privilege('authenticated', 'public.chip_lab_unused_files()', 'execute') then 'OK' else 'FAIL' end
union all
select 'a direct write keeps the copy it replaces', case when exists (select 1 from pg_trigger where tgrelid = 'public.chip_lab_designs'::regclass and tgname = 'zz_keep_replaced_copy' and tgenabled <> 'D') then 'OK' else 'FAIL' end
union all
select 'projects and runs still have Row Level Security', case when (select bool_and(relrowsecurity) from pg_class where oid in ('public.chip_lab_designs'::regclass, 'public.chip_lab_runs'::regclass)) then 'OK' else 'FAIL' end;
