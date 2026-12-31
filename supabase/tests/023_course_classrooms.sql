-- Courses and classrooms (migration 30, docs/COURSES_AND_CLASSROOMS.md): creating courses, sections, teachers, enrolment, joining codes, topics,
-- materials, files, announcements, the lists and dashboards. And everybody who tries to get past their role.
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

insert into tests.kv select who, ('00000000-0000-4000-8000-0000000023' || lpad(to_hex(n), 2, '0'))
  from unnest(array['admin', 'admin_b', 'hod', 'tara', 'tom', 'tess', 'tim_b', 'ta', 'asha', 'ravi', 'meera', 'sam_b', 'stranger', 'own_domain']) with ordinality as t (who, n);
insert into auth.users (id, email, raw_user_meta_data, email_confirmed_at) select v::uuid, k || case when k = 'own_domain' then '@a.test' else '@mail.test' end, '{}', now() from tests.kv;
-- Two approved colleges and their people, written directly: how they get there is tested in 021 and 022.
insert into tests.kv select k, gen_random_uuid() from unnest(array['A', 'B', 'ece', 'cse', 'dep_b', 'term', 'old_term', 'term_b']) k;
insert into public.institutions (id, name, country, status, email_domain) values (tests.id('A'), 'College A', 'India', 'approved', null), (tests.id('B'), 'College B', 'India', 'approved', null);
insert into public.departments (id, institution_id, name, code) values (tests.id('ece'), tests.id('A'), 'Electronics', 'ECE'), (tests.id('cse'), tests.id('A'), 'Computing', 'CSE'), (tests.id('dep_b'), tests.id('B'), 'Electronics', 'ECE');
insert into public.academic_terms (id, institution_id, academic_year, name, starts_on, ends_on, status) values (tests.id('term'), tests.id('A'), '2026-27', 'Even', '2027-01-04', '2027-05-30', 'active'),
  (tests.id('old_term'), tests.id('A'), '2025-26', 'Even', '2026-01-04', '2026-05-30', 'closed'), (tests.id('term_b'), tests.id('B'), '2026-27', 'Even', '2027-01-04', '2027-05-30', 'active');
do $$
declare r record; m uuid;
begin
  for r in select * from (values ('admin', 'A', 'institution_admin', null, null), ('admin_b', 'B', 'institution_admin', null, null), ('hod', 'A', 'department_admin', 'ece', null), ('tara', 'A', 'faculty', 'ece', null),
      ('tom', 'A', 'faculty', 'cse', null), ('tess', 'A', 'faculty', null, null), ('tim_b', 'B', 'faculty', null, null), ('ta', 'A', 'teaching_assistant', 'ece', null),
      ('asha', 'A', 'student', 'ece', 'E1'), ('ravi', 'A', 'student', 'ece', 'E2'), ('meera', 'A', 'student', 'cse', 'C1'), ('sam_b', 'B', 'student', null, 'E1')) x (who, inst, role, dept, roll) loop
    insert into public.institution_memberships (institution_id, user_id, role, department_id, display_name, roll_number, academic_year)
    values (tests.id(r.inst), tests.id(r.who), r.role, case when r.dept is not null then tests.id(r.dept) end, initcap(r.who), r.roll, case when r.role = 'student' then '2026-27' end) returning id into m;
    perform tests.keep('m_' || r.who, m);
  end loop;
end $$;

-- ================================================================ creating courses
set local role authenticated;
select tests.be('tara');
select tests.keep('c1', public.academic_create_course(tests.id('A'), ' EC301 ', 'Digital Design', 'Gates', null, tests.id('term'), '2027-01-04', '2027-05-01'));
select tests.ok((select code = 'EC301' and status = 'draft' and department_id = tests.id('ece') and institution_id = tests.id('A') and created_by = tests.id('tara') from public.courses where id = tests.id('c1'))
  and (select role = 'instructor' and section_id is null from public.course_staff), 'a teacher creates a course in their department and becomes its teacher');
