-- Academic platform, part 1 of 3 (migration 26): colleges, departments, terms, memberships, invitations and the audit log.
--
-- Part 2 (27) adds courses and enrolments, part 3 (28) adds assignments, quizzes, exams and the gradebook.
-- docs/ACADEMIC_PLATFORM.md explains the model, who may do what, and how to apply and undo it.
--
-- Rules that hold in all three parts:
--  * Sign-in stays as it is. A person is an auth.users row; what they may do at a college comes only from
--    institution_memberships. profiles.user_type and profiles.institution are typed by the person and decide nothing here.
--  * Every table has Row Level Security. Rows that give someone rights (memberships, invitations, course staff, enrolments,
--    join codes) and records that count (submissions, attempts, marks) have no insert, update or delete right for the
--    API at all: they change only through functions that check the caller first.
--  * Policies never read another academic table that has a policy reading back. They ask academic_* helper functions, which
--    run with owner rights, take no user id, and answer only about the caller. So policies can't recurse.
--  * A college that isn't approved (or is suspended) gives nobody any right beyond seeing its own row.
--
-- Nothing existing is changed: no existing table, column, row, policy or function is touched.
-- To undo: supabase/rollback/20261231002800_academic_platform_rollback.sql.

do $$
begin
  if to_regclass('public.institutions') is not null then
    raise exception 'The academic platform tables are already here. Nothing was changed.';
  end if;
  if to_regprocedure('private.add_rate_limit(regprocedure, text, integer, integer, text)') is null then
    raise exception 'Run 20261214001600_security_hardening.sql (migration 16) before this file.';
  end if;
  if to_regprocedure('public.grade_response(jsonb, jsonb)') is null or to_regprocedure('public.chip_lab_files_ok(jsonb)') is null then
    raise exception 'Run the earlier migrations (quizzes and Chip Lab projects) before this file.';
  end if;
end $$;

-- ------------------------------------------------------------------ site administrators
-- Who may approve colleges. No API role can read or write it: add yourself in the SQL Editor (docs/ACADEMIC_PLATFORM.md).
create table private.platform_admins (
  user_id    uuid primary key references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);
revoke all on private.platform_admins from public, anon, authenticated;

