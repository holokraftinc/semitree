-- Checks for migration 25 (Chip Lab shared synchronization). Every row should say OK.
with t(name) as (values ('chip_lab_devices'), ('chip_lab_files'), ('chip_lab_file_revisions'), ('chip_lab_file_contents'), ('chip_lab_manifests'), ('chip_lab_sync_operations'), ('chip_lab_sync_cursors'))
select 'the synchronization tables have RLS on and one owner-only read policy' as what, case when (select bool_and(c.relrowsecurity and (select count(*) = 1 and bool_and(p.cmd = 'SELECT' and p.qual like '%auth.uid()%') from pg_policies p where p.schemaname = 'public' and p.tablename = t.name))
  from t left join pg_class c on c.oid = to_regclass('public.' || t.name)) then 'OK' else 'FAIL' end
union all
select 'nobody can write to them directly, and visitors can''t read them', case when (select bool_and(not has_table_privilege('authenticated', 'public.' || name, 'insert, update, delete, truncate') and not has_table_privilege('anon', 'public.' || name, 'select, insert, update, delete')) from t) then 'OK' else 'FAIL' end
union all
select 'every project has a manifest at its present revision', case when (select projects_without_manifest = 0 from private.chip_lab_sync_report()) then 'OK' else 'FAIL' end
union all
select 'every manifest names exactly the files its project has', case when not exists (
  select 1 from public.chip_lab_designs d join public.chip_lab_manifests m on m.project_id = d.id and m.revision = d.revision
   where (select count(*) from public.chip_lab_file_revisions r where r.id = any (m.file_revisions) and r.storage_path is null) <> (select count(*) from jsonb_object_keys(d.files))
      or exists (select 1 from jsonb_each_text(d.files) f where not exists (select 1 from public.chip_lab_file_revisions r join public.chip_lab_file_contents c on c.project_id = r.project_id and c.sha256 = r.sha256
                                                                           where r.id = any (m.file_revisions) and r.path = f.key and c.content = f.value))) then 'OK' else 'FAIL' end
union all
select 'working copies for courses and examinations are left out', case when not exists (select 1 from public.chip_lab_designs d join public.chip_lab_manifests m on m.project_id = d.id where d.origin = 'assignment')
  and (select pg_get_triggerdef(oid) like '%WHEN ((new.origin <> ''assignment''::text))%' from pg_trigger where tgrelid = 'public.chip_lab_designs'::regclass and tgname = 'zz_sync_record')
  and (select bool_and(pg_get_functiondef(p.oid) like '%''assignment''%') from pg_proc p where p.pronamespace = 'public'::regnamespace
        and p.proname in ('chip_lab_sync_manifest', 'chip_lab_sync_changes', 'chip_lab_sync_download', 'chip_lab_sync_reconcile', 'chip_lab_sync_ack', 'chip_lab_sync_commit')) then 'OK' else 'FAIL' end
union all
select 'every save is recorded, whichever client made it', case when exists (select 1 from pg_trigger where tgrelid = 'public.chip_lab_designs'::regclass and tgname = 'zz_sync_record' and tgenabled <> 'D') then 'OK' else 'FAIL' end
union all
select 'the large-file bucket is private, 10 MB a file', case when exists (select 1 from storage.buckets where id = 'chip-lab-sources' and not public and file_size_limit = 10485760) then 'OK' else 'FAIL' end
union all
select 'its objects can be read, added and (only if unused) deleted by their owner, never replaced', case when (select count(*) filter (where cmd = 'SELECT') = 1 and count(*) filter (where cmd = 'INSERT' and permissive = 'PERMISSIVE') = 1
  and count(*) filter (where cmd = 'INSERT' and permissive = 'RESTRICTIVE') = 1 and count(*) filter (where cmd = 'DELETE' and qual like '%chip_lab_source_unused%') = 1 and count(*) filter (where cmd in ('UPDATE', 'ALL')) = 0
  from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname like 'chip lab sources:%') then 'OK' else 'FAIL' end
union all
select 'signed-in users can call the sync functions; visitors can''t', case when (select count(*) = 9 and bool_and(has_function_privilege('authenticated', p.oid, 'execute') and not has_function_privilege('anon', p.oid, 'execute'))
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname like 'chip\_lab\_sync\_%') then 'OK' else 'FAIL' end
union all
select 'the private helpers can''t be called from the API', case when not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'private' and p.proname like 'chip\_lab%'
  and (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute'))) then 'OK' else 'FAIL' end
union all
select 'change notices are private to the account', case when exists (select 1 from pg_policies where schemaname = 'realtime' and tablename = 'messages' and policyname = 'chip lab: own project changes' and cmd = 'SELECT' and qual like '%auth.uid()%') then 'OK' else 'FAIL' end
union all
select 'data export includes the synchronization tables', case when pg_get_functiondef('public.export_my_data()'::regprocedure) like '%chip_lab_file_revisions%' then 'OK' else 'FAIL' end;