select tests.ok(tests.says($$select public.academic_create_course(tests.id('A'), 'ec301', 'Again', null, null, tests.id('term'))$$) = 'This code is already used by another course in that semester.', 'a code is used once in a semester');
select tests.refused($$select public.academic_create_course(tests.id('A'), 'X1', 'Other department', null, tests.id('cse'))$$, 'not in another department');
select tests.refused($$select public.academic_create_course(tests.id('B'), 'X1', 'Other college')$$, 'or at another college');
select tests.refused($$select public.academic_create_course(tests.id('A'), 'X1', 'Other term', null, null, tests.id('term_b'))$$, 'or in another college''s semester');
select tests.refused($$select public.academic_create_course(tests.id('A'), 'X1', 'Closed term', null, null, tests.id('old_term'))$$, 'or a closed one');
select tests.refused($$select public.academic_create_course(tests.id('A'), 'X1', 'Backwards', null, null, null, '2027-05-01', '2027-01-01')$$, 'a course can''t end before it starts');
select tests.refused($$insert into public.courses (institution_id, code, title) values (tests.id('A'), 'X1', 'Direct')$$, 'nor by writing to the table');
do $$ declare w text; begin foreach w in array array['asha', 'ta', 'stranger', 'tim_b', 'admin_b'] loop perform tests.be(w);
  perform tests.refused($q$select public.academic_create_course(tests.id('A'), 'X1', 'Not mine')$q$, w || ' can''t create a course at college A'); end loop; end $$;
select tests.be('admin');
update public.institutions set teachers_create_courses = false where id = tests.id('A');
select tests.keep('c2', public.academic_create_course(tests.id('A'), 'CS101', 'Programming', null, tests.id('cse'), tests.id('term'), p_status => 'active'));
select tests.ok(not exists (select 1 from public.course_staff where course_id = tests.id('c2')), 'an administrator creates a course without teaching it');
select tests.be('tara');
select tests.ok(tests.says($$select public.academic_create_course(tests.id('A'), 'X1', 'Off')$$) like 'At this college only administrators%', 'a college can leave it to its administrators');
select tests.be('admin'); update public.institutions set teachers_create_courses = true where id = tests.id('A');
select tests.be('tara');
select tests.ok(tests.touched($$update public.courses set code = 'EC302', title = 'Digital Systems', ends_on = '2027-05-10' where id = tests.id('c1')$$) = 1, 'the creator corrects a draft, its code too');
select tests.refused($$update public.courses set department_id = tests.id('cse') where id = tests.id('c1')$$, 'but not its department');
update public.courses set status = 'active' where id = tests.id('c1');
select tests.refused($$update public.courses set code = 'EC303' where id = tests.id('c1')$$, 'and not the code once it is active');
select tests.keep('draft', public.academic_create_course(tests.id('A'), 'EC999', 'Mistake'));
select tests.ok(tests.touched($$delete from public.courses where id = tests.id('draft')$$) = 1 and tests.touched($$delete from public.courses where id = tests.id('c1')$$) = 0, 'and throws away a draft, not an active course');

