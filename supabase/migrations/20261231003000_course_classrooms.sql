-- Migration 30: courses and classrooms (Phase 3 of the academic platform). Run migrations 26 to 29 first.
--
-- The tables for courses, sections, course staff, enrolments, joining codes, announcements and resources are migration 27's. This adds:
--  * teachers create their own courses (a college can switch that off) and choose the teachers of a course they run;
--  * dates and a picture for courses; dates, a timetable line and an enforced size for sections;
--  * topics, uploaded files and code examples, and what each student has marked as done;
--  * a joining code no longer lets a stranger into a college that has not set an email domain;
--  * lists, bulk enrolment, a course's activity and the student's dashboard;
--  * a private storage bucket for course files.
--
-- To undo: supabase/rollback/20261231003000_course_classrooms_rollback.sql. Check: supabase/verify/verify_course_classrooms.sql.
do $$
begin
  if to_regclass('public.notifications') is null or to_regclass('public.institution_contacts') is null then
    raise exception 'Run migrations 26 to 29 (the academic platform) before this file.';
  end if;
  if to_regclass('public.course_topics') is not null then
    raise exception 'Courses and classrooms are already here. Nothing was changed.';
  end if;
end $$;

-- ------------------------------------------------------------------ colleges, courses, sections
alter table public.institutions add column teachers_create_courses boolean not null default true;
grant update (teachers_create_courses) on public.institutions to authenticated;
drop trigger zz_audit on public.institutions;
create trigger zz_audit after insert or update or delete on public.institutions for each row
  execute function private.academic_audit('id', 'name', 'email_domain', 'status', 'country', 'state', 'city', 'address', 'website', 'institution_type', 'logo_path', 'invitation_days', 'join_codes_enabled', 'teachers_create_courses');

