-- Academic platform (migrations 26 to 28, docs/ACADEMIC_PLATFORM.md): who can see and do what.
-- Two colleges, every role, and people trying to get past their role: other colleges' ids, forged columns, self-promotion,
-- unreleased marks, hidden tests and answer keys, closed papers. Then that Chip Lab, public quizzes and account deletion still work.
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

insert into tests.kv select who, ('00000000-0000-4000-8000-0000000021' || lpad(to_hex(n), 2, '0'))
  from unnest(array['ankur', 'admin_a', 'admin_b', 'hod_a', 'teacher1', 'teacher2', 'teacher3', 'teacher_b', 'ta', 'asha', 'ravi', 'meera', 'student_b', 'outsider', 'unconfirmed']) with ordinality as t (who, n);
insert into auth.users (id, email, raw_user_meta_data, email_confirmed_at)
  select v::uuid, k || case when k in ('asha', 'ravi', 'meera') then '@college-a.test' else '@example.test' end, jsonb_build_object('full_name', initcap(k)), case when k <> 'unconfirmed' then now() end from tests.kv;

-- A Chip Lab design and a run from before any college exists, to compare at the end.
set local role authenticated;
select tests.be('asha');
insert into public.chip_lab_designs (client_id, name, files, top_module) values ('hw', 'Asha counter', '{"rtl/counter.v": "module counter; endmodule"}', 'counter');
select tests.keep('design', (select id from public.chip_lab_designs where client_id = 'hw'));
select tests.be('ravi');
insert into public.chip_lab_designs (client_id, name, files, top_module) values ('hw', 'Ravi counter', '{"rtl/ravi.v": "module ravi; endmodule"}', 'ravi');
select tests.keep('design_ravi', (select id from public.chip_lab_designs where client_id = 'hw'));
reset role;
create table tests.before as select 'design' as what, md5(d::text) as sum from public.chip_lab_designs d where id = tests.id('design_ravi')
  union all select 'profile ' || p.id, md5(p::text) from public.profiles p where p.id <> tests.id('asha');

-- ================================================================ colleges
set local role authenticated;
select tests.be('unconfirmed');
select tests.refused($$select public.academic_apply_institution('Ghost College', 'India', 'office@ghost.test', 'Ghost', 'office@ghost.test')$$, 'an account with an unconfirmed address can''t apply for a college');
select tests.be('admin_a');
select tests.keep('A', public.academic_apply_institution('College A', 'India', 'office@college-a.test', 'Admin A', 'office@college-a.test', 'https://college-a.test', p_address => '1 Main Road'));
select tests.be('admin_b');
select tests.keep('B', public.academic_apply_institution('College B', 'India', 'office@college-b.test', 'Admin B', 'office@college-b.test'));
select tests.ok((select status from public.institutions) = 'pending' and (select count(*) from public.institutions) = 1, 'a new college is pending, and its applicant sees only that one');
select tests.refused($$insert into public.departments (institution_id, name, code) values (tests.id('B'), 'ECE', 'ECE')$$, 'a pending college gives its administrator no rights yet');
select tests.refused($$select public.academic_invite_member(tests.id('B'), 'x@example.test', 'faculty')$$, 'and nobody can be invited to it');
select tests.refused($$select public.academic_review_institution(tests.id('B'), 'approved')$$, 'an applicant can''t approve their own college');
select tests.refused($$update public.institutions set status = 'approved' where id = tests.id('B')$$, 'nor by writing the status');
select tests.refused($$insert into public.institutions (name, country, status) values ('Mine', 'India', 'approved')$$, 'nor by adding an approved one');
select tests.refused($$insert into private.platform_admins (user_id) values (tests.id('admin_b'))$$, 'nobody can make themselves a Semitree administrator');
reset role;
insert into private.platform_admins (user_id) values (tests.id('ankur'));
set local role authenticated;
select tests.be('ankur');
select tests.ok((select count(*) from public.institutions) = 2, 'a Semitree administrator sees the applications');
select public.academic_review_institution(tests.id('A'), 'approved', p_email_domain => '@College-A.test');
select public.academic_review_institution(tests.id('B'), 'approved', 'Checked by phone');
select tests.ok((select count(*) from public.institution_memberships) = 0 and (select count(*) from public.academic_audit_log) = 0, 'but not the people or the log of a college');
select tests.be('admin_a');
select tests.ok(tests.touched($$update public.institutions set address = '2 Main Road', logo_url = 'https://college-a.test/logo.png' where id = tests.id('A')$$) = 1, 'a college administrator edits the address, website and logo');
select tests.refused($$update public.institutions set name = 'Famous Institute' where id = tests.id('A')$$, 'but not the approved name');
select tests.refused($$update public.institutions set email_domain = 'gmail.com' where id = tests.id('A')$$, 'or email domain');
select tests.ok(tests.touched($$update public.institutions set address = 'x' where id = tests.id('B')$$) = 0, 'and nothing of another college');

-- ================================================================ departments, terms, people
insert into public.departments (institution_id, name, code) values (tests.id('A'), 'Electronics', 'ECE'), (tests.id('A'), 'Computer Science', 'CSE');
select tests.keep('ece', (select id from public.departments where code = 'ECE'));
select tests.keep('cse', (select id from public.departments where code = 'CSE'));
select tests.refused($$insert into public.departments (institution_id, name, code) values (tests.id('A'), 'Other', 'ece')$$, 'a department code is used once');
select tests.refused($$insert into public.departments (institution_id, name, code) values (tests.id('B'), 'Planted', 'PL')$$, 'an administrator can''t add a department to another college');
insert into public.academic_terms (institution_id, academic_year, name, starts_on, ends_on, status) values (tests.id('A'), '2026-27', 'Even semester', '2027-01-04', '2027-05-30', 'active');
select tests.keep('term', (select id from public.academic_terms));
select tests.refused($$insert into public.academic_terms (institution_id, academic_year, name, starts_on, ends_on) values (tests.id('A'), '2026-27', 'Backwards', '2027-05-30', '2027-01-04')$$, 'a term can''t end before it starts');
select tests.refused($$insert into public.academic_terms (institution_id, academic_year, name, starts_on, ends_on) values (tests.id('A'), 'next year', 'X', '2027-01-04', '2027-05-30')$$, 'an academic year has a fixed form');

-- Everybody is invited by address and accepts.
create function pg_temp.join_as(admin text, who text, inst text, role text, dept text default null, roll text default null) returns uuid language plpgsql as $$
declare inv uuid; m uuid;
begin
  perform tests.be(admin);
  inv := public.academic_invite_member(tests.id(inst), who || case when who in ('asha', 'ravi', 'meera') then '@College-A.test ' else '@example.test' end, role, case when dept is not null then tests.id(dept) end, initcap(who), roll);
  perform tests.be(who);
  m := public.academic_answer_invitation(inv, true);
  perform tests.keep('m_' || who || '_' || role, m);
  return m;