-- ================================================================ sections and teachers
insert into public.course_sections (course_id, name, room, capacity, starts_on, ends_on, schedule) values (tests.id('c1'), 'A', 'Lab 2', 2, '2027-01-04', '2027-05-01', 'Mon and Wed, 9:00 to 10:00'), (tests.id('c1'), 'B', null, null, null, null, null);
select tests.keep('s1', (select id from public.course_sections where name = 'A')), tests.keep('s2', (select id from public.course_sections where name = 'B'));
select tests.refused($$insert into public.course_sections (course_id, name) values (tests.id('c2'), 'Mine')$$, 'no sections in somebody else''s course');
select tests.keep('st_tom', public.academic_assign_staff(tests.id('c1'), tests.id('m_tom'), 'instructor', tests.id('s2')));
select public.academic_assign_staff(tests.id('c1'), tests.id('m_ta'), 'teaching_assistant', tests.id('s1'), array['manage_enrolments', 'manage_resources']);
select tests.ok(jsonb_array_length(public.academic_list_course_staff(tests.id('c1'))) = 3, 'the teacher of a course adds a teacher for one section and an assistant');
select tests.refused($$select public.academic_assign_staff(tests.id('c1'), tests.id('m_asha'), 'instructor')$$, 'a student can''t be made a teacher');
select tests.refused($$select public.academic_assign_staff(tests.id('c1'), tests.id('m_tim_b'), 'instructor')$$, 'nor somebody from another college');
select tests.refused($$select public.academic_assign_staff(tests.id('c2'), tests.id('m_tara'), 'instructor')$$, 'and nobody adds themselves to another course');
select tests.ok(tests.says($$select public.academic_remove_staff((select id from public.course_staff where membership_id = tests.id('m_tara')))$$) like 'A course needs at least one teacher%', 'the last teacher stays');
select tests.be('tom');
select tests.ok((select count(*) from public.notifications where kind = 'course_staff') = 1, 'a new teacher is told');
select tests.refused($$select public.academic_assign_staff(tests.id('c1'), tests.id('m_tess'), 'instructor', tests.id('s2'))$$, 'the teacher of one section can''t choose teachers');
select tests.refused($$select public.academic_remove_staff((select id from public.course_staff where membership_id = tests.id('m_tara')))$$, 'or remove them');
select tests.ok(tests.touched($$update public.courses set title = 'x' where id = tests.id('c1')$$) = 0 and tests.touched($$update public.course_sections set name = 'x' where id = tests.id('s2')$$) = 0, 'or edit the course');
select tests.ok((public.academic_course_rights(tests.id('c1')) -> 'course') = '["view"]' or not (public.academic_course_rights(tests.id('c1')) -> 'course') ? 'manage_course', 'their rights are those of the section');
select tests.ok((public.academic_course_rights(tests.id('c1')) -> 'sections' -> (tests.val('s2'))) ? 'manage_enrolments' and not (public.academic_course_rights(tests.id('c1')) -> 'sections' -> (tests.val('s1'))) ? 'manage_enrolments', 'in their section only');