alter table public.courses
  add column starts_on date,
  add column ends_on date,
  -- An image in the bucket course-files, always in the course's own folder.
  add column thumbnail_path text,
  add constraint courses_dates check (ends_on is null or starts_on is null or ends_on >= starts_on),
  add constraint courses_thumbnail_path check (thumbnail_path is null or (split_part(thumbnail_path, '/', 1) = id::text and thumbnail_path ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}\.(png|jpg|webp)$'));
create unique index courses_thumbnail on public.courses (thumbnail_path) where thumbnail_path is not null;
grant update (starts_on, ends_on, thumbnail_path) on public.courses to authenticated;

alter table public.course_sections
  add column starts_on date,
  add column ends_on date,
  add column schedule text check (char_length(schedule) <= 300),
  add constraint course_sections_dates check (ends_on is null or starts_on is null or ends_on >= starts_on);
grant insert (starts_on, ends_on, schedule), update (starts_on, ends_on, schedule) on public.course_sections to authenticated;

-- As in migration 27, and: whoever created a course corrects its code and term while it is a draft.
create or replace function private.academic_course_guard() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_user in ('anon', 'authenticated')
     and (new.code <> old.code or new.department_id is distinct from old.department_id or new.term_id is distinct from old.term_id)
     and old.institution_id not in (select public.academic_my_institutions(array['institution_admin']))
     and not coalesce(old.department_id in (select public.academic_managed_departments()) and new.department_id in (select public.academic_managed_departments()), false)
     and not coalesce(old.created_by = auth.uid() and old.status = 'draft' and new.department_id is not distinct from old.department_id, false) then
    raise exception 'Only an administrator can change a course''s code, department or term.' using errcode = 'insufficient_privilege';
  end if;
  return new;
end
$$;
-- A draft nobody is enrolled in can be thrown away by the teacher who made it (enrolments keep a course from being deleted).
create policy "courses: creators delete drafts" on public.courses for delete to authenticated
  using (created_by = (select auth.uid()) and status = 'draft' and public.academic_can(id, null, 'manage_course'));

-- The college's administrators, and the teachers of the whole course (not of one section).
create or replace function private.academic_runs_course(p_course uuid) returns boolean
language sql stable security definer
set search_path = ''
as $$ select public.academic_can(p_course, null, 'manage_course') $$;

create or replace function public.academic_create_course(p_institution uuid, p_code text, p_title text, p_description text default null, p_department uuid default null,
                                                         p_term uuid default null, p_starts_on date default null, p_ends_on date default null, p_status text default 'draft')
returns uuid
language plpgsql security definer
set search_path = ''
as $$
declare
  m public.institution_memberships%rowtype;
  dept uuid := p_department;
  c uuid;
begin
  if not coalesce(p_institution in (select public.academic_my_institutions(array['institution_admin'])) or p_department in (select public.academic_managed_departments()), false) then
    select x.* into m from public.institution_memberships x join public.institutions i on i.id = x.institution_id
     where x.institution_id = p_institution and x.user_id = auth.uid() and x.role = 'faculty' and x.status = 'active' and i.status = 'approved';
    if m.id is null then perform private.academic_denied(); end if;
    if not (select teachers_create_courses from public.institutions where id = p_institution) then
      raise exception 'At this college only administrators add courses. Ask one of them.' using errcode = 'check_violation';
    end if;
    dept := coalesce(p_department, m.department_id);
    if m.department_id is not null and dept <> m.department_id then
      raise exception 'You can add courses to your own department only.' using errcode = 'check_violation';
    end if;
  end if;
  if dept is not null and not exists (select 1 from public.departments d where d.id = dept and d.institution_id = p_institution and d.status = 'active') then
    raise exception 'Choose a department of this college.' using errcode = 'check_violation';
  end if;
  if p_term is not null and not exists (select 1 from public.academic_terms t where t.id = p_term and t.institution_id = p_institution and t.status <> 'closed') then
    raise exception 'Choose a semester of this college that isn''t closed.' using errcode = 'check_violation';
  end if;
  if p_status is null or p_status not in ('draft', 'active') then raise exception 'A new course is a draft or active.' using errcode = 'check_violation'; end if;
  begin
    insert into public.courses (institution_id, department_id, term_id, code, title, description, starts_on, ends_on, status, created_by)
    values (p_institution, dept, p_term, btrim(p_code), btrim(p_title), nullif(btrim(p_description), ''), p_starts_on, p_ends_on, p_status, auth.uid()) returning id into c;
  exception when unique_violation then
    raise exception 'This code is already used by another course in that semester.' using errcode = 'unique_violation';
  end;
  if m.id is not null then
    insert into public.course_staff (institution_id, course_id, membership_id, role, assigned_by) values (p_institution, c, m.id, 'instructor', auth.uid());
  end if;
  return c;
end
$$;

-- Teachers of a whole course choose the other teachers too, not only its assistants.
do $$
declare
  body text := pg_get_functiondef('private.academic_assign_staff_impl(uuid, uuid, text, uuid, text[])'::regprocedure);
  a constant text := 'public.academic_can(p_course, p_section, ''manage_staff'')';
  b constant text := 'public.academic_can(s.course_id, s.section_id, ''manage_staff'')';
  u constant text := 'update public.course_staff set status = ''removed'' where id = s.id;';
begin
  if position(a in body) = 0 then raise exception 'academic_assign_staff is not the version of migration 27. Nothing was changed.'; end if;
  execute replace(body, a, a || ' or private.academic_runs_course(p_course)');
  body := pg_get_functiondef('public.academic_remove_staff(uuid)'::regprocedure);
  if position(b in body) = 0 or position(u in body) = 0 then raise exception 'academic_remove_staff is not the version of migration 27. Nothing was changed.'; end if;
  body := replace(body, b, b || ' or private.academic_runs_course(s.course_id)');
  execute replace(body, u, 'perform private.academic_keep_a_teacher(s.id);
  ' || u);
end $$;
-- Only an administrator leaves a course without a teacher.
create or replace function private.academic_keep_a_teacher(p_staff uuid) returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  s public.course_staff%rowtype;
begin
  select * into s from public.course_staff where id = p_staff;
  if s.role <> 'instructor' or s.section_id is not null or s.status <> 'active' or public.academic_can(s.course_id, null, 'manage_staff') then return; end if;
  -- One at a time per course, so that two teachers can't remove each other at the same moment.
  perform 1 from public.courses where id = s.course_id for update;
  if not exists (select 1 from public.course_staff x join public.institution_memberships m on m.id = x.membership_id
                  where x.course_id = s.course_id and x.id <> s.id and x.role = 'instructor' and x.section_id is null and x.status = 'active' and m.status = 'active') then
    raise exception 'A course needs at least one teacher. Add another one first.' using errcode = 'check_violation';
  end if;
end
$$;

-- ------------------------------------------------------------------ enrolment
create or replace function private.academic_section_full(p_section uuid) returns boolean
language sql stable security definer
set search_path = ''
as $$
  select coalesce((select (select count(*) from public.course_enrolments e where e.section_id = s.id and e.status in ('pending', 'active')) >= s.capacity
                     from public.course_sections s where s.id = p_section), false)
$$;
-- Whoever takes a new place needs an open section with room, in a course that isn't archived.
create or replace function private.academic_enrolment_place() returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  st text;
begin
  if new.status not in ('pending', 'active') or (tg_op = 'UPDATE' and old.status in ('pending', 'active') and new.section_id is not distinct from old.section_id) then return new; end if;
  if (select status from public.courses where id = new.course_id) = 'archived' then
    raise exception 'This course is archived. Nobody can be added to it.' using errcode = 'check_violation';
  end if;
  if new.section_id is not null then
    select status into st from public.course_sections where id = new.section_id and course_id = new.course_id for update;
    if st = 'archived' then raise exception 'This section is closed. Choose another one.' using errcode = 'check_violation'; end if;
    if private.academic_section_full(new.section_id) then raise exception 'This section is full.' using errcode = 'check_violation'; end if;
  end if;
  return new;
end
$$;
create trigger b_place before insert or update of status, section_id on public.course_enrolments for each row execute function private.academic_enrolment_place();

-- Joining with a code: a full section says so, and a stranger gets in only with an address of the college's own domain. Without
-- a domain on record there is nothing to check a stranger against, so the college invites them first.
do $$
declare
  body text := pg_get_functiondef('private.academic_join_course_impl(text)'::regprocedure);
  a constant text := 'select * into i from public.institutions where id = j.institution_id;';
  b constant text := 'if i.email_domain is not null and split_part(mail';
begin
  if length(body) - length(replace(body, a, '')) <> length(a) or length(body) - length(replace(body, b, '')) <> length(b) then
    raise exception 'academic_join_course is not the version of migration 29. Nothing was changed.';
  end if;
  body := replace(body, b, 'if i.email_domain is null then
      return jsonb_build_object(''status'', ''refused'', ''message'', ''Ask the college to invite you first. Then the code works.'');
    end if;
    ' || b);
  execute replace(body, a, a || $new$
  if private.academic_section_full(j.section_id)
     and not exists (select 1 from public.course_enrolments x join public.institution_memberships y on y.id = x.membership_id where x.course_id = j.course_id and y.user_id = uid) then
    return jsonb_build_object('status', 'refused', 'message', 'This section is full. Ask your teacher.');
  end if;$new$);
end $$;

-- Several students from the college's list. Each one is reported, and one that can't be enrolled doesn't stop the others.
create or replace function public.academic_enrol_students(p_course uuid, p_memberships uuid[], p_section uuid default null) returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  m uuid;
  n integer := 0;
  bad jsonb := '[]';
begin
  if not coalesce(public.academic_can(p_course, p_section, 'manage_enrolments'), false) then perform private.academic_denied(); end if;
  if coalesce(cardinality(p_memberships), 0) = 0 then raise exception 'Choose at least one student.' using errcode = 'check_violation'; end if;
  if cardinality(p_memberships) > 1000 then raise exception 'Enrol at most 1,000 students at a time.' using errcode = 'check_violation'; end if;
  foreach m in array p_memberships loop
    begin
      perform private.academic_enrol_student_impl(p_course, m, p_section);
      n := n + 1;
    exception when check_violation or insufficient_privilege then
      bad := bad || jsonb_build_object('id', m, 'message', sqlerrm);
    end;
  end loop;
  return jsonb_build_object('enrolled', n, 'refused', bad);
end
$$;

-- A pasted list or a file: one roll number or email address in a line. First a preview that changes nothing, then the enrolment.
create or replace function public.academic_enrol_list(p_course uuid, p_lines text[], p_section uuid default null, p_commit boolean default false) returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  c public.courses%rowtype;
  l text; key text; ids uuid[]; m public.institution_memberships%rowtype; e public.course_enrolments%rowtype;
  seen uuid[] := '{}';
  result text; why text;
  n integer := 0; ok integer := 0;
  report jsonb[] := '{}';
begin
  if not coalesce(public.academic_can(p_course, p_section, 'manage_enrolments'), false) then perform private.academic_denied(); end if;
  if coalesce(cardinality(p_lines), 0) = 0 then raise exception 'The list is empty.' using errcode = 'check_violation'; end if;
  if cardinality(p_lines) > 1000 then raise exception 'Enrol at most 1,000 students at a time.' using errcode = 'check_violation'; end if;
  select * into c from public.courses where id = p_course;
  foreach l in array p_lines loop
    n := n + 1; key := lower(btrim(l)); m := null; e := null; result := 'ready'; why := null;
    continue when coalesce(key, '') = '';
    ids := array(select x.id from public.institution_memberships x left join auth.users u on u.id = x.user_id
                  where x.institution_id = c.institution_id and x.role = 'student' and x.user_id is not null and x.status <> 'removed'
                    and (lower(btrim(x.roll_number)) = key or lower(u.email::text) = key) limit 2);
    if cardinality(ids) = 0 then result := 'error'; why := 'No student of the college has this roll number or email address.';
    elsif cardinality(ids) > 1 then result := 'error'; why := 'More than one student has this. Use the email address.';
    else
      select * into m from public.institution_memberships where id = ids[1];
      select * into e from public.course_enrolments where course_id = p_course and membership_id = m.id;
      if m.status <> 'active' then result := 'error'; why := 'The college has deactivated this student.';
      elsif m.id = any (seen) then result := 'duplicate'; why := 'This student is already in the list above.';
      elsif e.status = 'active' and (p_section is null or e.section_id is not distinct from p_section) then result := 'duplicate'; why := 'Already enrolled.';
      elsif e.status = 'active' then why := 'Moves to this section.'; end if;
      seen := seen || m.id;
    end if;
    if result = 'ready' then
      if p_commit then
        begin
          perform private.academic_enrol_student_impl(p_course, m.id, p_section);
          result := 'enrolled'; ok := ok + 1;
        exception when check_violation or insufficient_privilege then result := 'error'; why := sqlerrm;
        end;
      else ok := ok + 1; end if;
    end if;
    report := report || jsonb_build_object('line', n, 'text', left(l, 254), 'name', m.display_name, 'result', result, 'message', why);
  end loop;
  return jsonb_build_object('committed', coalesce(p_commit, false), 'ready', ok, 'total', cardinality(report), 'rows', to_jsonb(report));
end
$$;

-- Approves, removes or moves several students at once: all of them, or none.
create or replace function public.academic_update_enrolments(p_enrolments uuid[], p_status text default null, p_section uuid default null) returns integer
language plpgsql security definer
set search_path = ''
as $$
declare
  e uuid;
begin
  if coalesce(cardinality(p_enrolments), 0) not between 1 and 1000 then raise exception 'Choose between 1 and 1,000 students.' using errcode = 'check_violation'; end if;
  if p_status is not null and p_status not in ('active', 'completed', 'withdrawn', 'removed') then raise exception 'This status doesn''t exist.' using errcode = 'check_violation'; end if;
  foreach e in array p_enrolments loop
    perform private.academic_update_enrolment_impl(e, p_status, p_section);
  end loop;
  return cardinality(p_enrolments);
end
$$;

-- ------------------------------------------------------------------ topics, files, code
create table public.course_topics (
  id             uuid primary key default gen_random_uuid(),
  institution_id uuid not null,
  course_id      uuid not null,
  title          text not null check (char_length(btrim(title)) between 1 and 200),
  description    text check (char_length(description) <= 5000),
  position       integer not null default 0 check (position between 0 and 10000),
  -- Students see nothing of an unpublished topic, whatever the state of the materials in it.
  status         text not null default 'draft' check (status in ('draft', 'published')),
  published_at   timestamptz,
  created_by     uuid default auth.uid() references auth.users (id) on delete set null,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  unique (course_id, id),
  foreign key (institution_id, course_id) references public.courses (institution_id, id) on delete cascade
);
create index course_topics_course on public.course_topics (course_id, position);
create index course_topics_institution on public.course_topics (institution_id);
create index course_topics_created_by on public.course_topics (created_by);

alter table public.course_announcements add column published_at timestamptz;
alter table public.course_resources
  add column topic_id uuid,
  -- What it is and what to do with it. The text of a note and the code itself are in body.
  add column description text check (char_length(description) <= 5000),
  add column category text check (category in ('lecture_notes', 'reading', 'presentation', 'image', 'code_example', 'source_file', 'testbench', 'practice', 'other')),
  -- For a file: its place in the bucket course-files, its name for people, and what storage says about it.
  add column file_path text,
  add column file_name text check (char_length(file_name) between 1 and 200 and file_name !~ '[/\\[:cntrl:]]'),
  add column file_size bigint,
  add column mime_type text,
  add column published_at timestamptz,
  add foreign key (course_id, topic_id) references public.course_topics (course_id, id) on delete set null (topic_id),
  drop constraint course_resources_kind_check,
  add constraint course_resources_kind_check check (kind in ('note', 'link', 'lesson', 'file', 'code')),
  drop constraint course_resources_content,
  add constraint course_resources_content check (case kind when 'note' then body is not null when 'link' then url is not null when 'lesson' then lesson_id is not null
                                                            when 'file' then file_path is not null and file_name is not null else body is not null and file_name is not null end),
  add constraint course_resources_file check ((kind = 'file') = (file_path is not null) and (file_path is null or (split_part(file_path, '/', 1) = course_id::text and file_path ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}\.[a-z0-9]{1,5}$')));
create unique index course_resources_file_path on public.course_resources (file_path) where file_path is not null;
create index course_resources_topic on public.course_resources (topic_id) where topic_id is not null;
grant insert (topic_id, description, category, file_path, file_name), update (topic_id, description, category, file_path, file_name) on public.course_resources to authenticated;
update public.course_announcements set published_at = coalesce(publish_at, updated_at) where status = 'published';
update public.course_resources set published_at = updated_at where status = 'published';

create trigger a_scope before insert on public.course_topics for each row execute function private.academic_scope_from_course();
create trigger z_touch before update on public.course_topics for each row execute function public.touch_updated_at();
create trigger zz_rate_limit before insert on public.course_topics for each row execute function private.rate_limit_insert('300', '3600');
create trigger zz_audit after insert or update or delete on public.course_topics for each row execute function private.academic_audit('id', 'title', 'status');
create trigger zz_audit after insert or update or delete on public.course_announcements for each row execute function private.academic_audit('id', 'title', 'section_id', 'status');
create trigger zz_audit after insert or update or delete on public.course_resources for each row execute function private.academic_audit('id', 'title', 'section_id', 'topic_id', 'status', 'file_name');

create or replace function private.academic_published_at() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.status = 'published' and (tg_op = 'INSERT' or old.status <> 'published') then new.published_at := now(); end if;
  return new;
end
$$;
create trigger b_published before insert or update of status on public.course_topics for each row execute function private.academic_published_at();
create trigger b_published before insert or update of status on public.course_announcements for each row execute function private.academic_published_at();
create trigger b_published before insert or update of status on public.course_resources for each row execute function private.academic_published_at();

-- A file is attached only once it is in the course's folder. Size and type come from storage, not from the browser.
create or replace function private.academic_resource_file() returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  meta jsonb;
begin
  if tg_op = 'UPDATE' and new.file_path is not distinct from old.file_path then return new; end if;
  new.file_size := null; new.mime_type := null;
  if new.file_path is not null then
    select coalesce(o.metadata, '{}') into meta from storage.objects o where o.bucket_id = 'course-files' and o.name = new.file_path;
    if meta is null then raise exception 'The file isn''t there. Upload it again.' using errcode = 'check_violation'; end if;
    new.file_size := (meta ->> 'size')::bigint; new.mime_type := meta ->> 'mimetype';
  end if;
  return new;
end
$$;
create trigger b_file before insert or update of file_path on public.course_resources for each row execute function private.academic_resource_file();

-- Materials of a deleted topic stay in the course. If students couldn't see the topic, they mustn't see them now either.
create or replace function private.academic_topic_deleted() returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  if old.status <> 'published' then update public.course_resources set status = 'draft' where topic_id = old.id and status = 'published'; end if;
  return old;
end
$$;
create trigger b_hide before delete on public.course_topics for each row execute function private.academic_topic_deleted();

create or replace function public.academic_order_topics(p_course uuid, p_topics uuid[]) returns void
language plpgsql security definer
set search_path = ''
as $$
begin
  if not coalesce(public.academic_can(p_course, null, 'manage_resources'), false) then perform private.academic_denied(); end if;
  update public.course_topics t set position = x.n from unnest(p_topics[1:1000]) with ordinality x (id, n) where t.id = x.id and t.course_id = p_course and t.position <> x.n;
end
$$;

-- What a student has marked as done.
create table public.course_resource_progress (
  enrolment_id   uuid not null,
  resource_id    uuid not null references public.course_resources (id) on delete cascade,
  institution_id uuid not null,
  course_id      uuid not null,
  done_at        timestamptz not null default now(),
  primary key (enrolment_id, resource_id),
  foreign key (course_id, enrolment_id) references public.course_enrolments (course_id, id) on delete cascade
);
create index course_resource_progress_resource on public.course_resource_progress (resource_id);
create index course_resource_progress_course on public.course_resource_progress (course_id);
create trigger a_scope before insert on public.course_resource_progress for each row execute function private.academic_scope_from_course();

-- The published materials the caller can see as a student, each with the enrolment it belongs to.
create or replace function private.academic_my_materials() returns table (enrolment_id uuid, course_id uuid, resource_id uuid)
language sql stable security definer
set search_path = ''
as $$
  select e.id, r.course_id, r.id
    from private.academic_my_enrolment_rows() e
    join public.course_resources r on r.course_id = e.course_id and r.status = 'published' and (r.section_id is null or r.section_id = e.section_id)
    left join public.course_topics t on t.id = r.topic_id
   where r.topic_id is null or t.status = 'published'
$$;
create or replace function public.academic_mark_resource(p_resource uuid, p_done boolean default true) returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  v record;
begin
  select * into v from private.academic_my_materials() where resource_id = p_resource limit 1;
  if v.resource_id is null then perform private.academic_denied(); end if;
  if p_done then
    insert into public.course_resource_progress (enrolment_id, resource_id, institution_id, course_id) values (v.enrolment_id, v.resource_id, null, v.course_id) on conflict do nothing;
  else
    delete from public.course_resource_progress where enrolment_id = v.enrolment_id and resource_id = v.resource_id;
  end if;
end
$$;

do $$
declare t text;
begin
  foreach t in array array['course_topics', 'course_resource_progress'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
  end loop;
end $$;
grant insert (id, institution_id, course_id, title, description, position, status), update (title, description, position, status), delete on public.course_topics to authenticated;

create policy "topics: staff read" on public.course_topics for select to authenticated using (course_id in (select public.academic_courses_with('view')));
create policy "topics: students read published ones" on public.course_topics for select to authenticated using (status = 'published' and course_id in (select public.academic_my_courses()));
create policy "topics: permitted staff add" on public.course_topics for insert to authenticated with check (public.academic_can(course_id, null, 'manage_resources'));
create policy "topics: permitted staff update" on public.course_topics for update to authenticated
  using (public.academic_can(course_id, null, 'manage_resources')) with check (public.academic_can(course_id, null, 'manage_resources'));
create policy "topics: permitted staff delete" on public.course_topics for delete to authenticated using (public.academic_can(course_id, null, 'manage_resources'));

create policy "progress: own" on public.course_resource_progress for select to authenticated using (enrolment_id in (select public.academic_my_enrolments()));
create policy "progress: staff read their students" on public.course_resource_progress for select to authenticated using (enrolment_id in (select public.academic_enrolments_with('view_students')));

-- Tighter than before: nothing out of an unpublished topic. (The policy of course_topics answers whether the topic is visible.)
drop policy "resources: students read published ones" on public.course_resources;
create policy "resources: students read published ones" on public.course_resources for select to authenticated
  using (status = 'published' and course_id in (select public.academic_my_courses()) and (section_id is null or section_id in (select public.academic_my_sections()))
         and (topic_id is null or topic_id in (select t.id from public.course_topics t where t.status = 'published')));

-- ------------------------------------------------------------------ course files
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  ('course-files', 'course-files', false, 26214400, array[
    'application/pdf', 'image/png', 'image/jpeg', 'image/webp', 'image/gif', 'text/plain', 'text/csv', 'application/zip',
    'application/vnd.ms-powerpoint', 'application/vnd.openxmlformats-officedocument.presentationml.presentation', 'application/vnd.oasis.opendocument.presentation',
    'application/msword', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'application/vnd.oasis.opendocument.text',
    'application/vnd.ms-excel', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'application/vnd.oasis.opendocument.spreadsheet'])
on conflict (id) do nothing;

-- <course id>/<random>.<ending>. New files: by whoever may add materials to the course, up to 500 files and 500 MB in one course.
-- Deleting: by whoever may change the material the file belongs to, or, while it belongs to none, by whoever uploaded it.
create or replace function public.academic_may_write_course_file(p_path text, p_owner uuid, p_new boolean) returns boolean
language plpgsql stable security definer
set search_path = ''
as $$
declare
  c uuid;
  r public.course_resources%rowtype;
begin
  if p_path is null or p_path !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f-]{36}\.[a-z0-9]{1,5}$' then return false; end if;
  c := split_part(p_path, '/', 1)::uuid;
  if p_new then
    return (c in (select public.academic_courses_with('manage_resources')) or private.academic_runs_course(c))
       and (select count(*) < 500 and coalesce(sum((o.metadata ->> 'size')::bigint), 0) < 524288000 from storage.objects o where o.bucket_id = 'course-files' and split_part(o.name, '/', 1) = c::text);
  end if;
  select * into r from public.course_resources where file_path = p_path;
  if r.id is not null then return public.academic_can(r.course_id, r.section_id, 'manage_resources'); end if;
  return coalesce(p_owner = auth.uid(), false) or private.academic_runs_course(c);
end
$$;
-- Whoever may see the material or the course sees its file or picture: the rules of those tables answer here.
create policy "course files: whoever sees the material reads" on storage.objects for select to authenticated
  using (bucket_id = 'course-files' and (name in (select r.file_path from public.course_resources r where r.file_path is not null) or name in (select c.thumbnail_path from public.courses c where c.thumbnail_path is not null)
         or public.academic_may_write_course_file(name, owner, false)));
create policy "course files: permitted staff upload" on storage.objects for insert to authenticated
  with check (bucket_id = 'course-files' and public.academic_may_write_course_file(name, null, true));
create policy "course files: permitted staff delete" on storage.objects for delete to authenticated
  using (bucket_id = 'course-files' and public.academic_may_write_course_file(name, owner, false));

-- ------------------------------------------------------------------ what a page needs to know
-- What the caller may do in a course: for the whole course, and for single sections. The pages show buttons by it; the rules above decide.
create or replace function public.academic_course_rights(p_course uuid) returns jsonb
language sql stable security definer
set search_path = ''
as $$
  with cap as (select unnest(array['view', 'view_students', 'manage_enrolments', 'manage_announcements', 'manage_resources', 'manage_course', 'assign_assistants', 'manage_staff']) as c)
  select jsonb_build_object(
    'course', (select coalesce(jsonb_agg(c), '[]') from cap where public.academic_can(p_course, null, c) or (c = 'manage_staff' and private.academic_runs_course(p_course))),
    'sections', (select coalesce(jsonb_object_agg(s.id, (select coalesce(jsonb_agg(c), '[]') from cap where public.academic_can(p_course, s.id, c))), '{}') from public.course_sections s
                  where s.course_id = p_course and p_course in (select public.academic_courses_with('view'))),
    'admin', exists (select 1 from private.academic_managed_courses() c where c = p_course),
    'student', p_course in (select public.academic_my_courses()))
$$;

-- Names of a course's teachers, for everybody who can see the course. For a student: those of their own section and of the whole course.
create or replace function private.academic_teacher_names(p_course uuid, p_section uuid default null) returns jsonb
language sql stable security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(distinct m.display_name), '[]') from public.course_staff s join public.institution_memberships m on m.id = s.membership_id
   where s.course_id = p_course and s.role = 'instructor' and s.status = 'active' and m.status = 'active' and m.display_name is not null
     and (p_section is null or s.section_id is null or s.section_id = p_section)
$$;

-- The courses the caller teaches, assists in or administers.
create or replace function public.academic_list_courses(p_institution uuid default null, p_status text default null, p_term uuid default null, p_department uuid default null,
                                                         p_search text default null, p_limit integer default 50, p_offset integer default 0)
returns jsonb
language sql stable security definer
set search_path = ''
as $$
  with hit as (
    select c.*, i.name as institution, d.name as department, t.name as term, t.academic_year
      from public.courses c join public.institutions i on i.id = c.institution_id
      left join public.departments d on d.id = c.department_id left join public.academic_terms t on t.id = c.term_id
     where c.id in (select public.academic_courses_with('view')) and i.status = 'approved'
       and (p_institution is null or c.institution_id = p_institution) and (p_status is null or c.status = p_status)
       and (p_term is null or c.term_id = p_term) and (p_department is null or c.department_id = p_department)
       and (nullif(btrim(p_search), '') is null or position(lower(btrim(p_search)) in lower(c.code || ' ' || c.title)) > 0)
  )
  select jsonb_build_object('total', (select count(*) from hit), 'rows', coalesce((select jsonb_agg(jsonb_build_object(
      'id', h.id, 'code', h.code, 'title', h.title, 'status', h.status, 'institution_id', h.institution_id, 'institution', h.institution, 'department', h.department,
      'term', h.term, 'academic_year', h.academic_year, 'thumbnail_path', h.thumbnail_path, 'teachers', private.academic_teacher_names(h.id),
      'sections', (select count(*) from public.course_sections s where s.course_id = h.id and s.status = 'active'),
      'students', (select count(*) from public.course_enrolments e where e.course_id = h.id and e.status = 'active'),
      'requests', (select count(*) from public.course_enrolments e where e.course_id = h.id and e.status = 'pending' and e.id in (select public.academic_enrolments_with('manage_enrolments')))) order by h.created_at desc, h.id)
    from (select * from hit order by created_at desc, id limit least(greatest(p_limit, 1), 200) offset greatest(p_offset, 0)) h), '[]'))
$$;

-- The numbers of a course, for its staff. Somebody who teaches one section gets the numbers of that section's students.
create or replace function public.academic_course_overview(p_course uuid) returns jsonb
language plpgsql stable security definer
set search_path = ''
as $$
begin
  if p_course is null or p_course not in (select public.academic_courses_with('view')) then perform private.academic_denied(); end if;
  return (with mine as (select e.* from public.course_enrolments e where e.course_id = p_course and e.id in (select public.academic_enrolments_with('view_students')))
  select jsonb_build_object(
    'sections', (select count(*) from public.course_sections where course_id = p_course and status = 'active'),
    'teachers', (select count(distinct s.membership_id) from public.course_staff s join public.institution_memberships m on m.id = s.membership_id where s.course_id = p_course and s.status = 'active' and m.status = 'active'),
    'students', (select count(*) from mine where status = 'active'),
    'requests', (select count(*) from mine where status = 'pending'),
    'topics', (select count(*) from public.course_topics where course_id = p_course),
    'materials', (select count(*) from public.course_resources where course_id = p_course and status = 'published'),
    'announcements', (select count(*) from public.course_announcements where course_id = p_course and status = 'published')));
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
    when 'course_sections' then (select name from public.course_sections where id = p_id)
    when 'course_staff' then (select coalesce(m.display_name, m.roll_number) from public.course_staff s join public.institution_memberships m on m.id = s.membership_id where s.id = p_id)
    when 'course_enrolments' then (select coalesce(m.display_name, m.roll_number) from public.course_enrolments e join public.institution_memberships m on m.id = e.membership_id where e.id = p_id)
    when 'course_topics' then (select title from public.course_topics where id = p_id)
    when 'course_announcements' then (select title from public.course_announcements where id = p_id)
    when 'course_resources' then (select title from public.course_resources where id = p_id)
  end
$$;
create or replace function public.academic_course_activity(p_course uuid, p_before bigint default null, p_limit integer default 30) returns jsonb
language plpgsql stable security definer
set search_path = ''
as $$
declare
  inst uuid := (select institution_id from public.courses where id = p_course);
begin
  if inst is null or not private.academic_runs_course(p_course) then perform private.academic_denied(); end if;
  return (
    select coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'at', a.occurred_at, 'action', a.action, 'entity', a.entity, 'detail', a.detail,
             'about', coalesce(private.academic_label(a.entity, a.entity_id), a.detail -> 'old' ->> 'title', a.detail -> 'old' ->> 'name'),
             'actor', case when a.actor_id is null then null when a.actor_id = auth.uid() then 'You'
                           else (select m.display_name from public.institution_memberships m where m.institution_id = inst and m.user_id = a.actor_id and m.display_name is not null order by m.created_at limit 1) end)
             order by a.id desc), '[]')
      from (select * from public.academic_audit_log l where l.course_id = p_course and (p_before is null or l.id < p_before) order by l.id desc limit least(greatest(p_limit, 1), 100)) a);
end
$$;

-- The students of a course the caller may see, with their addresses.
create or replace function public.academic_list_enrolments(p_course uuid, p_section uuid default null, p_status text default null, p_search text default null, p_limit integer default 50, p_offset integer default 0)
returns jsonb
language plpgsql stable security definer
set search_path = ''
as $$
declare
  q text := lower(nullif(btrim(p_search), ''));
begin
  if p_course is null or p_course not in (select public.academic_courses_with('view_students')) then perform private.academic_denied(); end if;
  return (
    with hit as (
      select e.*, m.display_name, m.roll_number, m.status as member_status, u.email::text as email, s.name as section, lower(coalesce(m.roll_number, m.display_name, u.email::text, '')) as sort
        from public.course_enrolments e join public.institution_memberships m on m.id = e.membership_id
        left join auth.users u on u.id = m.user_id left join public.course_sections s on s.id = e.section_id
       where e.course_id = p_course and e.id in (select public.academic_enrolments_with('view_students'))
         and (p_section is null or e.section_id = p_section) and (p_status is null or e.status = p_status)
         and (q is null or position(q in lower(concat_ws(' ', m.display_name, m.roll_number, u.email::text))) > 0)
    )
    select jsonb_build_object('total', (select count(*) from hit), 'rows', coalesce((select jsonb_agg(jsonb_build_object(
        'id', h.id, 'name', h.display_name, 'roll_number', h.roll_number, 'email', h.email, 'section_id', h.section_id, 'section', h.section, 'status', h.status, 'source', h.source,
        'enrolled_at', h.created_at, 'member_active', h.member_status = 'active',
        'done', (select count(*) from public.course_resource_progress p where p.enrolment_id = h.id)) order by h.sort, h.id)
      from (select * from hit order by sort, id limit least(greatest(p_limit, 1), 200) offset greatest(p_offset, 0)) h), '[]')));
end
$$;

create or replace function public.academic_list_course_staff(p_course uuid) returns jsonb
language plpgsql stable security definer
set search_path = ''
as $$
begin
  if p_course is null or p_course not in (select public.academic_courses_with('view')) then perform private.academic_denied(); end if;
  return (
    select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'membership_id', s.membership_id, 'name', m.display_name, 'email', u.email::text, 'role', s.role, 'section_id', s.section_id, 'section', x.name,
             'permissions', s.permissions, 'member_active', m.status = 'active', 'is_me', m.user_id is not distinct from auth.uid()) order by s.role, x.name nulls first, m.display_name), '[]')
      from public.course_staff s join public.institution_memberships m on m.id = s.membership_id left join auth.users u on u.id = m.user_id left join public.course_sections x on x.id = s.section_id
     where s.course_id = p_course and s.status = 'active');