end $$;
select pg_temp.join_as('admin_a', 'hod_a', 'A', 'department_admin', 'ece');
select pg_temp.join_as('admin_a', 'teacher1', 'A', 'faculty', 'ece');
select pg_temp.join_as('admin_a', 'teacher2', 'A', 'faculty', 'cse');
select pg_temp.join_as('admin_a', 'teacher3', 'A', 'faculty');
select pg_temp.join_as('hod_a', 'ta', 'A', 'teaching_assistant', 'ece');
select pg_temp.join_as('admin_a', 'asha', 'A', 'student', null, 'ECE001');
select pg_temp.join_as('admin_a', 'ravi', 'A', 'student', null, 'ECE002');
select pg_temp.join_as('admin_a', 'meera', 'A', 'student', null, 'ECE003');
select pg_temp.join_as('admin_b', 'teacher_b', 'B', 'faculty');
select pg_temp.join_as('admin_b', 'student_b', 'B', 'student', null, 'B1');
select tests.ok((select count(*) from public.institution_memberships) = 1, 'a student sees only their own membership');
-- One person, two colleges, different roles.
select pg_temp.join_as('admin_b', 'teacher1', 'B', 'student', null, 'B2');
select tests.ok((select array_agg(role order by role) from public.institution_memberships where user_id = tests.id('teacher1')) = array['faculty', 'student'], 'one person can teach at one college and study at another');
select tests.be('admin_a');
select tests.refused($$select public.academic_invite_member(tests.id('A'), 'x', 'student')$$, 'an invitation needs an email address');
select tests.keep('inv', public.academic_invite_member(tests.id('A'), 'someone.else@example.test', 'faculty'));
select tests.be('outsider');
select tests.ok((select count(*) from public.academic_my_invitations()) = 0, 'nobody sees an invitation for another address');
select tests.refused($$select public.academic_answer_invitation(tests.id('inv'), true)$$, 'or can accept it with its id');
select tests.be('admin_a');
select tests.keep('inv2', public.academic_invite_member(tests.id('A'), 'unconfirmed@example.test', 'faculty'));
select tests.be('unconfirmed');
select tests.ok((select count(*) from public.academic_my_invitations()) = 0, 'an unconfirmed address sees no invitations');
select tests.refused($$select public.academic_answer_invitation(tests.id('inv2'), true)$$, 'and can''t accept one');
select tests.be('admin_a');
select public.academic_revoke_invitation(tests.id('inv2'));
reset role;
update auth.users set email_confirmed_at = now() where id = tests.id('unconfirmed');
set local role authenticated;
select tests.be('unconfirmed');
select tests.refused($$select public.academic_answer_invitation(tests.id('inv2'), true)$$, 'a revoked invitation can''t be accepted');

-- ================================================================ roles can't be taken
select tests.be('asha');
select tests.refused($$insert into public.institution_memberships (institution_id, user_id, role) values (tests.id('A'), tests.id('asha'), 'institution_admin')$$, 'a student can''t create an administrator membership');
select tests.refused($$insert into public.institution_memberships (institution_id, user_id, role) values (tests.id('A'), tests.id('asha'), 'faculty')$$, 'or a teacher membership');
select tests.refused($$update public.institution_memberships set role = 'faculty' where user_id = tests.id('asha')$$, 'a student can''t change their own role');
select tests.refused($$update public.institution_memberships set roll_number = 'X' where user_id = tests.id('asha')$$, 'or their roll number');
select tests.refused($$delete from public.institution_memberships$$, 'or delete memberships');
select tests.refused($$select public.academic_add_role(tests.id('m_asha_student'), 'faculty')$$, 'or use the function for it');
select tests.refused($$select public.academic_invite_member(tests.id('A'), 'asha@college-a.test', 'faculty')$$, 'or invite themselves');
select tests.refused($$insert into public.institution_invitations (institution_id, email, role) values (tests.id('A'), 'asha@college-a.test', 'faculty')$$, 'or write an invitation');
select tests.refused($$select public.academic_update_membership(tests.id('m_ravi_student'), 'suspended')$$, 'or switch somebody else off');
update public.profiles set user_type = 'educator', institution = 'College B' where id = tests.id('asha');
select tests.ok(not exists (select 1 from public.academic_my_institutions(array['faculty', 'institution_admin', 'department_admin'])) and (select count(*) from public.institutions) = 1, 'calling yourself a teacher in your profile gives nothing');
update public.profiles set user_type = 'student', institution = null where id = tests.id('asha');
select tests.be('teacher1');
select tests.refused($$select public.academic_add_role(tests.id('m_teacher1_faculty'), 'institution_admin')$$, 'a teacher can''t become an administrator');
select tests.refused($$select public.academic_invite_member(tests.id('A'), 'teacher1@example.test', 'department_admin', tests.id('ece'))$$, 'or invite themselves as one');
select tests.be('hod_a');
select tests.refused($$select public.academic_invite_member(tests.id('A'), 'friend@example.test', 'institution_admin')$$, 'a department administrator can''t make a college administrator');
select tests.refused($$select public.academic_invite_member(tests.id('A'), 'friend@example.test', 'department_admin', tests.id('ece'))$$, 'or another department administrator');
select tests.refused($$select public.academic_invite_member(tests.id('A'), 'friend@example.test', 'faculty', tests.id('cse'))$$, 'or a teacher in another department');
select tests.refused($$select public.academic_invite_member(tests.id('B'), 'friend@example.test', 'faculty', tests.id('ece'))$$, 'or use their department at another college');
select tests.ok(tests.touched($$update public.departments set name = 'Electronics and Communication'$$) = 1, 'a department administrator edits their own department only');
select tests.refused($$insert into public.departments (institution_id, name, code) values (tests.id('A'), 'New', 'NEW')$$, 'and can''t add one');
select tests.be('admin_b');
select tests.refused($$select public.academic_update_membership(tests.id('m_teacher1_faculty'), 'removed')$$, 'an administrator can''t remove a member of another college');
select tests.refused($$select public.academic_add_role(tests.id('m_asha_student'), 'student')$$, 'or act on one');
select tests.be('admin_a');
select tests.refused($$select public.academic_update_membership((select id from public.institution_memberships where user_id = tests.id('admin_a')), 'removed')$$, 'the last administrator can''t be removed');
select tests.refused($$select public.academic_add_role(tests.id('m_teacher1_faculty'), 'department_admin', gen_random_uuid())$$, 'a department has to exist at this college');
reset role;
select tests.refused($$update public.institution_memberships set role = 'institution_admin' where id = tests.id('m_asha_student')$$, 'even with full rights a membership''s role is never edited');

-- ================================================================ courses and sections
set local role authenticated;
select tests.be('admin_a');
insert into public.courses (institution_id, department_id, term_id, code, title, status) values
  (tests.id('A'), tests.id('ece'), tests.id('term'), 'EC201', 'Digital design', 'active'), (tests.id('A'), tests.id('cse'), tests.id('term'), 'CS301', 'Computer architecture', 'active');
