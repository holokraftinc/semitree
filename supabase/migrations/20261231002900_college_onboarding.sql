-- Migration 29: college onboarding (Phase 2 of the academic platform). Run migrations 26 to 28 first.
--
-- Adds to the tables of migration 26, and changes none of their rows' meaning:
--  * applications: contact person, state, city, type, logo; an application no longer makes the applicant a (waiting) administrator:
--    the Semitree administrator who approves it says who becomes the first administrator;
--  * invitation links: random, stored only as a hash, expiring, replaced when sent again, and used once. A link alone gives
--    nothing: the account that opens it must own the invited address;
--  * class lists: a checked preview and an import, always as students;
--  * lists of people and invitations with filters, the numbers for the college's dashboard, and its activity;
--  * notifications, written by triggers;
--  * a private storage bucket for logos.
--
-- To undo: supabase/rollback/20261231002900_college_onboarding_rollback.sql. Check: supabase/verify/verify_college_onboarding.sql.
do $$
begin
  if to_regclass('public.institution_invitations') is null or to_regprocedure('public.academic_export_my_data()') is null then
    raise exception 'Run migrations 26, 27 and 28 (the academic platform) before this file.';
  end if;
  if to_regclass('public.institution_contacts') is not null then
    raise exception 'College onboarding is already here. Nothing was changed.';
  end if;
end $$;

