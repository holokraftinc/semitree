-- Security hardening (migration 16): run in the Supabase SQL Editor after applying the migration.
-- Every row must say OK. It reads the catalog only and changes nothing.
select 'private schema exists and is closed to the API' as check, case when exists (select 1 from pg_namespace where nspname = 'private')
  and not has_schema_privilege('anon', 'private', 'usage') and not has_schema_privilege('authenticated', 'private', 'usage') then 'OK' else 'FAIL' end as result
union all
select 'rate limit and security log tables exist', case when (select count(*) from information_schema.tables where table_schema = 'private' and table_name in ('rate_limit_hits', 'security_events')) = 2 then 'OK' else 'FAIL' end
union all
select '13 functions are rate limited (17 after migration 17)', case when (select count(*) from pg_proc where pronamespace = 'private'::regnamespace and proname like '%\_impl') >= 13 then 'OK' else 'FAIL' end
union all
select 'visitors can still open share links, shared explorations and public profiles', case when has_function_privilege('anon', 'public.get_chip_lab_share(text)', 'execute')
  and has_function_privilege('anon', 'public.get_shared_exploration(text)', 'execute') and has_function_privilege('anon', 'public.get_public_profile(text)', 'execute')
  and has_function_privilege('anon', 'public.list_public_explorations(integer,timestamptz)', 'execute') then 'OK' else 'FAIL' end
union all
select 'signed-in users can still save, share and copy', case when has_function_privilege('authenticated', 'public.chip_lab_save_design(uuid,integer,text,text,text,jsonb,text,jsonb,boolean,text)', 'execute')
  and has_function_privilege('authenticated', 'public.create_chip_lab_share(uuid,boolean,boolean,boolean,text,integer)', 'execute')
  and has_function_privilege('authenticated', 'public.chip_lab_copy_shared_design(text,text)', 'execute')
  and not has_function_privilege('anon', 'public.create_chip_lab_share(uuid,boolean,boolean,boolean,text,integer)', 'execute') then 'OK' else 'FAIL' end
union all
select 'visitors can write to no table', case when not exists (select 1 from information_schema.role_table_grants where grantee = 'anon' and table_schema = 'public' and privilege_type in ('INSERT', 'UPDATE', 'DELETE', 'TRUNCATE')) then 'OK' else 'FAIL' end
union all
select 'no TRUNCATE, TRIGGER or REFERENCES for the API roles', case when not exists (select 1 from information_schema.role_table_grants where grantee in ('anon', 'authenticated') and table_schema = 'public' and privilege_type in ('TRUNCATE', 'TRIGGER', 'REFERENCES')) then 'OK' else 'FAIL' end
union all
select 'every public table has RLS on', case when not exists (select 1 from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r' and not relrowsecurity) then 'OK' else 'FAIL' end
union all
-- Functions installed by an extension are left out, and a search_path of only pg_catalog counts as pinned (they belong to the extension, not to Semitree). A FAIL names the
-- functions, with their owner and setting, so you can see whether one is ours.
select 'every definer function pins search_path', coalesce((
  select 'FAIL: ' || string_agg(n.nspname || '.' || p.proname || ' (owner ' || pg_get_userbyid(p.proowner) || ', ' || coalesce(array_to_string(p.proconfig, ' '), 'no search_path') || ')', '; ' order by n.nspname, p.proname)
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname in ('public', 'private') and p.prosecdef
    and not coalesce(p.proconfig @> array['search_path=""'], false)
    -- Pinned to the system catalogue only is just as safe (Supabase's own public.rls_auto_enable uses it).
    and not coalesce(p.proconfig && array['search_path=pg_catalog', 'search_path="pg_catalog"'], false)
    and not exists (select 1 from pg_depend d where d.classid = 'pg_proc'::regclass and d.objid = p.oid and d.deptype = 'e')
), 'OK')
union all
select 'insert limits and row caps are in place', case when (select count(*) from pg_trigger where tgname in ('zz_rate_limit', 'zz_row_cap') and not tgisinternal) >= 15 then 'OK' else 'FAIL' end
union all
select 'model-assets bucket is not listable', case when not exists (select 1 from pg_policies where schemaname = 'storage' and policyname = 'model assets: public read') then 'OK' else 'FAIL' end;
