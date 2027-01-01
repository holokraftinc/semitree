-- Undoes 20261231003000 (courses and classrooms). Run it only in the SQL Editor, and before the rollback of migration 29.
--
-- It DELETES topics, uploaded files' records and code examples, what students marked as done, pictures, dates and timetables of
-- courses and sections. Courses, sections, teachers, students, notes, links and announcements stay. As soon as there is a course
-- it stops, unless you say that you mean it by running this line first in the same query:
--     set local semitree.delete_classroom_data = 'yes';
-- The files themselves stay in the storage bucket course-files: empty and delete it in the dashboard (Storage).
do $$
begin
  if to_regclass('public.assignment_workspaces') is not null then raise exception 'Undo Verilog assignments (migration 31) first. Nothing was changed.'; end if;
  if to_regclass('public.course_topics') is null then raise exception 'Courses and classrooms aren''t here. Nothing was changed.'; end if;
  if exists (select 1 from public.courses) and coalesce(current_setting('semitree.delete_classroom_data', true), '') <> 'yes' then
    raise exception 'There are courses. Nothing was changed. Read the top of this file first.';
  end if;
end $$;

-- The functions that were extended in place.
do $$
declare
  body text := pg_get_functiondef('private.academic_join_course_impl(text)'::regprocedure);
