-- Verilog assignments (migration 31, docs/ASSIGNMENTS.md): writing them, starting, working copies, handing in, deadlines, attempts, reviewing,
-- marks. And everybody who tries to see or change what isn't theirs.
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

insert into tests.kv select who, ('00000000-0000-4000-8000-0000000024' || lpad(to_hex(n), 2, '0'))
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

insert into tests.kv select k, gen_random_uuid() from unnest(array['c1', 'c2', 'cb', 's1', 's2']) k;
insert into public.courses (id, institution_id, department_id, code, title, status) values (tests.id('c1'), tests.id('A'), tests.id('ece'), 'EC301', 'Digital Design', 'active'), (tests.id('c2'), tests.id('A'), tests.id('cse'), 'CS1', 'Programming', 'active'), (tests.id('cb'), tests.id('B'), null, 'B1', 'Other', 'active');
insert into public.course_sections (id, course_id, name) values (tests.id('s1'), tests.id('c1'), 'A'), (tests.id('s2'), tests.id('c1'), 'B');
insert into public.course_staff (course_id, membership_id, role, section_id, permissions) values (tests.id('c1'), tests.id('m_tara'), 'instructor', null, '{}'), (tests.id('c1'), tests.id('m_tom'), 'instructor', tests.id('s2'), '{}'),
  (tests.id('c1'), tests.id('m_ta'), 'teaching_assistant', tests.id('s1'), array['manage_resources']), (tests.id('c2'), tests.id('m_tess'), 'instructor', null, '{}'), (tests.id('cb'), tests.id('m_tim_b'), 'instructor', null, '{}');
insert into public.course_enrolments (course_id, membership_id, section_id, status) values (tests.id('c1'), tests.id('m_asha'), tests.id('s1'), 'active'), (tests.id('c1'), tests.id('m_ravi'), tests.id('s2'), 'active'), (tests.id('c2'), tests.id('m_meera'), null, 'active'), (tests.id('cb'), tests.id('m_sam_b'), null, 'active');
select tests.keep('e_' || lower(m.display_name), e.id) from public.course_enrolments e join public.institution_memberships m on m.id = e.membership_id;
insert into public.course_topics (id, course_id, title, status) values (gen_random_uuid(), tests.id('c1'), 'Counters', 'published');
select tests.keep('topic', (select id from public.course_topics));
-- A saved design each, to see that nothing touches them.
insert into public.chip_lab_designs (user_id, client_id, name, files) values (tests.id('asha'), 'mine', 'My own', '{"own.v": "module own; endmodule"}'), (tests.id('ravi'), 'mine', 'Ravi''s own', '{"own.v": "module ravi; endmodule"}');
select tests.keep('own_asha', (select id from public.chip_lab_designs where user_id = tests.id('asha'))), tests.put('own_before', (select md5(string_agg(d::text, '' order by d.id)) from public.chip_lab_designs d));

-- ================================================================ writing assignments
set local role authenticated;
select tests.be('tara');
insert into public.assignments (course_id, title, type_id, description, instructions, learning_objective, difficulty, topic_id, top_module, ports, expected_behaviour, timing_requirements, design_constraints, sample_tests, starter_files, max_marks, max_versions, late_penalty, status, due_at, late_until)
values (tests.id('c1'), 'Counter', 'complete_code', 'A 4-bit counter', 'Fill in the gaps.', 'Sequential logic', 'beginner', tests.id('topic'), 'counter',
  '[{"name": "clk", "direction": "input", "width": 1}, {"name": "q", "direction": "output", "width": 4, "description": "count"}]', 'Counts up', 'One clock', 'No latches', '[{"name": "After reset", "input": "rst=1", "expected": "q=0"}]',
  '{"rtl/counter.v": "module counter; // TODO\nendmodule", "chiplab.project.json": "{}"}', 10, 2, 10, 'draft', now() + interval '2 days', now() + interval '3 days');
