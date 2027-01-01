-- Examinations (migration 34, docs/EXAMINATIONS.md): sections, coding tasks, who may start and when, the deadline, sections with their own time, code that
-- can't change any more, evaluation and its failures, marks by section, releasing. And everybody who tries to see or change what isn't theirs.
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

insert into tests.kv select who, ('00000000-0000-4000-8000-0000000027' || lpad(to_hex(n), 2, '0'))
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
-- Runs a statement, keeps its answer as x, and only then looks at the condition (inside one statement it would see the state before).
create function tests.then_ok(stmt text, cond text, what text) returns void language plpgsql as $$
declare x text; good boolean;
begin
  execute stmt into x;
  execute 'select ' || cond into good using x;
  perform tests.ok(good, what);
end $$;
create function tests.q(p_kind text, p_prompt text, p_body jsonb, p_key jsonb, p_more jsonb default '{}') returns jsonb language sql as $$
  select jsonb_build_object('kind', p_kind, 'prompt', p_prompt, 'body', p_body, 'key', p_key) || p_more
$$;
create function tests.item(k text, m numeric, n integer, neg numeric default 0) returns jsonb language sql as $$ select jsonb_build_object('question_id', tests.id('q_' || k), 'marks', m, 'negative_marks', neg, 'position', n) $$;
-- The caller's answer key for a question on an attempt, looked up as the database's owner.
create function tests.key(att uuid, qid uuid) returns jsonb language sql security definer as $$ select keys -> qid::text -> 'key' -> 'answer' from private.attempt_keys where attempt_id = att $$;
create function tests.age(att uuid, by_ interval) returns void language sql security definer as $$ update public.assessment_attempts set started_at = started_at - by_, deadline_at = deadline_at - by_ where id = att $$;
grant execute on all functions in schema tests to anon, authenticated;


-- As the worker, from migration 32's test.
create function tests.ran(variadic outputs text[]) returns jsonb language sql as $$
  select jsonb_build_object('compiler', 'Icarus Verilog test', 'sandbox', 'docker/runc', 'ms', 1200, 'compile', '{"ok": true, "output": "", "student_output": "counter.v:3: warning: mine"}'::jsonb,
    'tests', (select jsonb_agg(case when o like '!%' then jsonb_build_object('n', i, 'status', substr(o, 2), 'output', '', 'detail', 'why', 'ms', 5) else jsonb_build_object('n', i, 'status', 'ran', 'output', o, 'detail', '', 'ms', 5) end order by i)
                from unnest(outputs) with ordinality u (o, i)))
$$;
create function tests.broke(stage text, said text) returns jsonb language sql as $$ select jsonb_build_object('compiler', 'Icarus Verilog test', 'ms', 9, 'compile', jsonb_build_object('ok', false, 'stage', stage, 'output', said), 'tests', '[]'::jsonb) $$;
-- As the worker: takes the next job and keeps it under this name.
create function tests.claim(key text, who text default 'token') returns jsonb language plpgsql as $$
declare j jsonb; before text := current_setting('role');
begin
  set local role anon;
  j := public.evaluation_worker_claim(tests.val(who), '{"engine": "test"}');
  execute format('set local role %I', before);
  perform tests.put(key, j::text);
  return j;
end $$;
create function tests.answer(key text, r jsonb, who text default 'token') returns boolean language plpgsql as $$
declare j jsonb := tests.val(key)::jsonb; ok boolean; before text := current_setting('role');
begin
  set local role anon;
  ok := public.evaluation_worker_complete(tests.val(who), (j ->> 'job')::uuid, (j ->> 'lease')::uuid, r);
  execute format('set local role %I', before);
  return ok;
end $$;

create function tests.ran_out(att uuid) returns void language sql security definer as $$ select tests.age(att, (select deadline_at - clock_timestamp() + interval '1 minute' from public.assessment_attempts where id = att)) $$;
-- The time of one section passes, not that of the examination.
create function tests.age_part(att uuid, p uuid, by_ interval) returns void language sql security definer as $$
  update public.assessment_attempts set parts = (select jsonb_agg(case when x ->> 'id' = p::text then x || jsonb_build_object('opened_at', (x ->> 'opened_at')::timestamptz - by_) else x end order by n) from jsonb_array_elements(parts) with ordinality o (x, n)) where id = att $$;
create function tests.q_in(k text, m numeric, n integer, p text, neg numeric default 0) returns jsonb language sql as $$ select tests.item(k, m, n, neg) || jsonb_build_object('part_id', tests.id(p)) $$;
create function tests.part(p text, n integer, title text, more jsonb default '{}') returns jsonb language sql as $$ select jsonb_build_object('id', tests.id(p), 'position', n, 'title', title) || more $$;
create function tests.design(d uuid) returns public.chip_lab_designs language sql security definer as $$ select x from public.chip_lab_designs x where id = d $$;
create function tests.events(att uuid) returns text language sql security definer as $$ select string_agg(kind, ' ' order by id) from public.attempt_events where attempt_id = att $$;
create function tests.status(att uuid) returns text language sql security definer as $$ select status from public.assessment_attempts where id = att $$;
create function tests.marks(att uuid, q uuid) returns text language sql security definer as $$ select marks || ' ' || source || case when provisional then ' provisional' else '' end from public.assessment_marks where attempt_id = att and question_id = q $$;
create function tests.score(att uuid) returns text language sql security definer as $$ select score || '/' || total_marks || ' waiting ' || waiting || ' parts ' || (select string_agg(p ->> 'score', ',' order by n) from jsonb_array_elements(parts) with ordinality o (p, n)) from public.assessment_results where attempt_id = att $$;
grant execute on all functions in schema tests to anon, authenticated;
select tests.put('token', private.evaluation_add_worker('lab-1'));

