-- Checks for migration 22 (Chip Lab project workspace). Every row should say OK.
select 'project workspace tables exist with RLS on', case when (select count(*) from pg_class where oid in (to_regclass('public.chip_lab_specs'), to_regclass('public.chip_lab_spec_versions'), to_regclass('public.chip_lab_spec_links'), to_regclass('public.chip_lab_artifacts'), to_regclass('public.chip_lab_verification_reports')) and relrowsecurity) = 5 then 'OK' else 'FAIL' end
union all
select 'every new table has an owner-only read policy', case when (select count(*) from pg_policies where schemaname = 'public' and tablename in ('chip_lab_specs', 'chip_lab_spec_versions', 'chip_lab_spec_links', 'chip_lab_artifacts', 'chip_lab_verification_reports') and cmd = 'SELECT' and qual like '%auth.uid()%') = 5 then 'OK' else 'FAIL' end
union all
select 'students can''t insert or update these tables directly (only through the functions)', case when (select bool_and(not has_table_privilege('authenticated', 'public.' || t, 'insert') and not has_table_privilege('authenticated', 'public.' || t, 'update') and not has_table_privilege('anon', 'public.' || t, 'select'))
  from unnest(array['chip_lab_specs', 'chip_lab_spec_versions', 'chip_lab_spec_links', 'chip_lab_artifacts', 'chip_lab_verification_reports']) t) then 'OK' else 'FAIL' end
union all
select 'specification versions can''t be deleted one by one', case when not has_table_privilege('authenticated', 'public.chip_lab_spec_versions', 'delete') then 'OK' else 'FAIL' end
union all
select 'the documents bucket exists and is private (10 MB a file)', case when exists (select 1 from storage.buckets where id = 'chip-lab-documents' and not public and file_size_limit = 10485760) then 'OK' else 'FAIL' end
union all
select 'the documents bucket has owner-only read, upload and delete policies', case when (select count(*) from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname like 'chip lab documents:%') = 3 then 'OK' else 'FAIL' end
union all
select 'verification reports outlive a deleted project (design link is set to null)', case when exists (
  select 1 from pg_constraint where conrelid = 'public.chip_lab_verification_reports'::regclass and contype = 'f' and confdeltype = 'n') then 'OK' else 'FAIL' end
union all
select 'runs can be kept as evidence; projects have a trash', case when exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'chip_lab_runs' and column_name = 'kept')
  and exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'chip_lab_designs' and column_name = 'deleted_at') then 'OK' else 'FAIL' end
union all
select 'the run clean-up skips kept runs', case when pg_get_functiondef(coalesce(to_regprocedure('private.chip_lab_record_run_store(uuid,jsonb)'), 'private.chip_lab_record_run_impl(uuid,jsonb)'::regprocedure)) like '%not kept%' then 'OK' else 'FAIL' end
union all
select 'signed-in users can call the project functions; visitors can''t', case when (select bool_and(has_function_privilege('authenticated', f, 'execute') and not has_function_privilege('anon', f, 'execute')) from unnest(array[
    'public.chip_lab_create_spec(uuid,text,text,text,jsonb)', 'public.chip_lab_add_spec_version(uuid,integer,jsonb)', 'public.chip_lab_update_spec(uuid,text,text,text,text)',
    'public.chip_lab_link_spec(uuid,text,text,boolean)', 'public.chip_lab_delete_spec(uuid)', 'public.chip_lab_register_artifact(uuid,jsonb)', 'public.chip_lab_rename_artifact(uuid,text)',
    'public.chip_lab_keep_run(uuid,boolean)', 'public.chip_lab_create_report(uuid,text,uuid[],uuid[],jsonb)', 'public.chip_lab_project_activity(uuid,integer)', 'public.chip_lab_run_assertion_counts(uuid)',
    'public.chip_lab_trash_design(uuid,boolean)', 'public.chip_lab_purge_design(uuid,text,boolean)']) f) then 'OK' else 'FAIL' end
union all
select 'the private helpers can''t be called from the API', case when not has_function_privilege('authenticated', 'private.chip_lab_my_project(uuid)', 'execute')
  and not has_function_privilege('authenticated', 'private.chip_lab_stored_object(uuid,text,text[])', 'execute') then 'OK' else 'FAIL' end
union all
select 'share links of trashed projects stop working, and visitors can still open live ones', case when pg_get_functiondef('private.get_chip_lab_share_impl(text)'::regprocedure) like '%deleted_at is null%'
  and has_function_privilege('anon', 'public.get_chip_lab_share(text)', 'execute') then 'OK' else 'FAIL' end
union all
select 'data export includes the project workspace tables', case when pg_get_functiondef('public.export_my_data()'::regprocedure) like '%chip_lab_verification_reports%' then 'OK' else 'FAIL' end;
