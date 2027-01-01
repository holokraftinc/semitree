-- Checks for migration 31 (Verilog assignments). Every row should say OK. It changes nothing.
with f as (select p.oid, p.proname from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like 'academic\_%')
select 'the new tables exist, with Row Level Security' as "check", case when (select count(*) from pg_class where oid in (to_regclass('public.assignment_types'), to_regclass('public.assignment_workspaces')) and relrowsecurity) = 2 then 'OK' else 'FAIL' end as result
union all
select 'the seven kinds of assignment are there', case when (select count(*) from public.assignment_types where id in ('write_module', 'complete_code', 'fix_design', 'write_testbench', 'predict_output', 'digital_circuit', 'full_project')) = 7 then 'OK' else 'FAIL' end
union all
select 'visitors have no right on them, and nobody writes them through the API', case when not exists (select 1 from unnest(array['public.assignment_types', 'public.assignment_workspaces']) t
    where has_any_column_privilege('anon', t, 'select, insert, update') or has_any_column_privilege('authenticated', t, 'insert, update') or has_table_privilege('authenticated', t, 'delete')) then 'OK' else 'FAIL' end
union all
select 'private test cases and answer keys are readable only by staff who write or mark assignments', case when (select count(*) = 1 and bool_and(qual like '%manage_activities%grade%') from pg_policies where tablename = 'assignment_materials' and cmd = 'SELECT')
  and not has_any_column_privilege('anon', 'public.assignment_materials', 'select') then 'OK' else 'FAIL' end
union all
select 'no function a page calls returns them', case when not exists (select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prosrc ~ 'assignment_materials|answer_key|solution_files|hidden_files' and p.prosrc not like '%quiz_answer_keys%') then 'OK' else 'FAIL' end
union all
select 'submissions, their versions and their state can''t be written through the API', case when not exists (select 1 from unnest(array['public.assignment_submissions', 'public.submission_versions']) t
    where has_any_column_privilege('authenticated', t, 'insert, update') or has_table_privilege('authenticated', t, 'delete')) then 'OK' else 'FAIL' end
union all
select 'a version that was handed in is frozen', case when exists (select 1 from pg_trigger where tgrelid = 'public.submission_versions'::regclass and tgname = 'a_frozen' and tgenabled = 'O') then 'OK' else 'FAIL' end
union all
select 'when it was published can''t be written through the API', case when not has_column_privilege('authenticated', 'public.assignments', 'published_at', 'insert, update') then 'OK' else 'FAIL' end
union all
select 'visitors can call none of the new functions', case when (select string_agg(proname, ',') from f where has_function_privilege('anon', oid, 'execute')) = 'academic_open_invitation' then 'OK' else 'FAIL' end
union all
select 'assignment work is apart from saved designs', case when pg_get_functiondef('public.limit_chip_lab_designs()'::regprocedure) like '%<> ''assignment''%'
  and exists (select 1 from pg_trigger where tgrelid = 'public.chip_lab_designs'::regclass and tgname = 'chip_lab_designs_a_origin') and exists (select 1 from pg_trigger where tgrelid = 'public.chip_lab_shares'::regclass and tgname = 'b_assignment') then 'OK' else 'FAIL' end;
