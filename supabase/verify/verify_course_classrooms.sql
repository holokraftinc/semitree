-- Checks for migration 30 (courses and classrooms). Every row should say OK. It changes nothing.
with f as (select p.oid, p.proname from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like 'academic\_%')
select 'the new tables exist, with Row Level Security' as "check", case when (select count(*) from pg_class where oid in (to_regclass('public.course_topics'), to_regclass('public.course_resource_progress')) and relrowsecurity) = 2 then 'OK' else 'FAIL' end as result
union all
select 'visitors have no right on them, and nobody writes progress directly', case when not has_any_column_privilege('anon', 'public.course_topics', 'select, insert, update') and not has_any_column_privilege('anon', 'public.course_resource_progress', 'select, insert, update')
  and not has_any_column_privilege('authenticated', 'public.course_resource_progress', 'insert, update') and not has_table_privilege('authenticated', 'public.course_resource_progress', 'delete') then 'OK' else 'FAIL' end
union all
select 'size, type and publication date of a material can''t be written through the API', case when not has_column_privilege('authenticated', 'public.course_resources', 'file_size', 'insert, update')
  and not has_column_privilege('authenticated', 'public.course_resources', 'mime_type', 'insert, update') and not has_column_privilege('authenticated', 'public.course_resources', 'published_at', 'insert, update') then 'OK' else 'FAIL' end
union all
select 'visitors can call none of the new functions', case when (select string_agg(proname, ',') from f where has_function_privilege('anon', oid, 'execute')) = 'academic_open_invitation' then 'OK' else 'FAIL' end
union all
select 'the bucket for course files is private, with a size limit and a list of types without web pages', case when (select not public and file_size_limit = 26214400 and not allowed_mime_types && array['text/html', 'image/svg+xml', 'application/javascript', 'text/xml', 'application/xhtml+xml'] from storage.buckets where id = 'course-files')
  and (select count(*) from pg_policies where schemaname = 'storage' and policyname like 'course files:%') = 3 then 'OK' else 'FAIL' end
union all
select 'joining codes check the size of a section and the college''s domain', case when pg_get_functiondef('private.academic_join_course_impl(text)'::regprocedure) like '%academic_section_full%i.email_domain is null%' then 'OK' else 'FAIL' end
union all
select 'teachers of a course choose its teachers, and one always stays', case when pg_get_functiondef('private.academic_assign_staff_impl(uuid, uuid, text, uuid, text[])'::regprocedure) like '%academic_runs_course%'
  and pg_get_functiondef('public.academic_remove_staff(uuid)'::regprocedure) like '%academic_keep_a_teacher%' then 'OK' else 'FAIL' end
union all
select 'students see nothing out of an unpublished topic', case when (select qual like '%course_topics%' from pg_policies where tablename = 'course_resources' and policyname = 'resources: students read published ones') then 'OK' else 'FAIL' end;