-- ================================================================ enrolment
select tests.be('tara');
select tests.ok((select (x ->> 'total')::int = 3 and x::text not like '%asha@mail.test%' and x::text like '%as***@mail.test%' from public.academic_course_directory(tests.id('c1'), 'student', tests.id('s1')) x), 'the teacher sees the college''s students, with only a hint of their address');
select tests.ok((select (x ->> 'total')::int = 1 from public.academic_course_directory(tests.id('c1'), 'student', p_search => 'ravi@mail.test') x) and (select (x ->> 'total')::int = 0 from public.academic_course_directory(tests.id('c1'), 'student', p_search => 'mail.test') x), 'a whole address finds its owner, a part of one nobody');
select tests.ok((select (x ->> 'total')::int = 1 from public.academic_course_directory(tests.id('c1'), 'student', null, null, tests.id('cse'), '2026-27') x), 'filters by department and year');
select tests.ok((select x ->> 'enrolled' = '1' and jsonb_array_length(x -> 'refused') = 1 from public.academic_enrol_students(tests.id('c1'), array[tests.id('m_asha'), tests.id('m_sam_b')], tests.id('s1')) x), 'enrolling several reports the one of another college and enrols the other');
select tests.keep('e_asha', (select id from public.course_enrolments));
select tests.put('list', public.academic_enrol_list(tests.id('c1'), array['e1', 'RAVI@mail.test', 'e2', 'nobody', ''], tests.id('s1'))::text);
select tests.ok((select string_agg(x ->> 'result', ',') from jsonb_array_elements(tests.val('list')::jsonb -> 'rows') x) = 'duplicate,ready,duplicate,error' and (select count(*) from public.course_enrolments) = 1, 'a pasted list is checked first and enrols nobody');
select tests.ok(public.academic_enrol_list(tests.id('c1'), array['RAVI@mail.test'], tests.id('s1'), true) ->> 'ready' = '1', 'then it enrols');
select tests.keep('e_ravi', (select id from public.course_enrolments where membership_id = tests.id('m_ravi')));
select tests.ok(tests.says($$select public.academic_enrol_student(tests.id('c1'), tests.id('m_meera'), tests.id('s1'))$$) = 'This section is full.', 'a full section takes nobody');
select tests.ok(public.academic_enrol_students(tests.id('c1'), array[tests.id('m_meera')], tests.id('s2')) ->> 'enrolled' = '1', 'another section does');
select tests.keep('e_meera', (select id from public.course_enrolments where membership_id = tests.id('m_meera')));
select tests.refused($$select public.academic_update_enrolments(array[tests.id('e_meera')], null, tests.id('s1'))$$, 'nor by moving');
select tests.be('tom');
select tests.ok((select x ->> 'total' = '1' and x -> 'rows' -> 0 ->> 'email' = 'meera@mail.test' from public.academic_list_enrolments(tests.id('c1')) x) and public.academic_course_overview(tests.id('c1')) ->> 'students' = '1', 'the teacher of a section lists and counts its students only');
select tests.refused($$select public.academic_update_enrolments(array[tests.id('e_meera'), tests.id('e_asha')], 'removed')$$, 'and removes nobody else''s');
select tests.ok((select status from public.course_enrolments where id = tests.id('e_meera')) = 'active', 'all or none');
select tests.refused($$select public.academic_enrol_students(tests.id('c1'), array[tests.id('m_asha')], tests.id('s1'))$$, 'or enrols into another section');
select tests.refused($$select public.academic_course_activity(tests.id('c1'))$$, 'or reads the activity of the whole course');
select tests.be('tara');
select public.academic_update_enrolments(array[tests.id('e_ravi')], 'removed');
select tests.be('ravi');
select tests.ok((select count(*) from public.courses) = 0 and (select count(*) from public.notifications where kind in ('course_enrolled', 'course_removed')) = 2, 'a removed student sees the course no more, and was told');

-- ================================================================ joining codes
select tests.be('tara');
select tests.put('code', public.academic_create_join_code(tests.id('c1'), tests.id('s1'), now() + interval '7 days', null, true));
select tests.put('code_b', public.academic_create_join_code(tests.id('c1'), tests.id('s2')));
select tests.be('ravi');
select tests.ok(public.academic_join_course(tests.val('code')) ->> 'status' = 'refused', 'a removed student can''t come back with a code');
select tests.be('stranger');
select tests.ok(public.academic_join_course(tests.val('code_b')) ->> 'message' like 'Ask the college to invite you%' and (select count(*) from public.institution_memberships) = 0, 'a stranger can''t enter a college without a domain by a code');
select tests.be('sam_b');
select tests.ok(public.academic_join_course(tests.val('code_b')) ->> 'status' = 'refused' and (select count(*) from public.courses) = 0, 'nor a student of another college');
reset role; update public.institutions set email_domain = 'a.test' where id = tests.id('A'); set local role authenticated;
select tests.be('sam_b');
select tests.ok(public.academic_join_course(tests.val('code_b')) ->> 'status' = 'refused', 'also when the college has a domain');
select tests.be('tara'); update public.course_sections set capacity = 1 where id = tests.id('s1');
select tests.be('own_domain');
select tests.ok(public.academic_join_course(tests.val('code')) ->> 'message' like 'This section is full%', 'a full section says so');
select tests.be('tara'); update public.course_sections set capacity = 2 where id = tests.id('s1');
select tests.be('own_domain');
select tests.put('joined', public.academic_join_course(tests.val('code')) ->> 'status');
select tests.ok(tests.val('joined') = 'waiting' and (select count(*) from public.courses) = 0 and jsonb_array_length(public.academic_student_courses() -> 'waiting') = 1, 'an address of the college''s domain can, and waits for the teacher if the code says so');
select tests.be('tara');
select tests.ok(public.academic_course_overview(tests.id('c1')) ->> 'requests' = '1', 'the teacher sees the request');
select public.academic_update_enrolments(array(select id from public.course_enrolments where status = 'pending'), 'active');
select public.academic_revoke_join_code((select id from public.course_join_codes where code = tests.val('code_b')));
select tests.be('asha');
select tests.ok(public.academic_join_course(tests.val('code_b')) ->> 'status' = 'invalid', 'a revoked code is worth nothing');