begin
  body := replace(body, $x$
  if private.academic_section_full(j.section_id)
     and not exists (select 1 from public.course_enrolments x join public.institution_memberships y on y.id = x.membership_id where x.course_id = j.course_id and y.user_id = uid) then
    return jsonb_build_object('status', 'refused', 'message', 'This section is full. Ask your teacher.');
  end if;$x$, '');
  execute replace(body, $x$if i.email_domain is null then
      return jsonb_build_object('status', 'refused', 'message', 'Ask the college to invite you first. Then the code works.');
    end if;
    $x$, '');
  execute replace(pg_get_functiondef('private.academic_assign_staff_impl(uuid, uuid, text, uuid, text[])'::regprocedure), ' or private.academic_runs_course(p_course)', '');
  execute replace(replace(pg_get_functiondef('public.academic_remove_staff(uuid)'::regprocedure), ' or private.academic_runs_course(s.course_id)', ''), 'perform private.academic_keep_a_teacher(s.id);
  ', '');
  execute replace(pg_get_functiondef('public.academic_export_my_data()'::regprocedure), $x$'materials_done', (select coalesce(jsonb_agg(to_jsonb(x)), '[]') from public.course_resource_progress x where x.enrolment_id = any (mine)),
    $x$, '');
end $$;
create or replace function private.academic_course_guard() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_user in ('anon', 'authenticated')
     and (new.code <> old.code or new.department_id is distinct from old.department_id or new.term_id is distinct from old.term_id)
     and old.institution_id not in (select public.academic_my_institutions(array['institution_admin']))
     and not coalesce(old.department_id in (select public.academic_managed_departments()) and new.department_id in (select public.academic_managed_departments()), false) then
    raise exception 'Only an administrator can change a course''s code, department or term.' using errcode = 'insufficient_privilege';
  end if;
  return new;
end
$$;
create or replace function private.academic_label(p_entity text, p_id uuid) returns text
language sql stable security definer
set search_path = ''
as $$
  select case p_entity
    when 'institutions' then (select name from public.institutions where id = p_id)
    when 'departments' then (select name from public.departments where id = p_id)
    when 'academic_terms' then (select name || ', ' || academic_year from public.academic_terms where id = p_id)
    when 'institution_memberships' then (select coalesce(display_name, roll_number) from public.institution_memberships where id = p_id)
    when 'institution_invitations' then (select coalesce(display_name || ' (' || email || ')', email) from public.institution_invitations where id = p_id)
    when 'courses' then (select code || ' ' || title from public.courses where id = p_id)
  end
$$;

drop policy "course files: whoever sees the material reads" on storage.objects;
drop policy "course files: permitted staff upload" on storage.objects;
drop policy "course files: permitted staff delete" on storage.objects;
drop policy "courses: creators delete drafts" on public.courses;
drop policy "resources: students read published ones" on public.course_resources;
create policy "resources: students read published ones" on public.course_resources for select to authenticated
  using (status = 'published' and course_id in (select public.academic_my_courses()) and (section_id is null or section_id in (select public.academic_my_sections())));

drop trigger zz_notify on public.course_enrolments;
drop trigger zz_notify on public.course_staff;
drop trigger b_place on public.course_enrolments;
drop trigger b_published on public.course_announcements;
drop trigger b_published on public.course_resources;
drop trigger b_file on public.course_resources;
drop trigger zz_audit on public.course_announcements;
drop trigger zz_audit on public.course_resources;
delete from public.notifications where kind in ('course_enrolled', 'course_removed', 'course_staff');
alter table public.notifications drop constraint notifications_kind_check, add constraint notifications_kind_check check (kind in ('invitation', 'invitation_accepted', 'invitation_declined', 'membership_added', 'membership_changed', 'college_approved', 'college_rejected', 'college_suspended'));

drop function public.academic_create_course(uuid, text, text, text, uuid, uuid, date, date, text), private.academic_create_course_impl(uuid, text, text, text, uuid, uuid, date, date, text),
  public.academic_enrol_students(uuid, uuid[], uuid), private.academic_enrol_students_impl(uuid, uuid[], uuid), public.academic_enrol_list(uuid, text[], uuid, boolean), private.academic_enrol_list_impl(uuid, text[], uuid, boolean),
  public.academic_update_enrolments(uuid[], text, uuid), private.academic_update_enrolments_impl(uuid[], text, uuid), public.academic_order_topics(uuid, uuid[]),
  public.academic_mark_resource(uuid, boolean), private.academic_mark_resource_impl(uuid, boolean), public.academic_may_write_course_file(text, uuid, boolean), public.academic_course_rights(uuid),
  public.academic_list_courses(uuid, text, uuid, uuid, text, integer, integer), public.academic_course_overview(uuid), public.academic_course_activity(uuid, bigint, integer),
  public.academic_list_enrolments(uuid, uuid, text, text, integer, integer), public.academic_list_course_staff(uuid), public.academic_course_directory(uuid, text, uuid, text, uuid, text, integer, integer),
  public.academic_student_items(uuid), public.academic_student_courses(), private.academic_my_materials(), private.academic_teacher_names(uuid, uuid), private.academic_runs_course(uuid),
  private.academic_keep_a_teacher(uuid), private.academic_section_full(uuid), private.academic_enrolment_place(), private.academic_notify_course(), private.academic_resource_file();

drop table public.course_resource_progress;
delete from public.course_resources where kind in ('file', 'code');
alter table public.course_resources
  drop constraint course_resources_content, drop constraint course_resources_file, drop constraint course_resources_kind_check, drop constraint course_resources_course_id_topic_id_fkey,
  drop column topic_id, drop column description, drop column category, drop column file_path, drop column file_name, drop column file_size, drop column mime_type, drop column published_at,
  add constraint course_resources_kind_check check (kind in ('note', 'link', 'lesson')),
  add constraint course_resources_content check (case kind when 'note' then body is not null when 'link' then url is not null else lesson_id is not null end);
alter table public.course_announcements drop column published_at;
drop table public.course_topics;
drop function private.academic_published_at(), private.academic_topic_deleted();
alter table public.course_sections drop constraint course_sections_dates, drop column starts_on, drop column ends_on, drop column schedule;
alter table public.courses drop constraint courses_dates, drop constraint courses_thumbnail_path, drop column starts_on, drop column ends_on, drop column thumbnail_path;
alter table public.institutions drop column teachers_create_courses;
drop trigger zz_audit on public.institutions;
create trigger zz_audit after insert or update or delete on public.institutions for each row
  execute function private.academic_audit('id', 'name', 'email_domain', 'status', 'country', 'state', 'city', 'address', 'website', 'institution_type', 'logo_path', 'invitation_days', 'join_codes_enabled');
revoke all on all functions in schema private from public, anon, authenticated;