-- ------------------------------------------------------------------ institutions
create table public.institutions (
  id           uuid primary key default gen_random_uuid(),
  name         text not null check (char_length(btrim(name)) between 3 and 200),
  -- Lower case, without the @. With a domain set, only addresses on it can join through a course code.
  email_domain text check (email_domain ~ '^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$' and char_length(email_domain) <= 253),
  address      text check (char_length(address) <= 500),
  country      text not null check (char_length(btrim(country)) between 2 and 80),
  website      text check (website ~ '^https?://[^\s]+$' and char_length(website) <= 300),
  logo_url     text check (logo_url ~ '^https://[^\s]+$' and char_length(logo_url) <= 500),
  status       text not null default 'pending' check (status in ('pending', 'approved', 'suspended', 'rejected')),
  status_note  text check (char_length(status_note) <= 500),
  reviewed_at  timestamptz,
  created_by   uuid references auth.users (id) on delete set null,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create index institutions_status on public.institutions (status, created_at);
create index institutions_created_by on public.institutions (created_by);
-- One approved college per name and country, so nobody can be approved as a copy of an existing one by accident.
create unique index institutions_approved_name on public.institutions (lower(btrim(name)), lower(btrim(country))) where status = 'approved';

-- ------------------------------------------------------------------ departments and terms
create table public.departments (
  id             uuid primary key default gen_random_uuid(),
  institution_id uuid not null references public.institutions (id),
  name           text not null check (char_length(btrim(name)) between 2 and 150),
  code           text not null check (code ~ '^[A-Za-z0-9][A-Za-z0-9&/_-]{0,19}$'),
  status         text not null default 'active' check (status in ('active', 'archived')),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  unique (institution_id, id)
);
create unique index departments_code on public.departments (institution_id, lower(code));

create table public.academic_terms (
  id             uuid primary key default gen_random_uuid(),
  institution_id uuid not null references public.institutions (id),
  -- "2026" or "2026-27".
  academic_year  text not null check (academic_year ~ '^20[0-9]{2}(-[0-9]{2})?$'),
  name           text not null check (char_length(btrim(name)) between 1 and 80),
  starts_on      date not null,
  ends_on        date not null,
  status         text not null default 'planned' check (status in ('planned', 'active', 'closed')),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  unique (institution_id, id),
  constraint academic_terms_dates check (ends_on > starts_on and ends_on - starts_on <= 731)
);
create unique index academic_terms_name on public.academic_terms (institution_id, academic_year, lower(btrim(name)));
create index academic_terms_dates_idx on public.academic_terms (institution_id, starts_on desc);

-- ------------------------------------------------------------------ memberships
-- One row per person, college and role, so somebody can teach at one college, study at another, and be both a student and a
-- teaching assistant at the same one. A role is never edited: the row is switched off and another one is added.
create table public.institution_memberships (
  id             uuid primary key default gen_random_uuid(),
  institution_id uuid not null references public.institutions (id),
  -- Empty after the person deletes their Semitree account. The college's records hang on this row, not on the account.
  user_id        uuid references auth.users (id) on delete set null,
  role           text not null check (role in ('institution_admin', 'department_admin', 'faculty', 'teaching_assistant', 'student')),
  department_id  uuid,
  status         text not null default 'active' check (status in ('active', 'suspended', 'removed')),
  -- What the college calls this person. It is the college's record, not the public profile.
  display_name   text check (char_length(display_name) <= 150),
  roll_number    text check (char_length(btrim(roll_number)) between 1 and 60),
  created_by     uuid references auth.users (id) on delete set null,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  unique (institution_id, id),
  foreign key (institution_id, department_id) references public.departments (institution_id, id),
  constraint institution_memberships_department check (role <> 'department_admin' or department_id is not null),
  constraint institution_memberships_has_user check (user_id is not null or status = 'removed')
);
create unique index institution_memberships_one_per_role on public.institution_memberships (institution_id, user_id, role) where role <> 'department_admin';
create unique index institution_memberships_one_per_department on public.institution_memberships (institution_id, user_id, department_id) where role = 'department_admin';
create unique index institution_memberships_roll_number on public.institution_memberships (institution_id, lower(btrim(roll_number))) where role = 'student' and roll_number is not null;
create index institution_memberships_user on public.institution_memberships (user_id, status);
create index institution_memberships_institution on public.institution_memberships (institution_id, role, status);
create index institution_memberships_department_idx on public.institution_memberships (department_id) where department_id is not null;
create index institution_memberships_created_by on public.institution_memberships (created_by);

-- Whatever writes to this table (a function, the SQL Editor, a later migration): the person, college and role of a row
-- stay what they were. When the account is deleted the name goes and the college keeps the row and the roll number.
create or replace function private.academic_membership_guard() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.institution_id <> old.institution_id or new.role <> old.role or (new.user_id is distinct from old.user_id and new.user_id is not null) then
    raise exception 'The person, college and role of a membership can''t be changed. Remove it and add another.' using errcode = 'check_violation';
  end if;
  if new.user_id is null and old.user_id is not null then
    new.status := 'removed';
    new.display_name := null;
  end if;
  return new;
end
$$;
create trigger a_guard before update on public.institution_memberships for each row execute function private.academic_membership_guard();

-- ------------------------------------------------------------------ invitations
-- The invited person signs in with this address and accepts. There is no secret link: a forwarded mail gives nobody a role.
create table public.institution_invitations (
  id             uuid primary key default gen_random_uuid(),
  institution_id uuid not null references public.institutions (id),
  email          text not null check (email = lower(btrim(email)) and email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' and char_length(email) <= 254),
  role           text not null check (role in ('institution_admin', 'department_admin', 'faculty', 'teaching_assistant', 'student')),
  department_id  uuid,
  display_name   text check (char_length(display_name) <= 150),
  roll_number    text check (char_length(btrim(roll_number)) between 1 and 60),
  status         text not null default 'pending' check (status in ('pending', 'accepted', 'declined', 'revoked')),
  expires_at     timestamptz not null default now() + interval '30 days',
  membership_id  uuid,
  invited_by     uuid references auth.users (id) on delete set null,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  foreign key (institution_id, department_id) references public.departments (institution_id, id),
  foreign key (institution_id, membership_id) references public.institution_memberships (institution_id, id),
  constraint institution_invitations_department check (role <> 'department_admin' or department_id is not null),
  constraint institution_invitations_dates check (expires_at > created_at),
  constraint institution_invitations_accepted check ((status = 'accepted') = (membership_id is not null))
);
create unique index institution_invitations_pending on public.institution_invitations
  (institution_id, email, role, coalesce(department_id, '00000000-0000-0000-0000-000000000000'::uuid)) where status = 'pending';
create index institution_invitations_email on public.institution_invitations (email) where status = 'pending';
create index institution_invitations_institution on public.institution_invitations (institution_id, created_at desc);
create index institution_invitations_department_idx on public.institution_invitations (department_id) where department_id is not null;
create index institution_invitations_membership on public.institution_invitations (institution_id, membership_id) where membership_id is not null;
create index institution_invitations_invited_by on public.institution_invitations (invited_by);

-- ------------------------------------------------------------------ audit log
-- Who changed roles, enrolments, marks, dates and releases. Written by triggers only. No names, answers, code or feedback text.
create table public.academic_audit_log (
  id             bigint generated always as identity primary key,
  occurred_at    timestamptz not null default clock_timestamp(),
  institution_id uuid not null,
  course_id      uuid,
  -- Not a foreign key: the line stays when the account goes. Empty for changes made in the SQL Editor.
  actor_id       uuid,
  action         text not null check (action in ('insert', 'update', 'delete')),
  entity         text not null,
  entity_id      uuid not null,
  detail         jsonb not null default '{}'::jsonb
);
create index academic_audit_log_institution on public.academic_audit_log (institution_id, occurred_at desc);
create index academic_audit_log_course on public.academic_audit_log (course_id, occurred_at desc) where course_id is not null;
create index academic_audit_log_entity on public.academic_audit_log (entity, entity_id);

create or replace function private.academic_audit_append_only() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'The audit log can''t be changed.' using errcode = 'insufficient_privilege';
end
$$;
create trigger a_append_only before update or delete on public.academic_audit_log for each row execute function private.academic_audit_append_only();
create trigger a_append_only_truncate before truncate on public.academic_audit_log for each statement execute function private.academic_audit_append_only();

-- AFTER trigger. TG_ARGV[0] = the id column, the rest = the columns worth recording. An update that changes none of them is not logged.
create or replace function private.academic_audit() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  o jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) end;
  n jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) end;
  r jsonb := coalesce(n, o);
  before jsonb := '{}';
  after jsonb := '{}';
  c text;