select tests.keep('a1', (select id from public.assignments));
insert into public.assignment_materials (assignment_id, hidden_files, solution_files, test_cases, answer_key, marking_notes) values (tests.id('a1'), '{"tb/secret_tb.v": "module secret_tb; endmodule"}', '{"rtl/counter.v": "// SECRET solution"}', '[{"name": "SECRET wrap", "input": "16 clocks", "expected": "q=0", "marks": 5}]', 'SECRET key', 'SECRET notes');
select tests.ok((select kind = 'chip_lab' and published_at is null and submission_format = 'files' from public.assignments), 'a teacher writes an assignment with its specification and private tests');
do $$ declare s record; begin for s in select * from (values
    ('ports', '[{"name": "1bad", "direction": "input", "width": 1}]'), ('ports', '[{"name": "a", "direction": "input", "width": 0}]'), ('ports', '[{"name": "a", "direction": "sideways", "width": 1}]'),
    ('ports', '[{"name": "a", "direction": "input", "width": 1}, {"name": "a", "direction": "output", "width": 1}]'), ('ports', '{"a": 1}'), ('ports', '["a"]'), ('ports', '[{"name": "a", "direction": "input"}]'),
    ('sample_tests', '[{"input": "no name"}]'), ('sample_tests', '[{"name": "x", "solution": "no"}]'), ('sample_tests', '[{"name": "x", "expected": 5}]'), ('sample_tests', '"x"')) x (col, val) loop
  perform tests.refused(format('update public.assignments set %I = %L where id = tests.id(''a1'')', s.col, s.val), s.col || ' refuses ' || s.val); end loop; end $$;
select tests.refused($$update public.assignment_materials set test_cases = '[{}]'$$, 'a private test case needs a name too');
select tests.refused($$update public.assignments set submission_files = '{../x.v}' where id = tests.id('a1')$$, 'files to hand in have simple names');
select tests.refused($$update public.assignments set status = 'scheduled' where id = tests.id('a1')$$, 'scheduled needs a start');
select tests.refused($$update public.assignments set type_id = 'nonsense' where id = tests.id('a1')$$, 'the kind is one from the list');
select tests.refused($$update public.assignments set published_at = now() where id = tests.id('a1')$$, 'nobody writes when it was published');
select tests.refused($$insert into public.assignment_types (id, name) values ('mine', 'Mine')$$, 'or adds kinds through the API');
insert into public.course_topics (course_id, title) values (tests.id('c1'), 'x');
select tests.be('tess');
select tests.refused($$insert into public.assignments (course_id, title, max_marks) values (tests.id('c1'), 'Not mine', 5)$$, 'a teacher of another course can''t add one');
select tests.refused($$insert into public.assignments (course_id, title, max_marks, topic_id) values (tests.id('c2'), 'Wrong topic', 5, tests.id('topic'))$$, 'or use another course''s topic');
select tests.be('tom');
select tests.refused($$insert into public.assignments (course_id, title, max_marks) values (tests.id('c1'), 'Whole course', 5)$$, 'the teacher of one section can''t add one for the whole course');
insert into public.assignments (course_id, section_id, title, max_marks, type_id, submission_format, status, available_from) values (tests.id('c1'), tests.id('s2'), 'Section B only', 5, 'predict_output', 'text', 'scheduled', now() + interval '1 hour');
select tests.keep('a_b', (select id from public.assignments where title = 'Section B only'));
select tests.ok((select kind = 'written' from public.assignments where id = tests.id('a_b')), 'but one for their section, answered in writing');
select tests.ok((select string_agg(x ->> 'title', ',') from jsonb_array_elements(public.academic_list_assignments(tests.id('c1')) -> 'rows') x) = 'Section B only', 'and doesn''t see a draft they can''t edit');
select tests.be('ta');
select tests.refused($$insert into public.assignments (course_id, section_id, title, max_marks) values (tests.id('c1'), tests.id('s1'), 'TA', 5)$$, 'an assistant without that permission can''t add one');
select tests.ok((select count(*) from public.assignment_materials) = 0, 'or read the private tests');