select tests.keep('c1', (select id from public.courses where code = 'EC201'));
select tests.keep('c2', (select id from public.courses where code = 'CS301'));
insert into public.course_sections (course_id, institution_id, name) values (tests.id('c1'), tests.id('A'), 'S1'), (tests.id('c1'), tests.id('B'), 'S2');
select tests.ok((select count(*) from public.course_sections where institution_id = tests.id('A')) = 2, 'the college of a section comes from its course, whatever was sent');
select tests.keep('s1', (select id from public.course_sections where name = 'S1'));
select tests.keep('s2', (select id from public.course_sections where name = 'S2'));
select tests.refused($$insert into public.courses (institution_id, code, title) values (tests.id('B'), 'X1', 'Planted')$$, 'an administrator can''t add a course to another college');
select tests.refused($$insert into public.courses (institution_id, term_id, code, title) values (tests.id('A'), tests.id('term'), 'ec201', 'Twice')$$, 'a course code is used once per term');
select tests.be('admin_b');
insert into public.courses (institution_id, code, title, status) values (tests.id('B'), 'EE1', 'Circuits', 'active');
select tests.keep('cb', (select id from public.courses));
select tests.refused($$insert into public.courses (institution_id, department_id, code, title) values (tests.id('B'), tests.id('ece'), 'EE2', 'Mixed')$$, 'a course can''t use another college''s department');
select tests.refused($$insert into public.courses (institution_id, term_id, code, title) values (tests.id('B'), tests.id('term'), 'EE2', 'Mixed')$$, 'or its term');
select tests.be('hod_a');
select tests.ok((select array_agg(code) from public.courses) = array['EC201'], 'a department administrator sees only their department''s courses');
insert into public.courses (institution_id, department_id, code, title) values (tests.id('A'), tests.id('ece'), 'EC999', 'Draft course');
select tests.keep('draft', (select id from public.courses where code = 'EC999'));
select tests.refused($$insert into public.courses (institution_id, department_id, code, title) values (tests.id('A'), tests.id('cse'), 'CS999', 'Not mine')$$, 'and can''t add one to another department');
select tests.refused($$insert into public.courses (institution_id, code, title) values (tests.id('A'), 'XX1', 'No department')$$, 'or to none');
select tests.refused($$update public.courses set department_id = tests.id('cse') where id = tests.id('draft')$$, 'or move one there');

-- Staff.
select public.academic_assign_staff(tests.id('c1'), tests.id('m_teacher1_faculty'), 'instructor');
select tests.refused($$select public.academic_assign_staff(tests.id('c2'), tests.id('m_teacher1_faculty'), 'instructor')$$, 'a department administrator can''t staff another department''s course');
select tests.be('admin_a');
select public.academic_assign_staff(tests.id('c2'), tests.id('m_teacher2_faculty'), 'instructor');
select public.academic_assign_staff(tests.id('c1'), tests.id('m_teacher3_faculty'), 'instructor', tests.id('s2'));
select tests.refused($$select public.academic_assign_staff(tests.id('c1'), tests.id('m_asha_student'), 'instructor')$$, 'a student can''t be assigned as a teacher');
select tests.refused($$select public.academic_assign_staff(tests.id('c1'), tests.id('m_teacher_b_faculty'), 'instructor')$$, 'a teacher of another college can''t be assigned');
select tests.refused($$select public.academic_assign_staff(tests.id('cb'), tests.id('m_teacher1_faculty'), 'instructor')$$, 'nor anybody to another college''s course');
select tests.be('teacher2');
select tests.refused($$select public.academic_assign_staff(tests.id('c1'), tests.id('m_teacher2_faculty'), 'instructor')$$, 'a teacher can''t assign themselves to a course');
select tests.refused($$insert into public.course_staff (institution_id, course_id, membership_id, role) values (tests.id('A'), tests.id('c1'), tests.id('m_teacher2_faculty'), 'instructor')$$, 'or write the assignment');
select tests.be('teacher1');
-- Since migration 30 the teacher of a whole course may add another teacher to it (test 023), still not to anybody else's course.
select tests.refused($$select public.academic_assign_staff(tests.id('c2'), tests.id('m_teacher1_faculty'), 'instructor')$$, 'or to add a teacher to somebody else''s course');
select tests.keep('ta_row', public.academic_assign_staff(tests.id('c1'), tests.id('m_ta_teaching_assistant'), 'teaching_assistant', tests.id('s1')));
select tests.ok((select array_agg(code) from public.courses where institution_id = tests.id('A')) = array['EC201'], 'a teacher sees only the courses they are assigned to');
select tests.ok(tests.touched($$update public.courses set title = 'Digital design with Verilog' where id = tests.id('c1')$$) = 1, 'and edits them');
select tests.ok(tests.touched($$update public.courses set title = 'Hacked' where id = tests.id('c2')$$) = 0 and tests.touched($$delete from public.courses where id = tests.id('c1')$$) = 0, 'but can''t edit another teacher''s course, or delete their own');
select tests.refused($$update public.courses set department_id = tests.id('cse') where id = tests.id('c1')$$, 'or move it to another department');
select tests.refused($$update public.courses set institution_id = tests.id('B') where id = tests.id('c1')$$, 'or to another college');

-- ================================================================ enrolment and join codes
select public.academic_enrol_student(tests.id('c1'), tests.id('m_asha_student'), tests.id('s1'));
select tests.keep('e_asha', (select id from public.course_enrolments where membership_id = tests.id('m_asha_student')));
select tests.refused($$select public.academic_enrol_student(tests.id('c2'), tests.id('m_asha_student'))$$, 'a teacher can''t enrol students in another teacher''s course');
select tests.refused($$select public.academic_enrol_student(tests.id('c1'), tests.id('m_student_b_student'))$$, 'or a student of another college');
select tests.refused($$select public.academic_enrol_student(tests.id('c1'), tests.id('m_meera_student'), gen_random_uuid())$$, 'or into a section that isn''t in the course');
insert into tests.kv select 'code', public.academic_create_join_code(tests.id('c1'), tests.id('s2'), null, 5, false);
insert into tests.kv select 'code_wait', public.academic_create_join_code(tests.id('c1'), tests.id('s1'), null, null, true);
select tests.be('ravi');
select tests.ok(not exists (select 1 from public.course_join_codes), 'a student can''t read join codes');
select tests.refused($$select public.academic_create_join_code(tests.id('c1'))$$, 'or make one');
select tests.ok((select count(*) from public.courses) = 0, 'and sees no course before joining');
select tests.ok(public.academic_join_course(lower((select v from tests.kv where k = 'code'))) ->> 'status' = 'joined', 'a student joins with the code');
select tests.keep('e_ravi', (select id from public.course_enrolments));
select tests.ok(public.academic_join_course((select v from tests.kv where k = 'code')) ->> 'status' = 'already' and (select count(*) from public.course_enrolments) = 1, 'joining twice changes nothing');
select tests.refused($$insert into public.course_enrolments (institution_id, course_id, membership_id) values (tests.id('A'), tests.id('c2'), tests.id('m_ravi_student'))$$, 'a student can''t enrol themselves by writing');
select tests.refused($$update public.course_enrolments set section_id = tests.id('s1')$$, 'or change their section');
select tests.refused($$select public.academic_update_enrolment(tests.id('e_ravi'), 'completed')$$, 'or their enrolment');
select tests.be('meera');
select tests.ok(public.academic_join_course((select v from tests.kv where k = 'code_wait')) ->> 'status' = 'waiting', 'a code can ask for the teacher''s approval');
select tests.ok((select count(*) from public.courses) = 0 and (select status from public.course_enrolments) = 'pending', 'and nothing is open while waiting');
select tests.keep('e_meera', (select id from public.course_enrolments));
select tests.be('outsider');
select tests.ok(public.academic_join_course((select v from tests.kv where k = 'code')) ->> 'status' = 'refused' and (select count(*) from public.institution_memberships) = 0, 'an address outside the college''s domain can''t join with the code');
do $$ begin for i in 1..19 loop
  if public.academic_join_course('ZZZZZZZZ' || (20 + i)) ->> 'status' <> 'invalid' then raise exception 'FAIL: wrong code accepted'; end if;