-- ================================================================ topics, materials, files
select tests.be('tara');
insert into public.course_topics (course_id, title) values (tests.id('c1'), 'Gates'), (tests.id('c1'), 'Adders');
select tests.keep('t1', (select id from public.course_topics where title = 'Gates')), tests.keep('t2', (select id from public.course_topics where title = 'Adders'));
select public.academic_order_topics(tests.id('c1'), array[tests.id('t2'), tests.id('t1')]);
select tests.ok((select array_agg(title order by position) from public.course_topics) = array['Adders', 'Gates'], 'topics are put in order');
update public.course_topics set status = 'published' where id = tests.id('t1');
select tests.put('file', tests.val('c1') || '/' || gen_random_uuid() || '.pdf'), tests.put('hidden', tests.val('c1') || '/' || gen_random_uuid() || '.v'), tests.put('sec_b', tests.val('c1') || '/' || gen_random_uuid() || '.pdf');
select tests.refused($$insert into public.course_resources (course_id, topic_id, kind, title, file_path, file_name) values (tests.id('c1'), tests.id('t1'), 'file', 'Slides', tests.val('file'), 'slides.pdf')$$, 'a file has to be uploaded first');
insert into storage.objects (bucket_id, name, metadata) values ('course-files', tests.val('file'), '{"size": 1000, "mimetype": "application/pdf"}'), ('course-files', tests.val('hidden'), '{"size": 5, "mimetype": "text/plain"}'), ('course-files', tests.val('sec_b'), '{"size": 5, "mimetype": "application/pdf"}');
insert into public.course_resources (course_id, topic_id, section_id, kind, title, category, file_path, file_name, status) values
  (tests.id('c1'), tests.id('t1'), null, 'file', 'Slides', 'presentation', tests.val('file'), 'slides.pdf', 'published'),
  (tests.id('c1'), tests.id('t2'), null, 'file', 'Solution', 'source_file', tests.val('hidden'), 'solution.v', 'published'),
  (tests.id('c1'), tests.id('t1'), tests.id('s2'), 'file', 'For B', 'reading', tests.val('sec_b'), 'b.pdf', 'published');