end
$$;

-- The college's people a teacher can choose from. For students: name, roll number, department and year. An address isn't shown before
-- the student is in the course, but searching for a whole address finds its owner.
create or replace function public.academic_course_directory(p_course uuid, p_role text, p_section uuid default null, p_search text default null, p_department uuid default null,
                                                           p_academic_year text default null, p_limit integer default 50, p_offset integer default 0)
returns jsonb
language plpgsql stable security definer
set search_path = ''
as $$
declare
  inst uuid := (select institution_id from public.courses where id = p_course);
  q text := lower(nullif(btrim(p_search), ''));
begin
  if not coalesce(case p_role when 'student' then public.academic_can(p_course, p_section, 'manage_enrolments')
                              when 'faculty' then private.academic_runs_course(p_course)
                              when 'teaching_assistant' then public.academic_can(p_course, p_section, 'assign_assistants') end, false) then perform private.academic_denied(); end if;
  return (
    with hit as (
      select m.id, m.display_name, m.roll_number, m.academic_year, d.name as department, u.email::text as email, e.status as enrolment, x.name as section,
             lower(coalesce(m.roll_number, m.display_name, '')) as sort
        from public.institution_memberships m join auth.users u on u.id = m.user_id left join public.departments d on d.id = m.department_id
        left join public.course_enrolments e on e.course_id = p_course and e.membership_id = m.id left join public.course_sections x on x.id = e.section_id
       where m.institution_id = inst and m.role = p_role and m.status = 'active'
         and (p_department is null or m.department_id = p_department) and (p_academic_year is null or m.academic_year = p_academic_year)
         and (q is null or position(q in lower(concat_ws(' ', m.display_name, m.roll_number))) > 0 or lower(u.email::text) = q or (p_role <> 'student' and position(q in lower(u.email::text)) > 0))
    )
    select jsonb_build_object('total', (select count(*) from hit), 'rows', coalesce((select jsonb_agg(jsonb_build_object('id', h.id, 'name', h.display_name, 'roll_number', h.roll_number,
        'academic_year', h.academic_year, 'department', h.department, 'email', case when p_role = 'student' then private.academic_masked_email(h.email) else h.email end,
        'enrolment', h.enrolment, 'section', h.section) order by h.sort, h.id)
      from (select * from hit order by sort, id limit least(greatest(p_limit, 1), 200) offset greatest(p_offset, 0)) h), '[]')));
