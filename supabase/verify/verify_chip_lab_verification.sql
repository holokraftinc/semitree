-- Checks for migration 19 (Chip Lab testbench verification: the testbench of each run and per-assertion results). Every row should say OK.
select 'runs record which testbench they ran', case when exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'chip_lab_runs' and column_name = 'testbench') then 'OK' else 'FAIL' end
union all
select 'assertion results table exists with RLS on', case when (select relrowsecurity from pg_class where oid = to_regclass('public.chip_lab_run_assertions')) then 'OK' else 'FAIL' end
union all
select 'students can only read and delete their assertion results (no direct insert or update)', case when has_table_privilege('authenticated', 'public.chip_lab_run_assertions', 'select')
  and has_table_privilege('authenticated', 'public.chip_lab_run_assertions', 'delete')
  and not has_table_privilege('authenticated', 'public.chip_lab_run_assertions', 'insert')
  and not has_table_privilege('authenticated', 'public.chip_lab_run_assertions', 'update')
  and not has_table_privilege('anon', 'public.chip_lab_run_assertions', 'select') then 'OK' else 'FAIL' end
union all
select 'assertion results have an owner-only policy', case when exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'chip_lab_run_assertions' and qual like '%auth.uid()%' and with_check like '%auth.uid()%') then 'OK' else 'FAIL' end
union all
select 'assertion statuses are limited to the six honest ones', case when pg_get_constraintdef((select oid from pg_constraint where conrelid = 'public.chip_lab_run_assertions'::regclass and pg_get_constraintdef(oid) like '%not-executed%')) like '%unsupported%' then 'OK' else 'FAIL' end
union all
select 'results go away with their run', case when exists (select 1 from pg_constraint where conrelid = 'public.chip_lab_run_assertions'::regclass and contype = 'f' and confrelid = 'public.chip_lab_runs'::regclass and confdeltype = 'c') then 'OK' else 'FAIL' end
union all
select 'runs are still recorded only through the checked function', case when has_function_privilege('authenticated', 'public.chip_lab_record_run(uuid,jsonb)', 'execute')
  and not has_function_privilege('anon', 'public.chip_lab_record_run(uuid,jsonb)', 'execute')
  and not has_function_privilege('authenticated', 'private.chip_lab_record_run_impl(uuid,jsonb)', 'execute') then 'OK' else 'FAIL' end
union all
select 'data export includes assertion results', case when pg_get_functiondef('public.export_my_data()'::regprocedure) like '%chip_lab_run_assertions%' then 'OK' else 'FAIL' end;
