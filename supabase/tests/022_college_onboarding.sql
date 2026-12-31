-- College onboarding (migration 29, docs/ACADEMIC_PLATFORM.md): applications, approval, invitation links, class lists,
-- lists of people, the dashboard's numbers, notifications, email, logos. And everybody who tries to get past their role.
\set ON_ERROR_STOP 1
set client_min_messages = notice;
begin;
create schema tests;
grant usage on schema tests to anon, authenticated;
create function tests.ok(cond boolean, what text) returns void language plpgsql as $$
begin
  if cond is not true then raise exception 'FAIL: %', what; end if;
  raise notice 'ok - %', what;
end $$;
-- Refused by a rule of ours (rights, checks, keys). Any other error, or no error, is a failure.
create function tests.refused(stmt text, what text) returns void language plpgsql as $$
begin
  begin
    execute stmt;
  exception when insufficient_privilege or check_violation or unique_violation or not_null_violation or foreign_key_violation then
    raise notice 'ok - % (refused: %)', what, sqlstate;
    return;
  end;
  raise exception 'FAIL: % (statement was allowed)', what;
end $$;
-- Rows a statement changes for the caller; 0 when it has no right at all.
create function tests.touched(stmt text) returns bigint language plpgsql as $$
declare n bigint;
begin
  execute stmt;
  get diagnostics n = row_count;
  return n;
exception when insufficient_privilege then return 0;
end $$;
create table tests.kv (k text primary key, v text);
grant all on tests.kv to anon, authenticated;
create function tests.id(key text) returns uuid language plpgsql as $$
declare r uuid;
begin
  select v::uuid into r from tests.kv where k = key;
  if r is null then raise exception 'FAIL: no test value %', key; end if;
  return r;