-- ------------------------------------------------------------------ colleges
alter table public.institutions
  add column state text check (char_length(state) <= 100),
  add column city text check (char_length(city) <= 100),
  add column institution_type text check (institution_type in ('university', 'college', 'polytechnic', 'institute', 'school', 'training_centre', 'other')),
  -- A file in the bucket institution-logos, always in the college's own folder.
  add column logo_path text,
  add column invitation_days smallint not null default 14 check (invitation_days between 1 and 60),
  add column join_codes_enabled boolean not null default true,
  add constraint institutions_logo_path check (logo_path is null or (split_part(logo_path, '/', 1) = id::text and logo_path ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}\.(png|jpg|webp)$'));
grant update (state, city, institution_type, logo_path, invitation_days, join_codes_enabled) on public.institutions to authenticated;

-- Its own table: every member of a college reads the college's row, but only its administrators need these.
create table public.institution_contacts (
  institution_id uuid primary key references public.institutions (id) on delete cascade,
  -- What the application was checked against, so only the SQL Editor changes it.
  official_email text not null check (official_email = lower(btrim(official_email)) and official_email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' and char_length(official_email) <= 254),
  contact_name   text not null check (char_length(btrim(contact_name)) between 2 and 150),
  contact_email  text not null check (contact_email = lower(btrim(contact_email)) and contact_email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' and char_length(contact_email) <= 254),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);
create index institution_contacts_official_email on public.institution_contacts (official_email);
create trigger z_touch before update on public.institution_contacts for each row execute function public.touch_updated_at();
alter table public.institution_contacts enable row level security;
revoke all on public.institution_contacts from anon, authenticated;
grant select, update (contact_name, contact_email) on public.institution_contacts to authenticated;

create policy "institutions: applicants read their own" on public.institutions for select to authenticated using (created_by = (select auth.uid()));
create policy "institutions: applicants correct a waiting one" on public.institutions for update to authenticated
  using (created_by = (select auth.uid()) and status = 'pending') with check (created_by = (select auth.uid()) and status = 'pending');
create policy "contacts: administrators, applicants and Semitree admins read" on public.institution_contacts for select to authenticated
  using (institution_id in (select public.academic_my_institutions(array['institution_admin'])) or (select public.academic_is_platform_admin())
         or institution_id in (select i.id from public.institutions i where i.created_by = (select auth.uid()) and i.status in ('pending', 'rejected')));
create policy "contacts: administrators update" on public.institution_contacts for update to authenticated
  using (institution_id in (select public.academic_my_institutions(array['institution_admin']))) with check (institution_id in (select public.academic_my_institutions(array['institution_admin'])));

-- The year of study a person belongs to ("2026-27"), for lists and filters.
alter table public.institution_memberships add column academic_year text check (academic_year ~ '^20[0-9]{2}(-[0-9]{2})?$');
alter table public.institution_invitations
  add column academic_year text check (academic_year ~ '^20[0-9]{2}(-[0-9]{2})?$'),
  add column last_sent_at timestamptz,
  add column sent_count smallint not null default 0;
create index institution_memberships_year on public.institution_memberships (institution_id, academic_year) where academic_year is not null;
create index institution_invitations_open on public.institution_invitations (institution_id, expires_at) where status = 'pending';

-- The same log as before, with the new columns.
drop trigger zz_audit on public.institutions;
create trigger zz_audit after insert or update or delete on public.institutions for each row
  execute function private.academic_audit('id', 'name', 'email_domain', 'status', 'country', 'state', 'city', 'address', 'website', 'institution_type', 'logo_path', 'invitation_days', 'join_codes_enabled');
drop trigger zz_audit on public.institution_memberships;
create trigger zz_audit after insert or update or delete on public.institution_memberships for each row
  execute function private.academic_audit('id', 'user_id', 'role', 'department_id', 'status', 'roll_number', 'academic_year');
drop trigger zz_audit on public.institution_invitations;
-- expires_at: sending an invitation again is logged.
create trigger zz_audit after insert or update or delete on public.institution_invitations for each row
  execute function private.academic_audit('id', 'role', 'department_id', 'status', 'membership_id', 'expires_at');

-- Migration 26 gave an applicant a waiting administrator membership. It never gave any right; from now on it isn't made.
update public.institution_memberships m set status = 'removed'
  from public.institutions i
 where i.id = m.institution_id and i.status = 'pending' and m.role = 'institution_admin' and m.user_id = i.created_by and m.status = 'active';

-- ------------------------------------------------------------------ invitation links
-- Only a SHA-256 hash is kept, so nobody who reads the database can use a link. One row per invitation: a new link ends the old one.
create table private.academic_invitation_tokens (
  invitation_id uuid primary key references public.institution_invitations (id) on delete cascade,
  token_hash    bytea not null unique,
  created_at    timestamptz not null default now()
);
revoke all on private.academic_invitation_tokens from public, anon, authenticated;

create or replace function private.academic_new_token(p_invitation uuid) returns text
language plpgsql security definer
set search_path = ''
as $$
declare
  -- Two random UUIDs: 244 random bits.
  t text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
begin
  insert into private.academic_invitation_tokens (invitation_id, token_hash) values (p_invitation, sha256(convert_to(t, 'UTF8')))
  on conflict (invitation_id) do update set token_hash = excluded.token_hash, created_at = now();
  return t;
end
$$;

create or replace function private.academic_token_invitation(p_token text) returns uuid
language sql stable security definer
set search_path = ''
as $$
  select invitation_id from private.academic_invitation_tokens where p_token ~ '^[0-9a-f]{64}$' and token_hash = sha256(convert_to(p_token, 'UTF8'))
$$;

-- "as***@college.edu": enough for the owner to recognise.
create or replace function private.academic_masked_email(p_email text) returns text
language sql immutable
set search_path = ''
as $$
  select left(split_part(p_email, '@', 1), least(2, char_length(split_part(p_email, '@', 1)) - 1)) || '***@' || split_part(p_email, '@', 2)
$$;

-- The first administrator of a college that has none is invited by Semitree; after that only the college's own people invite.
create or replace function private.academic_may_invite(p_institution uuid, p_role text, p_department uuid) returns boolean
language sql stable security definer
set search_path = ''
as $$
  select private.academic_can_manage_role(p_institution, p_role, p_department)
      or (p_role = 'institution_admin' and public.academic_is_platform_admin()
          and exists (select 1 from public.institutions i where i.id = p_institution and i.status = 'approved')
          and not exists (select 1 from public.institution_memberships m where m.institution_id = p_institution and m.role = 'institution_admin' and m.status = 'active'))
$$;

-- The one place an invitation is written. The callers check the right to invite first.
create or replace function private.academic_new_invitation(p_institution uuid, p_email text, p_role text, p_department uuid, p_display_name text, p_roll_number text, p_academic_year text)
returns public.institution_invitations
language plpgsql security definer
set search_path = ''
as $$
declare
  mail text := lower(btrim(p_email));
  roll text := case when p_role = 'student' then nullif(btrim(p_roll_number), '') end;
  v public.institution_invitations%rowtype;
begin
  if mail is null or mail !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' or char_length(mail) > 254 then
    raise exception 'That isn''t a valid email address.' using errcode = 'check_violation';
  end if;
  if exists (select 1 from public.departments d where d.id = p_department and d.status <> 'active') then
    raise exception 'That department is archived.' using errcode = 'check_violation';
  end if;
  if exists (select 1 from public.institution_memberships m join auth.users u on u.id = m.user_id
              where m.institution_id = p_institution and m.role = p_role and m.status = 'active' and lower(u.email::text) = mail
                and (p_role <> 'department_admin' or m.department_id = p_department)) then
    raise exception 'This person already has that role at your college.' using errcode = 'check_violation';
  end if;
  if roll is not null and exists (select 1 from public.institution_memberships m left join auth.users u on u.id = m.user_id
              where m.institution_id = p_institution and m.role = 'student' and lower(btrim(m.roll_number)) = lower(roll) and lower(u.email::text) is distinct from mail) then
    raise exception 'Another student already has that roll number.' using errcode = 'check_violation';
  end if;
  -- A repeated invitation replaces the open one.
  update public.institution_invitations set status = 'revoked'
   where institution_id = p_institution and email = mail and role = p_role and department_id is not distinct from p_department and status = 'pending';
  insert into public.institution_invitations (institution_id, email, role, department_id, display_name, roll_number, academic_year, invited_by, expires_at)
  select p_institution, mail, p_role, p_department, nullif(btrim(p_display_name), ''), roll, nullif(btrim(p_academic_year), ''), auth.uid(), now() + make_interval(days => i.invitation_days)
    from public.institutions i where i.id = p_institution
  returning * into v;
  return v;
end
$$;

-- The function of migration 26 (still there for an invitation without a link), now with the college's own expiry.
create or replace function private.academic_invite_member_impl(p_institution uuid, p_email text, p_role text, p_department uuid default null,
                                                                p_display_name text default null, p_roll_number text default null)
returns uuid
language plpgsql security definer
set search_path = ''
as $$
begin
  if not private.academic_can_manage_role(p_institution, p_role, p_department) then perform private.academic_denied(); end if;
  return (private.academic_new_invitation(p_institution, p_email, p_role, p_department, p_display_name, p_roll_number, null)).id;
end
$$;

-- Invites somebody and hands back the secret part of the link, this once.
create or replace function public.academic_create_invitation(p_institution uuid, p_email text, p_role text, p_department uuid default null,
                                                              p_display_name text default null, p_roll_number text default null, p_academic_year text default null)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v public.institution_invitations%rowtype;
begin
  if not private.academic_may_invite(p_institution, p_role, p_department) then perform private.academic_denied(); end if;
  v := private.academic_new_invitation(p_institution, p_email, p_role, p_department, p_display_name, p_roll_number, p_academic_year);
  return jsonb_build_object('id', v.id, 'email', v.email, 'expires_at', v.expires_at, 'token', private.academic_new_token(v.id));
end
$$;

-- A new link and a new end date for an open or expired invitation. The old link stops working.
create or replace function public.academic_resend_invitation(p_invitation uuid) returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v public.institution_invitations%rowtype;
begin
  select * into v from public.institution_invitations where id = p_invitation for update;
  if not found or not private.academic_may_invite(v.institution_id, v.role, v.department_id) then perform private.academic_denied(); end if;
  if v.status <> 'pending' then raise exception 'This invitation is no longer open. Send a new one.' using errcode = 'check_violation'; end if;
  update public.institution_invitations
     set expires_at = now() + make_interval(days => (select i.invitation_days from public.institutions i where i.id = v.institution_id)), invited_by = auth.uid()
   where id = v.id returning * into v;
  return jsonb_build_object('id', v.id, 'email', v.email, 'expires_at', v.expires_at, 'token', private.academic_new_token(v.id));
end
$$;

-- What the page behind a link shows, before signing in too. It says nothing about whether the address has a Semitree account.
create or replace function public.academic_open_invitation(p_token text) returns jsonb
language plpgsql stable security definer
set search_path = ''
as $$
declare
  v public.institution_invitations%rowtype;
  i public.institutions%rowtype;
  mail text;
begin
  select * into v from public.institution_invitations where id = private.academic_token_invitation(p_token);
  if not found then return jsonb_build_object('status', 'invalid'); end if;
  select * into i from public.institutions where id = v.institution_id;
  select lower(u.email::text) into mail from auth.users u where u.id = auth.uid();
  return jsonb_build_object(
    'status', case when v.status <> 'pending' then v.status when i.status <> 'approved' then 'closed' when v.expires_at <= now() then 'expired' else 'open' end,
    'institution', i.name, 'role', v.role, 'department', (select d.name from public.departments d where d.id = v.department_id),
    'email_hint', private.academic_masked_email(v.email), 'expires_at', v.expires_at,
    'account', case when auth.uid() is null then 'signed_out' when mail is distinct from v.email then 'other'
                    when private.academic_verified_email() is null then 'unconfirmed' else 'match' end);
end
$$;

-- Turns an open invitation into a membership. The callers have checked that it is open and that the address is the caller's.
create or replace function private.academic_take_invitation(p_invitation uuid) returns uuid
language plpgsql security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  v public.institution_invitations%rowtype;
  m uuid;
begin
  select * into v from public.institution_invitations where id = p_invitation;
  -- An earlier membership with the same role is switched on again: the college has just asked for it.
  select id into m from public.institution_memberships
   where institution_id = v.institution_id and user_id = uid and role = v.role and (v.role <> 'department_admin' or department_id = v.department_id) for update;
  if v.roll_number is not null and exists (select 1 from public.institution_memberships x
       where x.institution_id = v.institution_id and x.role = 'student' and lower(btrim(x.roll_number)) = lower(btrim(v.roll_number)) and x.id is distinct from m) then
    raise exception 'Another student already has the roll number of this invitation. Ask the college to correct it.' using errcode = 'check_violation';
  end if;
  if m is null then
    insert into public.institution_memberships (institution_id, user_id, role, department_id, display_name, roll_number, academic_year, created_by)
    values (v.institution_id, uid, v.role, v.department_id, coalesce(v.display_name, private.academic_own_name()), v.roll_number, v.academic_year, v.invited_by)
    returning id into m;
  else
    -- What the college switched off, only its administrator (or the administrator of that department) switches on.
    if exists (select 1 from public.institution_memberships x where x.id = m and x.status <> 'active' and x.department_id is distinct from v.department_id)
       and not exists (select 1 from public.institution_memberships a where a.user_id = v.invited_by and a.institution_id = v.institution_id
                          and a.role = 'institution_admin' and a.status = 'active') then
      raise exception 'Your earlier membership was switched off. Ask the college''s administrator to switch it on.' using errcode = 'check_violation';
    end if;
    update public.institution_memberships
       set status = 'active', department_id = coalesce(department_id, v.department_id), display_name = coalesce(v.display_name, display_name),
           roll_number = coalesce(v.roll_number, roll_number), academic_year = coalesce(v.academic_year, academic_year)
     where id = m;
  end if;
  update public.institution_invitations set status = 'accepted', membership_id = m where id = v.id;
  return m;
end
$$;

-- Accepts (or declines) with the link. Every refusal is an answer, not an error, so that the page can say what is wrong and the
-- rate limit counts the call. It works once: afterwards the invitation isn't open any more.
create or replace function public.academic_accept_invitation(p_token text, p_accept boolean default true) returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v public.institution_invitations%rowtype;
  mail text;
  m uuid;
begin
  if auth.uid() is null then raise exception 'Sign in first.' using errcode = 'insufficient_privilege'; end if;
  select * into v from public.institution_invitations where id = private.academic_token_invitation(p_token) for update;
  if not found then return jsonb_build_object('status', 'invalid'); end if;
  select lower(u.email::text) into mail from auth.users u where u.id = auth.uid();
  if mail is distinct from v.email then return jsonb_build_object('status', 'wrong_account', 'email_hint', private.academic_masked_email(v.email)); end if;
  if private.academic_verified_email() is null then return jsonb_build_object('status', 'unconfirmed'); end if;
  if v.status <> 'pending' then return jsonb_build_object('status', v.status, 'institution_id', v.institution_id); end if;
  if not exists (select 1 from public.institutions i where i.id = v.institution_id and i.status = 'approved') then return jsonb_build_object('status', 'closed'); end if;
  if v.expires_at <= now() then return jsonb_build_object('status', 'expired'); end if;
  if p_accept is not true then
    update public.institution_invitations set status = 'declined' where id = v.id;
    return jsonb_build_object('status', 'declined');
  end if;
  m := private.academic_take_invitation(v.id);
  return jsonb_build_object('status', 'joined', 'institution_id', v.institution_id, 'membership_id', m);
end
$$;

-- The function of migration 26 for the list of one's own invitations: same rules, same result.
create or replace function private.academic_answer_invitation_impl(p_invitation uuid, p_accept boolean) returns uuid
language plpgsql security definer
set search_path = ''
as $$
declare
  v public.institution_invitations%rowtype;
begin
  select * into v from public.institution_invitations where id = p_invitation for update;
  if auth.uid() is null or v.id is null or v.email is distinct from private.academic_verified_email() then perform private.academic_denied(); end if;
  if v.status <> 'pending' or v.expires_at <= now()
     or not exists (select 1 from public.institutions i where i.id = v.institution_id and i.status = 'approved') then
    raise exception 'This invitation is no longer open. Ask the college for a new one.' using errcode = 'check_violation';
  end if;
  if p_accept is not true then
    update public.institution_invitations set status = 'declined' where id = v.id;
    return null;
  end if;
  return private.academic_take_invitation(v.id);
end
$$;

-- ------------------------------------------------------------------ applications and approval
-- "The St. Xavier's College" and "the st xaviers  college" are the same name.
create or replace function private.academic_plain_name(p_name text) returns text
language sql immutable
set search_path = ''
as $$
  select btrim(regexp_replace(regexp_replace(regexp_replace(lower(p_name), '[''’.]', '', 'g'), '[[:space:][:punct:]]+', ' ', 'g'), '^ ?the ', ''))
$$;
create or replace function private.academic_host(p_url text) returns text
language sql immutable
set search_path = ''
as $$
  select regexp_replace(lower(substring(p_url from '^https?://([^/:?#]+)')), '^www\.', '')
$$;

drop function public.academic_apply_institution(text, text, text, text, text);
drop function private.academic_apply_institution_impl(text, text, text, text, text);
-- Asks for a college to be added. It gives the applicant nothing except a view of their own application.
create or replace function public.academic_apply_institution(p_name text, p_country text, p_official_email text, p_contact_name text, p_contact_email text,
                                                              p_website text default null, p_state text default null, p_city text default null,
                                                              p_address text default null, p_type text default null)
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
  -- One application at a time, so that two can't both pass the check for duplicates.
  perform pg_advisory_xact_lock(hashtextextended('academic_apply', 0));
  if (select count(*) from public.institutions where created_by = uid and status = 'pending') >= 3 then
    raise exception 'You already have three colleges waiting for approval.' using errcode = 'check_violation';
  end if;
  if exists (select 1 from public.institutions i left join public.institution_contacts c on c.institution_id = i.id
              where i.status <> 'rejected'
                and ((private.academic_plain_name(i.name) = private.academic_plain_name(p_name) and lower(btrim(i.country)) = lower(btrim(p_country)))
                     or c.official_email = lower(btrim(p_official_email)))) then
    raise exception 'This college is already registered or waiting for approval. Ask its administrator to invite you.' using errcode = 'unique_violation';
  end if;
  insert into public.institutions (name, country, state, city, address, website, institution_type, created_by)
  values (btrim(p_name), btrim(p_country), nullif(btrim(p_state), ''), nullif(btrim(p_city), ''), nullif(btrim(p_address), ''), nullif(btrim(p_website), ''), nullif(p_type, ''), uid)
  returning id into inst;
  insert into public.institution_contacts (institution_id, official_email, contact_name, contact_email)
  values (inst, lower(btrim(p_official_email)), btrim(p_contact_name), lower(btrim(p_contact_email)));
  return inst;
end
$$;

-- The applicant takes back an application that nobody has decided on yet.
create or replace function public.academic_withdraw_application(p_institution uuid) returns void
language plpgsql security definer
set search_path = ''
as $$
begin
  -- Rows made before this migration may have a switched-off membership.
  if not exists (select 1 from public.institutions where id = p_institution and created_by = auth.uid() and status = 'pending' for update) then perform private.academic_denied(); end if;
  delete from public.institution_memberships where institution_id = p_institution;
  delete from public.institutions where id = p_institution;
end
$$;

drop function public.academic_review_institution(uuid, text, text);
-- Approves, rejects or suspends. With the first approval the Semitree administrator says who runs the college:
-- 'applicant' = the person who applied; 'official' = whoever owns the official address, by invitation (the answer has its link).
create or replace function public.academic_review_institution(p_institution uuid, p_status text, p_note text default null, p_email_domain text default null, p_admin text default 'applicant')
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  i public.institutions%rowtype;
  m uuid;
  v public.institution_invitations%rowtype;
begin
  if not public.academic_is_platform_admin() then perform private.academic_denied(); end if;
  if p_status is null or p_status not in ('approved', 'suspended', 'rejected') then
    raise exception 'The status must be approved, suspended or rejected.' using errcode = 'check_violation';
  end if;
  select * into i from public.institutions where id = p_institution for update;
  if not found then perform private.academic_denied(); end if;
  if p_status = 'suspended' and i.status <> 'approved' then raise exception 'Only an approved college can be suspended.' using errcode = 'check_violation'; end if;
  if p_status = 'rejected' and i.status not in ('pending', 'rejected') then raise exception 'This college was approved already. Suspend it instead.' using errcode = 'check_violation'; end if;
  update public.institutions
     set status = p_status, status_note = nullif(btrim(p_note), ''), reviewed_at = now(),
         email_domain = coalesce(nullif(lower(ltrim(btrim(p_email_domain), '@')), ''), email_domain)
   where id = p_institution;
  if p_status <> 'approved' or exists (select 1 from public.institution_memberships where institution_id = p_institution and role = 'institution_admin' and status = 'active') then
    return jsonb_build_object('status', p_status);
  end if;
  if p_admin = 'applicant' then
    if i.created_by is null or not exists (select 1 from auth.users u where u.id = i.created_by and u.email_confirmed_at is not null) then
      raise exception 'The applicant has no confirmed account any more. Invite the official address instead.' using errcode = 'check_violation';
    end if;
    update public.institution_memberships set status = 'active' where institution_id = p_institution and user_id = i.created_by and role = 'institution_admin' returning id into m;
    if m is null then
      insert into public.institution_memberships (institution_id, user_id, role, display_name, created_by)
      select p_institution, i.created_by, 'institution_admin', nullif(left(btrim(concat_ws(' ', p.first_name, p.last_name)), 150), ''), auth.uid()
        from (select 1) one left join public.profiles p on p.id = i.created_by;
    end if;
    return jsonb_build_object('status', p_status, 'admin', 'applicant');
  elsif p_admin = 'official' then
    v := private.academic_new_invitation(p_institution, (select official_email from public.institution_contacts where institution_id = p_institution), 'institution_admin', null,
                                         (select contact_name from public.institution_contacts where institution_id = p_institution), null, null);
    return jsonb_build_object('status', p_status, 'admin', 'official', 'invitation', jsonb_build_object('id', v.id, 'email', v.email, 'expires_at', v.expires_at, 'token', private.academic_new_token(v.id)));
  end if;
  raise exception 'Say who runs the college: applicant or official.' using errcode = 'check_violation';
end
$$;

-- What a Semitree administrator needs to decide, with other colleges that look like the same one.
create or replace function public.academic_review_list(p_status text default 'pending') returns jsonb
language plpgsql stable security definer
set search_path = ''
as $$
begin
  if not public.academic_is_platform_admin() then perform private.academic_denied(); end if;
  return (
    select coalesce(jsonb_agg(x.item order by x.created_at desc), '[]') from (
      select i.created_at, to_jsonb(i) || jsonb_build_object(
        'contact', to_jsonb(c) - 'institution_id',
        'applicant', jsonb_build_object('email', u.email::text, 'confirmed', u.email_confirmed_at is not null, 'name', nullif(btrim(concat_ws(' ', p.first_name, p.last_name)), ''),
                                        'is_official', coalesce(lower(u.email::text) = c.official_email and u.email_confirmed_at is not null, false)),
        'admins', (select count(*) from public.institution_memberships m where m.institution_id = i.id and m.role = 'institution_admin' and m.status = 'active'),
        'admin_invitation', (select jsonb_build_object('id', v.id, 'email', v.email, 'expires_at', v.expires_at) from public.institution_invitations v
                              where v.institution_id = i.id and v.role = 'institution_admin' and v.status = 'pending' order by v.created_at desc limit 1),
        'similar', (select coalesce(jsonb_agg(jsonb_build_object('name', o.name, 'status', o.status)), '[]') from public.institutions o left join public.institution_contacts oc on oc.institution_id = o.id
                     where o.id <> i.id and o.status <> 'rejected'
                       and (private.academic_plain_name(o.name) = private.academic_plain_name(i.name) or private.academic_host(o.website) = private.academic_host(i.website)
                            or split_part(oc.official_email, '@', 2) = split_part(c.official_email, '@', 2)
                               and split_part(c.official_email, '@', 2) not in ('gmail.com', 'yahoo.com', 'yahoo.co.in', 'outlook.com', 'hotmail.com', 'rediffmail.com', 'icloud.com', 'proton.me'))))
        as item
        from public.institutions i
        left join public.institution_contacts c on c.institution_id = i.id
        left join auth.users u on u.id = i.created_by
        left join public.profiles p on p.id = i.created_by
       where i.status = p_status
       order by i.created_at desc limit 200) x);
end
$$;

-- ------------------------------------------------------------------ people
-- Corrects what the college records about a person. Null leaves a value as it is; '' empties the roll number or year.
create or replace function public.academic_edit_member(p_membership uuid, p_display_name text default null, p_roll_number text default null, p_academic_year text default null, p_department uuid default null)
returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  o public.institution_memberships%rowtype;
begin
  select * into o from public.institution_memberships where id = p_membership for update;
  if not found or not private.academic_can_manage_role(o.institution_id, o.role, o.department_id)
     or (p_department is not null and not private.academic_can_manage_role(o.institution_id, o.role, p_department)) then perform private.academic_denied(); end if;
  if o.user_id is null then raise exception 'This account was deleted.' using errcode = 'check_violation'; end if;
  if o.role = 'department_admin' and p_department is not null and p_department <> o.department_id then
    raise exception 'A department administrator belongs to one department. Invite them for the other one.' using errcode = 'check_violation';
  end if;
  if o.role = 'student' and nullif(btrim(p_roll_number), '') is not null and exists (select 1 from public.institution_memberships x
       where x.institution_id = o.institution_id and x.role = 'student' and x.id <> o.id and lower(btrim(x.roll_number)) = lower(btrim(p_roll_number))) then
    raise exception 'Another student already has that roll number.' using errcode = 'check_violation';
  end if;
  update public.institution_memberships
     set display_name = coalesce(nullif(btrim(p_display_name), ''), display_name),
         roll_number = case when p_roll_number is null or role <> 'student' then roll_number else nullif(btrim(p_roll_number), '') end,
         academic_year = case when p_academic_year is null then academic_year else nullif(btrim(p_academic_year), '') end,
         department_id = coalesce(p_department, department_id)
   where id = o.id;
end
$$;

-- A page of the college's people, with their addresses, for its administrators only (a department's administrator: that department).
create or replace function public.academic_list_members(p_institution uuid, p_roles text[] default null, p_status text default null, p_department uuid default null,
                                                         p_academic_year text default null, p_course uuid default null, p_search text default null,
                                                         p_limit integer default 50, p_offset integer default 0)
returns jsonb
language plpgsql stable security definer
set search_path = ''
as $$
declare
  whole boolean := p_institution in (select public.academic_my_institutions(array['institution_admin']));
  mine uuid[] := array(select d.id from public.departments d where d.institution_id = p_institution and d.id in (select public.academic_managed_departments()));
  q text := lower(nullif(btrim(p_search), ''));
begin
  if not whole and coalesce(cardinality(mine), 0) = 0 then perform private.academic_denied(); end if;
  return (
    with hit as (
      select m.*, case when m.status <> 'removed' then u.email::text end as email, d.name as department
        from public.institution_memberships m
        left join auth.users u on u.id = m.user_id
        left join public.departments d on d.id = m.department_id
       where m.institution_id = p_institution and (whole or m.department_id = any (mine))
         and (p_roles is null or m.role = any (p_roles))
         and (p_status is null or m.status = p_status)
         and (p_department is null or m.department_id = p_department)
         and (p_academic_year is null or m.academic_year = p_academic_year)
         and (p_course is null or exists (select 1 from public.course_enrolments e where e.course_id = p_course and e.membership_id = m.id and e.status in ('pending', 'active', 'completed'))
              or exists (select 1 from public.course_staff s where s.course_id = p_course and s.membership_id = m.id and s.status = 'active'))
         and (q is null or position(q in lower(concat_ws(' ', m.display_name, m.roll_number, case when m.status <> 'removed' then u.email::text end))) > 0)
    )
    select jsonb_build_object('total', (select count(*) from hit), 'rows', coalesce((select jsonb_agg(jsonb_build_object(
        'id', h.id, 'name', h.display_name, 'email', h.email, 'role', h.role, 'status', h.status, 'department_id', h.department_id, 'department', h.department,
        'roll_number', h.roll_number, 'academic_year', h.academic_year, 'joined_at', h.created_at, 'account_deleted', h.user_id is null, 'is_me', h.user_id is not distinct from auth.uid(),
        'courses', (select count(*) from public.course_enrolments e where e.membership_id = h.id and e.status in ('pending', 'active')) + (select count(*) from public.course_staff s where s.membership_id = h.id and s.status = 'active'))
        order by h.sort, h.id)
      from (select *, lower(coalesce(roll_number, display_name, email, '')) as sort from hit order by 
              lower(coalesce(roll_number, display_name, email, '')), id limit least(greatest(p_limit, 1), 200) offset greatest(p_offset, 0)) h), '[]')));
end
$$;

-- The same for invitations. An open one past its date is called expired.
create or replace function public.academic_list_invitations(p_institution uuid, p_roles text[] default null, p_status text default null, p_search text default null,
                                                             p_limit integer default 50, p_offset integer default 0)
returns jsonb
language plpgsql stable security definer
set search_path = ''
as $$
declare
  whole boolean := p_institution in (select public.academic_my_institutions(array['institution_admin']));
  mine uuid[] := array(select d.id from public.departments d where d.institution_id = p_institution and d.id in (select public.academic_managed_departments()));
  q text := lower(nullif(btrim(p_search), ''));
begin
  if not whole and coalesce(cardinality(mine), 0) = 0 then perform private.academic_denied(); end if;
  return (
    with hit as (
      select v.*, d.name as department, case when v.status = 'pending' and v.expires_at <= now() then 'expired' else v.status end as state
        from public.institution_invitations v left join public.departments d on d.id = v.department_id
       where v.institution_id = p_institution and (whole or (v.department_id = any (mine) and v.role in ('faculty', 'teaching_assistant', 'student')))
         and (p_roles is null or v.role = any (p_roles))
         and (q is null or position(q in lower(concat_ws(' ', v.email, v.display_name, v.roll_number))) > 0)
    ), wanted as (select * from hit where p_status is null or state = p_status)
    select jsonb_build_object('total', (select count(*) from wanted), 'rows', coalesce((select jsonb_agg(jsonb_build_object(
        'id', h.id, 'email', h.email, 'name', h.display_name, 'role', h.role, 'department', h.department, 'roll_number', h.roll_number, 'academic_year', h.academic_year,
        'status', h.state, 'created_at', h.created_at, 'expires_at', h.expires_at, 'last_sent_at', h.last_sent_at) order by h.created_at desc, h.email)
      from (select * from wanted order by created_at desc, email limit least(greatest(p_limit, 1), 200) offset greatest(p_offset, 0)) h), '[]')));
end
$$;

-- ------------------------------------------------------------------ class lists
-- Checks a class list row by row, and with p_commit invites the rows that are in order. Everybody becomes a student: a role in the
-- file is not even read. The import checks again, so what was previewed can't be changed on the way.
-- p_rows: [{"line": 2, "email": "…", "name": "…", "roll_number": "…", "department": "<code>", "academic_year": "2026-27"}]
create or replace function public.academic_import_students(p_institution uuid, p_rows jsonb, p_commit boolean default false) returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  whole boolean := p_institution in (select public.academic_my_institutions(array['institution_admin']));
  mine uuid[] := array(select d.id from public.departments d where d.institution_id = p_institution and d.id in (select public.academic_managed_departments()));
  r record;
  mail text; full_name text; roll text; dept_code text; ay text;
  dept uuid;
  why text[];
  result text;
  seen_mail jsonb := '{}';
  seen_roll jsonb := '{}';
  members jsonb; rolls jsonb; waiting jsonb; waiting_rolls jsonb; codes jsonb;
  v public.institution_invitations%rowtype;
  report jsonb[] := '{}';
  item jsonb;
  n_ok integer := 0; n_error integer := 0; n_duplicate integer := 0;
begin
  if not whole and coalesce(cardinality(mine), 0) = 0 then perform private.academic_denied(); end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) = 0 then raise exception 'The list has no rows.' using errcode = 'check_violation'; end if;
  if jsonb_array_length(p_rows) > 1000 then raise exception 'Import at most 1,000 students at a time.' using errcode = 'check_violation'; end if;
  -- One import at a time for a college, so that two lists can't both use the same roll number.
  if p_commit then perform pg_advisory_xact_lock(hashtextextended('academic_import:' || p_institution::text, 0)); end if;

  select coalesce(jsonb_object_agg(lower(u.email::text), m.status), '{}') into members
    from public.institution_memberships m join auth.users u on u.id = m.user_id where m.institution_id = p_institution and m.role = 'student' and u.email is not null;
  select coalesce(jsonb_object_agg(lower(btrim(m.roll_number)), coalesce(lower(u.email::text), '')), '{}') into rolls
    from public.institution_memberships m left join auth.users u on u.id = m.user_id where m.institution_id = p_institution and m.role = 'student' and m.roll_number is not null;
  select coalesce(jsonb_object_agg(i.email, true), '{}'), coalesce(jsonb_object_agg(lower(btrim(i.roll_number)), i.email) filter (where i.roll_number is not null), '{}') into waiting, waiting_rolls
    from public.institution_invitations i where i.institution_id = p_institution and i.role = 'student' and i.status = 'pending' and i.expires_at > now();
  select coalesce(jsonb_object_agg(lower(d.code), d.id), '{}') into codes from public.departments d where d.institution_id = p_institution and d.status = 'active' and (whole or d.id = any (mine));

  for r in select x.value as j, x.ordinality as n from jsonb_array_elements(p_rows) with ordinality x loop
    why := '{}'; dept := null; result := 'ready';
    mail := lower(btrim(coalesce(r.j ->> 'email', '')));
    full_name := btrim(coalesce(r.j ->> 'name', ''));
    roll := btrim(coalesce(r.j ->> 'roll_number', ''));
    dept_code := btrim(coalesce(r.j ->> 'department', ''));
    ay := btrim(coalesce(r.j ->> 'academic_year', ''));
    if mail = '' then why := why || 'The email address is missing.'::text;
    elsif mail !~ '^[^@\s,;<>"]+@[^@\s,;<>"]+\.[^@\s,;<>".]+$' or char_length(mail) > 254 then why := why || 'The email address isn''t valid.'::text; end if;
    if full_name = '' then why := why || 'The name is missing.'::text;
    elsif char_length(full_name) > 150 then why := why || 'The name is longer than 150 characters.'::text; end if;
    if char_length(roll) > 60 then why := why || 'The roll number is longer than 60 characters.'::text; end if;
    if ay <> '' and ay !~ '^20[0-9]{2}(-[0-9]{2})?$' then why := why || 'Write the academic year like 2026-27.'::text; end if;
    if dept_code <> '' then
      dept := (codes ->> lower(dept_code))::uuid;
      if dept is null then why := why || ('There is no department with the code ' || left(dept_code, 30) || '.')::text; end if;
    elsif not whole then
      why := why || 'The department code is missing.'::text;
    end if;
    if roll <> '' and seen_roll ? lower(roll) and seen_roll ->> lower(roll) <> mail then why := why || 'Another row has the same roll number.'::text; end if;
    if roll <> '' and rolls ? lower(roll) and rolls ->> lower(roll) <> mail then why := why || 'Another student of the college has this roll number.'::text;
    elsif roll <> '' and waiting_rolls ? lower(roll) and waiting_rolls ->> lower(roll) <> mail then why := why || 'Somebody already invited has this roll number.'::text; end if;
    if members ->> mail = 'suspended' then why := why || 'This student is deactivated. Reactivate them in the list of students.'::text; end if;

    if cardinality(why) > 0 then result := 'error';
    elsif seen_mail ? mail then result := 'duplicate'; why := array['The same address is already in row ' || (seen_mail ->> mail) || '.'];
    elsif members ->> mail = 'active' then result := 'duplicate'; why := array['Already a student of the college.'];
    elsif waiting ? mail then result := 'duplicate'; why := array['Already invited. The invitation is still open.'];
    end if;
    if mail <> '' and not seen_mail ? mail then seen_mail := seen_mail || jsonb_build_object(mail, coalesce(r.j ->> 'line', r.n::text)); end if;
    if roll <> '' and not seen_roll ? lower(roll) then seen_roll := seen_roll || jsonb_build_object(lower(roll), mail); end if;

    item := jsonb_build_object('line', coalesce(r.j -> 'line', to_jsonb(r.n)), 'email', left(mail, 254), 'name', left(full_name, 150), 'roll_number', left(roll, 60),
                               'department', left(dept_code, 30), 'academic_year', left(ay, 20), 'result', result, 'messages', to_jsonb(why));
    if result = 'ready' then
      n_ok := n_ok + 1;
      if p_commit then
        v := private.academic_new_invitation(p_institution, mail, 'student', dept, full_name, roll, ay);
        item := item || jsonb_build_object('result', 'invited', 'id', v.id, 'token', private.academic_new_token(v.id));
      end if;
    elsif result = 'error' then n_error := n_error + 1;
    else n_duplicate := n_duplicate + 1; end if;
    report := report || item;
  end loop;
  return jsonb_build_object('committed', coalesce(p_commit, false), 'total', cardinality(report), 'ready', n_ok, 'errors', n_error, 'duplicates', n_duplicate, 'rows', to_jsonb(report));
end
$$;

-- ------------------------------------------------------------------ dashboard
-- What a line of the log is about, in words an administrator knows. Null when it is gone.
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

create or replace function public.academic_activity(p_institution uuid, p_before bigint default null, p_limit integer default 30) returns jsonb
language plpgsql stable security definer
set search_path = ''
as $$
begin
  if p_institution is null or p_institution not in (select public.academic_my_institutions(array['institution_admin'])) then perform private.academic_denied(); end if;
  return (
    select coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'at', a.occurred_at, 'action', a.action, 'entity', a.entity, 'detail', a.detail #- '{old,user_id}' #- '{new,user_id}',
             'about', coalesce(private.academic_label(a.entity, a.entity_id), a.detail -> 'old' ->> 'name'),
             -- Names from the college's own record. A Semitree administrator isn't a member and is called Semitree.
             'actor', case when a.actor_id is null then null when a.actor_id = auth.uid() then 'You'
                           else coalesce((select m.display_name from public.institution_memberships m where m.institution_id = p_institution and m.user_id = a.actor_id and m.display_name is not null order by m.created_at limit 1),
                                         case when exists (select 1 from private.platform_admins p where p.user_id = a.actor_id) then 'Semitree' end) end)
             order by a.id desc), '[]')
      from (select * from public.academic_audit_log l where l.institution_id = p_institution and (p_before is null or l.id < p_before)
             order by l.id desc limit least(greatest(p_limit, 1), 100)) a);