end
$$;

-- ------------------------------------------------------------------ the student's dashboard
-- As the caller, so Row Level Security picks the announcements, materials, assignments, quizzes and exams.
create or replace function public.academic_student_items(p_course uuid default null) returns jsonb
language sql stable security invoker
set search_path = ''
as $$
  with mine as (select x as id from public.academic_my_courses() x where p_course is null or x = p_course),
  due as (
    select a.id, 'assignment' as kind, a.course_id, a.title, a.due_at as at from public.assignments a
     where a.course_id in (select id from mine) and a.status = 'published' and (a.available_from is null or a.available_from <= now()) and a.due_at > now()
    union all
    select a.id, a.kind, a.course_id, a.title, case when a.opens_at > now() then a.opens_at else a.closes_at end from public.assessments a
     where a.course_id in (select id from mine) and a.status = 'published' and (a.opens_at > now() or a.closes_at > now())
  )
  select jsonb_build_object(
    'announcements', (select coalesce(jsonb_agg(to_jsonb(x) order by x.at desc), '[]') from (
        select n.id, n.course_id, n.title, n.body, greatest(n.published_at, n.publish_at) as at from public.course_announcements n
         where n.course_id in (select id from mine) and n.status = 'published' and (n.publish_at is null or n.publish_at <= now())
           and (n.section_id is null or n.section_id in (select public.academic_my_sections())) order by at desc limit 10) x),
    'materials', (select coalesce(jsonb_agg(to_jsonb(x) order by x.at desc), '[]') from (
        select r.id, r.course_id, r.title, r.kind, r.category, r.published_at as at from public.course_resources r
         where r.course_id in (select id from mine) and r.status = 'published' and (r.section_id is null or r.section_id in (select public.academic_my_sections()))
           and (r.topic_id is null or r.topic_id in (select t.id from public.course_topics t where t.status = 'published')) order by r.published_at desc limit 10) x),
    'upcoming', (select coalesce(jsonb_agg(to_jsonb(x) order by x.at), '[]') from (select * from due where at is not null order by at limit 20) x))