end $$;
create function tests.keep(key text, val uuid) returns void language sql as $$ insert into tests.kv values (key, val::text) on conflict (k) do update set v = excluded.v $$;
create function tests.be(who text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', tests.id(who), 'role', 'authenticated')::text, true)
$$;
grant execute on all functions in schema tests to anon, authenticated;


create function tests.val(key text) returns text language sql as $$ select v from tests.kv where k = key $$;
create function tests.put(key text, val text) returns void language sql as $$ insert into tests.kv values (key, val) on conflict (k) do update set v = excluded.v $$;
-- The words of the error a statement ends with.
create function tests.says(stmt text) returns text language plpgsql as $$
begin
  execute stmt; return null;
exception when others then return sqlerrm;
end $$;
grant execute on all functions in schema tests to anon, authenticated;

insert into tests.kv select who, ('00000000-0000-4000-8000-0000000022' || lpad(to_hex(n), 2, '0'))
  from unnest(array['ankur', 'head_a', 'head_b', 'office_c', 'applicant_c', 'hod', 'teacher', 'asha', 'ravi', 'newcomer', 'unconfirmed', 'nobody']) with ordinality as t (who, n);
insert into auth.users (id, email, raw_user_meta_data, email_confirmed_at)
  select v::uuid, k || '@mail.test', jsonb_build_object('full_name', initcap(k) || ' Person'), case when k <> 'unconfirmed' then now() end from tests.kv where k <> 'newcomer';
insert into private.platform_admins (user_id) values (tests.id('ankur'));

-- ================================================================ applying
set local role authenticated;
select tests.be('head_a');
select tests.keep('A', public.academic_apply_institution('The St. Asha''s College', 'India', 'Office@Asha.test ', 'Head A', 'head_a@mail.test', 'https://www.asha.test/about', 'Kerala', 'Kochi', '1 Main Road', 'college'));
select tests.ok((select status = 'pending' and city = 'Kochi' and state = 'Kerala' and institution_type = 'college' from public.institutions where id = tests.id('A')), 'an application is saved as pending');
select tests.ok((select official_email = 'office@asha.test' and contact_name = 'Head A' from public.institution_contacts), 'with the official address and the contact person');
select tests.ok(not exists (select 1 from public.institution_memberships) and not exists (select 1 from public.academic_my_institutions()), 'applying makes nobody a member or an administrator');
select tests.refused($$select public.academic_overview(tests.id('A'))$$, 'an applicant can''t open the administration of a waiting college');
select tests.refused($$select public.academic_create_invitation(tests.id('A'), 'x@mail.test', 'faculty')$$, 'or invite anybody');
select tests.refused($$select public.academic_import_students(tests.id('A'), '[{"email": "x@mail.test", "name": "X"}]', true)$$, 'or import students');
select tests.refused($$select public.academic_list_members(tests.id('A'))$$, 'or list people');
select tests.refused($$insert into public.departments (institution_id, name, code) values (tests.id('A'), 'ECE', 'ECE')$$, 'or add a department');
select tests.ok(tests.touched($$update public.institutions set city = 'Ernakulam', logo_path = tests.val('A') || '/00000000-0000-4000-8000-000000000001.png' where id = tests.id('A')$$) = 1, 'the applicant corrects the city and adds a logo');
select tests.refused($$update public.institutions set logo_path = tests.val('nobody') || '/00000000-0000-4000-8000-000000000001.png' where id = tests.id('A')$$, 'a logo has to be in the college''s own folder');
select tests.refused($$update public.institutions set status = 'approved' where id = tests.id('A')$$, 'the applicant can''t approve it');
select tests.refused($$select public.academic_review_institution(tests.id('A'), 'approved')$$, 'not with the function either');
select tests.refused($$select public.academic_review_list()$$, 'or read the list of applications');
select tests.refused($$update public.institution_contacts set official_email = 'head_a@mail.test'$$, 'or change the official address');
select tests.be('head_b');
select tests.refused($$select public.academic_apply_institution('st ashas  COLLEGE', 'india', 'other@mail.test', 'Head B', 'head_b@mail.test')$$, 'the same name in the same country is a duplicate, however it is written');
select tests.refused($$select public.academic_apply_institution('Another Name', 'India', 'office@asha.test', 'Head B', 'head_b@mail.test')$$, 'so is the same official address');
select tests.refused($$select public.academic_apply_institution('College B', 'India', 'not an address', 'Head B', 'head_b@mail.test')$$, 'the official address has to be an address');
select tests.keep('B', public.academic_apply_institution('College B', 'India', 'head_b@mail.test', 'Head B', 'head_b@mail.test', 'https://asha.test/b'));
select tests.ok((select count(*) from public.institutions) = 1 and (select count(*) from public.institution_contacts) = 1, 'an applicant sees only their own application');
select tests.ok(tests.touched($$update public.institutions set city = 'x' where id = tests.id('A')$$) = 0, 'and can''t change another one');
select tests.refused($$select public.academic_withdraw_application(tests.id('A'))$$, 'or withdraw it');
select tests.be('applicant_c');
select tests.keep('C', public.academic_apply_institution('College C', 'India', 'office_c@mail.test', 'Office C', 'applicant_c@mail.test'));
select tests.keep('D', public.academic_apply_institution('College D', 'India', 'office_d@mail.test', 'Office D', 'applicant_c@mail.test'));
select public.academic_withdraw_application(tests.id('D'));
select tests.ok((select count(*) from public.institutions) = 1, 'an applicant can withdraw a waiting application');
select tests.keep('D', public.academic_apply_institution('College D', 'India', 'office_d@mail.test', 'Office D', 'applicant_c@mail.test'));

-- ================================================================ approval
select tests.be('ankur');
select tests.ok(jsonb_array_length(public.academic_review_list()) = 4, 'a Semitree administrator sees every waiting application');
select tests.ok((select x -> 'similar' @> '[{"name": "The St. Asha''s College"}]' and (x -> 'applicant' ->> 'is_official')::boolean from jsonb_array_elements(public.academic_review_list()) x where x ->> 'name' = 'College B'), 'with a warning about a college that has the same website, and whether the applicant owns the official address');
select tests.ok(not (select (x -> 'applicant' ->> 'is_official')::boolean from jsonb_array_elements(public.academic_review_list()) x where x ->> 'name' = 'College C'), 'an applicant with another address is not shown as the owner of the official one');
select tests.refused($$select public.academic_review_institution(tests.id('A'), 'suspended')$$, 'a waiting college can''t be suspended');
select tests.ok(public.academic_review_institution(tests.id('A'), 'approved', 'Welcome', null, 'applicant') ->> 'admin' = 'applicant', 'approving can appoint the applicant');
select tests.refused($$select public.academic_review_institution(tests.id('A'), 'rejected')$$, 'an approved college can''t be rejected');
select public.academic_review_institution(tests.id('B'), 'approved');
select tests.put('tokC', public.academic_review_institution(tests.id('C'), 'approved', null, null, 'official') -> 'invitation' ->> 'token');
select tests.ok(tests.val('tokC') ~ '^[0-9a-f]{64}$', 'or invite the owner of the official address');
select public.academic_review_institution(tests.id('D'), 'rejected', 'We could not reach the office.');
select tests.refused($$select public.academic_list_members(tests.id('A'))$$, 'a Semitree administrator can''t list a college''s people');
select tests.refused($$select public.academic_create_invitation(tests.id('A'), 'x@mail.test', 'institution_admin')$$, 'or invite an administrator to a college that has one');
select tests.be('applicant_c');
select tests.ok(not exists (select 1 from public.academic_my_institutions()), 'the applicant of a college whose office was invited gets no role');
select tests.refused($$select public.academic_overview(tests.id('C'))$$, 'and can''t open its administration');
select tests.ok((select status_note from public.institutions where id = tests.id('D')) = 'We could not reach the office.', 'an applicant reads why the college was rejected');
select tests.ok((select array_agg(kind order by kind) from public.notifications) = array['college_approved', 'college_rejected'], 'and is notified of both decisions');
select tests.ok(public.academic_accept_invitation(tests.val('tokC')) ->> 'status' = 'wrong_account', 'the office''s link doesn''t work for the applicant');
select tests.be('office_c');
select tests.ok(public.academic_accept_invitation(tests.val('tokC')) ->> 'status' = 'joined', 'the owner of the official address accepts');
select tests.ok(public.academic_overview(tests.id('C')) ->> 'students' = '0', 'and runs the college');

-- ================================================================ settings, departments, terms
select tests.be('head_a');
select tests.ok(tests.touched($$update public.institutions set website = 'https://asha.test', invitation_days = 7 where id = tests.id('A')$$) = 1 and tests.touched($$update public.institution_contacts set contact_name = 'Principal' where institution_id = tests.id('A')$$) = 1, 'the administrator edits details, settings and the contact');
select tests.refused($$update public.institutions set name = 'Oxford' where id = tests.id('A')$$, 'but not the approved name');
select tests.refused($$update public.institutions set invitation_days = 400 where id = tests.id('A')$$, 'an invitation can''t last 400 days');
select tests.ok(tests.touched($$update public.institutions set city = 'x' where id = tests.id('B')$$) = 0 and tests.touched($$update public.institution_contacts set contact_name = 'x1' where institution_id = tests.id('B')$$) = 0, 'and nothing of another college');
insert into public.departments (institution_id, name, code) values (tests.id('A'), 'Electronics', 'ECE'), (tests.id('A'), 'Computer Science', 'CSE');
select tests.keep('ece', (select id from public.departments where code = 'ECE'));
select tests.keep('cse', (select id from public.departments where code = 'CSE'));
insert into public.academic_terms (institution_id, academic_year, name, starts_on, ends_on, status) values (tests.id('A'), '2026-27', 'Even semester', '2027-01-04', '2027-05-30', 'active'), (tests.id('A'), '2025-26', 'Old', '2026-01-04', '2026-05-30', 'closed');

-- ================================================================ invitation links
select tests.put('tok', x ->> 'token'), tests.put('inv', x ->> 'id') from public.academic_create_invitation(tests.id('A'), ' Teacher@Mail.test', 'faculty', tests.id('ece'), 'Prof. T') x;
select tests.ok((select expires_at between now() + interval '6 days' and now() + interval '8 days' from public.institution_invitations where id = tests.id('inv')), 'an invitation ends after the days the college set');
reset role;
select tests.ok(not exists (select 1 from public.institution_invitations v where v::text like '%' || tests.val('tok') || '%') and not exists (select 1 from public.academic_audit_log l where l::text like '%' || tests.val('tok') || '%')
  and not exists (select 1 from public.notifications n where n::text like '%' || tests.val('tok') || '%') and (select octet_length(token_hash) from private.academic_invitation_tokens where invitation_id = tests.id('inv')) = 32, 'the link''s secret is stored nowhere, only its hash');
set local role anon;
set local request.jwt.claims to '{"role": "anon"}';
select tests.ok((select x ->> 'status' = 'open' and x ->> 'institution' = 'The St. Asha''s College' and x ->> 'role' = 'faculty' and x ->> 'email_hint' = 'te***@mail.test' and x ->> 'account' = 'signed_out' and x::text not like '%teacher@mail.test%'
   from public.academic_open_invitation(tests.val('tok')) x), 'the link shows a visitor the college and role, and only a hint of the address');
select tests.ok(public.academic_open_invitation(repeat('0', 64)) = '{"status": "invalid"}' and public.academic_open_invitation('x'' or 1=1') = '{"status": "invalid"}' and public.academic_open_invitation(null) = '{"status": "invalid"}', 'a made-up link is invalid');
select tests.refused($$select public.academic_accept_invitation(tests.val('tok'))$$, 'a visitor can''t accept');
set local role authenticated;
select tests.be('nobody');
select tests.ok(public.academic_open_invitation(tests.val('tok')) ->> 'account' = 'other' and public.academic_accept_invitation(tests.val('tok')) ->> 'status' = 'wrong_account', 'somebody else with the link is told that it is for another account');
select tests.ok(public.academic_accept_invitation(tests.val('tok'), false) ->> 'status' = 'wrong_account', 'and can''t decline it either');
select tests.ok(not exists (select 1 from public.institution_memberships), 'and gets no membership');
select tests.be('head_a');
select tests.put('old', tests.val('tok'));
select tests.put('tok', public.academic_resend_invitation(tests.id('inv')) ->> 'token');
select tests.be('teacher');
select tests.ok((select count(*) from public.notifications where kind = 'invitation') = 1 and (select count(*) from public.institution_memberships) = 0, 'somebody with an account is notified, and isn''t a member before accepting');
select tests.ok(public.academic_accept_invitation(tests.val('old')) ->> 'status' = 'invalid', 'sending again ends the old link');
select tests.ok(public.academic_accept_invitation(tests.val('tok')) ->> 'status' = 'joined', 'the invited person accepts');
select tests.ok((select role = 'faculty' and status = 'active' and department_id = tests.id('ece') from public.institution_memberships), 'and gets exactly the invited role and department');
select tests.ok(public.academic_accept_invitation(tests.val('tok')) ->> 'status' = 'accepted' and public.academic_open_invitation(tests.val('tok')) ->> 'status' = 'accepted' and (select count(*) from public.institution_memberships) = 1, 'a link works once');
select tests.be('head_a');
select tests.ok((select data ->> 'name' = 'Prof. T' from public.notifications where kind = 'invitation_accepted'), 'the administrator is notified that it was accepted');
select tests.refused($$select public.academic_create_invitation(tests.id('A'), 'teacher@mail.test', 'faculty', tests.id('ece'))$$, 'somebody who has the role isn''t invited again');
select tests.refused($$select public.academic_resend_invitation(tests.id('inv'))$$, 'an accepted invitation can''t be sent again');
-- expired, cancelled, declined
select tests.put('t1', x ->> 'token'), tests.put('i1', x ->> 'id') from public.academic_create_invitation(tests.id('A'), 'ravi@mail.test', 'teaching_assistant') x;
reset role;
update public.institution_invitations set created_at = now() - interval '9 days', expires_at = now() - interval '1 minute' where id = tests.id('i1');
set local role authenticated;
select tests.be('ravi');
select tests.ok(public.academic_open_invitation(tests.val('t1')) ->> 'status' = 'expired' and public.academic_accept_invitation(tests.val('t1')) ->> 'status' = 'expired', 'an expired link can''t be used');
select tests.be('head_a');
select tests.ok(public.academic_list_invitations(tests.id('A'), null, 'expired') -> 'rows' -> 0 ->> 'email' = 'ravi@mail.test' and (public.academic_list_invitations(tests.id('A'), null, 'pending') ->> 'total')::int = 0, 'the administrator sees that it expired');
select tests.put('t1', public.academic_resend_invitation(tests.id('i1')) ->> 'token');
select tests.be('ravi');
select tests.ok(public.academic_open_invitation(tests.val('t1')) ->> 'status' = 'open', 'sending it again opens it again');
select tests.be('head_a');
select public.academic_revoke_invitation(tests.id('i1'));
select tests.be('ravi');
select tests.ok(public.academic_accept_invitation(tests.val('t1')) ->> 'status' = 'revoked', 'a cancelled link can''t be used');
select tests.be('head_a');
select tests.put('t1', public.academic_create_invitation(tests.id('A'), 'ravi@mail.test', 'teaching_assistant') ->> 'token');
select tests.be('ravi');
select tests.ok(public.academic_accept_invitation(tests.val('t1'), false) ->> 'status' = 'declined' and public.academic_accept_invitation(tests.val('t1')) ->> 'status' = 'declined' and not exists (select 1 from public.institution_memberships), 'a declined one stays declined');
-- an unconfirmed address, and a new person
select tests.be('head_a');
select tests.put('t2', public.academic_create_invitation(tests.id('A'), 'unconfirmed@mail.test', 'faculty') ->> 'token');
select tests.put('t3', public.academic_create_invitation(tests.id('A'), 'newcomer@mail.test', 'student', tests.id('ece'), 'New Comer', 'N-1', '2026-27') ->> 'token');
select tests.be('unconfirmed');
select tests.ok(public.academic_open_invitation(tests.val('t2')) ->> 'account' = 'unconfirmed' and public.academic_accept_invitation(tests.val('t2')) ->> 'status' = 'unconfirmed', 'an unconfirmed address can''t accept');
reset role;
insert into auth.users (id, email, email_confirmed_at) values (tests.id('newcomer'), 'newcomer@mail.test', now());
set local role authenticated;
select tests.be('newcomer');
select public.academic_accept_invitation(tests.val('t3'));
select tests.ok((select roll_number = 'N-1' and academic_year = '2026-27' and display_name = 'New Comer' and status = 'active' from public.institution_memberships), 'a new person signs up first and then accepts');
-- who may invite
select tests.refused($$select public.academic_create_invitation(tests.id('A'), 'friend@mail.test', 'student')$$, 'a student can''t invite');
select tests.refused($$select public.academic_import_students(tests.id('A'), '[{"email": "f@mail.test", "name": "F"}]')$$, 'or check a class list');
select tests.refused($$select public.academic_list_members(tests.id('A'))$$, 'or list people');
select tests.refused($$select public.academic_list_invitations(tests.id('A'))$$, 'or invitations');
select tests.refused($$select public.academic_overview(tests.id('A'))$$, 'or open the dashboard');
select tests.refused($$select public.academic_activity(tests.id('A'))$$, 'or the activity');
select tests.refused($$select public.academic_edit_member((select id from public.institution_memberships), 'X')$$, 'or edit their own record');
select tests.ok((select count(*) from public.institution_contacts) = 0 and tests.touched($$update public.institutions set city = 'x' where id = tests.id('A')$$) = 0, 'or read the contact person or change the college');
select tests.be('teacher');
select tests.refused($$select public.academic_create_invitation(tests.id('A'), 'friend@mail.test', 'student', tests.id('ece'))$$, 'a teacher can''t invite people to the college');
select tests.refused($$select public.academic_overview(tests.id('A'))$$, 'or open the dashboard');
select tests.be('head_b');
select tests.refused($$select public.academic_create_invitation(tests.id('A'), 'friend@mail.test', 'student')$$, 'the administrator of one college can''t invite to another');
select tests.refused($$select public.academic_list_members(tests.id('A'))$$, 'or list its people');
select tests.refused($$select public.academic_overview(tests.id('A'))$$, 'or see its numbers');
select tests.refused($$select public.academic_activity(tests.id('A'))$$, 'or its activity');
select tests.refused($$select public.academic_resend_invitation(tests.id('i1'))$$, 'or send its invitations');
select tests.refused($$select public.academic_import_students(tests.id('A'), '[{"email": "f@mail.test", "name": "F"}]', true)$$, 'or import into it');
select tests.refused($$select public.academic_create_invitation(tests.id('B'), 'friend@mail.test', 'student', tests.id('ece'))$$, 'or use its departments');

-- ================================================================ class lists
select tests.be('head_a');
select tests.put('rows', $j$[
  {"line": 2, "email": "S1@mail.test ", "name": "Student One", "roll_number": "R1", "department": "ece", "academic_year": "2026-27", "role": "institution_admin"},
  {"line": 3, "email": "s2@mail.test", "name": "Student Two", "roll_number": "R2", "department": "CSE", "academic_year": "2026-27"},
  {"line": 4, "email": "s1@mail.test", "name": "Student One again"},
  {"line": 5, "email": "not-an-address", "name": "Bad"},
  {"line": 6, "email": "s3@mail.test", "name": ""},
  {"line": 7, "email": "s4@mail.test", "name": "Same roll", "roll_number": "r2"},
  {"line": 8, "email": "s5@mail.test", "name": "No department", "department": "MECH"},
  {"line": 9, "email": "s6@mail.test", "name": "Bad year", "academic_year": "2026/27"},
  {"line": 10, "email": "newcomer@mail.test", "name": "Already here"},
  {"line": 11, "email": "s7@mail.test", "name": "Taken roll", "roll_number": "n-1"},
  {"line": 12, "email": "asha@mail.test", "name": "Asha", "roll_number": "R9", "department": "ECE", "academic_year": "2025-26"}
]$j$);
select tests.put('report', public.academic_import_students(tests.id('A'), tests.val('rows')::jsonb)::text);
select tests.ok((select (r ->> 'ready')::int = 3 and (r ->> 'errors')::int = 6 and (r ->> 'duplicates')::int = 2 and (r ->> 'total')::int = 11 and not (r ->> 'committed')::boolean from (select tests.val('report')::jsonb r) x), 'the preview counts what is ready, wrong and there already');
select tests.ok((select string_agg(x ->> 'result', ',' order by (x ->> 'line')::int) from jsonb_array_elements(tests.val('report')::jsonb -> 'rows') x) = 'ready,ready,duplicate,error,error,error,error,error,duplicate,error,ready', 'row by row');
select tests.ok((select bool_and(jsonb_array_length(x -> 'messages') > 0) from jsonb_array_elements(tests.val('report')::jsonb -> 'rows') x where x ->> 'result' <> 'ready'), 'with a reason for every row that is left out');
select tests.ok((public.academic_list_invitations(tests.id('A'), array['student'], 'pending') ->> 'total')::int = 0 and tests.val('report') not like '%token%', 'and invites nobody');
select tests.put('report', public.academic_import_students(tests.id('A'), tests.val('rows')::jsonb, true)::text);
select tests.ok((select count(*) from public.institution_invitations where status = 'pending' and role = 'student') = 3 and (select count(*) from public.institution_invitations where role <> 'student' and email like 's1@%') = 0, 'the import invites the three good rows, as students whatever the file says');
select tests.ok((select (r ->> 'committed')::boolean and (select count(*) from jsonb_array_elements(r -> 'rows') y where y ->> 'result' = 'invited' and y ->> 'token' ~ '^[0-9a-f]{64}$') = 3 from (select tests.val('report')::jsonb r) x), 'and reports each of them with its link');
select tests.ok((public.academic_import_students(tests.id('A'), tests.val('rows')::jsonb, true) ->> 'ready')::int = 0, 'importing the same file again invites nobody twice');
select tests.refused($$select public.academic_import_students(tests.id('A'), '[]')$$, 'an empty list is refused');
select tests.refused($$select public.academic_import_students(tests.id('A'), (select jsonb_agg(jsonb_build_object('email', 'n' || i || '@mail.test', 'name', 'N')) from generate_series(1, 1001) i))$$, 'and one with more than 1,000 rows');
select tests.be('asha');
select public.academic_answer_invitation((select id from public.academic_my_invitations()), true);
select tests.ok((select role = 'student' and academic_year = '2025-26' from public.institution_memberships), 'an imported student can also accept in their account, without the link');

-- ================================================================ a department's administrator
select tests.be('head_a');
select tests.put('t4', public.academic_create_invitation(tests.id('A'), 'hod@mail.test', 'department_admin', tests.id('ece')) ->> 'token');
select tests.be('hod');
select tests.ok(public.academic_accept_invitation(tests.val('t4')) ->> 'status' = 'joined', 'a department administrator joins');
select tests.ok((select bool_and(x ->> 'department' = 'Electronics') and count(*) = 4 from jsonb_array_elements(public.academic_list_members(tests.id('A')) -> 'rows') x), 'and lists the people of that department only');
select tests.refused($$select public.academic_overview(tests.id('A'))$$, 'not the college''s dashboard');
select tests.refused($$select public.academic_create_invitation(tests.id('A'), 'x@mail.test', 'institution_admin')$$, 'can''t invite an administrator');
select tests.ok((select string_agg(x ->> 'result', ',' order by (x ->> 'line')::int) from jsonb_array_elements(public.academic_import_students(tests.id('A'),
  '[{"line": 1, "email": "d1@mail.test", "name": "D", "department": "ECE"}, {"line": 2, "email": "d2@mail.test", "name": "D", "department": "CSE"}, {"line": 3, "email": "d3@mail.test", "name": "D"}]', true) -> 'rows') x) = 'invited,error,error', 'and imports only into their own department');

-- ================================================================ people, dashboard
select tests.be('head_a');
select tests.ok((public.academic_list_members(tests.id('A'), array['student']) ->> 'total')::int = 2 and (public.academic_list_members(tests.id('A'), array['student'], null, null, '2025-26') -> 'rows' -> 0 ->> 'email') = 'asha@mail.test'
  and (public.academic_list_members(tests.id('A'), array['student'], 'active', tests.id('cse')) ->> 'total')::int = 0 and (public.academic_list_members(tests.id('A'), p_search => 'n-1') ->> 'total')::int = 1, 'the administrator filters students by year, status, department and text');
insert into public.courses (institution_id, department_id, code, title) values (tests.id('A'), tests.id('ece'), 'EC101', 'Digital design');
select tests.keep('course', (select id from public.courses));
select tests.keep('m_asha', (select (x ->> 'id')::uuid from jsonb_array_elements(public.academic_list_members(tests.id('A')) -> 'rows') x where x ->> 'email' = 'asha@mail.test'));
select public.academic_enrol_student(tests.id('course'), tests.id('m_asha'));
select tests.ok((public.academic_list_members(tests.id('A'), array['student'], p_course => tests.id('course')) ->> 'total')::int = 1, 'and by course');
select tests.ok((select jsonb_array_length(x -> 'rows') = 1 and (x ->> 'total')::int = 5 from public.academic_list_members(tests.id('A'), p_limit => 1, p_offset => 2) x), 'page by page');
select public.academic_edit_member(tests.id('m_asha'), 'Asha R.', 'R10', '2026-27', tests.id('cse'));
select tests.ok((select display_name = 'Asha R.' and roll_number = 'R10' and academic_year = '2026-27' and department_id = tests.id('cse') from public.institution_memberships where id = tests.id('m_asha')), 'and corrects a record');
select tests.refused($$select public.academic_edit_member(tests.id('m_asha'), p_roll_number => 'n-1')$$, 'but not to another student''s roll number');
select tests.ok((select (x ->> 'students')::int = 2 and (x ->> 'teachers')::int = 1 and (x ->> 'departments')::int = 2 and (x ->> 'courses')::int = 1 and (x ->> 'pending_invitations')::int = 4 and jsonb_array_length(x -> 'terms') = 1 and jsonb_array_length(x -> 'activity') = 8
   from public.academic_overview(tests.id('A')) x), 'the dashboard''s numbers are the real ones');
select tests.ok(exists (select 1 from jsonb_array_elements(public.academic_activity(tests.id('A'), null, 100)) x where x ->> 'entity' = 'institution_memberships' and x ->> 'about' = 'Asha R.' and x ->> 'actor' = 'You')
  and exists (select 1 from jsonb_array_elements(public.academic_activity(tests.id('A'), null, 100)) x where x ->> 'actor' = 'Semitree') and public.academic_activity(tests.id('A'), null, 100)::text not like '%' || tests.val('asha') || '%', 'the activity says who did what, without account ids');
select public.academic_update_membership(tests.id('m_asha'), 'suspended');
select tests.ok((select string_agg(x ->> 'result', ',') from jsonb_array_elements(public.academic_import_students(tests.id('A'), '[{"email": "asha@mail.test", "name": "Asha"}]') -> 'rows') x) = 'error', 'a class list doesn''t switch a deactivated student on');
select tests.be('asha');
select tests.ok(not exists (select 1 from public.academic_my_institutions()) and (select data ->> 'status' from public.notifications where kind = 'membership_changed') = 'suspended', 'a deactivated student loses access and is told');
select tests.ok((select count(*) from public.notifications where user_id <> tests.id('asha')) = 0 and tests.touched($$update public.notifications set read_at = now()$$) = 2, 'people read and mark only their own notifications');
select tests.refused($$insert into public.notifications (user_id, kind) values (tests.id('ravi'), 'college_approved')$$, 'and can''t send any');
select tests.refused($$select email_state from public.notifications$$, 'or see how the email went');
select tests.ok(jsonb_array_length(public.academic_export_my_data() -> 'notifications') = 2, 'they are part of the personal data export');
select tests.be('head_a');
select public.academic_update_membership(tests.id('m_asha'), 'removed');
select tests.ok((select x ->> 'email' is null from jsonb_array_elements(public.academic_list_members(tests.id('A'), null, 'removed') -> 'rows') x), 'the address of somebody who was removed is no longer shown');
update public.institutions set join_codes_enabled = false where id = tests.id('A');
update public.courses set status = 'active' where id = tests.id('course');
select tests.put('code', public.academic_create_join_code(tests.id('course'))::text);
select tests.be('nobody');
select tests.ok(public.academic_join_course(tests.val('code')) ->> 'status' = 'refused', 'a college can switch course codes off');

-- ================================================================ suspending
select tests.be('head_a');
select tests.put('t5', public.academic_create_invitation(tests.id('A'), 'nobody@mail.test', 'faculty') ->> 'token');
select tests.be('ankur');
select public.academic_review_institution(tests.id('A'), 'suspended', 'Checking');
select tests.be('nobody');
select tests.ok(public.academic_open_invitation(tests.val('t5')) ->> 'status' = 'closed' and public.academic_accept_invitation(tests.val('t5')) ->> 'status' = 'closed', 'nobody joins a suspended college');
select tests.be('head_a');
select tests.refused($$select public.academic_overview(tests.id('A'))$$, 'its administrator can''t open the dashboard');
select tests.refused($$select public.academic_create_invitation(tests.id('A'), 'z@mail.test', 'student')$$, 'or invite');
select tests.ok(tests.touched($$update public.institutions set city = 'x' where id = tests.id('A')$$) = 0 and exists (select 1 from public.notifications where kind = 'college_suspended'), 'or change anything, and is told');
select tests.be('ankur');
select tests.ok(public.academic_review_institution(tests.id('A'), 'approved') = '{"status": "approved"}', 'approving it again appoints nobody new');

-- ================================================================ email
select tests.refused($$select public.academic_mail_notices(tests.id('ankur'))$$, 'the mail functions are not for browsers');
select tests.refused($$select public.academic_mail_invitations(tests.id('head_a'), array[tests.val('t5')])$$, 'neither is the one for invitations');
reset role;
grant usage on schema tests to service_role;
grant select on tests.kv to service_role;
set local role service_role;
create temporary table mail as select * from (values ('x', null::jsonb)) v (k, j) with no data;
insert into mail select 'nobody', public.academic_mail_invitations('00000000-0000-4000-8000-000000002203', array[(select v from tests.kv where k = 't5')]);
insert into mail select 'head', public.academic_mail_invitations('00000000-0000-4000-8000-000000002202', array[(select v from tests.kv where k = 't5'), repeat('a', 64)]);
insert into mail select 'again', public.academic_mail_invitations('00000000-0000-4000-8000-000000002202', array[(select v from tests.kv where k = 't5')]);
insert into mail select 'notices', public.academic_mail_notices('00000000-0000-4000-8000-000000002202');
insert into mail select 'notices again', public.academic_mail_notices('00000000-0000-4000-8000-000000002202');
reset role;
select tests.ok((select j = '[]' from mail where k = 'nobody'), 'nothing is mailed for somebody who may not invite there');
select tests.ok((select jsonb_array_length(j) = 1 and j -> 0 ->> 'email' = 'nobody@mail.test' from mail where k = 'head'), 'the administrator''s invitation is, once');
select tests.ok((select j = '[]' from mail where k = 'again'), 'and not again in the same minute');
select tests.ok((select j::text like '%asha@mail.test%' and jsonb_array_length(j) = 2 from mail where k = 'notices') and (select j = '[]' from mail where k = 'notices again'), 'each notification is mailed once');

-- ================================================================ logos
set local role authenticated;
select tests.be('head_a');
insert into storage.objects (bucket_id, name) values ('institution-logos', tests.val('A') || '/00000000-0000-4000-8000-000000000001.png');
select tests.refused($$insert into storage.objects (bucket_id, name) values ('institution-logos', tests.val('B') || '/00000000-0000-4000-8000-000000000001.png')$$, 'an administrator can''t upload a logo for another college');
select tests.refused($$insert into storage.objects (bucket_id, name) values ('institution-logos', tests.val('A') || '/page.html')$$, 'or another kind of file');
select tests.be('teacher');
select tests.ok((select count(*) from storage.objects where bucket_id = 'institution-logos') = 1 and tests.touched($$delete from storage.objects where bucket_id = 'institution-logos'$$) = 0, 'members see the logo and can''t delete it');
select tests.be('head_b');
select tests.ok((select count(*) from storage.objects where bucket_id = 'institution-logos') = 0, 'another college doesn''t see it');
select tests.be('head_a');
select tests.ok(tests.touched($$delete from storage.objects where bucket_id = 'institution-logos'$$) = 1, 'the administrator removes it');

-- ================================================================ accounts
reset role;
delete from auth.users where id = tests.id('head_b');
select tests.ok((select count(*) from public.institutions where id = tests.id('B')) = 1 and (select status = 'removed' and user_id is null from public.institution_memberships where institution_id = tests.id('B')), 'deleting an account still works and leaves the college');
rollback;
