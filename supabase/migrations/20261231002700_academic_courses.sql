-- Academic platform, part 2 of 3 (migration 27): courses, sections, course staff, enrolments, join codes, announcements, resources.
-- Needs part 1 (26). See docs/ACADEMIC_PLATFORM.md. Nothing outside the academic tables is touched.

do $$
begin
  if to_regclass('public.institution_memberships') is null then
    raise exception 'Run 20261231002600_academic_institutions.sql (migration 26) before this file.';
  end if;
  if to_regclass('public.courses') is not null then
    raise exception 'The course tables are already here. Nothing was changed.';
  end if;
end $$;

-- ------------------------------------------------------------------ courses and sections
create table public.courses (
  id             uuid primary key default gen_random_uuid(),
  institution_id uuid not null references public.institutions (id),
  department_id  uuid,
  term_id        uuid,
  code           text not null check (code ~ '^[A-Za-z0-9][A-Za-z0-9 ./&_-]{0,29}$'),
  title          text not null check (char_length(btrim(title)) between 2 and 200),
  description    text check (char_length(description) <= 5000),
  -- Students see nothing of a draft. An archived course stays readable but nothing can be handed in.
  status         text not null default 'draft' check (status in ('draft', 'active', 'archived')),
  created_by     uuid default auth.uid() references auth.users (id) on delete set null,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  unique (institution_id, id),
  foreign key (institution_id, department_id) references public.departments (institution_id, id),
  foreign key (institution_id, term_id) references public.academic_terms (institution_id, id)
);
create unique index courses_code on public.courses
  (institution_id, coalesce(term_id, '00000000-0000-0000-0000-000000000000'::uuid), lower(code));
create index courses_department on public.courses (department_id) where department_id is not null;
create index courses_term on public.courses (term_id) where term_id is not null;
create index courses_created_by on public.courses (created_by);

create table public.course_sections (
  id             uuid primary key default gen_random_uuid(),
  institution_id uuid not null,
  course_id      uuid not null,
  name           text not null check (char_length(btrim(name)) between 1 and 80),
  room           text check (char_length(room) <= 120),
  capacity       integer check (capacity between 1 and 2000),
  status         text not null default 'active' check (status in ('active', 'archived')),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  unique (course_id, id),
  foreign key (institution_id, course_id) references public.courses (institution_id, id) on delete cascade
);
create unique index course_sections_name on public.course_sections (course_id, lower(btrim(name)));
create index course_sections_institution on public.course_sections (institution_id);

-- ------------------------------------------------------------------ course staff
-- section_id empty = the whole course. An instructor may do everything in their course (or section). A teaching assistant may
-- do only what is listed in permissions.
create table public.course_staff (
  id             uuid primary key default gen_random_uuid(),
  institution_id uuid not null,
  course_id      uuid not null,
  section_id     uuid,
  membership_id  uuid not null,
  role           text not null check (role in ('instructor', 'teaching_assistant')),
  permissions    text[] not null default '{}' check (permissions <@ array['view_students', 'manage_enrolments', 'manage_announcements', 'manage_resources', 'manage_activities', 'grade']),
  status         text not null default 'active' check (status in ('active', 'removed')),
  assigned_by    uuid references auth.users (id) on delete set null,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  foreign key (institution_id, course_id) references public.courses (institution_id, id) on delete cascade,
  foreign key (course_id, section_id) references public.course_sections (course_id, id) on delete cascade,
  foreign key (institution_id, membership_id) references public.institution_memberships (institution_id, id),
  constraint course_staff_instructor_permissions check (role = 'teaching_assistant' or permissions = '{}')
);
create unique index course_staff_once on public.course_staff (course_id, membership_id, coalesce(section_id, '00000000-0000-0000-0000-000000000000'::uuid));
create index course_staff_membership on public.course_staff (membership_id, status);
create index course_staff_section on public.course_staff (section_id) where section_id is not null;
create index course_staff_institution on public.course_staff (institution_id);
create index course_staff_assigned_by on public.course_staff (assigned_by);