-- A third section, with a student who isn't to take the examination.
insert into tests.kv select k, gen_random_uuid() from unnest(array['s3', 'pa', 'pb', 'pc', 'pd', 'p2', 'p3']) k;
insert into public.course_sections (id, course_id, name) values (tests.id('s3'), tests.id('c1'), 'C');
insert into public.institution_memberships (institution_id, user_id, role, display_name, roll_number) values (tests.id('A'), tests.id('stranger'), 'student', 'Zoya', 'E9');
insert into public.course_enrolments (course_id, membership_id, section_id, status) select tests.id('c1'), id, tests.id('s3'), 'active' from public.institution_memberships where display_name = 'Zoya';

set local role authenticated;
select tests.be('tara');
insert into public.question_banks (course_id, name) values (tests.id('c1'), 'Digital bank') returning tests.keep('bank', id);
do $$
declare r record;
begin
  for r in select * from (values
    ('mcq', tests.q('mcq', 'Which gate?', '{"options": ["AND", "OR", "XOR", "NAND"]}', '{"answer": 2, "explanation": "SECRET-why"}')),
    ('tf', tests.q('true-false', 'A latch is level sensitive.', '{}', '{"answer": true}')),
    ('output', tests.q('output', 'What does it print?', '{"code": "initial $display(\"SEALED\");", "language": "verilog"}', '{"answer": "SEALED"}')),
    ('calc', tests.q('calculation', 'Period of 50 MHz?', '{"unit": "ns"}', '{"answer": 20, "tolerance": 0.1}')),
    ('text', tests.q('text', 'Name the edge.', '{}', '{"answer": "rising", "accepted": ["posedge"]}'))) x (k, d) loop
    perform tests.keep('q_' || r.k, (public.academic_save_question(tests.id('bank'), null, r.d) ->> 'id')::uuid);
  end loop;
end $$;

-- ================================================================ building and publishing
select tests.put('exam_data', jsonb_build_object('kind', 'exam', 'exam_type', 'combined', 'title', 'Midterm', 'description', 'First half', 'instructions', 'No phones', 'section_ids', jsonb_build_array(tests.id('s2'), tests.id('s1'), tests.id('s1')),
  'opens_at', now() - interval '5 minutes', 'closes_at', now() + interval '4 hours', 'duration_minutes', 60, 'late_start_minutes', 15, 'max_attempts', 2, 'passing_marks', 8, 'negative_marking', true, 'shuffle_options', true, 'release_level', 'explanations',
  'parts', jsonb_build_array(tests.part('pa', 1, 'Section A: Choices', '{"instructions": "Choose one", "marks": 3}'), tests.part('pb', 2, 'Section B: Output', '{"minutes": 10}'), tests.part('pc', 3, 'Section C: Written', '{"marking": "manual"}'), tests.part('pd', 4, 'Section D: RTL')),
  'items', jsonb_build_array(tests.q_in('mcq', 2, 1, 'pa', 0.5), tests.q_in('tf', 1, 2, 'pa'), tests.q_in('output', 2, 1, 'pb'), tests.q_in('text', 3, 1, 'pc'), tests.q_in('calc', 2, 2, 'pc')), 'pools', '[]'::jsonb)::text);
select tests.keep('exam', public.academic_save_quiz(tests.id('c1'), null, tests.val('exam_data')::jsonb));
select tests.ok((select kind = 'exam' and exam_type = 'combined' and status = 'draft' and cardinality(section_ids) = 2 and late_start_minutes = 15 from public.assessments where id = tests.id('exam')) and (select count(*) = 4 from public.assessment_parts) and (select max_marks = 10 from public.grade_items where assessment_id = tests.id('exam')), 'an examination is saved with its sections and questions, and has one column in the gradebook');
select tests.ok(public.academic_save_quiz(tests.id('c1'), tests.id('exam'), tests.val('exam_data')::jsonb) = tests.id('exam') and (select count(*) from public.assessment_parts) = 4, 'saving it again changes nothing');
select tests.ok(tests.says($$select public.academic_save_quiz(tests.id('c1'), tests.id('exam'), tests.val('exam_data')::jsonb || '{"status": "published"}')$$) = '"Section D: RTL" has no questions yet.', 'an empty section keeps it from being published');
insert into public.assignments (course_id, exam_id, part_id, exam_position, title, type_id, instructions, top_module, ports, max_marks, max_versions, status, due_at) values
  (tests.id('c2'), tests.id('exam'), tests.id('pd'), 1, 'Counter', 'write_module', 'Count up', 'counter', '[{"name": "clk", "direction": "input", "width": 1}, {"name": "q", "direction": "output", "width": 4}]', 10, 9, 'published', now() + interval '1 day') returning tests.keep('task', id);
insert into public.assignment_materials (assignment_id, hidden_files, solution_files, test_cases, answer_key) values (tests.id('task'), '{"tb.v": "module SECRET_TB; endmodule"}', '{"counter.v": "// SECRET solution"}', '[{"name": "counts", "testbench": "tb.v", "expected": "SECRET 1", "marks": 6, "show": true}, {"name": "hidden wrap", "testbench": "tb.v", "mode": "self_check", "marks": 4}]', 'SECRET key');
select tests.ok((select status = 'draft' and course_id = tests.id('c1') and due_at is null and max_versions = 1 from public.assignments where id = tests.id('task')) and (select count(*) from public.grade_items) = 1 and (select max_marks = 20 from public.grade_items where assessment_id = tests.id('exam')),
  'a coding task stays a draft of its examination''s course whatever is asked for, without a column of its own, and counts in the total');