end loop; end $$;
select tests.refused($$select public.academic_join_course('ZZZZZZZZZZ')$$, 'codes can''t be guessed: the 21st try in an hour is refused, failed ones count');
select tests.be('teacher1');
select public.academic_update_enrolment(tests.id('e_meera'), 'active');
select tests.ok((select count(*) from public.course_enrolments where course_id = tests.id('c1')) = 3 and (select count(*) from public.institution_memberships where role = 'student' and institution_id = tests.id('A')) = 3, 'the teacher sees the three students and their names');
select tests.be('teacher3');
select tests.ok((select array_agg(id) from public.course_enrolments) = array[tests.id('e_ravi')], 'a teacher of one section sees only its students');
select tests.refused($$select public.academic_update_enrolment(tests.id('e_asha'), 'removed')$$, 'and can''t act on the others');
select tests.be('asha');
select tests.ok((select count(*) from public.course_enrolments) = 1 and (select count(*) from public.institution_memberships) = 1 and (select count(*) from public.course_staff) = 0 and (select array_agg(name) from public.course_sections) = array['S1'], 'a student sees their own enrolment and section, not their classmates');

-- ================================================================ announcements, resources, teaching assistants
select tests.be('teacher1');
insert into public.course_announcements (course_id, institution_id, title, status, section_id, publish_at) values
  (tests.id('c1'), tests.id('A'), 'For all', 'published', null, null), (tests.id('c1'), tests.id('A'), 'Draft', 'draft', null, null),
  (tests.id('c1'), tests.id('A'), 'S2 only', 'published', tests.id('s2'), null), (tests.id('c1'), tests.id('A'), 'Tomorrow', 'published', null, now() + interval '1 day');
insert into public.course_resources (course_id, institution_id, kind, title, url, status) values (tests.id('c1'), tests.id('A'), 'link', 'Slides', 'https://college-a.test/1.pdf', 'published');
select tests.refused($$insert into public.course_resources (course_id, institution_id, kind, title, url) values (tests.id('c1'), tests.id('A'), 'link', 'Bad', 'javascript:alert(1)')$$, 'a resource link is a web address');
select tests.refused($$insert into public.course_announcements (course_id, institution_id, title) values (tests.id('c2'), tests.id('A'), 'Planted')$$, 'a teacher can''t post in another teacher''s course');
select tests.be('asha');
select tests.ok((select array_agg(title) from public.course_announcements) = array['For all'] and (select count(*) from public.course_resources) = 1, 'a student sees what is published for them, now');
select tests.refused($$insert into public.course_announcements (course_id, institution_id, title, status) values (tests.id('c1'), tests.id('A'), 'No class', 'published')$$, 'and can''t post');
select tests.be('ta');
select tests.ok((select count(*) from public.course_announcements where status = 'draft') = 0 and (select count(*) from public.course_enrolments) = 0 and (select count(*) from public.course_join_codes) = 0, 'a teaching assistant without permissions sees no drafts, students or codes');
select tests.refused($$insert into public.course_announcements (course_id, institution_id, section_id, title) values (tests.id('c1'), tests.id('A'), tests.id('s1'), 'Hi')$$, 'and can''t post');
select tests.be('teacher1');
select public.academic_assign_staff(tests.id('c1'), tests.id('m_ta_teaching_assistant'), 'teaching_assistant', tests.id('s1'), array['manage_announcements', 'grade']);
select tests.refused($$select public.academic_assign_staff(tests.id('c1'), tests.id('m_ta_teaching_assistant'), 'teaching_assistant', null, array['manage_course'])$$, 'only the listed permissions exist');
select tests.be('ta');
insert into public.course_announcements (course_id, institution_id, section_id, title) values (tests.id('c1'), tests.id('A'), tests.id('s1'), 'Lab moved');
select tests.refused($$insert into public.course_announcements (course_id, institution_id, title) values (tests.id('c1'), tests.id('A'), 'Whole course')$$, 'with a permission for one section, only that section');
select tests.refused($$update public.course_announcements set section_id = null where title = 'Lab moved'$$, 'also when moving a post');
select tests.refused($$insert into public.course_resources (course_id, institution_id, section_id, kind, title, body) values (tests.id('c1'), tests.id('A'), tests.id('s1'), 'note', 'x', 'y')$$, 'and nothing that wasn''t granted');
select tests.refused($$select public.academic_assign_staff(tests.id('c1'), tests.id('m_ta_teaching_assistant'), 'teaching_assistant', tests.id('s1'), array['grade', 'manage_activities'])$$, 'an assistant can''t extend their own permissions');
select tests.ok((select count(*) from public.course_enrolments) = 2, 'an assistant who marks sees the students of their section');

-- ================================================================ assignments and submissions
select tests.be('teacher1');
insert into public.assignments (course_id, institution_id, title, starter_files, max_marks, max_versions, status, due_at, late_until) values
  (tests.id('c1'), tests.id('A'), 'Counter', '{"rtl/counter.v": "// start"}', 10, 3, 'published', now() + interval '1 day', now() + interval '2 days'),
  (tests.id('c1'), tests.id('A'), 'Next week', '{}', 10, 3, 'draft', null, null);