begin
  foreach c in array tg_argv[1:] loop
    if tg_op <> 'UPDATE' or o -> c is distinct from n -> c then
      before := before || jsonb_build_object(c, o -> c);
      after := after || jsonb_build_object(c, n -> c);
    end if;
  end loop;
  if tg_op = 'UPDATE' and after = '{}' then return null; end if;
  insert into public.academic_audit_log (institution_id, course_id, actor_id, action, entity, entity_id, detail)
  values (case when tg_table_name = 'institutions' then (r ->> 'id')::uuid else (r ->> 'institution_id')::uuid end,
          case when tg_table_name = 'courses' then (r ->> 'id')::uuid else (r ->> 'course_id')::uuid end,
          auth.uid(), lower(tg_op), tg_table_name, (r ->> tg_argv[0])::uuid,
          case tg_op when 'INSERT' then jsonb_build_object('new', after) when 'DELETE' then jsonb_build_object('old', before)
                     else jsonb_build_object('old', before, 'new', after) end);
  return null;
end
$$;
create trigger zz_audit after insert or update or delete on public.institutions for each row execute function private.academic_audit('id', 'name', 'email_domain', 'status');
create trigger zz_audit after insert or update or delete on public.departments for each row execute function private.academic_audit('id', 'name', 'code', 'status');
create trigger zz_audit after insert or update or delete on public.academic_terms for each row execute function private.academic_audit('id', 'academic_year', 'name', 'starts_on', 'ends_on', 'status');
create trigger zz_audit after insert or update or delete on public.institution_memberships for each row execute function private.academic_audit('id', 'user_id', 'role', 'department_id', 'status', 'roll_number');
create trigger zz_audit after insert or update or delete on public.institution_invitations for each row execute function private.academic_audit('id', 'role', 'department_id', 'status', 'membership_id');