select tests.ok(public.academic_list_assignments(tests.id('c1')) -> 'rows' = '[]' and (public.academic_course_overview(tests.id('c1')) ->> 'assignments') = '0', 'and isn''t among the assignments');
select tests.refused($$update public.assignments set status = 'published', exam_id = null where id = tests.id('task')$$, 'it can''t be taken out of the examination');
select tests.refused($$insert into public.assignments (course_id, exam_id, part_id, title) select tests.id('c1'), tests.id('exam'), gen_random_uuid(), 'Nowhere'$$, 'and has to be in one of its sections');
do $$ declare r record; begin for r in select * from (values
    ('{"exam_type": "practical"}', 'A practical examination has coding tasks only%'), ('{"exam_type": "theory"}', 'Coding tasks need a practical%'), ('{"duration_minutes": null}', 'An examination needs a start%'), ('{"duration_minutes": 300}', 'The time from the start to the end is shorter%'),
    ('{"passing_marks": 21}', 'The passing marks are more%'), ('{"closes_at": "2020-01-02", "opens_at": "2020-01-01"}', 'The end is already over%')) x (d, said) loop
  perform tests.ok(tests.says(format($q$select public.academic_save_quiz(tests.id('c1'), tests.id('exam'), tests.val('exam_data')::jsonb || '{"status": "published"}' || %L)$q$, r.d)) like r.said, 'not published: ' || r.said);