$$;
-- The caller's courses as a student, with the section, the teachers and how much of the published material is marked as done.
create or replace function public.academic_student_courses() returns jsonb
language sql stable security definer
set search_path = ''
as $$
  with done as (select v.course_id, count(*) as total, count(p.resource_id) as done from private.academic_my_materials() v
                  left join public.course_resource_progress p on p.enrolment_id = v.enrolment_id and p.resource_id = v.resource_id group by v.course_id)
  select jsonb_build_object(
    'courses', (select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'code', c.code, 'title', c.title, 'status', c.status, 'institution', i.name, 'term', t.name, 'academic_year', t.academic_year,
        'thumbnail_path', c.thumbnail_path, 'teachers', private.academic_teacher_names(c.id, e.section_id), 'section', s.name, 'room', s.room, 'schedule', s.schedule, 'enrolment', e.status,
        'total', coalesce(d.total, 0), 'done', coalesce(d.done, 0)) order by (c.status = 'archived'), c.title), '[]')
      from private.academic_my_enrolment_rows() e join public.courses c on c.id = e.course_id join public.institutions i on i.id = c.institution_id
      left join public.academic_terms t on t.id = c.term_id left join public.course_sections s on s.id = e.section_id left join done d on d.course_id = c.id),
    'waiting', (select coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'code', c.code, 'title', c.title, 'institution', i.name, 'asked_at', e.created_at) order by e.created_at), '[]')
      from public.course_enrolments e join public.institution_memberships m on m.id = e.membership_id join public.courses c on c.id = e.course_id join public.institutions i on i.id = e.institution_id
     where m.user_id = auth.uid() and m.status = 'active' and e.status = 'pending' and i.status = 'approved'))