-- ------------------------------------------------------------------ enrolments
-- A student's submissions, attempts and marks point at this row, never at a user id sent by a browser.
create table public.course_enrolments (
  id             uuid primary key default gen_random_uuid(),
  institution_id uuid not null,
  course_id      uuid not null,
  section_id     uuid,
  membership_id  uuid not null,
  status         text not null default 'active' check (status in ('pending', 'active', 'completed', 'withdrawn', 'removed')),
  source         text not null default 'staff' check (source in ('staff', 'join_code')),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  unique (course_id, id),
  unique (course_id, membership_id),
  -- Not "on delete cascade": a course with students can't be deleted, only archived.
  foreign key (institution_id, course_id) references public.courses (institution_id, id),
  foreign key (course_id, section_id) references public.course_sections (course_id, id),
  foreign key (institution_id, membership_id) references public.institution_memberships (institution_id, id)
);
create index course_enrolments_membership on public.course_enrolments (membership_id, status);
create index course_enrolments_section on public.course_enrolments (section_id) where section_id is not null;
create index course_enrolments_institution on public.course_enrolments (institution_id);

-- ------------------------------------------------------------------ join codes
create table public.course_join_codes (
  id                uuid primary key default gen_random_uuid(),
  institution_id    uuid not null,
  course_id         uuid not null,
  section_id        uuid,
  -- 10 characters without the ones that look alike (0 O 1 I L). About 49 random bits.
  code              text not null unique check (code ~ '^[2-9A-HJKMNP-Z]{10}$'),
  status            text not null default 'active' check (status in ('active', 'revoked')),
  requires_approval boolean not null default false,
  max_uses          integer check (max_uses between 1 and 5000),
  uses              integer not null default 0,
  expires_at        timestamptz not null,
  created_by        uuid references auth.users (id) on delete set null,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  foreign key (institution_id, course_id) references public.courses (institution_id, id) on delete cascade,
  foreign key (course_id, section_id) references public.course_sections (course_id, id) on delete cascade,
  constraint course_join_codes_uses check (uses >= 0 and (max_uses is null or uses <= max_uses)),
  constraint course_join_codes_dates check (expires_at > created_at and expires_at <= created_at + interval '366 days')
);
create index course_join_codes_course on public.course_join_codes (course_id, status);
create index course_join_codes_section on public.course_join_codes (section_id) where section_id is not null;
create index course_join_codes_institution on public.course_join_codes (institution_id);
create index course_join_codes_created_by on public.course_join_codes (created_by);

-- ------------------------------------------------------------------ announcements and resources
create table public.course_announcements (
  id             uuid primary key default gen_random_uuid(),
  institution_id uuid not null,
  course_id      uuid not null,
  section_id     uuid,
  title          text not null check (char_length(btrim(title)) between 1 and 200),
  body           text not null default '' check (char_length(body) <= 20000),
  status         text not null default 'draft' check (status in ('draft', 'published', 'archived')),
  -- Students see it from this moment (straight away when empty).
  publish_at     timestamptz,
  created_by     uuid default auth.uid() references auth.users (id) on delete set null,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  foreign key (institution_id, course_id) references public.courses (institution_id, id) on delete cascade,
  foreign key (course_id, section_id) references public.course_sections (course_id, id) on delete cascade
);
create index course_announcements_course on public.course_announcements (course_id, created_at desc);
create index course_announcements_section on public.course_announcements (section_id) where section_id is not null;
create index course_announcements_institution on public.course_announcements (institution_id);
create index course_announcements_created_by on public.course_announcements (created_by);