end
$$;

create or replace function public.academic_overview(p_institution uuid) returns jsonb
language plpgsql stable security definer
set search_path = ''
as $$
begin
  if p_institution is null or p_institution not in (select public.academic_my_institutions(array['institution_admin'])) then perform private.academic_denied(); end if;
  return jsonb_build_object(
    'students', (select count(*) from public.institution_memberships where institution_id = p_institution and role = 'student' and status = 'active'),
    'teachers', (select count(*) from public.institution_memberships where institution_id = p_institution and role = 'faculty' and status = 'active'),
    'departments', (select count(*) from public.departments where institution_id = p_institution and status = 'active'),
    'courses', (select count(*) from public.courses where institution_id = p_institution and status <> 'archived'),
    'pending_invitations', (select count(*) from public.institution_invitations where institution_id = p_institution and status = 'pending' and expires_at > now()),
    'expired_invitations', (select count(*) from public.institution_invitations where institution_id = p_institution and status = 'pending' and expires_at <= now()),
    'terms', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name, 'academic_year', academic_year, 'starts_on', starts_on, 'ends_on', ends_on) order by starts_on), '[]')
                from public.academic_terms where institution_id = p_institution and status = 'active'),
    'activity', public.academic_activity(p_institution, null, 8));
end
$$;