insert into public.assignments (course_id, institution_id, title, max_marks, status, due_at) values (tests.id('c1'), tests.id('A'), 'Over', 5, 'published', now() - interval '1 hour');
insert into public.assignments (course_id, institution_id, title, max_marks, status, due_at, late_until, kind) values (tests.id('c1'), tests.id('A'), 'Late essay', 5, 'published', now() - interval '1 hour', now() + interval '1 hour', 'written');
select tests.keep('as1', (select id from public.assignments where title = 'Counter'));
select tests.keep('as_draft', (select id from public.assignments where title = 'Next week'));
select tests.keep('as_over', (select id from public.assignments where title = 'Over'));
select tests.keep('as_late', (select id from public.assignments where title = 'Late essay'));
insert into public.assignment_materials (assignment_id, institution_id, course_id, hidden_files, solution_files) values (tests.id('as1'), tests.id('A'), tests.id('c1'), '{"tb/hidden_tb.v": "module hidden_tb; endmodule"}', '{"rtl/counter.v": "// answer"}');
select tests.keep('gi1', (select id from public.grade_items where assignment_id = tests.id('as1')));
select tests.refused($$insert into public.assignments (course_id, institution_id, title, max_marks, due_at, late_until) values (tests.id('c1'), tests.id('A'), 'Dates', 5, now(), now() - interval '1 day')$$, 'late work can''t end before the due date');
select tests.refused($$insert into public.assignments (course_id, institution_id, title, max_marks, starter_files) values (tests.id('c1'), tests.id('A'), 'Files', 5, '{"../x.v": "x"}')$$, 'starter files follow the Chip Lab''s file rules');
select tests.be('asha');
select tests.ok((select count(*) from public.assignments) = 3 and (select count(*) from public.assignment_materials) = 0 and (select count(*) from public.grade_items) = 0, 'a student sees published assignments, never hidden tests, the solution or unreleased gradebook columns');
select tests.keep('sub_asha', (public.academic_submit_assignment(tests.id('as1'), tests.id('design')) ->> 'submission_id')::uuid);
select tests.ok((select files from public.submission_versions) = '{"rtl/counter.v": "module counter; endmodule"}' and (select design_revision from public.submission_versions) = 1, 'a Chip Lab design is handed in as a copy taken from the database');
select tests.refused($$select public.academic_submit_assignment(tests.id('as1'), tests.id('design_ravi'))$$, 'a student can''t hand in somebody else''s design by its id');
select tests.refused($$select public.academic_submit_assignment(tests.id('as_draft'), tests.id('design'))$$, 'or hand in to a draft');
select tests.refused($$select public.academic_submit_assignment(tests.id('as_over'), tests.id('design'))$$, 'or after the end');
select tests.ok((public.academic_submit_assignment(tests.id('as_late'), p_text => 'My essay') ->> 'is_late')::boolean, 'work after the due date is marked late by the database''s clock');
select public.chip_lab_save_design(tests.id('design'), 1, 'save', p_files => '{"rtl/counter.v": "module counter; /* v2 */ endmodule"}');
select public.academic_submit_assignment(tests.id('as1'), tests.id('design'));
select tests.ok((select array_agg(files ->> 'rtl/counter.v' order by version_number) from public.submission_versions where submission_id = tests.id('sub_asha')) = array['module counter; endmodule', 'module counter; /* v2 */ endmodule'], 'earlier versions stay as they were handed in');
select public.academic_submit_assignment(tests.id('as1'), p_files => '{"a.v": "module a; endmodule"}');
select tests.refused($$select public.academic_submit_assignment(tests.id('as1'), tests.id('design'))$$, 'no more versions than the assignment allows');
select tests.refused($$update public.submission_versions set files = '{"a.v": "x"}'$$, 'a student can''t change what was handed in');
select tests.refused($$update public.assignment_submissions set is_late = false$$, 'or the late mark');
select tests.refused($$delete from public.assignment_submissions$$, 'or delete a submission');
select tests.refused($$insert into public.submission_versions (submission_id, enrolment_id, version_number, content_sha256, is_late) values (tests.id('sub_asha'), tests.id('e_asha'), 9, repeat('a', 64), false)$$, 'or write a version');
select tests.be('ravi');
select tests.ok((select count(*) from public.assignment_submissions) = 0 and (select count(*) from public.submission_versions) = 0, 'a student can''t read another student''s submissions');
select tests.ok((select count(*) from public.submission_versions where submission_id = tests.id('sub_asha')) = 0, 'also not by its id');
select public.academic_submit_assignment(tests.id('as1'), tests.id('design_ravi'));
select tests.be('teacher2');
select tests.ok((select count(*) from public.submission_versions) + (select count(*) from public.assignments) + (select count(*) from public.assignment_materials) + (select count(*) from public.course_announcements) + (select count(*) from public.course_enrolments) = 0, 'a teacher sees nothing of a course they aren''t assigned to, at the same college');
select tests.be('teacher3');
select tests.ok((select array_agg(distinct enrolment_id) from public.submission_versions) = array[tests.id('e_ravi')], 'a section''s teacher reads only their section''s submissions');
select tests.be('teacher1');
select tests.ok((select count(distinct enrolment_id) from public.submission_versions) = 2 and (select count(*) from public.assignment_materials) = 1, 'the course''s teacher reads them all');
select tests.refused($$update public.submission_versions set answer_text = 'x'$$, 'but can''t change them either');
select tests.refused($$delete from public.assignments where id = tests.id('as1')$$, 'an assignment with submissions can''t be deleted');

-- ================================================================ marks, feedback, release
select public.academic_record_grade(tests.id('gi1'), tests.id('e_ravi'), 7);
insert into public.teacher_feedback (grade_item_id, institution_id, course_id, enrolment_id, submission_version_id, body, status)
  select tests.id('gi1'), tests.id('A'), tests.id('c1'), tests.id('e_ravi'), id, 'Reset is missing', 'published' from public.submission_versions where enrolment_id = tests.id('e_ravi');
insert into public.teacher_feedback (grade_item_id, institution_id, course_id, enrolment_id, body) values (tests.id('gi1'), tests.id('A'), tests.id('c1'), tests.id('e_ravi'), 'Note to self');
select tests.refused($$insert into public.teacher_feedback (grade_item_id, institution_id, course_id, enrolment_id, submission_version_id, body) select tests.id('gi1'), tests.id('A'), tests.id('c1'), tests.id('e_ravi'), id, 'x' from public.submission_versions where enrolment_id = tests.id('e_asha') limit 1$$, 'feedback can''t point at another student''s work');
select tests.refused($$select public.academic_record_grade(tests.id('gi1'), tests.id('e_ravi'), 11)$$, 'marks can''t be above the maximum');
select tests.refused($$select public.academic_record_grade(tests.id('gi1'), tests.id('e_ravi'), -1)$$, 'or below zero');
select tests.refused($$update public.assignments set max_marks = 5 where id = tests.id('as1')$$, 'the maximum can''t go below marks already given');
select tests.refused($$update public.grade_entries set marks = 10$$, 'marks change only through the function that logs them');
select tests.refused($$update public.grade_items set released_at = now()$$, 'and so does the release');
select tests.be('ta');
select public.academic_record_grade(tests.id('gi1'), tests.id('e_asha'), 8.5);
select tests.refused($$select public.academic_record_grade(tests.id('gi1'), tests.id('e_ravi'), 10)$$, 'an assistant marks only their own section');
select tests.refused($$select public.academic_release_grades(tests.id('gi1'))$$, 'and can''t release marks');
select tests.be('ravi');
select tests.ok((select count(*) from public.grade_entries) = 0 and (select count(*) from public.teacher_feedback) = 0 and (select count(*) from public.grade_items) = 0, 'before the release a student sees no marks or feedback');
select tests.refused($$select public.academic_record_grade(tests.id('gi1'), tests.id('e_ravi'), 10)$$, 'and can''t mark themselves');
select tests.refused($$select public.academic_release_grades(tests.id('gi1'))$$, 'or release marks');
select tests.refused($$insert into public.grade_entries (institution_id, course_id, grade_item_id, enrolment_id, marks) values (tests.id('A'), tests.id('c1'), tests.id('gi1'), tests.id('e_ravi'), 10)$$, 'or write a mark');
select tests.be('teacher1');
select public.academic_release_grades(tests.id('gi1'));
select tests.be('ravi');
select tests.ok((select marks from public.grade_entries) = 7 and (select array_agg(body) from public.teacher_feedback) = array['Reset is missing'], 'after it they see their own mark and the published feedback, nobody else''s');
select tests.be('teacher1');
select public.academic_release_grades(tests.id('gi1'), false);
select tests.be('ravi');
select tests.ok((select count(*) from public.grade_entries) = 0, 'and a release can be taken back');
-- A student who also becomes an assistant with marking rights doesn't mark themselves.
select tests.be('admin_a');
select tests.keep('m_asha_ta', public.academic_add_role(tests.id('m_asha_student'), 'teaching_assistant'));
select public.academic_assign_staff(tests.id('c1'), tests.id('m_asha_ta'), 'teaching_assistant', null, array['grade']);
select tests.be('asha');
select tests.refused($$select public.academic_record_grade(tests.id('gi1'), tests.id('e_asha'), 10)$$, 'an assistant who is also a student there can''t mark themselves');
select tests.be('admin_a');
select public.academic_update_membership(tests.id('m_asha_ta'), 'removed');
select tests.be('asha');
select tests.ok((select count(distinct enrolment_id) from public.submission_versions) = 1, 'switching off the assistant membership ends what it gave, at once');

-- ================================================================ question banks, quizzes, exams
select tests.be('teacher1');
insert into public.question_banks (institution_id, course_id, name) values (tests.id('A'), tests.id('c1'), 'Digital bank');
select tests.keep('bank', (select id from public.question_banks));
insert into public.bank_questions (institution_id, bank_id, kind, prompt, body) values
  (tests.id('A'), tests.id('bank'), 'mcq', 'Which gate?', '{"options": ["AND", "OR"]}'), (tests.id('A'), tests.id('bank'), 'calculation', '2 to the 3?', '{}'), (tests.id('A'), tests.id('bank'), 'text', 'Explain setup time', '{}');
