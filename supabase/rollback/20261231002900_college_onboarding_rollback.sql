-- Undoes 20261231002900 (college onboarding). Run it only in the SQL Editor, and before the rollback of migrations 26 to 28.
--
-- It DELETES contact persons, logos' paths, notifications, academic years of people and every invitation link (open invitations
-- stay and can be accepted from the person's own list). Colleges, people, courses and marks stay. As soon as there is a college
-- it stops, unless you say that you mean it by running this line first in the same query:
--     set local semitree.delete_onboarding_data = 'yes';
-- The logo files stay in the storage bucket institution-logos: empty and delete it in the dashboard (Storage).
do $$
begin
  if to_regclass('public.course_topics') is not null then raise exception 'Undo courses and classrooms (migration 30) first. Nothing was changed.'; end if;
  if to_regclass('public.institution_contacts') is null then raise exception 'College onboarding isn''t here. Nothing was changed.'; end if;
  if exists (select 1 from public.institutions) and coalesce(current_setting('semitree.delete_onboarding_data', true), '') <> 'yes' then
    raise exception 'There are colleges. Nothing was changed. Read the top of this file first.';
  end if;
end $$;

-- The two functions that were extended in place.
do $$
declare
  body text := pg_get_functiondef('private.academic_join_course_impl(text)'::regprocedure);
begin
  execute replace(body, $x$
  if private.academic_join_codes_off(j.institution_id) then
    return jsonb_build_object('status', 'refused', 'message', 'This college doesn''t use course codes. Ask it to invite you.');
  end if;$x$, '');
  body := pg_get_functiondef('public.academic_export_my_data()'::regprocedure);
  execute regexp_replace(body, '''notifications'', \(select.*?(''enrolments'', \(select)', '\1');
end $$;

drop policy "institution logos: whoever sees the college reads" on storage.objects;
drop policy "institution logos: administrators and applicants upload" on storage.objects;
drop policy "institution logos: administrators and applicants delete" on storage.objects;
drop policy "institutions: applicants read their own" on public.institutions;
drop policy "institutions: applicants correct a waiting one" on public.institutions;
drop trigger zz_notify on public.institutions;
drop trigger zz_notify on public.institution_memberships;
drop trigger zz_notify on public.institution_invitations;
drop table public.notifications, public.institution_contacts, private.academic_invitation_tokens;

drop function public.academic_apply_institution(text, text, text, text, text, text, text, text, text, text), private.academic_apply_institution_impl(text, text, text, text, text, text, text, text, text, text),
  public.academic_withdraw_application(uuid), public.academic_review_institution(uuid, text, text, text, text), public.academic_review_list(text),
  public.academic_create_invitation(uuid, text, text, uuid, text, text, text), private.academic_create_invitation_impl(uuid, text, text, uuid, text, text, text),
  public.academic_resend_invitation(uuid), private.academic_resend_invitation_impl(uuid),
  public.academic_open_invitation(text), private.academic_open_invitation_impl(text),
  public.academic_accept_invitation(text, boolean), private.academic_accept_invitation_impl(text, boolean),
  public.academic_edit_member(uuid, text, text, text, uuid), private.academic_edit_member_impl(uuid, text, text, text, uuid),
  public.academic_list_members(uuid, text[], text, uuid, text, uuid, text, integer, integer), public.academic_list_invitations(uuid, text[], text, text, integer, integer),
  public.academic_import_students(uuid, jsonb, boolean), private.academic_import_students_impl(uuid, jsonb, boolean),
  public.academic_overview(uuid), public.academic_activity(uuid, bigint, integer), public.academic_may_write_logo(text, boolean),
  public.academic_mail_invitations(uuid, text[]), public.academic_mail_invitations_failed(uuid[]), public.academic_mail_notices(uuid), public.academic_mail_notices_failed(uuid[]),
  private.academic_new_token(uuid), private.academic_token_invitation(text), private.academic_masked_email(text), private.academic_may_invite(uuid, text, uuid),
  private.academic_new_invitation(uuid, text, text, uuid, text, text, text), private.academic_take_invitation(uuid), private.academic_plain_name(text), private.academic_host(text),
  private.academic_label(text, uuid), private.academic_join_codes_off(uuid), private.academic_notify(uuid, text, uuid, jsonb, boolean),
  private.academic_notify_invitation(), private.academic_notify_membership(), private.academic_notify_institution();

drop trigger zz_audit on public.institutions;
create trigger zz_audit after insert or update or delete on public.institutions for each row execute function private.academic_audit('id', 'name', 'email_domain', 'status');
drop trigger zz_audit on public.institution_memberships;
create trigger zz_audit after insert or update or delete on public.institution_memberships for each row execute function private.academic_audit('id', 'user_id', 'role', 'department_id', 'status', 'roll_number');
drop trigger zz_audit on public.institution_invitations;
create trigger zz_audit after insert or update or delete on public.institution_invitations for each row execute function private.academic_audit('id', 'role', 'department_id', 'status', 'membership_id');

drop index public.institution_invitations_open;
alter table public.institution_invitations drop column academic_year, drop column last_sent_at, drop column sent_count;
alter table public.institution_memberships drop column academic_year;
alter table public.institutions drop column state, drop column city, drop column institution_type, drop column logo_path, drop column invitation_days, drop column join_codes_enabled;

-- ------------------------------------------------------------------ the functions of migration 26, as they were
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

create or replace function private.academic_invite_member_impl(p_institution uuid, p_email text, p_role text, p_department uuid default null,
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

create or replace function private.academic_answer_invitation_impl(p_invitation uuid, p_accept boolean) returns uuid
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

do $$
begin
  revoke all on function public.academic_apply_institution(text, text, text, text, text), public.academic_review_institution(uuid, text, text) from public, anon;
  grant execute on function public.academic_apply_institution(text, text, text, text, text), public.academic_review_institution(uuid, text, text) to authenticated;
  perform private.add_rate_limit('public.academic_apply_institution(text, text, text, text, text)'::regprocedure, 'user', 5, 86400, 'You have sent several applications today. Please try again tomorrow.');
end $$;
revoke all on all functions in schema private from public, anon, authenticated;