$$;

-- ------------------------------------------------------------------ notifications
alter table public.notifications drop constraint notifications_kind_check, add constraint notifications_kind_check check (kind in (
  'invitation', 'invitation_accepted', 'invitation_declined', 'membership_added', 'membership_changed', 'college_approved', 'college_rejected', 'college_suspended',
  'course_enrolled', 'course_removed', 'course_staff'));
-- On the site only, never by email: a whole class can be enrolled at once.
create or replace function private.academic_notify_course() returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  c public.courses%rowtype;
  who uuid := (select user_id from public.institution_memberships where id = new.membership_id);
begin
  if tg_op = 'UPDATE' and new.status = old.status then return null; end if;
  select * into c from public.courses where id = new.course_id;
  if tg_table_name = 'course_staff' then
    if new.status = 'active' then
      perform private.academic_notify(who, 'course_staff', new.institution_id, jsonb_build_object('course', c.code || ' ' || c.title, 'course_id', c.id, 'role', case new.role when 'instructor' then 'faculty' else new.role end), false);
    end if;
  elsif new.status = 'active' then
    -- Of a draft students see nothing yet.
    if c.status = 'active' then perform private.academic_notify(who, 'course_enrolled', new.institution_id, jsonb_build_object('course', c.code || ' ' || c.title, 'course_id', c.id), false); end if;
  elsif tg_op = 'UPDATE' and new.status in ('removed', 'withdrawn') and c.status = 'active' then
    perform private.academic_notify(who, 'course_removed', new.institution_id, jsonb_build_object('course', c.code || ' ' || c.title, 'request', old.status = 'pending'), false);
  end if;
  return null;
