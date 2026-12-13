-- Chip Lab Phase 7 (migration 15): run in the Supabase SQL Editor after applying the migration.
-- Every row must say OK. It reads the catalog only and changes nothing.
select 'new tables exist' as check, case when (select count(*) from information_schema.tables where table_schema = 'public' and table_name in ('chip_lab_design_versions', 'chip_lab_shares')) = 2 then 'OK' else 'FAIL' end as result
union all
select 'design columns added', case when (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'chip_lab_designs' and column_name in ('description', 'template_id', 'version_number', 'simulation_summary')) = 4 then 'OK' else 'FAIL' end
union all
select 'RLS on the new tables', case when (select count(*) from pg_class where relnamespace = 'public'::regnamespace and relname in ('chip_lab_design_versions', 'chip_lab_shares') and relrowsecurity) = 2 then 'OK' else 'FAIL' end
union all
select 'visitors have no rights on any Chip Lab table', case when not exists (select 1 from information_schema.role_table_grants where grantee = 'anon' and table_name in ('chip_lab_designs', 'chip_lab_design_versions', 'chip_lab_shares', 'chip_lab_profiles', 'chip_lab_jobs')) then 'OK' else 'FAIL' end
union all
select 'users cannot write versions or shares directly', case when not exists (select 1 from information_schema.role_table_grants where grantee = 'authenticated' and table_name in ('chip_lab_design_versions', 'chip_lab_shares') and privilege_type in ('INSERT', 'UPDATE')) then 'OK' else 'FAIL' end
union all
select 'visitors can read a shared copy and nothing else', case when has_function_privilege('anon', 'public.get_chip_lab_share(text)', 'execute')
  and not has_function_privilege('anon', 'public.chip_lab_save_design(uuid,integer,text,text,text,jsonb,text,jsonb,boolean,text)', 'execute')
  and not has_function_privilege('anon', 'public.create_chip_lab_share(uuid,boolean,boolean,boolean,text,integer)', 'execute')
  and not has_function_privilege('anon', 'public.revoke_chip_lab_share(uuid)', 'execute')
  and not has_function_privilege('anon', 'public.chip_lab_copy_shared_design(text,text)', 'execute')
  and not has_function_privilege('anon', 'public.chip_lab_restore_version(uuid,integer)', 'execute')
  and not has_function_privilege('anon', 'public.chip_lab_duplicate_design(uuid,text)', 'execute')
  then 'OK' else 'FAIL' end
union all
select 'signed-in users can use the design functions', case when has_function_privilege('authenticated', 'public.chip_lab_save_design(uuid,integer,text,text,text,jsonb,text,jsonb,boolean,text)', 'execute')
  and has_function_privilege('authenticated', 'public.create_chip_lab_share(uuid,boolean,boolean,boolean,text,integer)', 'execute')
  and has_function_privilege('authenticated', 'public.chip_lab_restore_version(uuid,integer)', 'execute') then 'OK' else 'FAIL' end
union all
select 'internal helpers are not callable by the API', case when not has_function_privilege('authenticated', 'public.chip_lab_add_version(public.chip_lab_designs,integer,text,text)', 'execute')
  and not has_function_privilege('anon', 'public.chip_lab_add_version(public.chip_lab_designs,integer,text,text)', 'execute')
  and not has_function_privilege('authenticated', 'public.chip_lab_next_version(uuid)', 'execute') then 'OK' else 'FAIL' end
union all
select 'share functions run with fixed search_path', case when (select count(*) from pg_proc where pronamespace = 'public'::regnamespace and proname in ('get_chip_lab_share', 'create_chip_lab_share', 'revoke_chip_lab_share', 'chip_lab_save_design', 'chip_lab_restore_version', 'chip_lab_duplicate_design', 'chip_lab_copy_shared_design', 'chip_lab_rename_design') and prosecdef and proconfig @> array['search_path=""']) = 8 then 'OK' else 'FAIL' end
union all
select 'only token hashes are stored', case when (select data_type from information_schema.columns where table_schema = 'public' and table_name = 'chip_lab_shares' and column_name = 'token_hash') = 'bytea'
  and not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'chip_lab_shares' and column_name in ('token', 'share_slug')) then 'OK' else 'FAIL' end
union all
select 'every design has version history', case when not exists (select 1 from public.chip_lab_designs d where not exists (select 1 from public.chip_lab_design_versions v where v.design_id = d.id)) then 'OK' else 'FAIL' end;