-- ------------------------------------------------------------------ joining with a course code
-- Migration 27's function, and the college's switch for join codes.
create or replace function private.academic_join_codes_off(p_institution uuid) returns boolean
language sql stable security definer
set search_path = ''
as $$
  select not i.join_codes_enabled from public.institutions i where i.id = p_institution
$$;
do $$
declare
  body text := pg_get_functiondef('private.academic_join_course_impl(text)'::regprocedure);
  spot constant text := 'select * into i from public.institutions where id = j.institution_id;';
begin
  if length(body) - length(replace(body, spot, '')) <> length(spot) then
    raise exception 'academic_join_course is not the version of migration 27. Nothing was changed.';
  end if;
  execute replace(body, spot, spot || $new$
  if private.academic_join_codes_off(j.institution_id) then
    return jsonb_build_object('status', 'refused', 'message', 'This college doesn''t use course codes. Ask it to invite you.');
  end if;$new$);
end $$;

-- ------------------------------------------------------------------ notifications
create table public.notifications (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null references auth.users (id) on delete cascade,
  kind           text not null check (kind in ('invitation', 'invitation_accepted', 'invitation_declined', 'membership_added', 'membership_changed', 'college_approved', 'college_rejected', 'college_suspended')),
  institution_id uuid references public.institutions (id) on delete cascade,
  -- What the text is made of (names, roles, the new status). Never a link's secret.
  data           jsonb not null default '{}'::jsonb check (jsonb_typeof(data) = 'object'),
  read_at        timestamptz,
  -- Whose action caused it: their browser asks for the email to go out (docs/ACADEMIC_PLATFORM.md).
  actor_id       uuid references auth.users (id) on delete set null,
  email_state    text not null default 'none' check (email_state in ('none', 'queued', 'sent')),
  created_at     timestamptz not null default now()
);
create index notifications_user on public.notifications (user_id, created_at desc);
create index notifications_institution on public.notifications (institution_id) where institution_id is not null;
create index notifications_actor on public.notifications (actor_id) where actor_id is not null;
alter table public.notifications enable row level security;
revoke all on public.notifications from anon, authenticated;
grant select (id, user_id, kind, institution_id, data, read_at, created_at), update (read_at), delete on public.notifications to authenticated;
create policy "notifications: own read" on public.notifications for select to authenticated using (user_id = (select auth.uid()));
create policy "notifications: own mark" on public.notifications for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "notifications: own delete" on public.notifications for delete to authenticated using (user_id = (select auth.uid()));

