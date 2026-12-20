-- Checks for migration 21 (Chip Lab Git integration). Every row should say OK.
select 'GitHub tables exist with RLS on', case when (select count(*) from pg_class where oid in (to_regclass('public.chip_lab_github_accounts'), to_regclass('public.chip_lab_github_installations'), to_regclass('public.chip_lab_repo_links'), to_regclass('public.chip_lab_git_audit')) and relrowsecurity) = 4 then 'OK' else 'FAIL' end
union all
select 'students can only read GitHub rows (the Edge Function writes them)', case when (select bool_and(has_table_privilege('authenticated', 'public.' || t, 'select') and not has_table_privilege('authenticated', 'public.' || t, 'insert')
    and not has_table_privilege('authenticated', 'public.' || t, 'update') and not has_table_privilege('authenticated', 'public.' || t, 'delete') and not has_table_privilege('anon', 'public.' || t, 'select'))
  from unnest(array['chip_lab_github_accounts', 'chip_lab_github_installations', 'chip_lab_repo_links', 'chip_lab_git_audit']) t) then 'OK' else 'FAIL' end
union all
select 'every GitHub table has an owner-only read policy', case when (select count(*) from pg_policies where schemaname = 'public' and tablename in ('chip_lab_github_accounts', 'chip_lab_github_installations', 'chip_lab_repo_links', 'chip_lab_git_audit') and cmd = 'SELECT' and qual like '%auth.uid()%') = 4 then 'OK' else 'FAIL' end
union all
select 'no GitHub table or run has a column for a token or secret', case when not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name in ('chip_lab_github_accounts', 'chip_lab_github_installations', 'chip_lab_repo_links', 'chip_lab_git_audit', 'chip_lab_runs') and column_name ~ '(token|secret|password|private_key)') then 'OK' else 'FAIL' end
union all
select 'the rate-limit check is for the Edge Function only', case when has_function_privilege('service_role', 'public.chip_lab_git_rate_ok(uuid,text)', 'execute') and not has_function_privilege('authenticated', 'public.chip_lab_git_rate_ok(uuid,text)', 'execute') then 'OK' else 'FAIL' end
union all
select 'students can unlink and disconnect through functions', case when has_function_privilege('authenticated', 'public.chip_lab_unlink_repo(uuid)', 'execute') and has_function_privilege('authenticated', 'public.chip_lab_forget_github()', 'execute')
  and not has_function_privilege('anon', 'public.chip_lab_forget_github()', 'execute') then 'OK' else 'FAIL' end
union all
select 'runs keep their source repository, branch and commit', case when (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'chip_lab_runs' and column_name in ('git_repo', 'git_branch', 'git_commit', 'git_dirty')) = 4 then 'OK' else 'FAIL' end
union all
select 'data export includes the GitHub tables', case when pg_get_functiondef('public.export_my_data()'::regprocedure) like '%chip_lab_repo_links%' then 'OK' else 'FAIL' end
union all
select 'the Edge Function''s bookkeeping functions are for the service role only', case when has_function_privilege('service_role', 'public.chip_lab_git_context(uuid,uuid)', 'execute')
  and not has_function_privilege('authenticated', 'public.chip_lab_git_context(uuid,uuid)', 'execute')
  and not has_function_privilege('authenticated', 'public.chip_lab_git_save_link(uuid,uuid,jsonb)', 'execute')
  and not has_function_privilege('authenticated', 'public.chip_lab_git_save_connection(uuid,bigint,text,jsonb)', 'execute')
  and not has_function_privilege('anon', 'public.chip_lab_git_update_link(uuid,uuid,jsonb)', 'execute') then 'OK' else 'FAIL' end;