create table public.course_resources (
  id             uuid primary key default gen_random_uuid(),
  institution_id uuid not null,
  course_id      uuid not null,
  section_id     uuid,
  kind           text not null check (kind in ('note', 'link', 'lesson')),
  title          text not null check (char_length(btrim(title)) between 1 and 200),
  body           text check (char_length(body) <= 50000),
  url            text check (url ~ '^https?://[^\s]+$' and char_length(url) <= 1000),
  -- A Semitree lesson (public.lessons.id). Not a foreign key: lessons are generated from the site's content files.
  lesson_id      text check (lesson_id ~ '^[a-z0-9][a-z0-9-]{0,99}$'),
  position       integer not null default 0 check (position between 0 and 10000),
  status         text not null default 'draft' check (status in ('draft', 'published', 'archived')),
  created_by     uuid default auth.uid() references auth.users (id) on delete set null,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  foreign key (institution_id, course_id) references public.courses (institution_id, id) on delete cascade,
  foreign key (course_id, section_id) references public.course_sections (course_id, id) on delete cascade,
  constraint course_resources_content check (case kind when 'note' then body is not null when 'link' then url is not null else lesson_id is not null end)
);
create index course_resources_course on public.course_resources (course_id, position);
create index course_resources_section on public.course_resources (section_id) where section_id is not null;
create index course_resources_institution on public.course_resources (institution_id);
create index course_resources_created_by on public.course_resources (created_by);

-- The college of a row always comes from its course. Whatever the browser sent is replaced.
create or replace function private.academic_scope_from_course() returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  new.institution_id := (select c.institution_id from public.courses c where c.id = new.course_id);
  return new;
end
$$;

do $$
declare t text;
begin
  foreach t in array array['course_sections', 'course_staff', 'course_enrolments', 'course_join_codes', 'course_announcements', 'course_resources'] loop
    execute format('create trigger a_scope before insert on public.%I for each row execute function private.academic_scope_from_course()', t);
  end loop;
  foreach t in array array['courses', 'course_sections', 'course_staff', 'course_enrolments', 'course_join_codes', 'course_announcements', 'course_resources'] loop
    execute format('create trigger z_touch before update on public.%I for each row execute function public.touch_updated_at()', t);
  end loop;
end $$;
create trigger zz_audit after insert or update or delete on public.courses for each row execute function private.academic_audit('id', 'code', 'title', 'department_id', 'term_id', 'status');
create trigger zz_audit after insert or update or delete on public.course_sections for each row execute function private.academic_audit('id', 'name', 'status');
create trigger zz_audit after insert or update or delete on public.course_staff for each row execute function private.academic_audit('id', 'membership_id', 'section_id', 'role', 'permissions', 'status');
create trigger zz_audit after insert or update or delete on public.course_enrolments for each row execute function private.academic_audit('id', 'membership_id', 'section_id', 'status', 'source');
create trigger zz_audit after insert or update or delete on public.course_join_codes for each row execute function private.academic_audit('id', 'section_id', 'status', 'requires_approval', 'max_uses', 'expires_at');

-- ------------------------------------------------------------------ what may the caller do in a course?
-- Capabilities: view, view_students, manage_enrolments, manage_announcements, manage_resources, manage_activities, grade,
-- manage_course, release_grades, assign_assistants, manage_staff.
create or replace function private.academic_staff_allows(p_role text, p_permissions text[], p_capability text) returns boolean
language sql immutable
set search_path = ''
as $$
  select case
    when p_capability is null or p_capability = 'manage_staff' then false
    when p_role = 'instructor' then p_capability in ('view', 'view_students', 'manage_enrolments', 'manage_announcements', 'manage_resources', 'manage_activities',
                                                     'grade', 'manage_course', 'release_grades', 'assign_assistants')
    -- Somebody who marks or enrols students has to see who they are.
    when p_capability = 'view_students' then p_permissions && array['view_students', 'manage_enrolments', 'grade']
    else p_capability = 'view' or p_capability = any (p_permissions)
  end
$$;

-- Courses of the colleges and departments the caller administers.
create or replace function private.academic_managed_courses() returns setof uuid
language sql stable security definer
set search_path = ''
as $$
  select c.id from public.courses c
   where c.institution_id in (select public.academic_my_institutions(array['institution_admin'])) or c.department_id in (select public.academic_managed_departments())
$$;