do $$
declare t text;
begin
  foreach t in array array['institutions', 'departments', 'academic_terms', 'institution_memberships', 'institution_invitations'] loop
    execute format('create trigger z_touch before update on public.%I for each row execute function public.touch_updated_at()', t);
  end loop;
end $$;

-- ------------------------------------------------------------------ who is the caller?
-- These run with owner rights so that a policy can ask them without its own table's policy running again. None takes a
-- user id, so nobody can ask about somebody else.
create or replace function public.academic_is_platform_admin() returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (select 1 from private.platform_admins where user_id = auth.uid())
$$;

-- Approved colleges where the caller has one of these roles (any role when null).
create or replace function public.academic_my_institutions(p_roles text[] default null) returns setof uuid
language sql stable security definer
set search_path = ''
as $$
  select distinct m.institution_id
    from public.institution_memberships m join public.institutions i on i.id = m.institution_id
   where m.user_id = auth.uid() and m.status = 'active' and i.status = 'approved' and (p_roles is null or m.role = any (p_roles))
$$;

-- Departments the caller runs: all of a college for its administrator, their own for a department administrator.
create or replace function public.academic_managed_departments() returns setof uuid
language sql stable security definer
set search_path = ''
as $$
  select d.id from public.departments d
   where d.institution_id in (select public.academic_my_institutions(array['institution_admin']))
  union
  select m.department_id
    from public.institution_memberships m join public.institutions i on i.id = m.institution_id
   where m.user_id = auth.uid() and m.status = 'active' and m.role = 'department_admin' and i.status = 'approved'
$$;

-- The caller's address, only once they have proved it is theirs. Null for anonymous sessions and unconfirmed addresses.
create or replace function private.academic_verified_email() returns text
language sql stable security definer
set search_path = ''
as $$
  select lower(u.email::text) from auth.users u where u.id = auth.uid() and u.email_confirmed_at is not null and u.email is not null
$$;

-- A first value for the college's record of the caller's name. The college can correct it.
create or replace function private.academic_own_name() returns text
language sql stable security definer
set search_path = ''
as $$
  select nullif(left(btrim(concat_ws(' ', p.first_name, p.last_name)), 150), '') from public.profiles p where p.id = auth.uid()
$$;

-- May the caller hand out or take away this role, here? A department administrator only the teaching and student roles of
-- their own department; only a college administrator can make another administrator.
create or replace function private.academic_can_manage_role(p_institution uuid, p_role text, p_department uuid) returns boolean
language sql stable security definer
set search_path = ''
as $$
  select coalesce(p_institution in (select public.academic_my_institutions(array['institution_admin']))
      or (p_role in ('faculty', 'teaching_assistant', 'student') and p_department in (select public.academic_managed_departments())
          and exists (select 1 from public.departments d where d.id = p_department and d.institution_id = p_institution)), false)
$$;

create or replace function private.academic_denied() returns void
language plpgsql
set search_path = ''
as $$
begin
  -- The same words whether the row is missing or belongs to somebody else, so that ids can't be tested.
  raise exception 'You don''t have permission to do that, or it no longer exists.' using errcode = 'insufficient_privilege';
end
$$;

-- ------------------------------------------------------------------ actions: institutions
-- Asks for a college to be added. It stays "pending", with no rights for anybody, until a Semitree administrator approves it.
create or replace function public.academic_apply_institution(p_name text, p_country text, p_email_domain text default null, p_address text default null, p_website text default null)
returns uuid
language plpgsql security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  inst uuid;
begin
  if uid is null then raise exception 'Sign in first.' using errcode = 'insufficient_privilege'; end if;
  if private.academic_verified_email() is null then
    raise exception 'Confirm your email address first.' using errcode = 'insufficient_privilege';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('academic_apply:' || uid::text, 0));
  if (select count(*) from public.institutions where created_by = uid and status = 'pending') >= 3 then
    raise exception 'You already have three colleges waiting for approval.' using errcode = 'check_violation';
  end if;
  insert into public.institutions (name, country, email_domain, address, website, created_by)
  values (btrim(p_name), btrim(p_country), nullif(lower(ltrim(btrim(p_email_domain), '@')), ''), nullif(btrim(p_address), ''), nullif(btrim(p_website), ''), uid)
  returning id into inst;
  insert into public.institution_memberships (institution_id, user_id, role, created_by) values (inst, uid, 'institution_admin', uid);
  return inst;