-- ================================================================ what a student sees, and when
select tests.be('asha');
select tests.ok((select count(*) from public.assignments) = 0 and public.academic_my_assignment(tests.id('a1')) is null, 'a student sees no draft');
select tests.refused($$select public.academic_start_assignment(tests.id('a1'))$$, 'and can''t start it by its id');
select tests.be('tara');
update public.assignments set status = 'published' where id = tests.id('a1');
select tests.ok((select published_at is not null from public.assignments where id = tests.id('a1')), 'publishing is dated');
insert into public.assignments (course_id, title, max_marks, status, available_from, due_at) values (tests.id('c1'), 'Opens by itself', 5, 'scheduled', now() + interval '1 hour', now() + interval '1 day');
select tests.keep('a_s', (select id from public.assignments where title = 'Opens by itself'));
select tests.be('asha');
select tests.ok((select count(*) from public.notifications where kind = 'assignment_published' and data ->> 'assignment' = 'Counter') = 1, 'students are told once it is published');
select tests.put('mine', public.academic_my_assignment(tests.id('a1'))::text);
select tests.ok((select x -> 'assignment' ->> 'title' = 'Counter' and x ->> 'type' = 'Complete missing RTL code' and x ->> 'topic' = 'Counters' and (x ->> 'open')::boolean and x -> 'workspace' = 'null' and x -> 'versions' = '[]' from (select tests.val('mine')::jsonb x) y), 'and see its specification, public examples and rules');
select tests.ok((select count(*) from public.assignment_materials) = 0 and tests.val('mine') not like '%SECRET%' and tests.val('mine') not like '%secret%' and public.academic_student_assignments()::text not ilike '%secret%' and public.academic_export_my_data()::text not ilike '%secret%', 'but not the private tests, the solution, the key or that they exist');
select tests.ok((select count(*) from public.assignments) = 1, 'a scheduled one stays hidden until its start, and one for another section always');
select tests.refused($$select public.academic_start_assignment(tests.id('a_s'))$$, 'it can''t be started early');
select tests.refused($$select public.academic_hand_in(tests.id('a_s'), null, 'x')$$, 'or handed in early');
reset role; update public.assignments set available_from = now() - interval '1 day' where id in (tests.id('a_s'), tests.id('a_b')); set local role authenticated;
select tests.be('asha');
select tests.ok((select string_agg(x ->> 'title', ',') from jsonb_array_elements(public.academic_student_assignments()) x) = 'Opens by itself,Counter' and jsonb_array_length(public.academic_student_items() -> 'upcoming') = 2, 'at its start it is there without anybody doing anything');

-- ================================================================ starting
select tests.put('start', public.academic_start_assignment(tests.id('a1'))::text);
select tests.keep('d_asha', (tests.val('start')::jsonb ->> 'design_id')::uuid);
select tests.ok((tests.val('start')::jsonb ->> 'created')::boolean and (select files ->> 'rtl/counter.v' = E'module counter; // TODO\nendmodule' and origin = 'assignment' and top_module = 'counter' and user_id = tests.id('asha') from public.chip_lab_designs where id = tests.id('d_asha')), 'starting makes an own copy of the starter files');
select tests.put('again', public.academic_start_assignment(tests.id('a1'))::text);
select tests.ok(tests.val('again')::jsonb = jsonb_build_object('design_id', tests.id('d_asha'), 'created', false), 'starting again opens the same copy');
select tests.keep('d_s', (public.academic_start_assignment(tests.id('a_s')) ->> 'design_id')::uuid);
select tests.ok((select files ->> 'solution.v' like 'module solution (%endmodule%' from public.chip_lab_designs where id = tests.id('d_s')), 'without starter files it is an empty module');
select tests.be('ravi');
select tests.refused($$select public.academic_start_assignment(tests.id('a_b'))$$, 'an assignment answered in writing has nothing to open');
select tests.keep('d_ravi', (public.academic_start_assignment(tests.id('a1')) ->> 'design_id')::uuid);
select tests.ok((select count(*) from public.chip_lab_designs) = 2 and (select count(*) from public.assignment_workspaces) = 1, 'every student has their own copy and sees only that');
do $$ declare w text; begin foreach w in array array['meera', 'sam_b', 'stranger', 'tara', 'tim_b'] loop perform tests.be(w);
  perform tests.refused($q$select public.academic_start_assignment(tests.id('a1'))$q$, w || ', not a student of the course, can''t start it'); end loop; end $$;
select tests.be('tara');
select tests.ok((select count(*) from public.assignment_workspaces) = 3 and not exists (select 1 from public.chip_lab_designs), 'the teacher sees that they started, not what they are writing');