-- The caller's live teaching assignments. An assignment counts only while the membership behind it is active and still
-- has the matching role, so switching off a teacher's membership ends everything at once.
create or replace function private.academic_my_staff_rows() returns setof public.course_staff
language sql stable security definer
set search_path = ''
as $$
  select s.*
    from public.course_staff s
    join public.institution_memberships m on m.id = s.membership_id
    join public.institutions i on i.id = s.institution_id
   where m.user_id = auth.uid() and m.status = 'active' and s.status = 'active' and i.status = 'approved'
     and m.role = case s.role when 'instructor' then 'faculty' else 'teaching_assistant' end
$$;

-- May the caller do this in this course, for this section (null = for the whole course)? Somebody assigned to one section
-- may act only on that section's rows.
create or replace function public.academic_can(p_course uuid, p_section uuid, p_capability text) returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (select 1 from private.academic_managed_courses() c where c = p_course)
      or exists (select 1 from private.academic_my_staff_rows() s
                  where s.course_id = p_course and (s.section_id is null or s.section_id = p_section) and private.academic_staff_allows(s.role, s.permissions, p_capability))
$$;

-- Courses where the caller has this capability for at least one section.
create or replace function public.academic_courses_with(p_capability text) returns setof uuid
language sql stable security definer
set search_path = ''
as $$
  select c from private.academic_managed_courses() c
  union
  select s.course_id from private.academic_my_staff_rows() s where private.academic_staff_allows(s.role, s.permissions, p_capability)
$$;

