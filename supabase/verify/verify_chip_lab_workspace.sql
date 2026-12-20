-- Checks for migration 18 (Chip Lab HDL workspace: larger multi-file projects, run history, private run logs). Every row should say OK.
select 'run history table exists with RLS on', case when (select relrowsecurity from pg_class where oid = to_regclass('public.chip_lab_runs')) then 'OK' else 'FAIL' end
union all
select 'students can only read and delete their runs (no direct insert or update)', case when has_table_privilege('authenticated', 'public.chip_lab_runs', 'select')
  and has_table_privilege('authenticated', 'public.chip_lab_runs', 'delete')
  and not has_table_privilege('authenticated', 'public.chip_lab_runs', 'insert')
  and not has_table_privilege('authenticated', 'public.chip_lab_runs', 'update')
  and not has_table_privilege('anon', 'public.chip_lab_runs', 'select') then 'OK' else 'FAIL' end
union all
select 'runs are recorded only through the checked function, by signed-in users', case when has_function_privilege('authenticated', 'public.chip_lab_record_run(uuid,jsonb)', 'execute')
  and not has_function_privilege('anon', 'public.chip_lab_record_run(uuid,jsonb)', 'execute') then 'OK' else 'FAIL' end
union all
select 'run logs bucket is private, 2 MB, plain text', case when exists (select 1 from storage.buckets where id = 'chip-lab-logs' and not public and file_size_limit = 2097152 and allowed_mime_types = array['text/plain']) then 'OK' else 'FAIL' end
union all
select 'run logs have owner-only read, upload and delete policies', case when (select count(*) from pg_policies where schemaname = 'storage' and tablename = 'objects' and coalesce(qual, '') || coalesce(with_check, '') like '%chip-lab-logs%') >= 3 then 'OK' else 'FAIL' end
union all
select 'projects can hold 64 files', case when public.chip_lab_files_ok((select jsonb_object_agg('f' || g || '.v', '') from generate_series(1, 64) g))
  and not public.chip_lab_files_ok((select jsonb_object_agg('f' || g || '.v', '') from generate_series(1, 65) g)) then 'OK' else 'FAIL' end
union all
select 'file paths may use folders but never ..', case when public.chip_lab_files_ok('{"rtl/alu.sv": ""}') and not public.chip_lab_files_ok('{"rtl/../x.v": ""}') then 'OK' else 'FAIL' end
union all
select 'data export includes run history', case when pg_get_functiondef('public.export_my_data()'::regprocedure) like '%chip_lab_runs%' then 'OK' else 'FAIL' end;