end loop; end $$;
select tests.ok(tests.says($$select public.academic_save_quiz(tests.id('c1'), tests.id('exam'), jsonb_set(tests.val('exam_data')::jsonb || '{"status": "published"}', '{parts,0,marks}', '5'))$$) = '"Section A: Choices" should have 5 marks, and its questions add up to 3.', 'the marks of a section have to add up');
select tests.ok(tests.says($$select public.academic_save_quiz(tests.id('c1'), tests.id('exam'), jsonb_set(tests.val('exam_data')::jsonb, '{parts}', (tests.val('exam_data')::jsonb -> 'parts') - 3))$$) like 'There are coding tasks in this section%', 'a section with a coding task isn''t removed by the way');
select tests.ok(tests.says(format($$select public.academic_save_quiz(tests.id('c1'), null, '{"kind": "exam", "exam_type": "mcq", "title": "Choices", "status": "published", "opens_at": "%s", "closes_at": "%s", "duration_minutes": 30, "parts": [%s], "items": [%s]}')$$, now(), now() + interval '1 day', tests.part('p2', 1, 'One'), tests.q_in('calc', 2, 1, 'p2'))) like 'An MCQ examination has only questions with choices%', 'an MCQ examination has choices only');
select tests.refused(format($$select public.academic_save_quiz(tests.id('c1'), null, '{"kind": "exam", "title": "Elsewhere", "section_ids": ["%s", "%s"]}')$$, tests.id('s1'), gen_random_uuid()), 'sections of another course are refused');
-- Who else?
select tests.be('asha');
select tests.ok((select count(*) from public.assessments) + (select count(*) from public.assignments) + (select count(*) from public.assessment_parts) + (select count(*) from public.assignment_materials) = 0 and public.academic_student_quizzes(null, 'exam') = '[]', 'students see nothing of a draft');
select tests.refused($$select public.academic_save_quiz(tests.id('c1'), null, '{"kind": "exam", "title": "Mine"}')$$, 'a student can''t make an examination');
select tests.refused($$insert into public.assignments (course_id, exam_id, part_id, title) select tests.id('c1'), tests.id('exam'), tests.id('pd'), 'Mine'$$, 'or a task in one');
select tests.be('tess');
select tests.refused($$select public.academic_save_quiz(tests.id('c1'), tests.id('exam'), tests.val('exam_data')::jsonb)$$, 'a teacher of another course can''t change it');
select tests.refused($$insert into public.assignments (course_id, exam_id, part_id, title) select tests.id('c2'), tests.id('exam'), tests.id('pd'), 'Mine'$$, 'or slip a task in by naming their own course');
select tests.ok((select count(*) from public.assessment_parts) + (select count(*) from public.assignments) = 0, 'or read its sections and tasks');
select tests.be('tom');
select tests.refused($$select public.academic_save_quiz(tests.id('c1'), null, tests.val('exam_data')::jsonb)$$, 'the teacher of one section can''t examine others');
-- Automatic tests for the task, tried with the solution, as for an assignment.
select tests.be('tara');
select public.academic_check_solution(tests.id('task'));
reset role;
select tests.claim('j'); select tests.answer('j', tests.ran('SECRET 1', 'PASS'));
set local role authenticated;
select tests.ok(public.academic_save_grading(tests.id('task'), '{"enabled": true, "show_results": "at_once"}') #>> '{settings,enabled}' = 'true', 'a coding task gets its automatic tests like an assignment');
select tests.ok(public.academic_save_quiz(tests.id('c1'), tests.id('exam'), tests.val('exam_data')::jsonb || '{"status": "published"}') is not null, 'the examination is published');
select tests.ok((select x #>> '{rows,0,exam_type}' = 'combined' and x #>> '{rows,0,section}' = 'A, B' and x #>> '{rows,0,students}' = '2' and x #>> '{rows,0,questions}' = '6' from public.academic_list_quizzes(tests.id('c1'), 'exam') x) and public.academic_list_quizzes(tests.id('c1')) -> 'rows' = '[]', 'it is in the list of examinations, not of quizzes, for two of three sections');

-- ================================================================ who may start, and when
select tests.be('stranger');
select tests.ok((select count(*) from public.assessments) = 0 and public.academic_student_quizzes(null, 'exam') = '[]' and public.academic_my_quiz(tests.id('exam')) is null and (select count(*) from public.notifications where kind like 'exam%') = 0, 'a student of a section that isn''t chosen doesn''t see it');
select tests.refused($$select public.academic_start_attempt(tests.id('exam'))$$, 'and can''t start it');
select tests.be('meera');
select tests.refused($$select public.academic_start_attempt(tests.id('exam'))$$, 'nor a student of another course');
select tests.be('tara');
select tests.refused($$select public.academic_start_attempt(tests.id('exam'))$$, 'nor a teacher');
update public.assessments set opens_at = now() + interval '1 minute' where id = tests.id('exam');
select tests.be('asha');
select tests.ok(tests.says($$select public.academic_start_attempt(tests.id('exam'))$$) = 'This isn''t open now.', 'nobody starts before the start');
select tests.be('tara');
update public.assessments set opens_at = now() - interval '16 minutes' where id = tests.id('exam');
select tests.be('asha');
select tests.ok(tests.says($$select public.academic_start_attempt(tests.id('exam'))$$) = 'This examination could be started in the first 15 minutes only.', 'or later than the late start allows');
select tests.be('tara');
update public.assessments set opens_at = now() - interval '5 minutes' where id = tests.id('exam');
select tests.be('asha');
select tests.ok((select x ->> 'title' = 'Midterm' and jsonb_array_length(x -> 'parts') = 4 and x #>> '{parts,3,tasks}' = '1' and x #>> '{parts,3,marks}' = '10.00' and (x ->> 'late_until')::timestamptz = (x ->> 'opens_at')::timestamptz + interval '15 minutes' and x::text !~ 'Count up|SECRET|SEALED|Which gate' from public.academic_my_quiz(tests.id('exam')) x)
  and (select count(*) from public.notifications where kind = 'exam_published') = 1, 'before the start a student sees sections, marks and rules, and nothing of the questions');
select tests.ok((select count(*) from public.assignments) + (select count(*) from public.assignment_materials) + (select count(*) from public.assessment_parts) + (select count(*) from public.assessment_items) = 0 and public.academic_my_assignment(tests.id('task')) is null and public.academic_student_assignments() = '[]', 'the task can''t be read as an assignment');
select tests.refused($$select public.academic_start_assignment(tests.id('task'))$$, 'or started as one');
select tests.refused($$select public.academic_submit_assignment(tests.id('task'), p_files => '{"counter.v": "module counter; endmodule"}')$$, 'or handed in as one');

-- ================================================================ taking it
select tests.put('start', public.academic_start_attempt(tests.id('exam'))::text);
select tests.keep('att', (tests.val('start')::jsonb ->> 'attempt_id')::uuid);
select tests.ok(jsonb_array_length(tests.val('start')::jsonb -> 'paper') = 5 and tests.val('start') !~ 'SECRET|SEALED|posedge|tolerance|"answer"|"order"', 'a started examination has its questions without answers, private tests, or the section with its own time');
select tests.ok((select (x ->> 'deadline_at')::timestamptz - (x ->> 'started_at')::timestamptz = interval '60 minutes' and x #>> '{parts,1,ends_at}' is null and x #>> '{parts,0,ends_at}' = x ->> 'deadline_at' from (select tests.val('start')::jsonb as x) t), 'the deadline is the database''s');
select tests.ok((select paper::text !~ 'SEALED' from public.assessment_attempts), 'the closed section isn''t in the table either');
select tests.ok((select i #>> '{body,statement}' = 'Count up' and i #>> '{body,top_module}' = 'counter' and (i #>> '{body,starter}')::boolean is false from public.assessment_attempts t, jsonb_array_elements(t.paper) i where i ->> 'kind' = 'rtl'), 'the specification of the coding task is on the paper');
select tests.then_ok($$select public.academic_save_answers(tests.id('att'), jsonb_build_object(tests.id('q_mcq'), tests.key(tests.id('att'), tests.id('q_mcq')), tests.id('q_text'), 'posedge', tests.id('q_output'), 'SEALED', tests.id('task'), '{"version_id": "made up"}'::jsonb))$$,
  $$ $1::jsonb -> 'refused' = jsonb_build_array(tests.id('task')) and (select count(*) from public.assessment_answers) = 2$$, 'answers are saved; not to a section that isn''t open, and a coding task isn''t answered like this');
select tests.ok((select (x ->> 'resumed')::boolean and x ->> 'attempt_id' = tests.id('att')::text and x -> 'answers' ->> tests.id('q_text')::text = 'posedge' from public.academic_start_attempt(tests.id('exam')) x) and (select count(*) from public.assessment_attempts) = 1, 'after a reload the same attempt goes on with its answers');
select tests.put('open', public.academic_open_part(tests.id('att'), tests.id('pb'))::text);
select tests.ok((select jsonb_array_length(x -> 'paper') = 6 and x::text like '%SEALED%' and x #>> '{paper,2,part}' = tests.id('pb')::text and (x #>> '{parts,1,ends_at}')::timestamptz - (x #>> '{parts,1,opened_at}')::timestamptz = interval '10 minutes' from (select tests.val('open')::jsonb as x) t), 'opening the section brings its question in its place and starts its ten minutes');
select tests.ok((select public.academic_open_part(tests.id('att'), tests.id('pb')) #>> '{parts,1,opened_at}' = tests.val('open')::jsonb #>> '{parts,1,opened_at}'), 'opening it again doesn''t give more time');
select public.academic_save_answers(tests.id('att'), jsonb_build_object(tests.id('q_output'), 'first'));
select tests.age_part(tests.id('att'), tests.id('pb'), interval '11 minutes');
select tests.then_ok($$select public.academic_save_answers(tests.id('att'), jsonb_build_object(tests.id('q_output'), 'SEALED', tests.id('q_calc'), 20))$$,
  $$ $1::jsonb -> 'refused' = jsonb_build_array(tests.id('q_output')) and $1::jsonb ->> 'status' = 'saved' and (select response = '"first"' from public.assessment_answers where question_id = tests.id('q_output')) and (select count(*) from public.assessment_answers) = 4$$, 'after them the section is closed, the others aren''t');
select tests.be('ravi');
do $$ declare s text; begin foreach s in array array['academic_open_part(tests.id(''att''), tests.id(''pb''))', 'academic_open_code(tests.id(''att''), tests.id(''task''))', 'academic_submit_code(tests.id(''att''), tests.id(''task''), 1)', 'academic_report_events(tests.id(''att''), ''client-1'')', 'academic_save_answers(tests.id(''att''), ''{}'')',
  'academic_submit_attempt(tests.id(''att''))', 'academic_review_exam(tests.id(''att''))', 'academic_exam_watch(tests.id(''exam''))'] loop perform tests.refused('select public.' || s, 'another student is refused ' || split_part(s, '(', 1)); end loop; end $$;

-- ---------------------------------------------------------------- code
select tests.be('asha');
insert into public.chip_lab_designs (user_id, client_id, name, files) values (tests.id('asha'), 'mine-1', 'My own counter', '{"design.v": "module counter; /* mine */ endmodule"}');
select tests.keep('d', (public.academic_open_code(tests.id('att'), tests.id('task')) ->> 'design_id')::uuid);
select tests.ok((select origin = 'assignment' and name = 'Midterm: Counter' and files ->> 'counter.v' like 'module counter%' and not files::text like '%mine%' from public.chip_lab_designs where id = tests.id('d')) and (select count(*) from public.chip_lab_designs) = 2, 'a coding task opens in its own Chip Lab project, apart from the saved designs');
select tests.ok((select (x ->> 'design_id')::uuid = tests.id('d') and not (x ->> 'created')::boolean from public.academic_open_code(tests.id('att'), tests.id('task')) x), 'the same one the next time');
select tests.ok((select x ->> 'attempt_id' = tests.id('att')::text and x #>> '{task,body,statement}' = 'Count up' and x::text !~ 'SECRET' from public.academic_exam_of_design(tests.id('d')) x) and public.academic_exam_of_design((select id from public.chip_lab_designs where client_id = 'mine-1')) is null, 'the editor knows which examination it belongs to');
select tests.ok(tests.says($$select public.academic_submit_code(tests.id('att'), tests.id('task'), 1)$$) like 'There is only the starter code%', 'the starter code alone isn''t taken');
update public.chip_lab_designs set files = '{"counter.v": "module counter; /* v2 */ endmodule"}' where id = tests.id('d');
select tests.ok(tests.says($$select public.academic_submit_code(tests.id('att'), tests.id('task'), 1)$$) like 'Your code was saved again%', 'only the version that was looked at is submitted');
select tests.refused($$delete from public.chip_lab_designs where id = tests.id('d')$$, 'the project can''t be deleted');
select tests.ok((select (x ->> 'again')::boolean is false from public.academic_submit_code(tests.id('att'), tests.id('task'), (tests.design(tests.id('d'))).revision) x), 'the code of a task can be submitted before the end');
select tests.ok((select (x ->> 'again')::boolean from public.academic_submit_code(tests.id('att'), tests.id('task'), 99) x) and (select count(*) from public.submission_versions) = 1, 'twice is safe');
select tests.refused($$update public.chip_lab_designs set files = '{"counter.v": "module counter; /* later */ endmodule"}' where id = tests.id('d')$$, 'submitted code can''t change any more');
select tests.ok((select files ->> 'counter.v' like '%v2%' and attempt_id = tests.id('att') from public.submission_versions) and (select public.academic_start_attempt(tests.id('exam')) -> 'code' -> tests.id('task')::text ->> 'submitted_at' is not null), 'the copy is frozen, and the paper shows it as submitted');
select tests.ok(public.academic_my_evaluations() = '[]', 'nothing about its tests is told now, whatever the task''s own setting says');
-- What the browser reports.
select public.academic_report_events(tests.id('att'), 'browser-1', '[{"kind": "left", "seconds": 42, "text": "private"}, {"kind": "paste", "characters": 900}, {"kind": "submitted"}, {"kind": "offline", "seconds": "x"}, 5]');
select public.academic_report_events(tests.id('att'), 'browser-2');
select tests.ok(tests.events(tests.id('att')) = 'started late_answer resumed part_opened late_answer code_opened code_submitted resumed left paste offline other_device' and (select string_agg(detail::text, '') !~ 'private' from public.attempt_events), 'what happened is noted in order: only numbers from the browser, and nothing it may not say');
select tests.refused($$insert into public.attempt_events (attempt_id, enrolment_id, assessment_id, kind) select tests.id('att'), tests.id('e_asha'), tests.id('exam'), 'started'$$, 'events can''t be written directly');
select tests.refused($$delete from public.attempt_events$$, 'or removed');

-- ================================================================ handing in, tests and their failure
select tests.ok(public.academic_submit_attempt(tests.id('att'), jsonb_build_object(tests.id('q_tf'), false)) ->> 'status' = 'submitted' and public.academic_submit_attempt(tests.id('att')) ->> 'status' = 'submitted', 'handing in twice is safe');
select tests.ok(tests.score(tests.id('att')) = '2.00/20.00 waiting 3 parts 2.00,0.00,0,0', 'sections by hand and the coding task wait; the others are marked at once');
select tests.ok(tests.events(tests.id('att')) like '% submitted submitted_again', 'the second one is noted');
select tests.ok((select not (x ->> 'released')::boolean and not x ?| array['score', 'parts', 'code', 'questions'] from public.academic_attempt_result(tests.id('att')) x) and (select count(*) from public.assessment_marks) + (select count(*) from public.assessment_results) + (select count(*) from public.grade_entries) = 0, 'nothing of it is shown before the release');
reset role;
do $$ begin for i in 1..3 loop perform tests.claim('j'); perform tests.answer('j', '{"broken": true}'); update public.evaluation_jobs set run_after = now() - interval '1 minute' where status = 'queued'; end loop; end $$;
select tests.ok((select outcome = 'platform_failure' and marks is null from public.submission_evaluations where kind = 'submission') and tests.marks(tests.id('att'), tests.id('task')) is null and tests.events(tests.id('att')) like '%evaluation_failed' and tests.score(tests.id('att')) like '%waiting 3%', 'when our machinery fails the work is kept and waits, without marks, and the failure is noted apart from the result');
set local role authenticated;
select tests.be('tom');
select tests.refused($$select public.academic_review_exam(tests.id('att'))$$, 'the teacher of section B can''t open section A''s attempt');
select tests.ok(not public.academic_exam_watch(tests.id('exam')) -> 'attempts' ? tests.id('att')::text, 'or see it among the attempts');
select tests.be('tara');
select tests.ok((select x #>> array['attempts', tests.id('att')::text, 'events', 'other_device'] = '1' and x #>> array['attempts', tests.id('att')::text, 'away'] = '42' and x #>> array['attempts', tests.id('att')::text, 'code', 'failed'] = '1' from public.academic_exam_watch(tests.id('exam')) x), 'the teacher sees what was unusual, and that the tests failed');
select tests.ok((select jsonb_array_length(x -> 'parts') = 4 and x #>> array['code', tests.id('task')::text, 'files', 'counter.v'] like '%v2%' and jsonb_array_length(x -> 'events') > 10 and jsonb_array_length(x -> 'questions') = 6 from public.academic_review_exam(tests.id('att')) x), 'and the attempt with its sections, its code and its history');
select tests.ok(public.academic_evaluate(tests.id('task')) = 1, 'the tests can be run again');
reset role;
select tests.claim('j'); select tests.answer('j', tests.ran('SECRET 1', 'FAIL'));
select tests.ok(tests.marks(tests.id('att'), tests.id('task')) = '6.00 automatic' and tests.score(tests.id('att')) = '8.00/20.00 waiting 2 parts 2.00,0.00,0,6.00', 'their marks go to the attempt');
set local role authenticated;
select public.academic_mark_answer(tests.id('att'), tests.id('task'), 9, 'Read by hand'), public.academic_mark_answer(tests.id('att'), tests.id('q_text'), 3), public.academic_mark_answer(tests.id('att'), tests.id('q_calc'), 1, 'Read by hand');
select tests.ok(public.academic_evaluate(tests.id('task')) = 1, 'run once more');
reset role;
select tests.claim('j'); select tests.answer('j', tests.ran('SECRET 1', 'PASS'));
select tests.ok(tests.marks(tests.id('att'), tests.id('task')) = '9.00 teacher' and tests.score(tests.id('att')) = '15.00/20.00 waiting 0 parts 2.00,0.00,4.00,9.00' and (select marks = 15 and status = 'final' from public.grade_entries), 'and never replace a teacher''s');
set local role authenticated;
select tests.refused($$select public.academic_review_submission((select id from public.assignment_submissions), 'returned', 'Again')$$, 'code of an examination isn''t returned for changes');
do $$ declare s text; begin foreach s in array array['update public.assessment_parts set minutes = 20 where id = tests.id(''pb'')', 'update public.assignments set max_marks = 20 where id = tests.id(''task'')', 'update public.assignments set instructions = ''Other'' where id = tests.id(''task'')',
  'delete from public.assignments where id = tests.id(''task'')', 'update public.assessment_items set marks = 2 where question_id = tests.id(''q_tf'')', 'delete from public.assessment_parts where id = tests.id(''pa'')', 'update public.assessments set exam_type = ''practical'' where id = tests.id(''exam'')',
  'update public.assessments set section_ids = array[tests.id(''s2''), tests.id(''s3'')] where id = tests.id(''exam'')', 'delete from public.assessments where id = tests.id(''exam'')'] loop perform tests.refused(s, 'fixed once somebody started: ' || left(s, 60)); end loop; end $$;
update public.assignment_materials set marking_notes = 'Fair' where assignment_id = tests.id('task');
select tests.ok(public.academic_save_quiz(tests.id('c1'), tests.id('exam'), tests.val('exam_data')::jsonb || jsonb_build_object('status', 'published', 'title', 'Midterm 1', 'tasks', jsonb_build_array(jsonb_build_object('id', tests.id('task'), 'part_id', tests.id('pd'), 'position', 1)))) is not null, 'the title and the notes for marking can still change');

-- ---------------------------------------------------------------- the release
select public.academic_release_grades((select id from public.grade_items where assessment_id = tests.id('exam')));
select tests.be('asha');
select tests.ok((select (x ->> 'released')::boolean and x ->> 'score' = '15.00' and x #>> '{parts,3,score}' = '9.00' and x #>> array['code', tests.id('task')::text, 'state'] = 'done' and jsonb_array_length(x #> array['code', tests.id('task')::text, 'tests']) = 1 and (x ->> 'answers_later')::boolean and x::text !~ 'SECRET|hidden wrap|posedge"\]'
  from public.academic_attempt_result(tests.id('att')) x) and (select count(*) from public.notifications where kind = 'exam_released') = 1, 'released: the score by section, and only the tests the teacher shows, without their expected output');
select tests.be('tara');
update public.assessments set release_level = 'score' where id = tests.id('exam');
select tests.be('asha');
select tests.ok((select x #>> '{parts,3,score}' = '9.00' and x -> 'code' = '{}' and not x ? 'questions' from public.academic_attempt_result(tests.id('att')) x), 'with "score only" the sections'' scores and no more');

-- ================================================================ the deadline, and the next attempt
select tests.be('tara');
update public.assessments set opens_at = now() - interval '30 minutes' where id = tests.id('exam');
select tests.be('asha');
select tests.keep('att2', (public.academic_start_attempt(tests.id('exam')) ->> 'attempt_id')::uuid);
select tests.keep('d2', (public.academic_open_code(tests.id('att2'), tests.id('task')) ->> 'design_id')::uuid);
select tests.ok(tests.id('d2') <> tests.id('d') and (select files::text !~ 'v2' from public.chip_lab_designs where id = tests.id('d2')), 'a second attempt, for somebody who began in time the first time, has its own code');
update public.chip_lab_designs set files = '{"counter.v": "module counter; /* in time */ endmodule"}' where id = tests.id('d2');
select public.academic_save_answers(tests.id('att2'), jsonb_build_object(tests.id('q_tf'), true));
select tests.ran_out(tests.id('att2'));
select tests.refused($$update public.chip_lab_designs set files = '{"counter.v": "module counter; /* too late */ endmodule"}' where id = tests.id('d2')$$, 'after the deadline code isn''t saved any more, even before the attempt is closed');
select tests.refused($$select public.academic_open_code(tests.id('att2'), tests.id('task'))$$, 'or opened');
select tests.ok(tests.status(tests.id('att2')) = 'in_progress', 'nobody has looked yet');
reset role;
select tests.claim('j');
select tests.ok(tests.status(tests.id('att2')) = 'submitted' and (select submitted_at = deadline_at from public.assessment_attempts where id = tests.id('att2')) and tests.events(tests.id('att2')) like '%time_up', 'the worker''s next question hands it in, as of its deadline');
select tests.ok((select files::text like '%in time%' and submitted_at = (select deadline_at from public.assessment_attempts where id = tests.id('att2')) and submitted_by = tests.id('asha') from public.submission_versions where attempt_id = tests.id('att2')), 'with the code that was saved in time');
select tests.ok(tests.claim('j2') is not null or tests.val('j')::jsonb ? 'job', 'which is then tested');
select tests.ok((select string_agg(i ->> 'kind', ',' order by n) like '%output%' and count(*) = 6 from public.assessment_attempts t, jsonb_array_elements(t.paper) with ordinality o (i, n) where t.id = tests.id('att2')) and tests.score(tests.id('att2')) like '1.00/20.00 waiting 1 parts 1.00,0.00,0%', 'a section that was never opened counts as not answered');
set local role authenticated;
select tests.be('asha');
select tests.ok((select (x ->> 'status') = 'closed' from public.academic_save_answers(tests.id('att2'), jsonb_build_object(tests.id('q_mcq'), 1)) x) and tests.events(tests.id('att2')) like '%late_answer', 'an answer after that is refused and noted');
select tests.ok(tests.says($$select public.academic_start_attempt(tests.id('exam'))$$) = 'You have no attempts left.', 'there is no third attempt');
select tests.be('ravi');
select tests.ok(tests.says($$select public.academic_start_attempt(tests.id('exam'))$$) like 'This examination could be started in the first 15%', 'the late start holds for a first attempt');
-- A teacher ends it early: open attempts are handed in with what they have. Untouched starter code is no answer.
select tests.be('tara');
update public.assessments set late_start_minutes = null where id = tests.id('exam');
select tests.be('ravi');
select tests.keep('att3', (public.academic_start_attempt(tests.id('exam')) ->> 'attempt_id')::uuid);
select public.academic_open_code(tests.id('att3'), tests.id('task'));
select tests.be('tara');
select tests.ok((select x #>> '{counts,in_progress}' = '1' and x ->> 'total' = '2' from public.academic_quiz_results(tests.id('exam')) x), 'the teacher sees who is at it, of the chosen sections');
update public.assessments set status = 'closed' where id = tests.id('exam');
select tests.ok(tests.status(tests.id('att3')) = 'submitted' and tests.events(tests.id('att3')) like '%closed' and (select count(*) from public.submission_versions where attempt_id = tests.id('att3')) = 0 and tests.marks(tests.id('att3'), tests.id('task')) = '0.00 automatic', 'closing it hands in open attempts');

-- ---------------------------------------------------------------- tests that don't cover all marks, and a whole task by hand
select tests.keep('lab', public.academic_save_quiz(tests.id('c1'), null, jsonb_build_object('kind', 'exam', 'exam_type', 'practical', 'title', 'Lab', 'section_id', tests.id('s1'), 'opens_at', now() - interval '1 minute', 'closes_at', now() + interval '2 hours', 'duration_minutes', 60, 'parts', jsonb_build_array(tests.part('p2', 1, 'RTL'), tests.part('p3', 2, 'By hand', '{"marking": "manual"}')))));
insert into public.assignments (course_id, exam_id, part_id, title, type_id, instructions, top_module, max_marks) select tests.id('c1'), tests.id('lab'), tests.id(x), 'Task ' || x, 'write_module', 'Do it', 'm', 10 from unnest(array['p2', 'p3']) x returning tests.keep('t_' || right(title, 2), id);
insert into public.assignment_materials (assignment_id, hidden_files, solution_files, test_cases) select tests.id('t_' || x), '{"tb.v": "module t; endmodule"}', '{"m.v": "module m; endmodule"}', '[{"name": "one", "testbench": "tb.v", "mode": "self_check", "marks": 4}]' from unnest(array['p2', 'p3']) x;
select public.academic_check_solution(tests.id('t_p2')), public.academic_check_solution(tests.id('t_p3'));
reset role;
do $$ declare j jsonb; begin loop j := tests.claim('j'); exit when j is null; perform tests.answer('j', case when jsonb_array_length(j -> 'tests') = 1 then tests.ran('PASS') else tests.ran('SECRET 1', 'PASS') end); end loop; end $$;
set local role authenticated;
select public.academic_save_grading(tests.id('t_p2'), '{"enabled": true}'), public.academic_save_grading(tests.id('t_p3'), '{"enabled": true}');
update public.assessments set status = 'published' where id = tests.id('lab');
select tests.be('asha');
select tests.keep('att4', (public.academic_start_attempt(tests.id('lab')) ->> 'attempt_id')::uuid);
select tests.keep('d_' || x, (public.academic_open_code(tests.id('att4'), tests.id('t_' || x)) ->> 'design_id')::uuid) from unnest(array['p2', 'p3']) x;
update public.chip_lab_designs set files = '{"m.v": "module m; wire x; endmodule"}' where id in (tests.id('d_p2'), tests.id('d_p3'));
select public.academic_submit_attempt(tests.id('att4'));
reset role;
do $$ declare j jsonb; begin loop j := tests.claim('j'); exit when j is null; perform tests.answer('j', tests.ran('PASS')); end loop; end $$;
select tests.ok(tests.marks(tests.id('att4'), tests.id('t_p2')) = '4.00 automatic provisional' and tests.marks(tests.id('att4'), tests.id('t_p3')) is null and tests.score(tests.id('att4')) = '4.00/20.00 waiting 2 parts 4.00,0', 'marks of tests that cover part of a task wait for a teacher, and in a section by hand they are only a suggestion');
set local role authenticated;
select tests.be('tara');
select public.academic_mark_answer(tests.id('att4'), tests.id('t_p2'), 4, 'Read by hand'), public.academic_mark_answer(tests.id('att4'), tests.id('t_p3'), 7, 'Read by hand');
select tests.ok(tests.score(tests.id('att4')) = '11.00/20.00 waiting 0 parts 4.00,7.00', 'the teacher confirms or changes them');
select tests.ok((select count(*) = 4 from public.submission_versions), 'what was handed in stays, whatever happened to its marks');

-- ---------------------------------------------------------------- quizzes and assignments are as they were
select tests.keep('quiz', public.academic_save_quiz(tests.id('c1'), null, jsonb_build_object('title', 'Quiz', 'status', 'published', 'items', jsonb_build_array(tests.item('calc', 2, 1)))));
select tests.refused($$update public.assessments set exam_type = 'mcq' where id = tests.id('quiz')$$, 'a quiz has no type of examination');
select tests.refused($$select public.academic_save_quiz(tests.id('c1'), tests.id('quiz'), '{"kind": "exam", "title": "Exam"}')$$, 'and doesn''t become one');
select tests.refused($$insert into public.assessment_parts (assessment_id, title) select tests.id('quiz'), 'A'$$, 'or gets sections');
select tests.be('asha');
select tests.ok((select not x ? 'parts' and not x ? 'code' from public.academic_start_attempt(tests.id('quiz')) x), 'a quiz starts as before');
select tests.ok((public.academic_export_my_data() -> 'examination_events')::text like '%time_up%', 'the student''s own copy of their data has what was noted about them');
set local role anon;
do $$ declare f text; begin foreach f in array array['academic_open_part(null, null)', 'academic_open_code(null, null)', 'academic_submit_code(null, null, 1)', 'academic_exam_of_design(null)', 'academic_report_events(null, null)', 'academic_exam_watch(null)', 'academic_review_exam(null)', 'academic_list_quizzes(null, ''exam'')', 'academic_student_quizzes(null, ''exam'')'] loop
  perform tests.refused('select public.' || f, 'a visitor can''t call ' || split_part(f, '(', 1)); end loop; end $$;
reset role;
select tests.ok(not exists (select 1 from pg_proc p, unnest(array['anon', 'authenticated']) r where p.pronamespace = 'private'::regnamespace and has_function_privilege(r, p.oid, 'execute')), 'nobody can call the private functions');
-- Deleting an account still works, with examination code in it.
set local role authenticated;
select tests.be('asha');
select public.delete_my_account();
reset role;
select tests.ok(not exists (select 1 from auth.users where id = tests.id('asha')) and not exists (select 1 from public.chip_lab_designs where user_id = tests.id('asha')) and (select count(*) from public.submission_versions) = 4, 'a student can delete their account; the college keeps what was handed in');
rollback;