select tests.keep('q1', (select id from public.bank_questions where kind = 'mcq'));
select tests.keep('q2', (select id from public.bank_questions where kind = 'calculation'));
select tests.keep('q3', (select id from public.bank_questions where kind = 'text'));
insert into public.bank_question_keys (question_id, institution_id, key) values (tests.id('q1'), tests.id('A'), '{"answer": 1}'), (tests.id('q2'), tests.id('A'), '{"answer": 8, "tolerance": 0}'), (tests.id('q3'), tests.id('A'), '{"answer": "model answer"}');
select tests.refused($$insert into public.bank_questions (institution_id, bank_id, kind, prompt, body) values (tests.id('A'), tests.id('bank'), 'mcq', 'Leaky', '{"options": [], "answer": 1}')$$, 'an answer can''t be left in the part of a question that students get');
insert into public.assessments (institution_id, course_id, kind, title, status, opens_at, closes_at, duration_minutes) values (tests.id('A'), tests.id('c1'), 'exam', 'Mid term', 'published', now() - interval '1 hour', now() + interval '20 minutes', 60),
  (tests.id('A'), tests.id('c1'), 'quiz', 'Later quiz', 'published', now() + interval '1 day', null, null), (tests.id('A'), tests.id('c1'), 'quiz', 'Draft quiz', 'draft', null, null, null);
select tests.keep('exam', (select id from public.assessments where title = 'Mid term'));
select tests.keep('later', (select id from public.assessments where title = 'Later quiz'));
select tests.refused($$insert into public.assessments (institution_id, course_id, kind, title, status) values (tests.id('A'), tests.id('c1'), 'exam', 'Untimed', 'published')$$, 'an exam needs its times before it is published');
insert into public.assessment_items (institution_id, assessment_id, question_id, position, marks) values (tests.id('A'), tests.id('exam'), tests.id('q1'), 1, 2), (tests.id('A'), tests.id('exam'), tests.id('q2'), 2, 3), (tests.id('A'), tests.id('exam'), tests.id('q3'), 3, 5), (tests.id('A'), tests.id('later'), tests.id('q1'), 1, 1);
insert into public.assessment_parts (institution_id, assessment_id, title) values (tests.id('A'), tests.id('exam'), 'Section A');
select tests.keep('gx', (select id from public.grade_items where assessment_id = tests.id('exam')));
select tests.ok((select max_marks from public.grade_items where id = tests.id('gx')) = 10, 'the paper''s total is worked out from its questions');
select tests.be('teacher2');
insert into public.assessments (institution_id, course_id, kind, title) values (tests.id('A'), tests.id('c2'), 'quiz', 'Spy');
select tests.refused($$insert into public.assessment_items (institution_id, assessment_id, question_id) select tests.id('A'), id, tests.id('q1') from public.assessments where title = 'Spy'$$, 'a teacher can''t pull another course''s question into their own paper');
select tests.ok((select count(*) from public.bank_questions) + (select count(*) from public.bank_question_keys) + (select count(*) from public.question_banks) = 0, 'or read its bank');
select tests.refused($$insert into public.question_banks (institution_id, name) values (tests.id('A'), 'Shared by me')$$, 'a shared bank is made by an administrator');
select tests.be('admin_a');
insert into public.question_banks (institution_id, name) values (tests.id('A'), 'College bank');
insert into public.bank_questions (institution_id, bank_id, kind, prompt) select institution_id, id, 'true-false', 'Shared?' from public.question_banks where name = 'College bank';
select tests.be('teacher2');
select tests.ok((select array_agg(prompt) from public.bank_questions) = array['Shared?'] and tests.touched($$update public.bank_questions set topic = 'x'$$) = 0, 'and teachers of the college may use it but not change it');

select tests.be('asha');
select tests.ok((select count(*) from public.bank_questions) + (select count(*) from public.bank_question_keys) + (select count(*) from public.question_banks) + (select count(*) from public.assessment_items) = 0, 'a student can''t read questions, answer keys or the paper''s list');
select tests.ok((select array_agg(title order by title) from public.assessments) = array['Later quiz', 'Mid term'], 'only that an exam or quiz is coming');
select tests.refused($$select public.academic_start_attempt(tests.id('later'))$$, 'a paper can''t be started before it opens');
insert into tests.kv select 'start', public.academic_start_attempt(tests.id('exam'))::text;
select tests.keep('att', ((select v from tests.kv where k = 'start')::jsonb ->> 'attempt_id')::uuid);
select tests.ok(jsonb_array_length((select v from tests.kv where k = 'start')::jsonb -> 'paper') = 3 and (select v from tests.kv where k = 'start') !~ 'model answer|tolerance|"answer":', 'starting gives the questions without the answers');
select tests.ok((select deadline_at from public.assessment_attempts) = (select closes_at from public.assessments where id = tests.id('exam')), 'the time ends when the exam closes, even with minutes left');
select tests.ok((public.academic_start_attempt(tests.id('exam')) ->> 'resumed')::boolean, 'starting again carries on with the same attempt');
select tests.ok(public.academic_save_answers(tests.id('att'), jsonb_build_object(tests.id('q1'), 1, tests.id('q3'), 'Before the edge', gen_random_uuid(), 'junk')) ->> 'status' = 'saved', 'answers are saved');
select tests.ok((select count(*) from public.assessment_answers) = 2, 'only for questions on the paper');
select tests.refused($$update public.assessment_attempts set deadline_at = now() + interval '1 day'$$, 'a student can''t give themselves more time');
select tests.refused($$insert into public.assessment_answers (attempt_id, enrolment_id, question_id, response) values (tests.id('att'), tests.id('e_asha'), tests.id('q2'), '8')$$, 'or write answers around the clock');
select tests.be('ravi');
select tests.ok((select count(*) from public.assessment_attempts) + (select count(*) from public.assessment_answers) = 0, 'a student can''t read another student''s attempt');
select tests.refused($$select public.academic_save_answers(tests.id('att'), '{}')$$, 'or save into it');
select tests.refused($$select public.academic_submit_attempt(tests.id('att'))$$, 'or hand it in');
select tests.be('teacher1');
select tests.refused($$select public.academic_mark_answer(tests.id('att'), tests.id('q3'), 5)$$, 'a paper can''t be marked while it is being written');
select tests.refused($$update public.assessment_items set marks = 50 where assessment_id = tests.id('exam')$$, 'its marks can''t change once somebody has started');
select tests.refused($$update public.bank_questions set kind = 'multi' where id = tests.id('q1')$$, 'and a question on it keeps its type');
select tests.be('asha');
select tests.ok(public.academic_submit_attempt(tests.id('att'), jsonb_build_object(tests.id('q2'), 8)) ? 'status' and not (public.academic_submit_attempt(tests.id('att')) ? 'marks'), 'handing in says nothing about marks, and twice is safe');
select tests.ok(public.academic_save_answers(tests.id('att'), jsonb_build_object(tests.id('q1'), 0)) ->> 'status' = 'closed' and (select response from public.assessment_answers where question_id = tests.id('q1')) = '1', 'nothing can be changed after handing in');
select tests.refused($$select public.academic_start_attempt(tests.id('exam'))$$, 'and there is no second attempt');
select tests.ok((select count(*) from public.assessment_marks) + (select count(*) from public.grade_entries) = 0, 'marks stay hidden until the release');
select tests.be('teacher1');
select tests.ok((select marks = 5 and status = 'provisional' and source = 'automatic' from public.grade_entries where grade_item_id = tests.id('gx')), 'what can be marked automatically is, and the entry is provisional until the rest is');
select public.academic_mark_answer(tests.id('att'), tests.id('q3'), 4);
select tests.refused($$select public.academic_mark_answer(tests.id('att'), tests.id('q3'), 6)$$, 'a question can''t get more marks than it is worth');
select tests.ok((select marks = 9 and status = 'final' from public.grade_entries where grade_item_id = tests.id('gx')), 'marking the last answer makes it final');
select public.academic_release_grades(tests.id('gx'));
select tests.be('asha');
select tests.ok((select sum(marks) from public.assessment_marks) = 9 and (select marks from public.grade_entries) = 9 and (select count(*) from public.bank_question_keys) = 0, 'after the release the student sees the marks, still not the answer keys');
-- Time runs out.
select tests.be('ravi');
select tests.keep('att2', (public.academic_start_attempt(tests.id('exam')) ->> 'attempt_id')::uuid);
select public.academic_save_answers(tests.id('att2'), jsonb_build_object(tests.id('q1'), 1));
reset role;
update public.assessment_attempts set started_at = now() - interval '2 hours', deadline_at = now() - interval '1 hour' where id = tests.id('att2');
set local role authenticated;
select tests.ok(public.academic_submit_attempt(tests.id('att2'), jsonb_build_object(tests.id('q2'), 8)) ->> 'status' = 'submitted', 'an attempt whose time is up is closed');
select tests.ok((select count(*) from public.assessment_answers) = 1 and (select submitted_at = deadline_at from public.assessment_attempts), 'answers sent after the time is up don''t count; those saved before do');
select tests.ok(jsonb_array_length(public.academic_export_my_data() -> 'submissions') = 1 and (public.academic_export_my_data())::text !~ 'asha|ECE001', 'a student can export their own college records and nobody else''s');