create or replace function private.academic_notify(p_user uuid, p_kind text, p_institution uuid, p_data jsonb, p_email boolean) returns void
language plpgsql security definer
set search_path = ''
as $$
begin
  -- Nobody is told about what they did themselves.
  if p_user is null or p_user is not distinct from auth.uid() then return; end if;
  insert into public.notifications (user_id, kind, institution_id, data, actor_id, email_state)
  select p_user, p_kind, p_institution, jsonb_build_object('institution', i.name) || p_data, auth.uid(), case when p_email and auth.uid() is not null then 'queued' else 'none' end
    from public.institutions i where i.id = p_institution;
end
$$;

create or replace function private.academic_notify_invitation() returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    -- Its email is the invitation itself, which has the link.
    perform private.academic_notify(u.id, 'invitation', new.institution_id, jsonb_build_object('role', new.role, 'invitation_id', new.id), false)
       from auth.users u where lower(u.email::text) = new.email and u.email_confirmed_at is not null;
  elsif new.status in ('accepted', 'declined') and old.status = 'pending' then
    -- No email for every student of a class list.
    perform private.academic_notify(new.invited_by, 'invitation_' || new.status, new.institution_id,
                                    jsonb_build_object('role', new.role, 'name', coalesce(new.display_name, new.email)), new.role <> 'student');
  end if;
  return null;