end
$$;

create or replace function public.academic_review_institution(p_institution uuid, p_status text, p_note text default null) returns void
language plpgsql security definer
set search_path = ''
as $$
begin
  if not public.academic_is_platform_admin() then perform private.academic_denied(); end if;
  if p_status is null or p_status not in ('approved', 'suspended', 'rejected') then
    raise exception 'The status must be approved, suspended or rejected.' using errcode = 'check_violation';
  end if;
  update public.institutions set status = p_status, status_note = nullif(btrim(p_note), ''), reviewed_at = now() where id = p_institution;
  if not found then perform private.academic_denied(); end if;
end
$$;

-- ------------------------------------------------------------------ actions: people
create or replace function public.academic_invite_member(p_institution uuid, p_email text, p_role text, p_department uuid default null,
                                                         p_display_name text default null, p_roll_number text default null)
returns uuid
language plpgsql security definer
set search_path = ''
as $$
declare
  inv uuid;
begin
  if not private.academic_can_manage_role(p_institution, p_role, p_department) then perform private.academic_denied(); end if;
  -- A repeated invitation replaces the open one.
  update public.institution_invitations set status = 'revoked'
   where institution_id = p_institution and email = lower(btrim(p_email)) and role = p_role and department_id is not distinct from p_department and status = 'pending';
  insert into public.institution_invitations (institution_id, email, role, department_id, display_name, roll_number, invited_by)
  values (p_institution, lower(btrim(p_email)), p_role, p_department, nullif(btrim(p_display_name), ''), nullif(btrim(p_roll_number), ''), auth.uid())
  returning id into inv;
  return inv;
end
$$;

create or replace function public.academic_revoke_invitation(p_invitation uuid) returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  v public.institution_invitations%rowtype;
begin
  select * into v from public.institution_invitations where id = p_invitation for update;
  if not found or not private.academic_can_manage_role(v.institution_id, v.role, v.department_id) then perform private.academic_denied(); end if;
  if v.status <> 'pending' then raise exception 'This invitation is no longer open.' using errcode = 'check_violation'; end if;
  update public.institution_invitations set status = 'revoked' where id = v.id;
end
$$;

-- Open invitations for the caller's own confirmed address.
create or replace function public.academic_my_invitations()
returns table (id uuid, institution_id uuid, institution_name text, role text, department_name text, expires_at timestamptz)
language sql stable security definer
set search_path = ''
as $$
  select v.id, v.institution_id, i.name, v.role, d.name, v.expires_at
    from public.institution_invitations v
    join public.institutions i on i.id = v.institution_id and i.status = 'approved'
    left join public.departments d on d.id = v.department_id
   where v.email = private.academic_verified_email() and v.status = 'pending' and v.expires_at > now()
   order by v.created_at desc
$$;

create or replace function public.academic_answer_invitation(p_invitation uuid, p_accept boolean) returns uuid
language plpgsql security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  v public.institution_invitations%rowtype;
  m uuid;
begin
  select * into v from public.institution_invitations where id = p_invitation for update;
  if uid is null or v.id is null or v.email is distinct from private.academic_verified_email() then perform private.academic_denied(); end if;
  if v.status <> 'pending' or v.expires_at <= now()
     or not exists (select 1 from public.institutions i where i.id = v.institution_id and i.status = 'approved') then
    raise exception 'This invitation is no longer open. Ask the college for a new one.' using errcode = 'check_violation';
  end if;
  if p_accept is not true then
    update public.institution_invitations set status = 'declined' where id = v.id;
    return null;
  end if;
  -- An earlier membership with the same role is switched on again: the college has just asked for it.
  select id into m from public.institution_memberships
   where institution_id = v.institution_id and user_id = uid and role = v.role and (v.role <> 'department_admin' or department_id = v.department_id) for update;
  if m is null then
    insert into public.institution_memberships (institution_id, user_id, role, department_id, display_name, roll_number, created_by)
    values (v.institution_id, uid, v.role, v.department_id, coalesce(v.display_name, private.academic_own_name()), v.roll_number, v.invited_by)
    returning id into m;
  else
    -- What the college switched off, only its administrator (or the administrator of that department) switches on.
    if exists (select 1 from public.institution_memberships x where x.id = m and x.status <> 'active' and x.department_id is distinct from v.department_id)
       and not exists (select 1 from public.institution_memberships a where a.user_id = v.invited_by and a.institution_id = v.institution_id
                          and a.role = 'institution_admin' and a.status = 'active') then
      raise exception 'Your earlier membership was switched off. Ask the college''s administrator to switch it on.' using errcode = 'check_violation';
    end if;
    update public.institution_memberships
       set status = 'active', department_id = coalesce(department_id, v.department_id), display_name = coalesce(v.display_name, display_name), roll_number = coalesce(v.roll_number, roll_number)
     where id = m;
  end if;
  update public.institution_invitations set status = 'accepted', membership_id = m where id = v.id;
  return m;