-- ================================================================ the working copy is an ordinary Chip Lab project, apart from the saved designs
select tests.be('asha');
select tests.put('saved', public.chip_lab_save_design(tests.id('d_asha'), 1, 'save', p_files => '{"rtl/counter.v": "module counter; /* v1 */ endmodule", "scratch.v": "// notes", "chiplab.project.json": "{}"}')::text);
select tests.ok(tests.val('saved')::jsonb ->> 'status' = 'saved' and (select revision = 2 and origin = 'assignment' from public.chip_lab_designs where id = tests.id('d_asha')), 'the existing save function works on it');
select public.chip_lab_record_run(tests.id('d_asha'), '{"kind": "simulate", "engine": "e", "engine_version": "1", "status": "completed", "verdict": "PASS", "duration_ms": 9, "design_revision": 2, "summary": {"passed": 3, "failed": 0}}');
select tests.refused($$select public.create_chip_lab_share(tests.id('d_asha'), true, true, true, null, null)$$, 'it can''t be shared by a link');
select tests.refused($$insert into public.chip_lab_designs (client_id, name, files, origin) values ('x', 'Hidden', '{"a.v": "x"}', 'assignment')$$, 'nobody makes such a project themselves');
select tests.refused($$update public.chip_lab_designs set origin = 'assignment' where id = tests.id('own_asha')$$, 'or turns a saved design into one');
select tests.refused($$update public.chip_lab_designs set origin = 'chip-lab' where id = tests.id('d_asha')$$, 'or one into a saved design');
reset role;
set local session_replication_role = replica;
insert into public.chip_lab_designs (user_id, client_id, name, files) select tests.id('ravi'), 'bulk' || i, 'n', '{"a.v": "x"}' from generate_series(1, 199) i;
set local session_replication_role = origin;
set local role authenticated;
select tests.be('ravi');
select tests.refused($$insert into public.chip_lab_designs (client_id, name, files) values ('one-more', 'n', '{"a.v": "x"}')$$, 'the limit of 200 saved designs stays');
select tests.ok((public.academic_start_assignment(tests.id('a_s')) ->> 'created')::boolean, 'and doesn''t stop somebody from starting an assignment');
reset role;
delete from public.chip_lab_designs where client_id like 'bulk%';
select tests.ok(tests.val('own_before') = (select md5(string_agg(d::text, '' order by d.id)) from public.chip_lab_designs d where d.origin <> 'assignment'), 'saved designs are untouched by all of this');
set local role authenticated;

-- ================================================================ handing in
select tests.be('asha');
select tests.ok(tests.says($$select public.academic_hand_in(tests.id('a1'), 1)$$) like 'Your code was saved again%', 'handing in says which saved state it means');
select tests.put('h1', public.academic_hand_in(tests.id('a1'), 2)::text);
select tests.keep('sub', (tests.val('h1')::jsonb ->> 'submission_id')::uuid);
select tests.ok((select v.files = d.files and v.version_number = 1 and v.design_revision = 2 and v.submitted_by = tests.id('asha') and v.practice_run ->> 'verdict' = 'PASS' and (v.practice_run ->> 'same_version')::boolean and not v.is_late and v.submitted_at between now() - interval '5 seconds' and clock_timestamp()
  from public.submission_versions v join public.chip_lab_designs d on d.id = v.design_id), 'the exact files, the project''s settings, the student, the time and the last simulation are kept');
select tests.ok((select assignment_id = tests.id('a1') and enrolment_id = tests.id('e_asha') and status = 'submitted' and current_version = 1 from public.assignment_submissions), 'with the assignment and its state');
select public.chip_lab_save_design(tests.id('d_asha'), 2, 'save', p_files => '{"rtl/counter.v": "module counter; /* v2 */ endmodule"}');
select tests.ok((select files ->> 'rtl/counter.v' from public.submission_versions) = 'module counter; /* v1 */ endmodule', 'a later edit doesn''t change what was handed in');
select tests.refused($$update public.submission_versions set files = '{"a.v": "x"}'$$, 'the student can''t change it');
select tests.refused($$update public.submission_versions set submitted_by = tests.id('ravi')$$, 'or whose it is');
select tests.refused($$update public.assignment_submissions set enrolment_id = tests.id('e_ravi')$$, 'nor the submission''s owner');
select tests.refused($$update public.assignment_submissions set status = 'reviewed'$$, 'or its state');
select tests.refused($$update public.assignment_workspaces set design_id = null$$, 'or the link to the working copy');
select tests.refused($$select public.academic_record_grade((select id from public.grade_items limit 1), tests.id('e_asha'), 10)$$, 'or give themselves marks');
select tests.refused($$select public.academic_review_submission(tests.id('sub'), 'reviewed', null, 10)$$, 'by any function');
select tests.refused($$select private.academic_submit_assignment_impl(tests.id('a1'), null, '{"a.v": "x"}')$$, 'the inner function can''t be called');
reset role;
select tests.refused($$update public.submission_versions set files = '{"a.v": "x"}'$$, 'not even the database''s owner changes a version by accident');
select tests.refused($$delete from public.submission_versions$$, 'or deletes one');
set local role authenticated;
select tests.be('ravi');
select tests.ok((select count(*) from public.assignment_submissions) + (select count(*) from public.submission_versions) = 0 and (public.academic_my_assignment(tests.id('a1')) -> 'versions') = '[]', 'another student sees nothing of it');
select tests.refused($$select public.academic_submit_assignment(tests.id('a1'), tests.id('d_asha'))$$, 'or hands it in as their own');
select tests.refused($$select public.academic_assignment_submissions(tests.id('a1'))$$, 'or opens the teacher''s list');