end
$$;
create trigger zz_notify after insert or update of status on public.institution_invitations for each row execute function private.academic_notify_invitation();

create or replace function private.academic_notify_membership() returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    perform private.academic_notify(new.user_id, 'membership_added', new.institution_id, jsonb_build_object('role', new.role), true);
  elsif new.status <> old.status then
    perform private.academic_notify(new.user_id, 'membership_changed', new.institution_id, jsonb_build_object('role', new.role, 'status', new.status), true);
  end if;
  return null;
end
$$;
create trigger zz_notify after insert or update of status on public.institution_memberships for each row execute function private.academic_notify_membership();

create or replace function private.academic_notify_institution() returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  if new.status = old.status or new.status = 'pending' then return null; end if;
  perform private.academic_notify(x.user_id, 'college_' || new.status, new.id, jsonb_strip_nulls(jsonb_build_object('note', new.status_note)), true)
     from (select new.created_by as user_id where old.status in ('pending', 'rejected')
           union select m.user_id from public.institution_memberships m where m.institution_id = new.id and m.role = 'institution_admin' and m.status = 'active') x;
  return null;
end
$$;
create trigger zz_notify after update of status on public.institutions for each row execute function private.academic_notify_institution();

-- ------------------------------------------------------------------ email (called by the Edge Function academic-mail, never by a browser)
-- What to write to the people behind these links, if this person may invite them. Each address at most once a minute and five
-- times a day; a college at most 5,000 a day. A link that isn't right is left out, without saying why.
create or replace function public.academic_mail_invitations(p_user uuid, p_tokens text[]) returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  out jsonb := '[]';
  t text;
  v public.institution_invitations%rowtype;