end
$$;

-- Another role for somebody who is already an active member (a student who becomes a teaching assistant, say).
create or replace function public.academic_add_role(p_membership uuid, p_role text, p_department uuid default null) returns uuid
language plpgsql security definer
set search_path = ''
as $$
declare
  o public.institution_memberships%rowtype;
  m uuid;
begin
  select * into o from public.institution_memberships where id = p_membership;
  if not found or not private.academic_can_manage_role(o.institution_id, p_role, p_department)
     or not private.academic_can_manage_role(o.institution_id, o.role, o.department_id) then perform private.academic_denied(); end if;
  if o.status <> 'active' then raise exception 'This person is not an active member.' using errcode = 'check_violation'; end if;
  select id into m from public.institution_memberships
   where institution_id = o.institution_id and user_id = o.user_id and role = p_role and (p_role <> 'department_admin' or department_id = p_department) for update;
  if m is null then
    insert into public.institution_memberships (institution_id, user_id, role, department_id, display_name, created_by)
    values (o.institution_id, o.user_id, p_role, p_department, o.display_name, auth.uid()) returning id into m;
  else
    -- An existing one may sit in a department the caller doesn't run.
    if not private.academic_can_manage_role(o.institution_id, p_role, (select department_id from public.institution_memberships where id = m)) then
      perform private.academic_denied();
    end if;
    update public.institution_memberships set status = 'active', department_id = coalesce(p_department, department_id) where id = m;
  end if;
  return m;
end
$$;

-- Switches a membership on or off, or corrects the name and roll number. Null leaves a value as it is.
create or replace function public.academic_update_membership(p_membership uuid, p_status text default null, p_display_name text default null, p_roll_number text default null)
returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  o public.institution_memberships%rowtype;
begin
  select * into o from public.institution_memberships where id = p_membership;
  if not found or not private.academic_can_manage_role(o.institution_id, o.role, o.department_id) then perform private.academic_denied(); end if;
  -- One at a time per college, so that two administrators can't remove each other at the same moment.
  perform 1 from public.institutions where id = o.institution_id for update;
  select * into o from public.institution_memberships where id = p_membership for update;
  if o.user_id is null then raise exception 'This account was deleted.' using errcode = 'check_violation'; end if;
  if o.role = 'institution_admin' and o.status = 'active' and p_status in ('suspended', 'removed')
     and not exists (select 1 from public.institution_memberships x where x.institution_id = o.institution_id and x.role = 'institution_admin' and x.status = 'active' and x.id <> o.id) then
    raise exception 'A college needs at least one administrator. Add another one first.' using errcode = 'check_violation';
  end if;
  update public.institution_memberships
     set status = coalesce(p_status, status), display_name = coalesce(nullif(btrim(p_display_name), ''), display_name), roll_number = coalesce(nullif(btrim(p_roll_number), ''), roll_number)
   where id = o.id;
end
$$;

