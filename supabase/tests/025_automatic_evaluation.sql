-- Automatic evaluation (migration 32, docs/AUTOMATIC_EVALUATION.md): settings, the queue, what a worker gets and may send, marks, history,
-- what students see, and everybody who asks for what isn't theirs. The worker is played here; grading-worker/test has the real one.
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

-- What the simulated worker answers: one entry per test.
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
create function tests.last_eval() returns public.submission_evaluations language sql security definer as $$ select e from public.submission_evaluations e order by completed_at desc limit 1 $$;
grant execute on all functions in schema tests to anon, authenticated;
select tests.put('token', private.evaluation_add_worker('lab-1')), tests.put('token2', private.evaluation_add_worker('lab-2'));
select tests.ok(tests.val('token') ~ '^sgw_[0-9a-f]{64}$' and not exists (select 1 from private.evaluation_workers where token_sha256 = tests.val('token')), 'a worker''s token is random and only its SHA-256 is kept');

-- ================================================================ settings
set local role authenticated;
select tests.be('tara');
insert into public.assignments (course_id, title, type_id, top_module, max_marks, max_versions, status, due_at) values (tests.id('c1'), 'Counter', 'write_module', 'counter', 10, 10, 'published', now() + interval '2 days');
select tests.keep('a1', (select id from public.assignments));
insert into public.assignment_materials (assignment_id, hidden_files, solution_files, test_cases) values (tests.id('a1'), '{"tb.v": "module SECRET_TB; endmodule", "two.v": "module two; endmodule"}', '{"counter.v": "// SECRET solution"}',
  '[{"name": "For the marker", "marks": 2}, {"name": "counts", "testbench": "tb.v", "expected": "SECRET 1\nSECRET 2\n", "marks": 4, "show": true}, {"name": "hidden wrap", "testbench": "two.v", "mode": "self_check", "args": "+CASE=3", "seconds": 7, "marks": 3, "partial": true}]');
select tests.ok(public.academic_grading(tests.id('a1')) -> 'settings' = 'null', 'automatic evaluation is off until a teacher turns it on');
do $$ declare s text; begin foreach s in array array['{"mode": "guess"}', '{"args": "+A;rm"}', '{"args": "-v"}', '{"seconds": 0}', '{"seconds": 31}', '{"marks": -1}', '{"testbench": 5}', '{"run": "sh"}'] loop
  perform tests.refused(format('update public.assignment_materials set test_cases = jsonb_build_array(%L::jsonb || ''{"name": "x"}'')', s), 'a test case refuses ' || s); end loop; end $$;