-- Enrolments (so: students' records) the caller may see or act on with this capability.
create or replace function public.academic_enrolments_with(p_capability text) returns setof uuid
language sql stable security definer
set search_path = ''
as $$
  select e.id from public.course_enrolments e where e.course_id in (select private.academic_managed_courses())
  union
  select e.id
    from private.academic_my_staff_rows() s
    join public.course_enrolments e on e.course_id = s.course_id and (s.section_id is null or e.section_id = s.section_id)
   where private.academic_staff_allows(s.role, s.permissions, p_capability)
$$;

-- The caller as a student: enrolments that count now, their courses, and their sections.
create or replace function private.academic_my_enrolment_rows() returns setof public.course_enrolments
language sql stable security definer
set search_path = ''
as $$
  select e.*
    from public.course_enrolments e
    join public.institution_memberships m on m.id = e.membership_id
    join public.institutions i on i.id = e.institution_id
    join public.courses c on c.id = e.course_id
   where m.user_id = auth.uid() and m.status = 'active' and m.role = 'student' and e.status in ('active', 'completed')
     and i.status = 'approved' and c.status in ('active', 'archived')
$$;
create or replace function public.academic_my_enrolments() returns setof uuid
language sql stable security definer set search_path = '' as $$ select id from private.academic_my_enrolment_rows() $$;
create or replace function public.academic_my_courses() returns setof uuid
language sql stable security definer set search_path = '' as $$ select course_id from private.academic_my_enrolment_rows() $$;
create or replace function public.academic_my_sections() returns setof uuid
language sql stable security definer set search_path = '' as $$ select section_id from private.academic_my_enrolment_rows() where section_id is not null $$;

-- People whose name and roll number the caller may see because they teach them or run their course.
create or replace function public.academic_course_people() returns setof uuid
language sql stable security definer
set search_path = ''
as $$
  select e.membership_id from public.course_enrolments e where e.id in (select public.academic_enrolments_with('view_students'))
  union
  select s.membership_id from public.course_staff s where s.course_id in (select public.academic_courses_with('view'))
$$;

-- Is this enrolment the caller's own (through any role)? A teaching assistant never marks themselves.
create or replace function private.academic_is_own_enrolment(p_enrolment uuid) returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (select 1 from public.course_enrolments e join public.institution_memberships m on m.id = e.membership_id where e.id = p_enrolment and m.user_id = auth.uid())
$$;

-- Teachers edit their course's title, description and status. Its code, department and term decide who administers it, so
-- only an administrator of both the old and the new place changes them.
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
create trigger a_guard before update on public.courses for each row execute function private.academic_course_guard();

-- ------------------------------------------------------------------ actions: staff
create or replace function public.academic_assign_staff(p_course uuid, p_membership uuid, p_role text, p_section uuid default null, p_permissions text[] default '{}')
returns uuid
language plpgsql security definer
set search_path = ''
as $$
declare
  c public.courses%rowtype;
  s uuid;
begin
  select * into c from public.courses where id = p_course;
  -- Administrators assign teachers. A teacher may only add teaching assistants, within what they teach themselves.
  if not found or p_role is null or not (public.academic_can(p_course, p_section, 'manage_staff') or (p_role = 'teaching_assistant' and public.academic_can(p_course, p_section, 'assign_assistants'))) then
    perform private.academic_denied();
  end if;
  if not exists (select 1 from public.institution_memberships m where m.id = p_membership and m.institution_id = c.institution_id and m.status = 'active'
                    and m.role = case p_role when 'instructor' then 'faculty' else 'teaching_assistant' end) then
    raise exception 'This person isn''t an active % at this college.', case p_role when 'instructor' then 'teacher' else 'teaching assistant' end using errcode = 'check_violation';
  end if;
  insert into public.course_staff (institution_id, course_id, section_id, membership_id, role, permissions, assigned_by)
  values (c.institution_id, p_course, p_section, p_membership, p_role, coalesce(p_permissions, '{}'), auth.uid())
  on conflict (course_id, membership_id, coalesce(section_id, '00000000-0000-0000-0000-000000000000'::uuid))
    do update set role = excluded.role, permissions = excluded.permissions, status = 'active', assigned_by = excluded.assigned_by
  returning id into s;
  return s;
end
$$;

create or replace function public.academic_remove_staff(p_staff uuid) returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  s public.course_staff%rowtype;
begin
  select * into s from public.course_staff where id = p_staff for update;
  if not found or not (public.academic_can(s.course_id, s.section_id, 'manage_staff') or (s.role = 'teaching_assistant' and public.academic_can(s.course_id, s.section_id, 'assign_assistants'))) then
    perform private.academic_denied();
  end if;
  update public.course_staff set status = 'removed' where id = s.id;
end
$$;

-- ------------------------------------------------------------------ actions: enrolment
create or replace function public.academic_enrol_student(p_course uuid, p_membership uuid, p_section uuid default null) returns uuid
language plpgsql security definer
set search_path = ''
as $$
declare
  c public.courses%rowtype;
  e public.course_enrolments%rowtype;
begin
  select * into c from public.courses where id = p_course;
  if not found or not public.academic_can(p_course, p_section, 'manage_enrolments') then perform private.academic_denied(); end if;
  if not exists (select 1 from public.institution_memberships m where m.id = p_membership and m.institution_id = c.institution_id and m.status = 'active' and m.role = 'student') then
    raise exception 'This person isn''t an active student at this college.' using errcode = 'check_violation';
  end if;
  select * into e from public.course_enrolments where course_id = p_course and membership_id = p_membership for update;
  if found then
    -- Already on the list: the caller also needs to be in charge of the section the student is in now.
    if not public.academic_can(p_course, e.section_id, 'manage_enrolments') then perform private.academic_denied(); end if;
    update public.course_enrolments set status = 'active', section_id = coalesce(p_section, section_id) where id = e.id;
    return e.id;
  end if;
  insert into public.course_enrolments (institution_id, course_id, section_id, membership_id, status, source)
  values (c.institution_id, p_course, p_section, p_membership, 'active', 'staff') returning * into e;
  return e.id;
end
$$;

-- Approves, withdraws or moves a student. Null leaves a value as it is.
create or replace function public.academic_update_enrolment(p_enrolment uuid, p_status text default null, p_section uuid default null) returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  e public.course_enrolments%rowtype;
begin
  select * into e from public.course_enrolments where id = p_enrolment for update;
  if not found or not public.academic_can(e.course_id, e.section_id, 'manage_enrolments')
     or (p_section is not null and not public.academic_can(e.course_id, p_section, 'manage_enrolments')) then perform private.academic_denied(); end if;
  update public.course_enrolments set status = coalesce(p_status, status), section_id = coalesce(p_section, section_id) where id = e.id;
end
$$;

create or replace function public.academic_create_join_code(p_course uuid, p_section uuid default null, p_expires_at timestamptz default null,
                                                            p_max_uses integer default null, p_requires_approval boolean default false)
returns text
language plpgsql security definer
set search_path = ''
as $$
declare
  alphabet constant text := '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
  bytes bytea;
  out text;
  b integer;
  inst uuid;
begin
  if not public.academic_can(p_course, p_section, 'manage_enrolments') then perform private.academic_denied(); end if;
  select institution_id into inst from public.courses where id = p_course;
  out := '';
  while char_length(out) < 10 loop
    bytes := extensions.gen_random_bytes(16);
    for i in 0..15 loop
      b := get_byte(bytes, i);
      -- 248 = 8 x 31: bytes above it are skipped so that every character is equally likely.
      if b < 248 and char_length(out) < 10 then out := out || substr(alphabet, b % 31 + 1, 1); end if;
    end loop;
  end loop;
  insert into public.course_join_codes (institution_id, course_id, section_id, code, expires_at, max_uses, requires_approval, created_by)
  values (inst, p_course, p_section, out, coalesce(p_expires_at, now() + interval '30 days'), p_max_uses, coalesce(p_requires_approval, false), auth.uid());
  return out;
end
$$;

create or replace function public.academic_revoke_join_code(p_code_id uuid) returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  j public.course_join_codes%rowtype;
begin
  select * into j from public.course_join_codes where id = p_code_id for update;
  if not found or not public.academic_can(j.course_id, j.section_id, 'manage_enrolments') then perform private.academic_denied(); end if;
  update public.course_join_codes set status = 'revoked' where id = j.id;
end
$$;

-- A student joins with a code. It can only ever make a student. Refusals are returned, not raised: a raised error would also
-- undo the count in private.rate_limit_hits, and codes could then be guessed without limit.
--   { "status": "joined" | "waiting" | "already" | "invalid" | "refused", "course_id", "message" }
create or replace function public.academic_join_course(p_code text) returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  mail text := private.academic_verified_email();
  j public.course_join_codes%rowtype;
  i public.institutions%rowtype;
  m public.institution_memberships%rowtype;
  e public.course_enrolments%rowtype;
begin
  if uid is null then raise exception 'Sign in first.' using errcode = 'insufficient_privilege'; end if;
  if mail is null then return jsonb_build_object('status', 'refused', 'message', 'Confirm your email address first.'); end if;
  select * into j from public.course_join_codes where code = upper(regexp_replace(coalesce(p_code, ''), '[\s-]', '', 'g')) for update;
  if j.id is null or j.status <> 'active' or j.expires_at <= now() or (j.max_uses is not null and j.uses >= j.max_uses)
     or not exists (select 1 from public.courses c join public.institutions x on x.id = c.institution_id where c.id = j.course_id and c.status = 'active' and x.status = 'approved')
     or exists (select 1 from public.course_sections s where s.id = j.section_id and s.status <> 'active') then
    return jsonb_build_object('status', 'invalid', 'message', 'This code doesn''t work. Check it, or ask your teacher for a new one.');
  end if;
  select * into i from public.institutions where id = j.institution_id;
  select * into m from public.institution_memberships where institution_id = j.institution_id and user_id = uid and role = 'student' for update;
  if m.id is null then
    if i.email_domain is not null and split_part(mail, '@', 2) <> i.email_domain then
      return jsonb_build_object('status', 'refused', 'message', 'Sign in with your college email address (@' || i.email_domain || '), or ask the college to invite you.');
    end if;
    insert into public.institution_memberships (institution_id, user_id, role, display_name)
    values (j.institution_id, uid, 'student', private.academic_own_name()) returning * into m;
  elsif m.status <> 'active' then
    return jsonb_build_object('status', 'refused', 'message', 'Your access at this college was switched off. Ask the college.');
  end if;
  select * into e from public.course_enrolments where course_id = j.course_id and membership_id = m.id for update;
  if e.id is not null then
    if e.status in ('withdrawn', 'removed') then
      return jsonb_build_object('status', 'refused', 'message', 'You were taken off this course. Ask your teacher.');
    end if;
    return jsonb_build_object('status', 'already', 'course_id', j.course_id, 'waiting', e.status = 'pending');
  end if;
  insert into public.course_enrolments (institution_id, course_id, section_id, membership_id, status, source)
  values (j.institution_id, j.course_id, j.section_id, m.id, case when j.requires_approval then 'pending' else 'active' end, 'join_code');
  update public.course_join_codes set uses = uses + 1 where id = j.id;
  return jsonb_build_object('status', case when j.requires_approval then 'waiting' else 'joined' end, 'course_id', j.course_id);
end
$$;

-- ------------------------------------------------------------------ rights
do $$
declare t text;
begin
  foreach t in array array['courses', 'course_sections', 'course_staff', 'course_enrolments', 'course_join_codes', 'course_announcements', 'course_resources'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
  end loop;
end $$;
grant insert (id, institution_id, department_id, term_id, code, title, description, status), update (department_id, term_id, code, title, description, status), delete on public.courses to authenticated;
grant insert (id, institution_id, course_id, name, room, capacity, status), update (name, room, capacity, status), delete on public.course_sections to authenticated;
grant insert (id, institution_id, course_id, section_id, title, body, status, publish_at), update (section_id, title, body, status, publish_at), delete on public.course_announcements to authenticated;
grant insert (id, institution_id, course_id, section_id, kind, title, body, url, lesson_id, position, status), update (section_id, kind, title, body, url, lesson_id, position, status), delete on public.course_resources to authenticated;

create policy "memberships: people in the caller's courses" on public.institution_memberships for select to authenticated
  using (id in (select public.academic_course_people()));

create policy "courses: staff read" on public.courses for select to authenticated using (id in (select public.academic_courses_with('view')));
-- By its columns too, so that an administrator gets back the course they are just adding.
create policy "courses: admins read" on public.courses for select to authenticated
  using (institution_id in (select public.academic_my_institutions(array['institution_admin'])) or department_id in (select public.academic_managed_departments()));
create policy "courses: students read their own" on public.courses for select to authenticated using (id in (select public.academic_my_courses()));
create policy "courses: admins add" on public.courses for insert to authenticated
  with check (institution_id in (select public.academic_my_institutions(array['institution_admin'])) or department_id in (select public.academic_managed_departments()));
create policy "courses: admins and their teachers update" on public.courses for update to authenticated
  using (public.academic_can(id, null, 'manage_course')) with check (public.academic_can(id, null, 'manage_course'));
create policy "courses: admins delete" on public.courses for delete to authenticated
  using (institution_id in (select public.academic_my_institutions(array['institution_admin'])) or department_id in (select public.academic_managed_departments()));

create policy "sections: staff read" on public.course_sections for select to authenticated using (course_id in (select public.academic_courses_with('view')));
create policy "sections: students read their own" on public.course_sections for select to authenticated using (id in (select public.academic_my_sections()));
create policy "sections: course managers add" on public.course_sections for insert to authenticated with check (public.academic_can(course_id, null, 'manage_course'));
create policy "sections: course managers update" on public.course_sections for update to authenticated
  using (public.academic_can(course_id, null, 'manage_course')) with check (public.academic_can(course_id, null, 'manage_course'));
create policy "sections: course managers delete" on public.course_sections for delete to authenticated using (public.academic_can(course_id, null, 'manage_course'));

create policy "course staff: staff read" on public.course_staff for select to authenticated using (course_id in (select public.academic_courses_with('view')));

create policy "enrolments: own" on public.course_enrolments for select to authenticated
  using (membership_id in (select m.id from public.institution_memberships m where m.user_id = (select auth.uid())));
create policy "enrolments: staff read their students" on public.course_enrolments for select to authenticated using (id in (select public.academic_enrolments_with('view_students')));

create policy "join codes: staff who enrol read" on public.course_join_codes for select to authenticated
  using (course_id in (select public.academic_courses_with('manage_enrolments')) and public.academic_can(course_id, section_id, 'manage_enrolments'));

-- In read policies the list of the caller's courses comes first: it is worked out once per query, academic_can() once per row.
create policy "announcements: staff read" on public.course_announcements for select to authenticated
  using (course_id in (select public.academic_courses_with('view')) and (status <> 'draft' or public.academic_can(course_id, section_id, 'manage_announcements')));
create policy "announcements: students read published ones" on public.course_announcements for select to authenticated
  using (status = 'published' and (publish_at is null or publish_at <= now()) and course_id in (select public.academic_my_courses())
         and (section_id is null or section_id in (select public.academic_my_sections())));
create policy "announcements: permitted staff add" on public.course_announcements for insert to authenticated with check (public.academic_can(course_id, section_id, 'manage_announcements'));
create policy "announcements: permitted staff update" on public.course_announcements for update to authenticated
  using (public.academic_can(course_id, section_id, 'manage_announcements')) with check (public.academic_can(course_id, section_id, 'manage_announcements'));
create policy "announcements: permitted staff delete" on public.course_announcements for delete to authenticated using (public.academic_can(course_id, section_id, 'manage_announcements'));

create policy "resources: staff read" on public.course_resources for select to authenticated
  using (course_id in (select public.academic_courses_with('view')) and (status <> 'draft' or public.academic_can(course_id, section_id, 'manage_resources')));
create policy "resources: students read published ones" on public.course_resources for select to authenticated
  using (status = 'published' and course_id in (select public.academic_my_courses()) and (section_id is null or section_id in (select public.academic_my_sections())));
create policy "resources: permitted staff add" on public.course_resources for insert to authenticated with check (public.academic_can(course_id, section_id, 'manage_resources'));
create policy "resources: permitted staff update" on public.course_resources for update to authenticated
  using (public.academic_can(course_id, section_id, 'manage_resources')) with check (public.academic_can(course_id, section_id, 'manage_resources'));
create policy "resources: permitted staff delete" on public.course_resources for delete to authenticated using (public.academic_can(course_id, section_id, 'manage_resources'));

create trigger zz_rate_limit before insert on public.courses for each row execute function private.rate_limit_insert('300', '3600');
create trigger zz_rate_limit before insert on public.course_sections for each row execute function private.rate_limit_insert('300', '3600');
create trigger zz_rate_limit before insert on public.course_announcements for each row execute function private.rate_limit_insert('120', '3600');
create trigger zz_rate_limit before insert on public.course_resources for each row execute function private.rate_limit_insert('300', '3600');

do $$
declare
  f text;
  slow constant text := 'Too many requests in a short time. Please wait a few minutes and try again.';
begin
  foreach f in array array[
    'public.academic_can(uuid, uuid, text)', 'public.academic_courses_with(text)', 'public.academic_enrolments_with(text)', 'public.academic_my_enrolments()',
    'public.academic_my_courses()', 'public.academic_my_sections()', 'public.academic_course_people()',
    'public.academic_assign_staff(uuid, uuid, text, uuid, text[])', 'public.academic_remove_staff(uuid)', 'public.academic_enrol_student(uuid, uuid, uuid)',
    'public.academic_update_enrolment(uuid, text, uuid)', 'public.academic_create_join_code(uuid, uuid, timestamptz, integer, boolean)',
    'public.academic_revoke_join_code(uuid)', 'public.academic_join_course(text)'
  ] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
  perform private.add_rate_limit('public.academic_assign_staff(uuid, uuid, text, uuid, text[])'::regprocedure, 'user', 600, 3600, slow);
  perform private.add_rate_limit('public.academic_enrol_student(uuid, uuid, uuid)'::regprocedure, 'user', 5000, 3600, slow);
  perform private.add_rate_limit('public.academic_update_enrolment(uuid, text, uuid)'::regprocedure, 'user', 5000, 3600, slow);
  perform private.add_rate_limit('public.academic_create_join_code(uuid, uuid, timestamptz, integer, boolean)'::regprocedure, 'user', 60, 3600, slow);
  perform private.add_rate_limit('public.academic_join_course(text)'::regprocedure, 'user', 20, 3600, 'You have tried a lot of codes. Please wait an hour, or ask your teacher.');
end $$;
revoke all on all functions in schema private from public, anon, authenticated;