begin
  -- From here on the checks below ask about this person, as they do for a browser.
  perform set_config('request.jwt.claims', jsonb_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  foreach t in array p_tokens[1:100] loop
    select * into v from public.institution_invitations where id = private.academic_token_invitation(t) for update;
    continue when not found or v.status <> 'pending' or v.expires_at <= now() or not private.academic_may_invite(v.institution_id, v.role, v.department_id)
      or not exists (select 1 from public.institutions i where i.id = v.institution_id and i.status = 'approved')
      or v.last_sent_at > now() - interval '1 minute' or (v.last_sent_at > now() - interval '1 day' and v.sent_count >= 5)
      or (select count(*) from public.institution_invitations x where x.institution_id = v.institution_id and x.last_sent_at > now() - interval '1 day') >= 5000;
    update public.institution_invitations set sent_count = case when last_sent_at > now() - interval '1 day' then sent_count + 1 else 1 end, last_sent_at = now() where id = v.id;
    out := out || jsonb_build_object('id', v.id, 'token', t, 'email', v.email, 'name', v.display_name, 'role', v.role, 'expires_at', v.expires_at,
      'institution', (select name from public.institutions where id = v.institution_id), 'department', (select name from public.departments where id = v.department_id));
  end loop;
  return out;
end
$$;
-- The provider refused them: they count as not sent.
create or replace function public.academic_mail_invitations_failed(p_ids uuid[]) returns void
language sql security definer
set search_path = ''
as $$
  update public.institution_invitations set sent_count = greatest(sent_count - 1, 0), last_sent_at = null where id = any (p_ids)
$$;
-- The notifications that this person's own actions caused and that nobody has mailed yet.
create or replace function public.academic_mail_notices(p_user uuid) returns jsonb
language sql security definer
set search_path = ''
as $$
  with mine as (
    select n.id from public.notifications n where n.actor_id = p_user and n.email_state = 'queued' and n.created_at > now() - interval '1 day' order by n.created_at limit 100 for update skip locked
  ), taken as (
    update public.notifications n set email_state = 'sent' from mine where n.id = mine.id returning n.*
  )
  select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'kind', t.kind, 'data', t.data, 'email', u.email::text) order by t.created_at), '[]')
    from taken t join auth.users u on u.id = t.user_id where u.email_confirmed_at is not null
