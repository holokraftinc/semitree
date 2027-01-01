-- Checks for migration 23 (Chip Lab Simulation Studio). Every row should say OK.
select 'runs have the simulation columns', case when (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'chip_lab_runs'
  and column_name in ('started_at', 'finished_at', 'config_name', 'design_top', 'design_sha256', 'testbench_sha256', 'sim_state', 'functional_status', 'stages', 'environment', 'rerun_of', 'inputs_path', 'inputs_bytes')) = 13 then 'OK' else 'FAIL' end
union all
select 'a run that didn''t finish can''t be stored as passed', case when exists (select 1 from pg_constraint where conrelid = 'public.chip_lab_runs'::regclass and conname = 'chip_lab_runs_passed_means_completed') then 'OK' else 'FAIL' end
union all
select 'the inputs bucket is private, 1 MB, gzip only', case when exists (select 1 from storage.buckets where id = 'chip-lab-sim-inputs' and not public and file_size_limit = 1048576 and allowed_mime_types = array['application/gzip']) then 'OK' else 'FAIL' end
union all
select 'the inputs bucket has owner-only read, upload and delete policies, and no update policy', case when (select count(*) = 3 and bool_and(cmd in ('SELECT', 'INSERT', 'DELETE')) and bool_and(coalesce(qual, with_check) like '%auth.uid()%')
  from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname like 'chip lab sim inputs:%') then 'OK' else 'FAIL' end
union all
select 'runs still have Row Level Security, and students can''t insert or update them', case when (select relrowsecurity from pg_class where oid = 'public.chip_lab_runs'::regclass)
  and not has_table_privilege('authenticated', 'public.chip_lab_runs', 'insert') and not has_table_privilege('authenticated', 'public.chip_lab_runs', 'update')
  and not has_table_privilege('anon', 'public.chip_lab_runs', 'select') then 'OK' else 'FAIL' end
union all
select 'runs are still recorded only through the checked function', case when has_function_privilege('authenticated', 'public.chip_lab_record_run(uuid,jsonb)', 'execute')
  and not has_function_privilege('anon', 'public.chip_lab_record_run(uuid,jsonb)', 'execute')
  and not has_function_privilege('authenticated', 'private.chip_lab_record_run_impl(uuid,jsonb)', 'execute')
  and pg_get_functiondef(coalesce(to_regprocedure('private.chip_lab_record_run_store(uuid,jsonb)'), 'private.chip_lab_record_run_impl(uuid,jsonb)'::regprocedure)) like '%removed_inputs%' then 'OK' else 'FAIL' end
union all
select 'delete forever lists the stored inputs', case when pg_get_functiondef('public.chip_lab_purge_design(uuid,text,boolean)'::regprocedure) like '%inputs_path%'
  and not has_function_privilege('anon', 'public.chip_lab_purge_design(uuid,text,boolean)', 'execute') then 'OK' else 'FAIL' end;