-- The second version, then the limit.
select tests.be('asha');
select tests.ok(public.academic_hand_in(tests.id('a1'), 3) ->> 'version_number' = '2', 'handing in again makes version 2');
select tests.ok((select string_agg(files ->> 'rtl/counter.v', '|' order by version_number) from public.submission_versions) = 'module counter; /* v1 */ endmodule|module counter; /* v2 */ endmodule', 'next to version 1');
select tests.ok((select x ->> 'version_number' = '2' and (x ->> 'again')::boolean from (select public.academic_hand_in(tests.id('a1'), 3) as x) t) and (select count(*) = 2 from public.submission_versions), 'the same work sent twice, because an answer got lost, is one version, also at the limit');
select public.chip_lab_save_design(tests.id('d_asha'), 3, 'save', p_files => '{"rtl/counter.v": "module counter; /* v3 */ endmodule"}');
select tests.ok(tests.says($$select public.academic_hand_in(tests.id('a1'), 4)$$) = 'You have handed this in 2 times, which is the limit.', 'not more often than allowed');

-- ================================================================ which files, and which format
select tests.be('tara');
update public.assignments set submission_files = '{rtl/counter.v,tb/counter_tb.v}' where id = tests.id('a1');
select tests.be('ravi');
select tests.ok(tests.says($$select public.academic_hand_in(tests.id('a1'), 1)$$) = 'These files are missing or empty: tb/counter_tb.v.', 'a file that was asked for has to be there');
select public.chip_lab_save_design(tests.id('d_ravi'), 1, 'save', p_files => '{"rtl/counter.v": "module r; endmodule", "tb/counter_tb.v": "module t; endmodule", "private_notes.v": "// mine", "chiplab.project.json": "{}"}');
select public.academic_hand_in(tests.id('a1'), 2);
select tests.ok((select string_agg(k, ',' order by k) from public.submission_versions, jsonb_object_keys(files) k) = 'chiplab.project.json,rtl/counter.v,tb/counter_tb.v', 'only the files asked for are handed in, with the project''s settings');
select tests.refused($$select public.academic_hand_in(tests.id('a_b'))$$, 'an answer in writing can''t be empty');
select public.academic_hand_in(tests.id('a_b'), null, 'q = 4''b1010');
select tests.ok((select files = '{}' and answer_text = 'q = 4''b1010' from public.submission_versions where answer_text is not null), 'and is kept as written');