$$;
create or replace function public.academic_mail_notices_failed(p_ids uuid[]) returns void
language sql security definer
set search_path = ''
as $$
  update public.notifications set email_state = 'queued' where id = any (p_ids) and email_state = 'sent'
$$;

-- ------------------------------------------------------------------ logos
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  ('institution-logos', 'institution-logos', false, 1048576, array['image/png', 'image/jpeg', 'image/webp'])
on conflict (id) do nothing;

-- <college id>/<random>.png: by the college's administrators, and by the applicant while it waits. At most ten files each.
create or replace function public.academic_may_write_logo(p_path text, p_new boolean) returns boolean
language sql stable security definer
set search_path = ''
as $$
  select p_path ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}\.(png|jpg|webp)$'
     and exists (select 1 from public.institutions i where i.id::text = split_part(p_path, '/', 1)
                   and (i.id in (select public.academic_my_institutions(array['institution_admin'])) or (i.created_by = auth.uid() and i.status = 'pending')))
     and (not p_new or (select count(*) from storage.objects o where o.bucket_id = 'institution-logos' and split_part(o.name, '/', 1) = split_part(p_path, '/', 1)) < 10)
$$;
-- Whoever may see the college's row sees its logo.
create policy "institution logos: whoever sees the college reads" on storage.objects for select to authenticated
  using (bucket_id = 'institution-logos' and (storage.foldername(name))[1] in (select i.id::text from public.institutions i));
create policy "institution logos: administrators and applicants upload" on storage.objects for insert to authenticated
  with check (bucket_id = 'institution-logos' and public.academic_may_write_logo(name, true));
create policy "institution logos: administrators and applicants delete" on storage.objects for delete to authenticated
  using (bucket_id = 'institution-logos' and public.academic_may_write_logo(name, false));

-- ------------------------------------------------------------------ personal data export: the same, with the notifications
do $$
declare
  body text := pg_get_functiondef('public.academic_export_my_data()'::regprocedure);
  spot constant text := '''enrolments'', (select';
begin
  if position(spot in body) = 0 then raise exception 'academic_export_my_data is not the version of migration 28. Nothing was changed.'; end if;
  execute replace(body, spot, '''notifications'', (select coalesce(jsonb_agg(jsonb_build_object(''kind'', x.kind, ''data'', x.data, ''created_at'', x.created_at)), ''[]'') from public.notifications x where x.user_id = me),
    ''applications'', (select coalesce(jsonb_agg(to_jsonb(x)), ''[]'') from public.institutions x where x.created_by = me),
    ' || spot);
end $$;

-- ------------------------------------------------------------------ rights
do $$
declare
  f text;
  slow constant text := 'Too many requests in a short time. Please wait a few minutes and try again.';
begin
  foreach f in array array[
    'public.academic_apply_institution(text, text, text, text, text, text, text, text, text, text)', 'public.academic_withdraw_application(uuid)',
    'public.academic_review_institution(uuid, text, text, text, text)', 'public.academic_review_list(text)',
    'public.academic_create_invitation(uuid, text, text, uuid, text, text, text)', 'public.academic_resend_invitation(uuid)',
    'public.academic_open_invitation(text)', 'public.academic_accept_invitation(text, boolean)', 'public.academic_edit_member(uuid, text, text, text, uuid)',
    'public.academic_list_members(uuid, text[], text, uuid, text, uuid, text, integer, integer)', 'public.academic_list_invitations(uuid, text[], text, text, integer, integer)',
    'public.academic_import_students(uuid, jsonb, boolean)', 'public.academic_activity(uuid, bigint, integer)', 'public.academic_overview(uuid)', 'public.academic_may_write_logo(text, boolean)'
  ] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
  foreach f in array array[
    'public.academic_mail_invitations(uuid, text[])', 'public.academic_mail_invitations_failed(uuid[])', 'public.academic_mail_notices(uuid)', 'public.academic_mail_notices_failed(uuid[])'
  ] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
  -- The page behind an invitation link works before signing in.
  grant execute on function public.academic_open_invitation(text) to anon;
  perform private.add_rate_limit('public.academic_apply_institution(text, text, text, text, text, text, text, text, text, text)'::regprocedure, 'user', 5, 86400, 'You have sent several applications today. Please try again tomorrow.');
  perform private.add_rate_limit('public.academic_create_invitation(uuid, text, text, uuid, text, text, text)'::regprocedure, 'user', 600, 3600, slow);
  perform private.add_rate_limit('public.academic_resend_invitation(uuid)'::regprocedure, 'user', 600, 3600, slow);
  perform private.add_rate_limit('public.academic_import_students(uuid, jsonb, boolean)'::regprocedure, 'user', 60, 3600, slow);
  perform private.add_rate_limit('public.academic_edit_member(uuid, text, text, text, uuid)'::regprocedure, 'user', 2000, 3600, slow);
  -- A whole class may open its links at once from one campus address.
  perform private.add_rate_limit('public.academic_open_invitation(text)'::regprocedure, 'user_or_ip', 600, 60, 'Too many requests from your network just now. Please wait a minute and try again.');
  perform private.add_rate_limit('public.academic_accept_invitation(text, boolean)'::regprocedure, 'user', 60, 3600, slow);
end $$;
revoke all on all functions in schema private from public, anon, authenticated;