-- ------------------------------------------------------------------ rights
do $$
declare t text;
begin
  foreach t in array array['institutions', 'departments', 'academic_terms', 'institution_memberships', 'institution_invitations', 'academic_audit_log'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
  end loop;
end $$;
-- The name, email domain and status are what was approved, so only an administrator of Semitree changes them.
grant update (address, country, website, logo_url) on public.institutions to authenticated;
grant insert (id, institution_id, name, code, status), update (name, code, status), delete on public.departments to authenticated;
grant insert (id, institution_id, academic_year, name, starts_on, ends_on, status), update (academic_year, name, starts_on, ends_on, status), delete on public.academic_terms to authenticated;

create policy "institutions: members and Semitree admins read" on public.institutions for select to authenticated
  using (id in (select m.institution_id from public.institution_memberships m where m.user_id = (select auth.uid()) and m.status = 'active')
         or (select public.academic_is_platform_admin()));
create policy "institutions: own admin updates" on public.institutions for update to authenticated
  using (id in (select public.academic_my_institutions(array['institution_admin']))) with check (id in (select public.academic_my_institutions(array['institution_admin'])));

create policy "departments: members read" on public.departments for select to authenticated
  using (institution_id in (select public.academic_my_institutions()));
create policy "departments: institution admin adds" on public.departments for insert to authenticated
  with check (institution_id in (select public.academic_my_institutions(array['institution_admin'])));
create policy "departments: own admins update" on public.departments for update to authenticated
  using (id in (select public.academic_managed_departments())) with check (id in (select public.academic_managed_departments()));
create policy "departments: institution admin deletes" on public.departments for delete to authenticated
  using (institution_id in (select public.academic_my_institutions(array['institution_admin'])));

create policy "terms: members read" on public.academic_terms for select to authenticated
  using (institution_id in (select public.academic_my_institutions()));
create policy "terms: institution admin adds" on public.academic_terms for insert to authenticated
  with check (institution_id in (select public.academic_my_institutions(array['institution_admin'])));
create policy "terms: institution admin updates" on public.academic_terms for update to authenticated
  using (institution_id in (select public.academic_my_institutions(array['institution_admin']))) with check (institution_id in (select public.academic_my_institutions(array['institution_admin'])));
create policy "terms: institution admin deletes" on public.academic_terms for delete to authenticated
  using (institution_id in (select public.academic_my_institutions(array['institution_admin'])));

-- Part 2 adds a policy for teachers, who see the people in their own courses.
create policy "memberships: own" on public.institution_memberships for select to authenticated
  using (user_id = (select auth.uid()));
create policy "memberships: admins read their college or department" on public.institution_memberships for select to authenticated
  using (institution_id in (select public.academic_my_institutions(array['institution_admin'])) or department_id in (select public.academic_managed_departments()));

create policy "invitations: admins read their college or department" on public.institution_invitations for select to authenticated
  using (institution_id in (select public.academic_my_institutions(array['institution_admin'])) or department_id in (select public.academic_managed_departments()));

create policy "audit log: institution admin reads" on public.academic_audit_log for select to authenticated
  using (institution_id in (select public.academic_my_institutions(array['institution_admin'])));

create trigger zz_rate_limit before insert on public.departments for each row execute function private.rate_limit_insert('200', '3600');
create trigger zz_rate_limit before insert on public.academic_terms for each row execute function private.rate_limit_insert('60', '3600');

do $$
declare
  f text;
  slow constant text := 'Too many requests in a short time. Please wait a few minutes and try again.';
begin
  foreach f in array array[
    'public.academic_is_platform_admin()', 'public.academic_my_institutions(text[])', 'public.academic_managed_departments()',
    'public.academic_apply_institution(text, text, text, text, text)', 'public.academic_review_institution(uuid, text, text)',
    'public.academic_invite_member(uuid, text, text, uuid, text, text)', 'public.academic_revoke_invitation(uuid)', 'public.academic_my_invitations()',
    'public.academic_answer_invitation(uuid, boolean)', 'public.academic_add_role(uuid, text, uuid)', 'public.academic_update_membership(uuid, text, text, text)'
  ] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
  perform private.add_rate_limit('public.academic_apply_institution(text, text, text, text, text)'::regprocedure, 'user', 5, 86400, 'You have sent several applications today. Please try again tomorrow.');
  -- A class list is invited one person at a time.
  perform private.add_rate_limit('public.academic_invite_member(uuid, text, text, uuid, text, text)'::regprocedure, 'user', 2000, 3600, slow);
  perform private.add_rate_limit('public.academic_answer_invitation(uuid, boolean)'::regprocedure, 'user', 60, 3600, slow);
  perform private.add_rate_limit('public.academic_add_role(uuid, text, uuid)'::regprocedure, 'user', 600, 3600, slow);
  perform private.add_rate_limit('public.academic_update_membership(uuid, text, text, text)'::regprocedure, 'user', 2000, 3600, slow);
end $$;
revoke all on all functions in schema private from public, anon, authenticated;