-- ================================================================ nothing crosses to another college
-- For every academic table: people of college B, an outsider and a visitor can't read, change or delete one row of college A.
select tests.be('admin_a');
select public.academic_invite_member(tests.id('A'), 'open@example.test', 'student');
insert into public.course_topics (course_id, title) values (tests.id('c1'), 'Topic');
reset role;
insert into public.course_resource_progress (enrolment_id, resource_id, course_id) select tests.id('e_asha'), r.id, r.course_id from public.course_resources r where r.course_id = tests.id('c1') limit 1;
insert into public.assignment_workspaces (institution_id, course_id, assignment_id, enrolment_id) values (tests.id('A'), tests.id('c1'), tests.id('as1'), tests.id('e_asha'));
insert into public.assessment_pools (institution_id, assessment_id, bank_id, pick) values (tests.id('A'), tests.id('later'), tests.id('bank'), 1);
insert into public.course_grading (institution_id, course_id) values (tests.id('A'), tests.id('c1'));
insert into public.course_results (institution_id, course_id, enrolment_id, revision, total, total_marks, percent, rules, breakdown) values (tests.id('A'), tests.id('c1'), tests.id('e_asha'), 1, 50, 100, 50, '{}', '{}');
create table tests.a_rows (t text, id_col text, n bigint);
grant all on tests.a_rows to authenticated, anon;
do $$
declare t text; n bigint; own text;
begin
  for t in select c.relname from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind = 'r'
             and (c.relname in ('institutions', 'departments', 'courses', 'academic_terms', 'assignments', 'assessments') or c.relname ~ '^(institution|course|academic|assignment|submission|question|bank|assessment|attempt|grade)_' or c.relname = 'teacher_feedback')
             -- The list of kinds of assignment is the same for everybody.
             and c.relname <> 'assignment_types'
             -- Nobody may use these through the API at all (checked right below, and in test 025).
             and c.relname not in ('assignment_grading', 'submission_evaluations') loop
    own := case when t = 'institutions' then 'id = tests.id(''A'')'
                when exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = t and column_name = 'institution_id') then 'institution_id = tests.id(''A'')'
                -- Versions, answers and marks hang on an enrolment.
                else 'enrolment_id in (tests.id(''e_asha''), tests.id(''e_ravi''), tests.id(''e_meera''))' end;
    execute format('select count(*) from public.%I where %s', t, own) into n;
    if n = 0 then raise exception 'FAIL: the test has no college A row in %', t; end if;
    insert into tests.a_rows values (t, own, n);
  end loop;
  if (select count(*) from tests.a_rows) <> 39 then raise exception 'FAIL: % academic tables, expected 39', (select count(*) from tests.a_rows); end if;
  if exists (select 1 from unnest(array['assignment_grading', 'evaluation_configs', 'evaluation_jobs', 'evaluation_log', 'submission_evaluations']) x, unnest(array['anon', 'authenticated']) w
              where has_any_column_privilege(w, 'public.' || x, 'select, insert, update') or has_table_privilege(w, 'public.' || x, 'select, insert, update, delete')) then
    raise exception 'FAIL: an evaluation table is open to the API';
  end if;
end $$;
set local role authenticated;
do $$
declare r record; who text; n bigint; col text;
begin
  foreach who in array array['admin_b', 'teacher_b', 'student_b', 'outsider'] loop
    perform tests.be(who);
    for r in select * from tests.a_rows loop
      execute format('select count(*) from public.%I where %s', r.t, r.id_col) into n;
      if n <> 0 then raise exception 'FAIL: % reads % rows of college A in %', who, n, r.t; end if;
      if tests.touched(format('delete from public.%I where %s', r.t, r.id_col)) <> 0 then raise exception 'FAIL: % deletes in %', who, r.t; end if;
      for col in select a.attname from pg_attribute a where a.attrelid = ('public.' || r.t)::regclass and a.attnum > 0 and not a.attisdropped and a.attidentity = '' loop
        if tests.touched(format('update public.%I set %I = %I where %s', r.t, col, col, r.id_col)) <> 0 then raise exception 'FAIL: % updates %.%', who, r.t, col; end if;
      end loop;
    end loop;
  end loop;
  raise notice 'ok - an administrator, teacher and student of another college, and somebody without one, read, change and delete nothing in 34 tables';
