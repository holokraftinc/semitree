-- Checks for migration 20 (Chip Lab stored waveforms and coverage). Every row should say OK.
select 'runs keep a stored waveform path and size', case when (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'chip_lab_runs' and column_name in ('wave_path', 'wave_bytes')) = 2 then 'OK' else 'FAIL' end
union all
select 'coverage table exists with RLS on', case when (select relrowsecurity from pg_class where oid = to_regclass('public.chip_lab_run_coverage')) then 'OK' else 'FAIL' end
union all
select 'students can only read and delete their coverage (no direct insert or update)', case when has_table_privilege('authenticated', 'public.chip_lab_run_coverage', 'select')
  and has_table_privilege('authenticated', 'public.chip_lab_run_coverage', 'delete')
  and not has_table_privilege('authenticated', 'public.chip_lab_run_coverage', 'insert')
  and not has_table_privilege('authenticated', 'public.chip_lab_run_coverage', 'update')
  and not has_table_privilege('anon', 'public.chip_lab_run_coverage', 'select') then 'OK' else 'FAIL' end
union all
select 'coverage has an owner-only policy', case when exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'chip_lab_run_coverage' and qual like '%auth.uid()%' and with_check like '%auth.uid()%') then 'OK' else 'FAIL' end
union all
select 'categories are kept apart (no combined metric)', case when exists (select 1 from pg_constraint where conrelid = 'public.chip_lab_run_coverage'::regclass and pg_get_constraintdef(oid) like '%functional%' and pg_get_constraintdef(oid) like '%covergroup%') then 'OK' else 'FAIL' end
union all
select 'waveforms bucket is private, 8 MB, gzip only', case when exists (select 1 from storage.buckets where id = 'chip-lab-waves' and not public and file_size_limit = 8388608 and allowed_mime_types = array['application/gzip']) then 'OK' else 'FAIL' end
union all
select 'waveforms have owner-only read, upload and delete policies', case when (select count(*) from pg_policies where schemaname = 'storage' and tablename = 'objects' and coalesce(qual, '') || coalesce(with_check, '') like '%chip-lab-waves%') >= 3 then 'OK' else 'FAIL' end
union all
select 'runs are still recorded only through the checked function', case when has_function_privilege('authenticated', 'public.chip_lab_record_run(uuid,jsonb)', 'execute')
  and not has_function_privilege('anon', 'public.chip_lab_record_run(uuid,jsonb)', 'execute')
  and not has_function_privilege('authenticated', 'private.chip_lab_record_run_impl(uuid,jsonb)', 'execute') then 'OK' else 'FAIL' end
union all
select 'data export includes coverage', case when pg_get_functiondef('public.export_my_data()'::regprocedure) like '%chip_lab_run_coverage%' then 'OK' else 'FAIL' end;