-- ================================================================ deadlines
reset role; update public.assignments set due_at = now() - interval '1 hour', late_until = now() + interval '1 hour' where id = tests.id('a_s'); set local role authenticated;
select tests.be('asha');
select tests.put('late', public.academic_hand_in(tests.id('a_s'), 1) ->> 'is_late');
select tests.ok(tests.val('late') = 'true' and (select is_late from public.assignment_submissions where assignment_id = tests.id('a_s')), 'after the due date it is marked late, by the database''s clock');
reset role; update public.assignments set late_until = now() - interval '1 minute' where id = tests.id('a_s'); set local role authenticated;
select tests.be('asha');
select tests.ok(tests.says($$select public.academic_hand_in(tests.id('a_s'), 1)$$) = 'This assignment is closed.' and not (public.academic_my_assignment(tests.id('a_s')) ->> 'open')::boolean, 'after the last date nothing is taken');
select tests.ok((public.academic_start_assignment(tests.id('a_s')) ->> 'design_id')::uuid = tests.id('d_s'), 'the student''s own copy still opens');
select tests.be('tara');
update public.assignments set status = 'closed', max_versions = 5 where id = tests.id('a1');
select tests.be('asha');
select tests.ok(tests.says($$select public.academic_hand_in(tests.id('a1'), 4)$$) = 'This assignment is closed.', 'and nothing once the teacher closed it');
select tests.be('tara');
select tests.refused($$update public.assignments set status = 'draft' where id = tests.id('a1')$$, 'a started assignment can''t become a draft again');
select tests.refused($$update public.assignments set submission_format = 'text' where id = tests.id('a1')$$, 'or ask for something else');
select tests.refused($$delete from public.assignments where id = tests.id('a1')$$, 'or be deleted');
update public.assignments set status = 'published', max_versions = 2 where id = tests.id('a1');

-- ================================================================ the teacher's list
select tests.put('list', public.academic_assignment_submissions(tests.id('a1'))::text);
select tests.ok((select x ->> 'total' = '2' and x -> 'counts' ->> 'submitted' = '2' and x -> 'rows' -> 0 ->> 'name' = 'Asha' and x -> 'rows' -> 0 ->> 'versions' = '2' and x -> 'rows' -> 0 ->> 'roll_number' = 'E1' and (x ->> 'can_release')::boolean from (select tests.val('list')::jsonb x) y), 'the course''s teacher sees everybody with their state');
select tests.ok((public.academic_assignment_submissions(tests.id('a_s'), 'late') ->> 'total') = '1' and (public.academic_assignment_submissions(tests.id('a_s'), 'started') ->> 'total') = '1' and (public.academic_assignment_submissions(tests.id('a1'), null, tests.id('s2')) ->> 'total') = '1'
  and (public.academic_assignment_submissions(tests.id('a1'), null, null, 'ash') ->> 'total') = '1', 'and filters by state, section and student');
select tests.ok((select count(*) from public.submission_versions v join public.assignment_submissions s on s.id = v.submission_id where s.assignment_id = tests.id('a1')) = 3, 'they open every version');
select tests.ok((select x ->> 'handed_in' = '2' and x ->> 'waiting' = '2' and x ->> 'students' = '2' from jsonb_array_elements(public.academic_list_assignments(tests.id('c1')) -> 'rows') x where x ->> 'title' = 'Counter'), 'and the course''s page counts them');
select tests.be('tom');
select tests.ok((select x ->> 'total' = '1' and x -> 'rows' -> 0 ->> 'name' = 'Ravi' from public.academic_assignment_submissions(tests.id('a1')) x) and not exists (select 1 from public.submission_versions where submission_id = tests.id('sub')), 'the teacher of section B only those of section B');
select tests.refused($$select public.academic_review_submission(tests.id('sub'), 'reviewed')$$, 'and reviews nobody else');
do $$ declare w text; begin foreach w in array array['tess', 'tim_b', 'admin_b', 'ta', 'stranger'] loop perform tests.be(w);
  perform tests.refused($q$select public.academic_assignment_submissions(tests.id('a1'))$q$, w || ' can''t open the list');
  perform tests.refused($q$select public.academic_review_submission(tests.id('sub'), 'reviewed')$q$, 'or review');
  perform tests.ok((select count(*) from public.submission_versions) + (select count(*) from public.assignment_workspaces) + (select count(*) from public.assignment_materials) = 0, 'or read any work, or private tests'); end loop; end $$;