end $$;
-- The functions, with college A's ids, called by college B's administrator and teacher.
do $$
declare who text; stmt text; n integer := 0;
begin
  foreach who in array array['admin_b', 'teacher_b', 'student_b'] loop
    perform tests.be(who);
    foreach stmt in array array[
      $q$select public.academic_invite_member(tests.id('A'), 'z@example.test', 'faculty')$q$, $q$select public.academic_revoke_invitation(tests.id('inv'))$q$,
      $q$select public.academic_add_role(tests.id('m_asha_student'), 'faculty')$q$, $q$select public.academic_update_membership(tests.id('m_asha_student'), 'removed')$q$,
      $q$select public.academic_assign_staff(tests.id('c1'), tests.id('m_teacher_b_faculty'), 'instructor')$q$, $q$select public.academic_remove_staff(tests.id('ta_row'))$q$,
      $q$select public.academic_enrol_student(tests.id('c1'), tests.id('m_student_b_student'))$q$, $q$select public.academic_update_enrolment(tests.id('e_asha'), 'removed')$q$,
      $q$select public.academic_create_join_code(tests.id('c1'))$q$, $q$select public.academic_submit_assignment(tests.id('as1'), p_files => '{"a.v": "x"}')$q$,
      $q$select public.academic_start_attempt(tests.id('exam'))$q$, $q$select public.academic_save_answers(tests.id('att'), '{}')$q$, $q$select public.academic_submit_attempt(tests.id('att'))$q$,
      $q$select public.academic_mark_answer(tests.id('att'), tests.id('q3'), 0)$q$, $q$select public.academic_record_grade(tests.id('gi1'), tests.id('e_asha'), 0)$q$,
      $q$select public.academic_release_grades(tests.id('gi1'))$q$, $q$select public.academic_gradebook(tests.id('c1'))$q$, $q$select public.academic_export_gradebook(tests.id('c1'))$q$, $q$select public.academic_grade_history(tests.id('c1'))$q$, $q$select public.academic_course_analytics(tests.id('c1'))$q$,
      $q$select public.academic_college_analytics(tests.id('A'))$q$, $q$select public.academic_export_college(tests.id('A'))$q$, $q$select public.academic_save_rules(tests.id('c1'), '{}')$q$, $q$select public.academic_approve_results(tests.id('c1'), array[tests.id('e_asha')], 'why')$q$,
      $q$select public.academic_release_results(tests.id('c1'), array[tests.id('e_asha')])$q$, $q$select public.academic_mark_reviewed(tests.id('gi1'), array[tests.id('e_asha')])$q$, $q$select public.academic_use_calculated(tests.id('gi1'), tests.id('e_asha'), 'why')$q$, $q$select public.academic_review_institution(tests.id('A'), 'suspended')$q$] loop
      begin
        execute stmt;
        raise exception 'FAIL: % was allowed: %', who, stmt;
      exception when insufficient_privilege then n := n + 1;
      end;
    end loop;
  end loop;
  raise notice 'ok - none of the 17 functions works on another college''s ids (% calls refused)', n;
end $$;
set local role anon;
set local request.jwt.claims to '{"role": "anon"}';
do $$
declare r record; f record; n integer := 0;
begin
  for r in select * from tests.a_rows loop
    begin
      execute format('select 1 from public.%I limit 1', r.t);
      raise exception 'FAIL: a visitor may read %', r.t;
    exception when insufficient_privilege then n := n + 1;
    end;
  end loop;
  for f in select oid::regprocedure as sig from pg_proc where pronamespace = 'public'::regnamespace and proname like 'academic\_%' and proname <> 'academic_open_invitation' loop
    if has_function_privilege('anon', f.sig, 'execute') then raise exception 'FAIL: a visitor may call %', f.sig; end if;
  end loop;
  raise notice 'ok - a visitor who isn''t signed in can read none of the % tables and call no academic function', n;
end $$;

-- ================================================================ audit log
reset role;
set local role authenticated;
select tests.be('admin_a');
select tests.ok((select count(*) from public.academic_audit_log where entity = 'grade_entries' and action = 'insert' and actor_id = tests.id('ta') and detail -> 'new' ->> 'marks' = '8.50') = 1
                and exists (select 1 from public.academic_audit_log where entity = 'grade_items' and detail -> 'new' ? 'released_at' and action = 'update'), 'the log names who gave a mark and who released it');
select tests.ok(not exists (select 1 from public.academic_audit_log where detail::text ~* 'module|Reset is missing|@example|model answer'), 'and holds no code, feedback, addresses or answers');
select tests.refused($$delete from public.academic_audit_log$$, 'an administrator can''t delete from it');
select tests.refused($$insert into public.academic_audit_log (institution_id, action, entity, entity_id) values (tests.id('A'), 'insert', 'x', tests.id('A'))$$, 'or add to it');
select tests.be('teacher1');
select tests.ok((select count(*) from public.academic_audit_log) = 0, 'a teacher doesn''t read it');
reset role;
select tests.refused($$update public.academic_audit_log set actor_id = null$$, 'and even with full rights a line can''t be edited');

-- ================================================================ switching off
set local role authenticated;
select tests.be('admin_a');
select public.academic_update_membership(tests.id('m_teacher3_faculty'), 'suspended');
select tests.be('teacher3');
select tests.ok((select count(*) from public.courses) + (select count(*) from public.submission_versions) + (select count(*) from public.course_enrolments) = 0, 'a suspended teacher sees nothing any more');
select tests.be('hod_a');
select tests.keep('inv3', public.academic_invite_member(tests.id('A'), 'teacher3@example.test', 'faculty', tests.id('ece')));
select tests.be('teacher3');
select tests.refused($$select public.academic_answer_invitation(tests.id('inv3'), true)$$, 'and a department can''t switch on somebody the college switched off');
select tests.be('ankur');
select public.academic_review_institution(tests.id('A'), 'suspended', 'Test');
select tests.be('teacher1');
select tests.ok((select count(*) from public.courses) = 0 and (select status from public.institutions where id = tests.id('A')) = 'suspended', 'a suspended college is closed to its people, who can see that it is');
select tests.be('asha');
select tests.refused($$select public.academic_submit_assignment(tests.id('as1'), tests.id('design'))$$, 'and takes no work');
select tests.be('ankur');
select public.academic_review_institution(tests.id('A'), 'approved');

-- ================================================================ what was there before still works
select tests.be('asha');
select tests.ok((select files ->> 'rtl/counter.v' from public.chip_lab_designs) = 'module counter; /* v2 */ endmodule' and (select count(*) from public.chip_lab_design_versions) >= 1, 'saved designs and their history are the student''s own, as before');
select public.chip_lab_record_run(tests.id('design'), '{"kind": "compile", "engine": "e", "engine_version": "1", "status": "success", "duration_ms": 5}');
select tests.ok((select count(*) from public.chip_lab_runs) = 1, 'compile results are still saved');
select tests.be('teacher1');
select tests.ok((select count(*) from public.chip_lab_designs) = 0 and (select count(*) from public.chip_lab_runs) = 0, 'a teacher sees what was handed in, never the student''s Chip Lab projects');
select tests.ok((select count(*) from public.profiles) = 1, 'or their private profile');
select tests.be('asha');
select tests.ok((public.start_quiz_attempt((select id from public.quizzes order by id limit 1)) ->> 'status') = 'in_progress' and (public.export_my_data() -> 'chip_lab_designs') is not null, 'public quizzes and the data export still work');
reset role;
select tests.ok(not exists (select * from tests.before except
                              (select 'design', md5(d::text) from public.chip_lab_designs d where id = tests.id('design_ravi') union all select 'profile ' || p.id, md5(p::text) from public.profiles p))
                and (select count(*) from tests.before) = 15, 'other people''s designs and profiles are exactly as they were');

-- Deleting an account works, also for somebody with college records, which stay with the college under the roll number.
set local role authenticated;
select tests.be('asha');
select public.delete_my_account();
select tests.be('teacher1');
select public.delete_my_account();
reset role;
select tests.ok(not exists (select 1 from auth.users where id in (tests.id('asha'), tests.id('teacher1'))) and not exists (select 1 from public.chip_lab_designs where user_id = tests.id('asha')), 'a student and a teacher can still delete their accounts, with their designs');
select tests.ok((select user_id is null and status = 'removed' and display_name is null and roll_number = 'ECE001' from public.institution_memberships where id = tests.id('m_asha_student'))
                and (select count(*) from public.submission_versions where submission_id = tests.id('sub_asha')) = 3 and (select marks from public.grade_entries where grade_item_id = tests.id('gx') and enrolment_id = tests.id('e_asha')) = 9,
                'the college keeps the work and marks under the roll number, without the name or the account');
rollback;