insert into public.course_resources (course_id, topic_id, kind, title, body, file_name, status) values (tests.id('c1'), tests.id('t1'), 'code', 'Half adder', 'module ha; endmodule', 'ha.v', 'draft');
insert into public.course_resources (course_id, kind, title, url, status) values (tests.id('c1'), 'link', 'Reference', 'https://example.test/', 'published');
select tests.ok((select file_size = 1000 and mime_type = 'application/pdf' and published_at is not null from public.course_resources where title = 'Slides'), 'size and type come from storage');
select tests.refused($$update public.course_resources set file_size = 1 where title = 'Slides'$$, 'not from the browser');
select tests.refused($$insert into public.course_resources (course_id, kind, title, file_path, file_name) values (tests.id('c1'), 'file', 'Same', tests.val('file'), 'x.pdf')$$, 'a file belongs to one material');
select tests.refused($$insert into public.course_resources (course_id, kind, title, url) values (tests.id('c1'), 'link', 'Bad', 'javascript:alert(1)')$$, 'a link is a web address');
select tests.refused($$insert into public.course_resources (course_id, topic_id, kind, title, url) values (tests.id('c2'), tests.id('t1'), 'link', 'X', 'https://example.test/')$$, 'materials go only into one''s own course');
select tests.refused($$insert into storage.objects (bucket_id, name) values ('course-files', tests.val('c2') || '/' || gen_random_uuid() || '.pdf')$$, 'and files into its folder');
select tests.refused($$insert into storage.objects (bucket_id, name) values ('course-files', tests.val('c1') || '/../evil.pdf')$$, 'with a plain name');
select tests.be('asha');
select tests.ok((select array_agg(title order by title) from public.course_resources) = array['Reference', 'Slides'], 'a student sees what is published, in a published topic, and for their section');
select tests.ok((select array_agg(name) from storage.objects) = array[tests.val('file')] and (select count(*) from public.course_topics) = 1, 'and can open exactly those files');
select tests.refused($$insert into storage.objects (bucket_id, name) values ('course-files', tests.val('c1') || '/' || gen_random_uuid() || '.pdf')$$, 'but not upload');
select tests.ok(tests.touched($$delete from storage.objects$$) = 0 and tests.touched($$delete from public.course_resources$$) = 0 and tests.touched($$update public.course_resources set title = 'x'$$) = 0, 'or change anything');
select public.academic_mark_resource((select id from public.course_resources where title = 'Slides'));
select tests.ok((select x -> 'courses' -> 0 ->> 'done' = '1' and x -> 'courses' -> 0 ->> 'total' = '2' and x -> 'courses' -> 0 ->> 'schedule' like 'Mon%' and x -> 'courses' -> 0 -> 'teachers' = '["Tara"]' from public.academic_student_courses() x), 'the dashboard shows progress, timetable and the teachers of the own section');
select tests.refused($$select public.academic_mark_resource(r) from (select id as r from public.course_resources where false union all select gen_random_uuid()) x$$, 'only visible materials can be marked');
do $$ declare w text; begin foreach w in array array['ravi', 'sam_b', 'tim_b', 'admin_b', 'stranger', 'tess'] loop perform tests.be(w);
  perform tests.ok((select count(*) from public.course_resources) = 0 and (select count(*) from storage.objects) = 0 and (select count(*) from public.course_topics) = 0 and (select count(*) from public.course_sections) = 0, w || ' sees no material, file, topic or section');
end loop; end $$;
select tests.be('ta');
select tests.ok(tests.touched($$update public.course_resources set title = 'x' where title = 'Reference'$$) = 0, 'the assistant of a section doesn''t change the whole course''s materials');
insert into storage.objects (bucket_id, name, metadata) values ('course-files', tests.val('c1') || '/' || gen_random_uuid() || '.zip', '{"size": 5}');
select tests.ok((select count(*) from storage.objects where owner = tests.id('ta')) = 1 and tests.touched($$delete from storage.objects where owner = tests.id('ta')$$) = 1, 'but uploads, and takes back a file that isn''t used yet');
select tests.ok(tests.touched($$delete from storage.objects$$) = 0, 'not somebody else''s');
select tests.be('tara');
delete from public.course_topics where id = tests.id('t2');
select tests.be('asha');
select tests.ok(not exists (select 1 from public.course_resources where title = 'Solution'), 'deleting a hidden topic doesn''t show its materials');