end
$$;
create trigger zz_notify after insert or update of status on public.course_enrolments for each row execute function private.academic_notify_course();
create trigger zz_notify after insert or update of status on public.course_staff for each row execute function private.academic_notify_course();

-- ------------------------------------------------------------------ personal data export: the same, with what was marked as done
do $$
declare
  body text := pg_get_functiondef('public.academic_export_my_data()'::regprocedure);
  spot constant text := '''enrolments'', (select';
begin
  if position(spot in body) = 0 then raise exception 'academic_export_my_data is not the version of migration 29. Nothing was changed.'; end if;
  execute replace(body, spot, '''materials_done'', (select coalesce(jsonb_agg(to_jsonb(x)), ''[]'') from public.course_resource_progress x where x.enrolment_id = any (mine)),
    ' || spot);
end $$;

-- ------------------------------------------------------------------ rights
do $$
declare
  f text;
  slow constant text := 'Too many requests in a short time. Please wait a few minutes and try again.';
begin
  foreach f in array array[
    'public.academic_create_course(uuid, text, text, text, uuid, uuid, date, date, text)', 'public.academic_enrol_students(uuid, uuid[], uuid)',
    'public.academic_enrol_list(uuid, text[], uuid, boolean)', 'public.academic_update_enrolments(uuid[], text, uuid)', 'public.academic_order_topics(uuid, uuid[])',
    'public.academic_mark_resource(uuid, boolean)', 'public.academic_may_write_course_file(text, uuid, boolean)', 'public.academic_course_rights(uuid)',
    'public.academic_list_courses(uuid, text, uuid, uuid, text, integer, integer)', 'public.academic_course_overview(uuid)', 'public.academic_course_activity(uuid, bigint, integer)',
    'public.academic_list_enrolments(uuid, uuid, text, text, integer, integer)', 'public.academic_list_course_staff(uuid)',
    'public.academic_course_directory(uuid, text, uuid, text, uuid, text, integer, integer)', 'public.academic_student_items(uuid)', 'public.academic_student_courses()'
  ] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
  perform private.add_rate_limit('public.academic_create_course(uuid, text, text, text, uuid, uuid, date, date, text)'::regprocedure, 'user', 60, 3600, slow);
  perform private.add_rate_limit('public.academic_enrol_students(uuid, uuid[], uuid)'::regprocedure, 'user', 120, 3600, slow);
  perform private.add_rate_limit('public.academic_enrol_list(uuid, text[], uuid, boolean)'::regprocedure, 'user', 120, 3600, slow);
  perform private.add_rate_limit('public.academic_update_enrolments(uuid[], text, uuid)'::regprocedure, 'user', 600, 3600, slow);
  perform private.add_rate_limit('public.academic_mark_resource(uuid, boolean)'::regprocedure, 'user', 2000, 3600, slow);
end $$;
revoke all on all functions in schema private from public, anon, authenticated;