-- ================================================================ returning, marks, feedback
select tests.be('tara');
select tests.refused($$select public.academic_review_submission(tests.id('sub'), 'returned')$$, 'returning needs a note');
select public.academic_review_submission(tests.id('sub'), 'returned', 'Reset is missing');
select tests.be('asha');
select tests.ok((select x -> 'submission' ->> 'return_note' = 'Reset is missing' and x -> 'submission' ->> 'allowed' = '3' from public.academic_my_assignment(tests.id('a1')) x) and (select count(*) from public.notifications where kind = 'submission_returned') = 1, 'the student sees the note at once and gets one more attempt');
select tests.ok(tests.says($$select public.academic_hand_in(tests.id('a1'), 4)$$) like 'These files are missing%', 'the same rules apply to it');
select public.chip_lab_save_design(tests.id('d_asha'), 4, 'save', p_files => '{"rtl/counter.v": "module counter; /* v3 */ endmodule", "tb/counter_tb.v": "module t; endmodule"}');
select public.academic_hand_in(tests.id('a1'), 5);
select tests.ok((select status = 'submitted' and return_note is null and current_version = 3 from public.assignment_submissions where id = tests.id('sub')), 'then it waits for the teacher again');
select tests.be('tara');
select tests.refused($$select public.academic_review_submission(tests.id('sub'), 'reviewed', null, 11)$$, 'no more marks than there are');
select public.academic_review_submission(tests.id('sub'), 'reviewed', null, 8.5);
insert into public.teacher_feedback (grade_item_id, enrolment_id, submission_version_id, body, status) select (select id from public.grade_items where assignment_id = tests.id('a1')), tests.id('e_asha'), id, 'Good work', 'published' from public.submission_versions where submission_id = tests.id('sub') and version_number = 3;
select tests.be('asha');
select tests.ok((select x -> 'marks' = 'null' and x -> 'feedback' = '[]' and not (x ->> 'released')::boolean and x -> 'submission' ->> 'status' = 'reviewed' from public.academic_my_assignment(tests.id('a1')) x) and not exists (select 1 from jsonb_array_elements(public.academic_student_assignments()) y where y -> 'marks' <> 'null'), 'marks and feedback stay hidden until they are released');
select tests.be('tara');
select public.academic_release_grades((select id from public.grade_items where assignment_id = tests.id('a1')));
select tests.be('asha');
select tests.ok((select x ->> 'marks' = '8.50' and x -> 'feedback' -> 0 ->> 'body' = 'Good work' from public.academic_my_assignment(tests.id('a1')) x) and (select count(*) from public.notifications where kind = 'marks_released') = 1, 'then the student reads them and is told');
select tests.be('ravi');
select tests.ok((public.academic_my_assignment(tests.id('a1')) -> 'marks') = 'null' and (select count(*) from public.notifications where kind = 'marks_released') = 0, 'and nobody reads somebody else''s');

-- ================================================================ afterwards
select tests.be('tara');
update public.assignments set status = 'archived' where id = tests.id('a1');
select tests.be('asha');
select tests.ok(public.academic_my_assignment(tests.id('a1')) ->> 'marks' = '8.50' and not (public.academic_my_assignment(tests.id('a1')) ->> 'open')::boolean, 'whoever took part still reads their work after it was archived');
select tests.ok(public.academic_export_my_data() -> 'assignment_workspaces' <> '[]', 'the export has the working copies');
select tests.be('tara');
select tests.ok((select bool_or(x ->> 'about' = 'Counter, Asha') from jsonb_array_elements(public.academic_course_activity(tests.id('c1'), null, 100)) x) and not exists (select 1 from public.academic_audit_log where detail::text ilike '%secret%'), 'the activity names the work and holds nothing private');
select tests.ok((public.academic_course_rights(tests.id('c1')) -> 'course') @> '["manage_activities", "grade", "release_grades"]', 'the pages can ask who may do this');
-- The account goes: the college keeps what was handed in, without the person's id.
reset role;
delete from auth.users where id = tests.id('asha');
select tests.ok((select count(*) = 3 and bool_and(submitted_by is null) from public.submission_versions where submission_id = tests.id('sub')) and (select design_id is null from public.assignment_workspaces where assignment_id = tests.id('a1') and enrolment_id = tests.id('e_asha')), 'after the account is deleted the work stays under the roll number');
set local role anon;
do $$ declare f text; begin foreach f in array array['academic_start_assignment(tests.id(''a1''))', 'academic_hand_in(tests.id(''a1''))', 'academic_my_assignment(tests.id(''a1''))', 'academic_list_assignments(tests.id(''c1''))', 'academic_assignment_submissions(tests.id(''a1''))', 'academic_student_assignments()'] loop
  perform tests.refused('select public.' || f, 'a visitor can''t call ' || split_part(f, '(', 1)); end loop; end $$;
select tests.refused($$select 1 from public.assignment_types$$, 'or read the tables');
rollback;