select tests.ok(tests.says($$select public.academic_save_grading(tests.id('a1'), '{"enabled": true}')$$) like 'Try the tests with your own solution first%', 'it can''t be turned on before the teacher''s own solution passes');
select tests.ok(tests.says($$select public.academic_save_grading(tests.id('a1'), '{"compile_marks": 11}')$$) like 'The marks for compiling%', 'compiling can''t give more marks than there are');
select tests.ok((public.academic_save_grading(tests.id('a1'), '{"compile_marks": 1, "record": "record"}') #>> '{settings,enabled}') = 'false', 'settings can be saved before that');
update public.assignment_materials set test_cases = jsonb_set(test_cases, '{1,marks}', '9');
select tests.ok(public.academic_grading(tests.id('a1')) -> 'problems' ->> 0 = 'The automatic tests give 13 marks, and the assignment has 10.', 'more marks than the assignment has are pointed out');
update public.assignment_materials set test_cases = jsonb_set(jsonb_set(test_cases, '{1,marks}', '4'), '{1,testbench}', '"gone.v"');
select tests.ok(public.academic_grading(tests.id('a1')) -> 'problems' ->> 0 like '%no private testbench called gone.v.', 'and a testbench that isn''t there');
select tests.refused($$select public.academic_check_solution(tests.id('a1'))$$, 'which can''t be tried');
update public.assignment_materials set test_cases = jsonb_set(test_cases, '{1,testbench}', '"tb.v"');

-- ---------------------------------------------------------------- the solution
select tests.put('o', public.academic_check_solution(tests.id('a1'))::text);
select tests.ok(tests.val('o')::jsonb #>> '{check,status}' = 'queued' and (tests.val('o')::jsonb #>> '{worker,online}')::boolean is false, 'the solution is queued; no worker has been seen yet, and the page can say so');
select public.academic_check_solution(tests.id('a1'));
reset role;
select tests.ok((select count(*) from public.evaluation_jobs) = 1, 'asking twice makes one job');
-- What the worker is given.
select tests.claim('j');
select tests.ok(tests.val('j')::jsonb - 'job' - 'lease' = '{"top_module": "counter", "files": {"counter.v": "// SECRET solution"}, "testbenches": {"tb.v": "module SECRET_TB; endmodule", "two.v": "module two; endmodule"},
  "tests": [{"n": 1, "testbench": "tb.v", "args": "", "seconds": 5}, {"n": 2, "testbench": "two.v", "args": "+CASE=3", "seconds": 7}]}'::jsonb, 'the worker gets files, testbenches and how to run them: no expected output, no marks, no names of tests or people');
select tests.ok(tests.claim('none') is null, 'the same job isn''t given out twice');
select tests.ok(tests.answer('j', tests.ran(E'SECRET 1\nSECRET 3\n', 'PASS a')), 'it answers');
select tests.ok((select outcome = 'graded' and marks = 4 and results #>> '{0,status}' = 'failed' from tests.last_eval()) and (select bool_and(solution_passed_at is null) from public.evaluation_configs), 'a solution that fails a test doesn''t make the tests usable');
set local role authenticated;
select tests.ok((public.academic_grading(tests.id('a1')) #>> '{worker,online}')::boolean, 'the worker has been seen');
select public.academic_check_solution(tests.id('a1'));
select tests.claim('j');
select tests.ok(tests.answer('j', tests.broke('link', 'tb.v:1: error: SECRET_TB')) and (tests.last_eval()).outcome = 'setup_error' and (tests.last_eval()).marks is null, 'tests that don''t fit the solution are a fault of the set-up, without marks');
select public.academic_check_solution(tests.id('a1'));
select tests.claim('j');
select tests.answer('j', tests.ran(E'SECRET 1  \r\nSECRET 2\n\n\n', E'PASS a\nPASS b\nsomething'));
select tests.ok((tests.last_eval()).marks = 8 and (tests.last_eval()).auto_marks = 8 and (tests.last_eval()).max_marks = 10 and public.academic_grading(tests.id('a1')) #>> '{config,passed_at}' is not null, 'the solution passes: 1 for compiling, 4 and 3; spaces and empty lines at the end don''t matter');
select tests.ok((public.academic_save_grading(tests.id('a1'), '{"enabled": true}') #>> '{settings,enabled}')::boolean, 'now it can be turned on');

-- ================================================================ handing in
select tests.be('asha');
select tests.put('s', public.academic_submit_assignment(tests.id('a1'), p_files => '{"counter.v": "module counter; endmodule"}')::text);
select tests.ok((select count(*) = 1 and bool_and(x ->> 'state' = 'queued' and x ->> 'score' is null) from jsonb_array_elements(public.academic_my_evaluations(tests.id('a1'))) x), 'handing in queues the evaluation, and the student sees that it waits');
reset role;
select tests.ok((select reason = 'hand_in' and kind = 'submission' and status = 'queued' from public.evaluation_jobs order by created_at desc limit 1), 'with its own job');
select tests.claim('j');
select tests.ok(tests.val('j') !~* 'asha|student|SECRET 1', 'the worker isn''t told whose work it is, or what is expected');
set local role authenticated;
select tests.ok(public.academic_my_evaluations() -> 0 ->> 'state' = 'running', 'the student sees that it runs');
select tests.answer('j', tests.ran(E'SECRET 1\nwrong', E'PASS a\nFAIL b\nFAIL c'));
reset role;
select tests.ok((select marks = 2 and outcome = 'graded' and results #>> '{0,marks}' = '0.00' and results #>> '{1,status}' = 'partial' and results #>> '{1,marks}' = '1.00' and version_number = 1 and attempts = 1 and compiler = 'Icarus Verilog test' and worker = 'lab-1' and sandbox = 'docker/runc'
  and duration_ms = 1200 and testbench_version = 1 and scoring_version >= 1 and started_at is not null from tests.last_eval()), 'marks: all or nothing for one test, a third of the lines for the one with partial marks');
select tests.ok((select marks = 2 and status = 'provisional' and source = 'automatic' from public.grade_entries), 'and they go into the gradebook, provisional while a part is left for the teacher');

-- ---------------------------------------------------------------- what the student may see
set local role authenticated;
select tests.put('mine', public.academic_my_evaluations(tests.id('a1'))::text);
select tests.ok(tests.val('mine')::jsonb -> 0 @> '{"state": "done", "compiled": true, "message": "counter.v:3: warning: mine", "score": null, "tests": null, "out_of": null}'::jsonb and tests.val('mine') !~ 'SECRET|hidden|wrap|counts|lab-1|Icarus|docker', 'before the release: that it compiled, and no score, no test, no word about hidden ones');
select tests.be('tara');
select public.academic_save_grading(tests.id('a1'), '{"show_results": "at_once"}');
select tests.be('asha');
select tests.ok(public.academic_my_evaluations() -> 0 -> 'tests' = '[{"name": "counts", "status": "failed", "marks": 0.00, "max": 4.00}]'::jsonb and public.academic_my_evaluations() #>> '{0,score}' = '2.00' and public.academic_my_evaluations()::text !~ 'SECRET|hidden|wrap', 'when the teacher shows results at once: the score, and only the tests marked to be shown');
select tests.be('tara');
select public.academic_save_grading(tests.id('a1'), '{"show_results": "released", "show_compile": false}');
select tests.be('asha');
select tests.ok(public.academic_my_evaluations() -> 0 @> '{"state": "done", "compiled": null, "message": null, "score": null}'::jsonb, 'or nothing but that it was done');
select tests.be('tara');
select public.academic_release_grades((select id from public.grade_items where assignment_id = tests.id('a1')));
select tests.be('asha');
select tests.ok(public.academic_my_evaluations() #>> '{0,score}' = '2.00', 'released marks bring the score');
select tests.ok((public.academic_export_my_data())::text !~ 'SECRET|hidden wrap' and jsonb_array_length(public.academic_export_my_data() -> 'evaluations') = 1, 'the student''s own export has the same, and nothing private');

-- ---------------------------------------------------------------- nobody else
do $$ declare s text; w text; n integer := 0; begin
  foreach w in array array['asha', 'ravi', 'sam_b', 'stranger', 'tess', 'tim_b', 'admin_b', 'ta'] loop
    perform tests.be(w);
    foreach s in array array['select public.academic_grading(tests.id(''a1''))', 'select public.academic_save_grading(tests.id(''a1''), ''{"enabled": false}'')', 'select public.academic_check_solution(tests.id(''a1''))', 'select public.academic_evaluate(tests.id(''a1''))',
        'select public.academic_evaluations((tests.val(''s'')::jsonb ->> ''submission_id'')::uuid)', 'select public.academic_evaluation_list(tests.id(''a1''))', 'select * from public.submission_evaluations', 'select * from public.evaluation_jobs', 'select * from public.evaluation_configs',
        'select * from public.evaluation_log', 'select * from public.assignment_grading', 'select private.evaluation_add_worker(''x'')', 'select public.evaluation_worker_claim(tests.val(''token''))'] loop
      begin execute s; raise exception 'FAIL: % was allowed: %', w, s; exception when insufficient_privilege then n := n + 1; end;
    end loop;
    if w <> 'asha' and public.academic_my_evaluations(tests.id('a1')) <> '[]' then raise exception 'FAIL: % sees another student''s evaluation', w; end if;
  end loop;
  raise notice 'ok - students, other teachers, another college and an assistant without the permission get nothing of it (% calls refused)', n;
end $$;
set local role anon;
do $$ declare s text; n integer := 0; begin
  foreach s in array array['select public.evaluation_worker_claim(''sgw_wrong'')', 'select public.evaluation_worker_claim(null)', 'select public.evaluation_worker_heartbeat('''')', 'select public.evaluation_worker_complete(''x'', gen_random_uuid(), gen_random_uuid(), ''{}'')',
      'select public.evaluation_worker_fail(''x'', gen_random_uuid(), gen_random_uuid(), ''y'')', 'select public.academic_my_evaluations()', 'select public.academic_evaluate(tests.id(''a1''))', 'select * from public.evaluation_jobs'] loop
    begin execute s; raise exception 'FAIL: allowed: %', s; exception when insufficient_privilege then n := n + 1; end;
  end loop;
  raise notice 'ok - a visitor, or a worker with a wrong token, gets nothing (% calls refused)', n;
end $$;
set local role authenticated;
select tests.be('tom');
select tests.ok(public.academic_evaluation_list(tests.id('a1')) = '{}'::jsonb and public.academic_evaluate(tests.id('a1')) = 0, 'the teacher of section B sees and runs nothing of section A');
select tests.refused($$select public.academic_evaluate(tests.id('a1'), (select (tests.last_eval()).submission_version_id))$$, 'even by its id');
select tests.refused($$select public.academic_save_grading(tests.id('a1'), '{}')$$, 'or changes the settings of the whole course''s assignment');

-- ================================================================ changing the tests, running again, history
select tests.be('tara');
reset role;
select tests.put('first', (select to_jsonb(tests.last_eval()) || (select jsonb_build_object('c', to_jsonb(c)) from public.evaluation_configs c where c.id = (tests.last_eval()).config_id))::text);
set local role authenticated;
update public.assignment_materials set test_cases = jsonb_set(test_cases, '{2,marks}', '5');
select tests.ok((select (x ->> 'testbench_version')::int = 1 and (x ->> 'scoring_version')::int = (tests.val('first')::jsonb ->> 'scoring_version')::int + 1 and x ->> 'passed_at' is not null from (select public.academic_grading(tests.id('a1')) -> 'config' x) y), 'other marks make a new scoring version; the tests, and that the solution passes them, stay');
update public.assignment_materials set test_cases = jsonb_set(test_cases, '{1,expected}', '"SECRET 1\nwrong"');
select tests.ok((select (x ->> 'testbench_version')::int = 2 and x ->> 'passed_at' is null from (select public.academic_grading(tests.id('a1')) -> 'config' x) y), 'another expected output makes a new version of the tests, not yet tried');
select tests.ok(tests.says($$select public.academic_evaluate(tests.id('a1'))$$) like 'The tests have changed%', 'nobody is marked with tests that weren''t tried');
select tests.be('ravi');
select public.academic_submit_assignment(tests.id('a1'), p_files => '{"counter.v": "module counter; endmodule // R"}');
select tests.ok(public.academic_my_evaluations() = '[]'::jsonb, 'work handed in now is taken, and waits');
select tests.be('tara');
select public.academic_check_solution(tests.id('a1'));
select tests.claim('j'); select tests.answer('j', tests.ran(E'SECRET 1\nwrong', E'PASS a'));
select tests.claim('j');
select tests.ok(tests.val('j')::jsonb #>> '{files,counter.v}' like '%// R', 'when the solution passes, the waiting work is evaluated by itself');
select tests.answer('j', tests.ran(E'SECRET 1\nwrong\nmore', '!timeout'));
select tests.ok((tests.last_eval()).marks = 1 and (tests.last_eval()).results #>> '{1,status}' = 'timeout' and (tests.last_eval()).results #>> '{0,status}' = 'failed', 'extra lines are wrong, and a test that ran too long gives no marks');
select tests.ok(public.academic_evaluate(tests.id('a1')) = 2 and public.academic_evaluate(tests.id('a1')) = 0, 'a teacher runs everybody again; asking twice adds nothing');
select tests.claim('j'); select tests.claim('j2', 'token2');
select tests.ok(tests.val('j')::jsonb ->> 'job' <> tests.val('j2')::jsonb ->> 'job', 'two workers get different jobs');
select tests.ok(not tests.answer('j2', tests.ran('x', 'y'), 'token') and not tests.answer('j', tests.ran('x', 'y'), 'token2'), 'and can''t answer for each other');
select tests.ok(tests.answer('j', tests.ran(E'SECRET 1\nwrong', 'PASS')) and not tests.answer('j', tests.ran('x', 'y')), 'a second answer to the same job is ignored');
select tests.answer('j2', tests.ran(E'SECRET 1\nwrong', 'PASS'), 'token2');
reset role;
select tests.ok((select count(*) = 2 and max(marks) = 10 from public.submission_evaluations e where e.enrolment_id = tests.id('e_asha')), 'a rerun adds a record: now 1 + 4 + 5');
select tests.ok((select to_jsonb(e) || jsonb_build_object('c', to_jsonb(c)) from public.submission_evaluations e join public.evaluation_configs c on c.id = e.config_id where e.id = (tests.val('first')::jsonb ->> 'id')::uuid) = tests.val('first')::jsonb, 'the first one, and the tests it was made with, are exactly as they were');
select tests.refused('update public.submission_evaluations set marks = 10', 'nobody changes a result, not even the database''s owner');
select tests.refused('delete from public.submission_evaluations where kind = ''submission''', 'or deletes it');
select tests.refused('update public.evaluation_configs set tests = ''[]''', 'or the tests behind it');
set local role authenticated;
select tests.put('h', public.academic_evaluations((tests.val('s')::jsonb ->> 'submission_id')::uuid)::text);
select tests.ok((select jsonb_array_length(h -> 'evaluations') = 2 and h #>> '{evaluations,0,reason}' = 'rerun' and h #>> '{evaluations,1,results,0,expected}' like 'SECRET 1%' and h #>> '{evaluations,1,results,0,output}' like '%wrong' and jsonb_array_length(h #> '{evaluations,0,log}') = 3 from (select tests.val('h')::jsonb h) x), 'the teacher sees the history, with expected and printed output and what happened to each job');

-- ================================================================ the student's fault, and ours
select tests.be('asha'); select public.academic_submit_assignment(tests.id('a1'), p_files => '{"counter.v": "modul"}');
select tests.claim('j');
select tests.answer('j', tests.broke('compile', 'counter.v:1: syntax error'));
select tests.ok((tests.last_eval()).outcome = 'compile_error' and (tests.last_eval()).marks = 0 and (tests.last_eval()).compiled is false, 'code that doesn''t compile: the student''s error, 0 marks');
select tests.be('tara'); select public.academic_save_grading(tests.id('a1'), '{"show_compile": true}'); select tests.be('asha');
select tests.ok(public.academic_my_evaluations() -> 0 @> '{"state": "done", "compiled": false, "message": "counter.v:1: syntax error"}'::jsonb, 'who sees the compiler''s words');
select public.academic_submit_assignment(tests.id('a1'), p_files => '{"counter.v": "module counter(x); endmodule"}');
select tests.claim('j');
select tests.answer('j', tests.broke('link', 'tb.v:3: error: port SECRET'));
select tests.ok((tests.last_eval()).outcome = 'compile_error' and (tests.last_eval()).compiled and public.academic_my_evaluations() #>> '{0,message}' like 'Your code compiles, but the tests can''t use it.%' and public.academic_my_evaluations()::text !~ 'SECRET', 'ports that don''t fit are explained without a word from the tests');
-- The platform: no marks, tried again, and in the end a teacher's to run again.
select public.academic_submit_assignment(tests.id('a1'), p_files => '{"counter.v": "module counter; endmodule // 4"}');
reset role;
select tests.put('grade', (select marks::text from public.grade_entries where enrolment_id = tests.id('e_asha')));
select tests.claim('j');
set local role anon;
select tests.ok(public.evaluation_worker_fail(tests.val('token'), (tests.val('j')::jsonb ->> 'job')::uuid, (tests.val('j')::jsonb ->> 'lease')::uuid, 'Docker is down'), 'a worker that can''t run it says so');
reset role;
select tests.ok((select status = 'queued' and attempts = 1 and error = 'Docker is down' and run_after > clock_timestamp() + interval '10 seconds' from public.evaluation_jobs where id = (tests.val('j')::jsonb ->> 'job')::uuid) and tests.claim('none') is null, 'the job waits a little and is tried again');
update public.evaluation_jobs set run_after = now() where status = 'queued';
select tests.claim('j');
-- The worker disappears.
update public.evaluation_jobs set lease_until = now() - interval '1 second' where status = 'running';
select tests.ok(tests.claim('none') is null, 'its worker stopped answering: the next one to ask isn''t given the job at once');
select tests.ok((select status = 'queued' and attempts = 2 from public.evaluation_jobs where id = (tests.val('j')::jsonb ->> 'job')::uuid), 'a job whose worker stopped answering goes back into the queue');
select tests.ok(not tests.answer('j', tests.ran('late', 'late')), 'what that worker sends later is ignored');
update public.evaluation_jobs set run_after = now() where status = 'queued';
select tests.claim('j');
select tests.ok(tests.answer('j', '{"compile": {"ok": true, "output": ""}, "tests": [{"n": 1}]}'), 'an answer that isn''t complete');
select tests.ok((select status = 'failed' and attempts = 3 from public.evaluation_jobs where id = (tests.val('j')::jsonb ->> 'job')::uuid) and (tests.last_eval()).outcome = 'platform_failure' and (tests.last_eval()).marks is null, 'after the third try it is recorded as our failure, without marks');
select tests.ok((select marks::text from public.grade_entries where enrolment_id = tests.id('e_asha')) = tests.val('grade'), 'and the gradebook isn''t touched');
set local role authenticated;
select tests.ok(public.academic_my_evaluations() -> 0 @> '{"state": "delayed", "compiled": null, "message": null, "score": null}'::jsonb, 'the student sees a delay, not a mistake of theirs');
select tests.be('tara');
select tests.ok(public.academic_evaluation_list(tests.id('a1')) -> (tests.val('e_asha')) @> '{"state": "failed", "outcome": "platform_failure", "marks": null}'::jsonb, 'the teacher sees which one failed');
-- A teacher's marks are never overwritten.
select public.academic_record_grade((select id from public.grade_items where assignment_id = tests.id('a1')), tests.id('e_asha'), 7.5, p_reason => 'Read by hand');
select public.academic_evaluate(tests.id('a1'), (select (tests.last_eval()).submission_version_id));
select tests.claim('j'); select tests.answer('j', tests.ran(E'SECRET 1\nwrong', 'PASS'));
reset role;
select tests.ok((tests.last_eval()).marks = 10 and (select marks = 7.5 and source <> 'automatic' from public.grade_entries where enrolment_id = tests.id('e_asha')), 'marks a teacher entered stay, whatever a later evaluation says');

-- ---------------------------------------------------------------- weighted, hostile answers, heartbeat, switching off
set local role authenticated;
select public.academic_save_grading(tests.id('a1'), '{"method": "weighted", "record": "suggest", "compile_marks": 0}');
update public.assignment_materials set test_cases = jsonb_set(jsonb_set(test_cases, '{1,marks}', '1'), '{2,marks}', '3');
select public.academic_evaluate(tests.id('a1'), (select (tests.last_eval()).submission_version_id));
select tests.claim('j');
select tests.answer('j', tests.ran(E'SECRET 1\nwrong', 'FAIL') || '{"marks": 10, "outcome": "graded"}');
select tests.ok((tests.last_eval()).marks = 2.5 and (tests.last_eval()).auto_marks = 10 and (tests.last_eval()).results #>> '{0,max}' = '2.50', 'weights 1 and 3 share the 10 marks; marks sent by a worker are ignored');
select public.academic_evaluate(tests.id('a1'), (select (tests.last_eval()).submission_version_id));
select tests.claim('j');
set local role anon;
select tests.ok(public.evaluation_worker_heartbeat(tests.val('token'), (tests.val('j')::jsonb ->> 'job')::uuid, (tests.val('j')::jsonb ->> 'lease')::uuid) and not public.evaluation_worker_heartbeat(tests.val('token'), (tests.val('j')::jsonb ->> 'job')::uuid, gen_random_uuid()), 'a heartbeat keeps the job, with the right lease only');
reset role;
update public.evaluation_jobs set started_at = now() - interval '31 minutes' where status = 'running';
set local role anon;
select tests.ok(not public.evaluation_worker_heartbeat(tests.val('token'), (tests.val('j')::jsonb ->> 'job')::uuid, (tests.val('j')::jsonb ->> 'lease')::uuid), 'not for ever');
reset role;
do $$ declare r jsonb; c public.evaluation_configs; n integer := 0; begin
  select * into c from public.evaluation_configs order by created_at desc, version_number desc limit 1;
  foreach r in array array['null', '[]', '{}', '{"compile": {"ok": "true", "output": ""}, "tests": []}', '{"compile": {"ok": false, "output": "x"}}', '{"compile": {"ok": false, "output": "x", "stage": "ours"}}', '{"compile": {"ok": true, "output": ""}, "tests": []}',
      '{"compile": {"ok": true, "output": ""}, "tests": [{"n": 2, "status": "ran", "output": "", "ms": 1}, {"n": 1, "status": "ran", "output": "", "ms": 1}]}', '{"compile": {"ok": true, "output": ""}, "tests": [{"n": 1, "status": "passed", "output": "", "ms": 1}, {"n": 2, "status": "ran", "output": "", "ms": 1}]}',
      '{"compile": {"ok": true, "output": ""}, "tests": [{"n": 1, "status": "ran", "output": 5, "ms": 1}, {"n": 2, "status": "ran", "output": "", "ms": 1}]}', '{"compile": {"ok": true, "output": ""}, "tests": [{"n": 1, "status": "ran", "output": "", "ms": 1}, {"n": 2, "status": "ran", "output": "", "ms": -1}]}']::jsonb[] loop
    if private.evaluation_result_ok(r, c) then raise exception 'FAIL: accepted %', r; end if;
    n := n + 1;
  end loop;
  raise notice 'ok - % malformed answers are refused', n;
end $$;
-- The API ends a visitor's (so also a worker's) statement after 3 seconds: the longest answer there can be has to be marked well before that.
do $$ declare t timestamptz := clock_timestamp(); long text := repeat(E'1\n', 99999) || 'x'; r jsonb; begin
  for i in 1..15 loop r := private.evaluation_judge(jsonb_build_object('n', i, 'name', 'x', 'mode', 'compare', 'expected', long, 'marks', 1, 'partial', true, 'show', false), jsonb_build_object('status', 'ran', 'output', long || 'y', 'ms', 1)); end loop;
  if (r ->> 'good')::int <> 99999 or (r ->> 'bad')::int <> 1 or clock_timestamp() - t > interval '2.5 seconds' then raise exception 'FAIL: marking the longest answer took % (%)', clock_timestamp() - t, r - 'output' - 'expected'; end if;
  raise notice 'ok - the longest answer, 3 million characters in 100,000-line outputs, is marked in time';
end $$;
update private.evaluation_workers set enabled = false where name = 'lab-1';
set local role anon;
select tests.refused($$select public.evaluation_worker_claim(tests.val('token'))$$, 'a worker that was switched off gets nothing');
set local role authenticated;
select public.academic_save_grading(tests.id('a1'), '{"enabled": false}');
select tests.be('ravi');
select public.academic_submit_assignment(tests.id('a1'), p_files => '{"counter.v": "module counter; endmodule // off"}');
reset role;
select tests.ok(not exists (select 1 from public.evaluation_jobs j join public.submission_versions v on v.id = j.submission_version_id where v.files::text like '%// off%'), 'switched off: handing in queues nothing');
rollback;