-- ================================================================ announcements and dashboards
select tests.be('tara');
insert into public.course_announcements (course_id, section_id, title, body, status) values (tests.id('c1'), null, 'Welcome', 'Hello', 'published'), (tests.id('c1'), tests.id('s2'), 'B only', '', 'published'), (tests.id('c1'), null, 'Later', '', 'draft'), (tests.id('c1'), null, 'Old', '', 'archived');
insert into public.assignments (course_id, title, max_marks, status, due_at) values (tests.id('c1'), 'Lab 1', 10, 'published', now() + interval '3 days'), (tests.id('c1'), 'Hidden', 10, 'draft', now() + interval '3 days'), (tests.id('c1'), 'Past', 10, 'published', now() - interval '3 days');
select tests.be('asha');
select tests.ok((select x -> 'announcements' -> 0 ->> 'title' = 'Welcome' and jsonb_array_length(x -> 'announcements') = 1 and jsonb_array_length(x -> 'materials') = 2 and jsonb_array_length(x -> 'upcoming') = 1 and x -> 'upcoming' -> 0 ->> 'title' = 'Lab 1' from public.academic_student_items() x), 'the dashboard shows what is published for this student and still to come');
select tests.ok((public.academic_export_my_data() -> 'materials_done') <> '[]', 'the export has what was marked as done');
select tests.be('tara');
select tests.ok(jsonb_array_length(public.academic_student_items() -> 'announcements') = 0, 'the teacher of a course is not its student');
select tests.ok((select x ->> 'total' = '1' and x -> 'rows' -> 0 ->> 'students' = '2' from public.academic_list_courses(p_search => 'digital') x) is not null and (select x -> 'rows' -> 0 ->> 'code' from public.academic_list_courses() x) = 'EC302', 'a teacher lists their courses');
select tests.ok((select bool_or(x ->> 'about' = 'Asha' and x ->> 'entity' = 'course_enrolments') from jsonb_array_elements(public.academic_course_activity(tests.id('c1'), null, 100)) x), 'and reads who changed what in them');
select tests.be('hod');
select tests.ok((select x ->> 'total' from public.academic_list_courses() x) = '1', 'a department administrator lists the courses of the department');
do $$ declare w text; s text; begin
  foreach w in array array['asha', 'ravi', 'tess', 'sam_b', 'tim_b', 'admin_b', 'stranger'] loop perform tests.be(w);
    foreach s in array array['select public.academic_course_overview(tests.id(''c1''))', 'select public.academic_course_activity(tests.id(''c1''))', 'select public.academic_list_enrolments(tests.id(''c1''))',
      'select public.academic_list_course_staff(tests.id(''c1''))', 'select public.academic_course_directory(tests.id(''c1''), ''student'')', 'select public.academic_course_directory(tests.id(''c1''), ''faculty'')',
      'select public.academic_enrol_students(tests.id(''c1''), array[tests.id(''m_asha'')])', 'select public.academic_enrol_list(tests.id(''c1''), array[''e1''])', 'select public.academic_order_topics(tests.id(''c1''), array[tests.id(''t1'')])',
      'select public.academic_update_enrolments(array[tests.id(''e_asha'')], ''removed'')', 'select public.academic_create_join_code(tests.id(''c1''))'] loop
      if tests.says(s) is null then raise exception 'FAIL: % may %', w, s; end if;
    end loop;
    if (select x ->> 'total' from public.academic_list_courses() x) <> '0' and w not in ('admin_b', 'tim_b') then raise exception 'FAIL: % lists courses', w; end if;
  end loop;
  raise notice 'ok - students, other teachers and other colleges can call none of the course''s functions';
end $$;

-- ================================================================ archiving, switching off
select tests.be('tara');
update public.courses set status = 'archived' where id = tests.id('c1');
select tests.refused($$select public.academic_enrol_students(tests.id('c1'), array[]::uuid[])$$, 'an empty list is refused');
select tests.ok(public.academic_enrol_students(tests.id('c1'), array[tests.id('m_ravi')]) ->> 'enrolled' = '0', 'nobody is added to an archived course');
select tests.be('admin');
select public.academic_update_membership(tests.id('m_tara'), 'suspended');
select tests.be('tara');
select tests.ok((select count(*) from public.courses) = 0 and (select count(*) from storage.objects) = 0, 'a deactivated teacher loses the course at once');
rollback;
