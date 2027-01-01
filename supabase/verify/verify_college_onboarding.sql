-- Checks for migration 29 (college onboarding). Every row should say OK. It changes nothing.
with f as (select p.oid, p.proname, p.proconfig from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prosecdef and p.proname like 'academic\_%')
select 'the new tables exist, with Row Level Security' as "check", case when (select count(*) from pg_class where oid in (to_regclass('public.institution_contacts'), to_regclass('public.notifications')) and relrowsecurity) = 2
  and to_regclass('private.academic_invitation_tokens') is not null then 'OK' else 'FAIL' end as result
union all
select 'visitors have no right on them', case when not has_any_column_privilege('anon', 'public.institution_contacts', 'select, insert, update') and not has_any_column_privilege('anon', 'public.notifications', 'select, insert, update') then 'OK' else 'FAIL' end
union all
select 'nobody can read the hashes of invitation links through the API', case when not has_table_privilege('authenticated', 'private.academic_invitation_tokens', 'select') and not has_table_privilege('anon', 'private.academic_invitation_tokens', 'select') then 'OK' else 'FAIL' end
union all
select 'the official address and notifications can''t be written through the API', case when not has_column_privilege('authenticated', 'public.institution_contacts', 'official_email', 'update')
  and not has_any_column_privilege('authenticated', 'public.institution_contacts', 'insert') and not has_any_column_privilege('authenticated', 'public.notifications', 'insert') and not has_column_privilege('authenticated', 'public.notifications', 'data', 'update') then 'OK' else 'FAIL' end
union all
select 'a visitor can open an invitation link and call nothing else of the academic platform', case when (select string_agg(proname, ',') from f where has_function_privilege('anon', oid, 'execute')) = 'academic_open_invitation' then 'OK' else 'FAIL' end
union all
select 'the mail functions are for the Edge Function only', case when (select count(*) from f where proname like 'academic\_mail\_%' and has_function_privilege('service_role', oid, 'execute') and not has_function_privilege('authenticated', oid, 'execute')) = 4 then 'OK' else 'FAIL' end
union all
select 'the logo bucket is private, with a size limit and image types only', case when (select not public and file_size_limit = 1048576 and allowed_mime_types = array['image/png', 'image/jpeg', 'image/webp'] from storage.buckets where id = 'institution-logos')
  and (select count(*) from pg_policies where schemaname = 'storage' and policyname like 'institution logos:%') = 3 then 'OK' else 'FAIL' end
union all
select 'notifications are written by triggers', case when (select count(*) from pg_trigger where tgname = 'zz_notify' and tgenabled <> 'D') >= 3 then 'OK' else 'FAIL' end
union all
select 'no waiting college has an administrator', case when not exists (select 1 from public.institution_memberships m join public.institutions i on i.id = m.institution_id where i.status = 'pending' and m.status = 'active') then 'OK' else 'FAIL' end
union all
select 'course codes respect the college''s switch', case when pg_get_functiondef('private.academic_join_course_impl(text)'::regprocedure) like '%academic_join_codes_off%' then 'OK' else 'FAIL' end;
