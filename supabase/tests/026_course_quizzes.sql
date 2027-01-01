-- Question banks and quizzes (migration 33, docs/COURSE_QUIZZES.md): questions and their versions, building and publishing, taking a quiz, timing,
-- marking, releasing, results. And everybody who tries to see or change what isn't theirs.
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

insert into tests.kv select who, ('00000000-0000-4000-8000-0000000026' || lpad(to_hex(n), 2, '0'))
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

-- ================================================================ the question bank
set local role authenticated;
select tests.be('tara');
insert into public.question_banks (course_id, name) values (tests.id('c1'), 'Digital bank') returning tests.keep('bank', id);
do $$
declare r record;
begin
  for r in select * from (values
    ('mcq', tests.q('mcq', 'Which gate?', '{"options": ["AND", "OR", "XOR", "NAND"]}', '{"answer": 2, "explanation": "SECRET-why"}', '{"subject": "digital_logic", "tags": ["Gates", "gates ", "easy"], "default_marks": 2, "negative_marks": 0.5, "difficulty": "beginner", "topic": "Gates"}')),
    ('multi', tests.q('multi', 'Which are sequential?', '{"options": ["Flip-flop", "Adder", "Counter", "Mux"], "partial": true}', '{"answer": [0, 2]}', '{"subject": "sequential", "default_marks": 4}')),
    ('tf', tests.q('true-false', 'A latch is level sensitive.', '{}', '{"answer": true}', '{"default_marks": 1}')),
    ('blanks', tests.q('blanks', 'A ___ stores one ___.', '{}', '{"answer": [["flip-flop", "flipflop"], ["bit"]]}', '{"default_marks": 2}')),
    ('calc', tests.q('calculation', 'Period of 50 MHz?', '{"unit": "ns"}', '{"answer": 20, "tolerance": 0.1}', '{"subject": "timing", "default_marks": 2}')),
    ('text', tests.q('text', 'Name the edge.', '{}', '{"answer": "rising", "accepted": ["Rising edge", "posedge"]}', '{"default_marks": 3}')),
    ('output', tests.q('output', 'What does it print?', '{"code": "initial $display(\"%b\", 2);", "language": "verilog"}', '{"answer": "00000000000000000000000000000010"}', '{"subject": "simulation", "default_marks": 2}')),
    ('line', tests.q('error-line', 'Which line is wrong?', '{"code": "module m;\nasign y = a;\nendmodule"}', '{"answer": [2]}', '{"subject": "debugging", "default_marks": 2}')),
    ('code', tests.q('code', 'Write a 2-to-1 mux.', '{}', '{"answer": "SECRET-model"}', '{"subject": "rtl_design", "default_marks": 5}')),
    ('tb', tests.q('testbench', 'Write a testbench.', '{}', '{}', '{"subject": "testbenches", "default_marks": 5}'))) x (k, d) loop
    perform tests.keep('q_' || r.k, (public.academic_save_question(tests.id('bank'), null, r.d) ->> 'id')::uuid);
  end loop;
end $$;
select tests.ok((select count(*) = 10 and count(*) filter (where status = 'active') = 10 from public.bank_questions) and (select count(*) = 10 and max(version) = 1 from public.bank_question_versions), 'a teacher writes all ten types of question, each with one version');
select tests.ok((select tags = array['easy', 'gates'] and not body::text like '%SECRET%' from public.bank_questions where id = tests.id('q_mcq')), 'tags are tidied, and the explanation isn''t in the part students get');
do $$ declare r record; begin for r in select * from (values
    (tests.q('mcq', 'x', '{"options": ["a"]}', '{"answer": 0}'), 'one choice'), (tests.q('mcq', 'x', '{"options": ["a", "b"]}', '{"answer": 2}'), 'an answer that isn''t there'), (tests.q('mcq', 'x', '{"options": ["a", "a "]}', '{"answer": 0}'), 'the same choice twice'),
    (tests.q('multi', 'x', '{"options": ["a", "b"]}', '{"answer": []}'), 'no right answer'), (tests.q('blanks', 'x', '{}', '{"answer": [[]]}'), 'a blank without an answer'), (tests.q('calculation', 'x', '{}', '{"answer": "20"}'), 'text for a number'),
    (tests.q('output', 'x', '{}', '{"answer": "1"}'), 'output without code'), (tests.q('error-line', 'x', '{"code": "a"}', '{"answer": [5]}'), 'a line that isn''t there'), (tests.q('essay', 'x', '{}', '{}'), 'an unknown type'),
    (tests.q('true-false', ' ', '{}', '{"answer": true}'), 'no question'), (tests.q('true-false', 'x', '{}', '{"answer": true}', '{"default_marks": 1, "negative_marks": 2}'), 'more negative marks than marks'),
    (tests.q('true-false', 'x', '{}', '{"answer": true}', '{"subject": "cooking"}'), 'an unknown subject'), (tests.q('true-false', 'x', '{}', '{"answer": true}', jsonb_build_object('image_path', tests.id('bank') || '/' || tests.id('bank') || '.png', 'image_alt', 'x')), 'a picture that wasn''t uploaded')) x (d, what) loop
  perform tests.refused(format('select public.academic_save_question(tests.id(''bank''), null, %L)', r.d), r.what || ' is refused'); end loop; end $$;
select tests.then_ok($$select public.academic_save_question(tests.id('bank'), null, tests.q('true-false', 'Sneaky', '{"answer": true, "key": 1}', '{"answer": true}', '{"status": "retired"}')) ->> 'id'$$, $$(select body = '{}' from public.bank_questions where id = $1::uuid)$$, 'an answer put in the wrong place is dropped, not shown to students');
select tests.ok(public.academic_save_question(tests.id('bank'), null, tests.q('mcq', 'Unfinished', '{"options": ["a"]}', '{}', '{"status": "draft"}')) ? 'id', 'a draft may be unfinished');
select tests.ok((public.academic_save_question(tests.id('bank'), tests.id('q_tf'), tests.q('true-false', 'A latch is level sensitive.', '{}', '{"answer": true}', '{"default_marks": 1, "tags": ["latch"]}')) ->> 'version')::integer = 1, 'changing only tags makes no new version');
select tests.ok((public.academic_save_question(tests.id('bank'), tests.id('q_tf'), tests.q('true-false', 'A latch is level-sensitive.', '{}', '{"answer": true}', '{"default_marks": 1}')) ->> 'version')::integer = 2, 'changing its words does, and the first one is kept');
select tests.ok((select (x ->> 'total')::integer = 1 and x -> 'rows' -> 0 ->> 'id' = tests.id('q_mcq')::text and (select string_agg(k, '') from jsonb_object_keys(x -> 'rows' -> 0) k) !~ 'answer|key' from public.academic_list_questions(tests.id('A'), '{"subject": "digital_logic", "tag": "GATES", "difficulty": "beginner", "kind": "mcq", "topic": "gates", "search": "which"}') x), 'the list is searched by subject, topic, tag, difficulty, type and words');
select tests.ok((public.academic_list_questions(tests.id('A')) ->> 'total')::integer = 11 and (public.academic_list_questions(tests.id('A'), '{"status": "retired"}') ->> 'total')::integer = 1, 'retired questions are apart');

-- Who else?
select tests.be('tess');
select tests.ok((public.academic_list_questions(tests.id('A')) ->> 'total')::integer = 0 and (select count(*) from public.bank_question_versions) + (select count(*) from public.bank_question_keys) = 0, 'a teacher of another course doesn''t see this course''s bank');
select tests.refused($$select public.academic_save_question(tests.id('bank'), null, tests.q('true-false', 'x', '{}', '{"answer": true}'))$$, 'or add to it');
select tests.refused($$select public.academic_save_question(tests.id('bank'), tests.id('q_mcq'), tests.q('true-false', 'x', '{}', '{"answer": true}'))$$, 'or change a question in it');
select tests.refused($$select public.academic_count_questions(jsonb_build_object('bank_id', tests.id('bank')))$$, 'or count its questions');
select tests.be('ta');
select tests.refused($$select public.academic_save_question(tests.id('bank'), null, tests.q('true-false', 'x', '{}', '{"answer": true}'))$$, 'an assistant without the permission can''t write questions');
select tests.be('tim_b');
select tests.ok((public.academic_list_questions(tests.id('A')) ->> 'total')::integer = 0, 'a teacher of another college sees nothing');
select tests.refused($$select public.academic_save_question(tests.id('bank'), null, tests.q('true-false', 'x', '{}', '{"answer": true}'))$$, 'and writes nothing');
select tests.be('asha');
select tests.ok((public.academic_list_questions(tests.id('A')) ->> 'total')::integer = 0 and (select count(*) from public.bank_questions) + (select count(*) from public.bank_question_versions) + (select count(*) from public.bank_question_keys) = 0, 'a student sees no bank, question, version or key');
select tests.be('admin');
insert into public.question_banks (institution_id, name) values (tests.id('A'), 'College bank') returning tests.keep('shared', id);
select tests.keep('q_shared', (public.academic_save_question(tests.id('shared'), null, tests.q('true-false', 'Shared?', '{}', '{"answer": true}')) ->> 'id')::uuid);
select tests.be('tess');
select tests.ok((public.academic_list_questions(tests.id('A')) ->> 'total')::integer = 1, 'the college''s own bank is there for all its teachers');
select tests.refused($$select public.academic_save_question(tests.id('shared'), tests.id('q_shared'), tests.q('true-false', 'x', '{}', '{"answer": true}'))$$, 'to use, not to change');

-- ================================================================ building and publishing
select tests.be('tara');
select tests.keep('quiz', public.academic_save_quiz(tests.id('c1'), null, jsonb_build_object('title', 'Quiz 1', 'description', 'First', 'instructions', 'No calculators', 'opens_at', now() - interval '1 hour', 'closes_at', now() + interval '2 days', 'duration_minutes', 30,
  'max_attempts', 2, 'passing_marks', 10, 'shuffle_questions', true, 'shuffle_options', true, 'negative_marking', true, 'release_level', 'full',
  'items', jsonb_build_array(tests.item('mcq', 2, 1, 0.5), tests.item('multi', 4, 2), tests.item('tf', 1, 3, 1), tests.item('blanks', 2, 4), tests.item('calc', 2, 5), tests.item('text', 3, 6), tests.item('output', 2, 7), tests.item('line', 2, 8), tests.item('code', 5, 9, 5)), 'pools', '[]'::jsonb)));
select tests.ok((select status = 'draft' and published_at is null from public.assessments where id = tests.id('quiz')) and (select max_marks = 23 and released_at is null from public.grade_items where assessment_id = tests.id('quiz')), 'a quiz is saved as a draft with its questions, and the gradebook knows its total');
select tests.be('asha');
select tests.ok(public.academic_student_quizzes() = '[]' and public.academic_my_quiz(tests.id('quiz')) is null and (select count(*) from public.assessments) = 0, 'students don''t see a draft');
select tests.refused($$select public.academic_start_attempt(tests.id('quiz'))$$, 'or start it');
select tests.refused($$select public.academic_save_quiz(tests.id('c1'), null, '{"title": "Mine"}')$$, 'a student can''t make a quiz');
select tests.refused($$select public.academic_save_quiz(tests.id('c1'), tests.id('quiz'), '{"title": "Mine"}')$$, 'or change one');
select tests.be('tess');
select tests.refused($$select public.academic_save_quiz(tests.id('c1'), tests.id('quiz'), '{"title": "Mine"}')$$, 'neither can a teacher of another course');
select tests.refused(format($$select public.academic_save_quiz(tests.id('c2'), null, '{"title": "Steal", "items": [{"question_id": "%s", "marks": 1, "position": 1}]}')$$, tests.id('q_mcq')), 'who can''t use this bank''s questions in their own quiz');
select tests.refused(format($$select public.academic_save_quiz(tests.id('c2'), null, '{"title": "Steal", "pools": [{"bank_id": "%s", "pick": 1, "marks": 1, "position": 1}]}')$$, tests.id('bank')), 'or draw from it');
select tests.be('tom');
select tests.refused($$select public.academic_save_quiz(tests.id('c1'), null, '{"title": "All"}')$$, 'the teacher of one section can''t set a quiz for the whole course');
select tests.ok(public.academic_save_quiz(tests.id('c1'), null, jsonb_build_object('title', 'Section B only', 'section_id', tests.id('s2'))) is not null, 'but for their section');
select tests.be('tara');
select tests.keep('small', public.academic_save_quiz(tests.id('c1'), null, '{"title": "Draws"}'));
select tests.ok(tests.says($$select public.academic_save_quiz(tests.id('c1'), tests.id('small'), '{"title": "Draws", "status": "published"}')$$) = 'Add at least one question before you publish.', 'an empty quiz can''t be published');
select tests.ok(tests.says(format($$select public.academic_save_quiz(tests.id('c1'), tests.id('small'), '{"title": "Draws", "status": "published", "pools": [{"bank_id": "%s", "pick": 20, "marks": 1, "position": 1}]}')$$, tests.id('bank'))) like 'There aren''t enough questions%', 'or one that draws more questions than there are');
select tests.ok(tests.says(format($$select public.academic_save_quiz(tests.id('c1'), tests.id('small'), '{"title": "Draws", "status": "published", "pools": [{"bank_id": "%s", "pick": 1, "marks": 1, "position": 1, "subject": "timing"}, {"bank_id": "%s", "pick": 10, "marks": 1, "position": 2}]}')$$, tests.id('bank'), tests.id('bank'))) like 'There aren''t enough questions to draw 10 from: 9 left.', 'counting what other draws may take');
select tests.ok(tests.says(format($$select public.academic_save_quiz(tests.id('c1'), tests.id('small'), '{"title": "Draws", "status": "published", "closes_at": "2020-01-01", "items": [%s]}')$$, tests.item('tf', 1, 1))) like 'The end is already over%', 'or one that is over');
select tests.ok(tests.says(format($$select public.academic_save_quiz(tests.id('c1'), tests.id('small'), '{"title": "Draws", "status": "published", "release_mode": "after_close", "items": [%s]}')$$, tests.item('tf', 1, 1))) like '%needs an end.', 'results after the end need an end');
select tests.ok(tests.says(format($$select public.academic_save_quiz(tests.id('c1'), tests.id('small'), '{"title": "Draws", "status": "published", "closes_at": "%s", "release_mode": "on_date", "release_at": "%s", "items": [%s]}')$$, now() + interval '2 days', now() + interval '1 day', tests.item('tf', 1, 1))) like 'Results can''t come out before%', 'and never come before it');
update public.assessments set status = 'published' where id = tests.id('quiz');
select tests.ok((select published_at is not null and version = 1 from public.assessments where id = tests.id('quiz')), 'the full quiz is published');

-- ================================================================ taking it
select tests.be('asha');
select tests.ok((select (x ->> 'open')::boolean and (x ->> 'questions')::integer = 9 and (x ->> 'total_marks')::numeric = 23 and x -> 'attempts' = '[]' and x -> 'marks' = 'null' from jsonb_array_elements(public.academic_student_quizzes()) x) and (select count(*) from public.notifications where kind = 'quiz_published') = 1, 'the student sees it and is told');
select tests.ok(public.academic_my_quiz(tests.id('quiz')) ->> 'instructions' = 'No calculators' and not public.academic_my_quiz(tests.id('quiz')) ? 'paper', 'the page before the start has the rules, not the questions');
select tests.be('meera');
select tests.ok(public.academic_my_quiz(tests.id('quiz')) is null and public.academic_student_quizzes() = '[]', 'a student of another course sees nothing');
select tests.refused($$select public.academic_start_attempt(tests.id('quiz'))$$, 'and can''t start it');
select tests.be('sam_b');
select tests.refused($$select public.academic_start_attempt(tests.id('quiz'))$$, 'nor a student of another college');
select tests.be('tara');
select tests.refused($$select public.academic_start_attempt(tests.id('quiz'))$$, 'nor somebody who isn''t a student');
select tests.be('ravi');
select tests.refused($$select public.academic_start_attempt((select id from public.assessments where title = 'Section B only'))$$, 'an unpublished one stays closed for its section too');

select tests.be('asha');
select tests.put('start', public.academic_start_attempt(tests.id('quiz'))::text);
select tests.keep('att', (tests.val('start')::jsonb ->> 'attempt_id')::uuid);
select tests.ok(jsonb_array_length(tests.val('start')::jsonb -> 'paper') = 9 and tests.val('start') !~ 'SECRET|posedge|tolerance|"answer"|"order"|keep_order', 'a started quiz has the questions and nothing of the answers');
select tests.ok((select (x ->> 'deadline_at')::timestamptz - (x ->> 'started_at')::timestamptz = interval '30 minutes' from (select tests.val('start')::jsonb as x) t), 'the deadline is the database''s: start plus the time limit');
select tests.refused($$select 1 from private.attempt_keys$$, 'the copy of the answer keys is out of reach');
select tests.ok((select count(*) from public.assessment_results) = 0 and (select count(*) from public.assessment_pools) = 0, 'and so are results and draws');
select tests.then_ok($$select public.academic_save_answers(tests.id('att'), jsonb_build_object(tests.id('q_calc'), 20.05, tests.id('q_code'), 'module mux; endmodule', tests.id('bank'), 1)) ->> 'status'$$, $$ $1 = 'saved' and (select count(*) from public.assessment_answers) = 2$$, 'answers are saved as they are given; anything that isn''t on the paper is ignored');
select public.academic_flag_questions(tests.id('att'), array[tests.id('q_calc'), tests.id('bank')]);
select tests.ok((select (x ->> 'resumed')::boolean and x ->> 'attempt_id' = tests.id('att')::text and x -> 'answers' ->> tests.id('q_calc')::text = '20.05' and x -> 'flagged' = to_jsonb(array[tests.id('q_calc')]) and x -> 'paper' = tests.val('start')::jsonb -> 'paper' from public.academic_start_attempt(tests.id('quiz')) x), 'after a reload the same questions, in the same order, answers and marks for review are there');
select tests.refused($$update public.assessment_answers set response = '1'$$, 'answers can''t be written around the function');
select tests.refused($$update public.assessment_attempts set deadline_at = null$$, 'or the deadline moved');
select tests.be('ravi');
select tests.refused($$select public.academic_save_answers(tests.id('att'), '{}')$$, 'another student can''t save into it');
select tests.refused($$select public.academic_flag_questions(tests.id('att'), '{}')$$, 'or mark questions in it');
select tests.refused($$select public.academic_attempt_result(tests.id('att'))$$, 'or read its result');

-- Hand in: right mcq, half of multi with one wrong, wrong true/false (-1), one blank of two, right number, accepted text, printed text with other spaces, right line, code.
select tests.be('asha');
select tests.put('answers', jsonb_build_object(tests.id('q_mcq'), tests.key(tests.id('att'), tests.id('q_mcq')), tests.id('q_multi'), jsonb_build_array(tests.key(tests.id('att'), tests.id('q_multi')) -> 0), tests.id('q_tf'), false, tests.id('q_blanks'), '["Flip-Flop ", "byte"]'::jsonb,
  tests.id('q_text'), ' POSEDGE', tests.id('q_output'), E'00000000000000000000000000000010  \r\n\n', tests.id('q_line'), 2)::text);
select tests.ok((select x ->> 'status' = 'submitted' and not x ? 'score' from public.academic_submit_attempt(tests.id('att'), tests.val('answers')::jsonb) x), 'handing in says nothing about marks');
select tests.ok(public.academic_submit_attempt(tests.id('att'), '{}') ->> 'status' = 'submitted' and public.academic_save_answers(tests.id('att'), jsonb_build_object(tests.id('q_line'), 1)) ->> 'status' = 'closed', 'twice is safe, and changes nothing');
select tests.ok((select not (x ->> 'released')::boolean and not x ?| array['score', 'questions', 'correct'] from public.academic_attempt_result(tests.id('att')) x) and (select count(*) from public.assessment_marks) = 0 and (select (x -> 'attempts' -> 0 ->> 'score') is null and x ->> 'marks' is null from jsonb_array_elements(public.academic_student_quizzes()) x), 'nothing of the result is there before the release');
reset role;
select tests.ok((select jsonb_object_agg(question_id, marks) = jsonb_build_object(tests.id('q_mcq'), 2.00, tests.id('q_multi'), 2.00, tests.id('q_tf'), -1.00, tests.id('q_blanks'), 0.00, tests.id('q_calc'), 2.00, tests.id('q_text'), 3.00, tests.id('q_output'), 2.00, tests.id('q_line'), 2.00) from public.assessment_marks where attempt_id = tests.id('att')), 'marked by the database: partly right, negative, accepted text, tolerance, printed output; the code waits');
select tests.ok((select (score, total_marks, correct, partly, incorrect, unanswered, waiting) = (12.00, 23.00, 5, 1, 2, 0, 1) from public.assessment_results where attempt_id = tests.id('att')) and (select marks = 12 and status = 'provisional' and source = 'automatic' from public.grade_entries where enrolment_id = tests.id('e_asha')), 'added up, and provisional in the gradebook');
select tests.ok((select b.body -> 'options' -> (tests.key(tests.id('att'), tests.id('q_mcq')) #>> '{}')::integer = '"XOR"' from (select i -> 'body' as body from public.assessment_attempts t, jsonb_array_elements(t.paper) i where t.id = tests.id('att') and i ->> 'kind' = 'mcq') b), 'the answer key follows the mixed order of the choices');
-- Mixing really mixes: over 40 papers the first choice isn't always the same.
do $$
declare orders integer; k text := tests.id('q_mcq')::text;
begin
  select count(distinct private.academic_reorder_key('{"answer": 2}', o)) into orders from (select (select jsonb_agg(i order by random()) from generate_series(0, 3) i where n > 0) as o from generate_series(1, 40) n) t;
  perform tests.ok(orders > 1, 'the order of the choices differs between students');
  perform tests.ok(private.academic_reorder_key('{"answer": [0, 2]}', '[2, 1, 0, 3]') -> 'answer' = '[0, 2]' and private.academic_reorder_key('{"answer": 3}', '[3, 1, 0, 2]') -> 'answer' = '0', 'and each right answer keeps its text');
end $$;
-- Malformed answers are wrong, never an error and never marks.
select tests.ok(not exists (select 1 from unnest(array['"x"', '{"a": 1}', '[[1]]', '1e400', '-5', 'true', '[null]', '["a", {}]']::jsonb[]) r, public.bank_questions q join public.bank_question_keys k on k.question_id = q.id
  where q.kind not in ('text', 'code', 'testbench', 'true-false') and q.status = 'active' and private.academic_grade(q.kind, q.body, k.key, r) is distinct from 0), 'strange answers get no marks');

-- ================================================================ marking and releasing
set local role authenticated;
select tests.be('tess');
select tests.refused($$select public.academic_review_attempt(tests.id('att'))$$, 'a teacher of another course can''t open the attempt');
select tests.refused($$select public.academic_quiz_results(tests.id('quiz'))$$, 'or the results');
select tests.refused($$select public.academic_quiz_questions(tests.id('quiz'))$$, 'or how the questions went');
select tests.be('tom');
select tests.refused($$select public.academic_review_attempt(tests.id('att'))$$, 'the teacher of section B can''t open section A''s attempt');
select tests.ok((select (x ->> 'total')::integer = 1 and x -> 'rows' -> 0 ->> 'roll_number' = 'E2' from public.academic_quiz_results(tests.id('quiz')) x), 'and sees only section B in the results');
select tests.be('ta');
select tests.refused($$select public.academic_quiz_results(tests.id('quiz'))$$, 'an assistant who may not mark sees no results');
select tests.be('asha');
select tests.refused($$select public.academic_mark_answer(tests.id('att'), tests.id('q_code'), 5)$$, 'a student can''t mark');
select tests.refused($$select public.academic_review_attempt(tests.id('att'))$$, 'or open the teachers'' view of their own attempt');
select tests.refused($$select public.academic_release_grades((select id from public.grade_items where assessment_id = tests.id('quiz')))$$, 'or release marks');
select tests.be('tara');
select tests.ok((select x -> 'result' ->> 'score' = '12.00' and x -> 'student' ->> 'roll_number' = 'E1' and (select count(*) from jsonb_array_elements(x -> 'questions') q where q ? 'answer') = 9 from public.academic_review_attempt(tests.id('att')) x), 'the teacher sees the attempt with the right answers');
select tests.ok((select x -> 'counts' ->> 'waiting' = '1' and x -> 'counts' ->> 'not_started' = '1' and x -> 'summary' ->> 'average' = '12.00' and x -> 'summary' ->> 'passed' = '1' from public.academic_quiz_results(tests.id('quiz')) x), 'and who took part, what waits and the average');
select tests.refused($$select public.academic_mark_answer(tests.id('att'), tests.id('q_code'), 6)$$, 'not more than the question is worth');
select public.academic_mark_answer(tests.id('att'), tests.id('q_code'), 4);
select tests.ok((select (score, waiting) = (16.00, 0) from public.assessment_results where attempt_id = tests.id('att')) and (select marks = 16 and status = 'final' from public.grade_entries where enrolment_id = tests.id('e_asha')), 'marking the code by hand completes the result');
insert into public.teacher_feedback (course_id, grade_item_id, enrolment_id, attempt_id, body, status) select tests.id('c1'), id, tests.id('e_asha'), tests.id('att'), 'Well done', 'published' from public.grade_items where assessment_id = tests.id('quiz');
-- A wrong key, found afterwards: "false" was right.
select public.academic_save_question(tests.id('bank'), tests.id('q_tf'), tests.q('true-false', 'A latch is level-sensitive.', '{}', '{"answer": false}', '{"default_marks": 1}'));
select tests.then_ok($$select public.academic_remark_question(tests.id('quiz'), tests.id('q_tf'))$$, $$ $1 = '1' and (select score = 18 from public.assessment_results where attempt_id = tests.id('att')) and public.academic_remark_question(tests.id('quiz'), tests.id('q_tf')) = 0$$, 'after the answer key is corrected, the question is marked again in every attempt, once');
select public.academic_save_question(tests.id('bank'), tests.id('q_mcq'), tests.q('mcq', 'Which gate?', '{"options": ["AND", "OR", "XOR", "NAND"]}', '{"answer": 0}', '{"default_marks": 2}'));
select tests.then_ok($$select public.academic_remark_question(tests.id('quiz'), tests.id('q_mcq'))$$, $$ $1 = '1' and (select marks = 0 - 0.5 from public.assessment_marks where attempt_id = tests.id('att') and question_id = tests.id('q_mcq'))$$, 'also when the choices were mixed');
select public.academic_save_question(tests.id('bank'), tests.id('q_mcq'), tests.q('mcq', 'Which gate is it?', '{"options": ["AND", "OR", "XOR", "NAND"]}', '{"answer": 2}', '{"default_marks": 2}'));
select tests.ok(public.academic_remark_question(tests.id('quiz'), tests.id('q_mcq')) = 0, 'a question with other words isn''t the one the students had');
select tests.refused($$update public.assessment_items set marks = 9 where assessment_id = tests.id('quiz')$$, 'the paper is fixed once somebody started');
select tests.refused($$update public.assessments set status = 'draft' where id = tests.id('quiz')$$, 'and it can''t go back to a draft');
select tests.refused($$delete from public.assessments where id = tests.id('quiz')$$, 'or be deleted');
select public.academic_release_grades((select id from public.grade_items where assessment_id = tests.id('quiz')));
select tests.be('asha');
select tests.ok((select (x ->> 'released')::boolean and x ->> 'score' = '15.50' and (x ->> 'answers_later')::boolean and x -> 'feedback' -> 0 ->> 'body' = 'Well done' and x::text !~ 'SECRET|posedge' and not exists (select 1 from jsonb_array_elements(x -> 'questions') q where q ?| array['answer', 'explanation', 'accepted'])
  from public.academic_attempt_result(tests.id('att')) x), 'released: score, right or wrong and feedback; the right answers wait while an attempt is left');
select tests.ok((select count(*) from public.notifications where kind = 'quiz_released') = 1, 'and the student is told');
select tests.keep('att2', (public.academic_start_attempt(tests.id('quiz')) ->> 'attempt_id')::uuid);
select public.academic_submit_attempt(tests.id('att2'));
select tests.ok((select (x ->> 'unanswered')::integer = 9 and x ->> 'score' = '0.00' and exists (select 1 from jsonb_array_elements(x -> 'questions') q where q ? 'answer') and not x ? 'class' from public.academic_attempt_result(tests.id('att2')) x), 'after the last attempt the answers are there; no class average of so few');
select tests.ok(public.academic_attempt_result(tests.id('att'))::text like '%posedge%' and (select marks = 15.5 from public.grade_entries), 'the better attempt counts');
select tests.refused($$select public.academic_start_attempt(tests.id('quiz'))$$, 'there is no third attempt');
select tests.ok((select (x ->> 'marks')::numeric = 15.5 and jsonb_array_length(x -> 'attempts') = 2 from jsonb_array_elements(public.academic_student_quizzes()) x), 'the history has both attempts');
-- Less is released.
select tests.be('tara');
update public.assessments set release_level = 'score' where id = tests.id('quiz');
select tests.be('asha');
select tests.ok((select x ? 'score' and not x ?| array['questions', 'correct', 'incorrect'] from public.academic_attempt_result(tests.id('att')) x) and (select count(*) from public.assessment_marks) = 0, 'with "score only" neither the page nor the table says which were right');
select tests.be('tara');
update public.assessments set release_level = 'answers' where id = tests.id('quiz');
select tests.be('asha');
select tests.ok((select not exists (select 1 from jsonb_array_elements(x -> 'questions') q where q ? 'explanation') and exists (select 1 from jsonb_array_elements(x -> 'questions') q where q ? 'answer') from public.academic_attempt_result(tests.id('att')) x), 'answers without explanations');
select tests.be('tara');
select public.academic_release_grades((select id from public.grade_items where assessment_id = tests.id('quiz')), false);
select tests.be('asha');
select tests.ok(not (public.academic_attempt_result(tests.id('att')) ->> 'released')::boolean and (select count(*) from public.grade_entries) = 0, 'and the release can be taken back');

-- ================================================================ time
select tests.be('tara');
select tests.keep('timed', public.academic_save_quiz(tests.id('c1'), null, jsonb_build_object('title', 'Timed', 'status', 'published', 'closes_at', now() + interval '1 day', 'duration_minutes', 10, 'release_mode', 'after_close', 'release_level', 'answers', 'items', jsonb_build_array(tests.item('calc', 2, 1), tests.item('line', 2, 2)))));
select tests.ok((select released_at = (select closes_at from public.assessments where id = tests.id('timed')) from public.grade_items where assessment_id = tests.id('timed')), 'results after the end: the date is set by itself');
select tests.be('asha');
select tests.keep('t1', (public.academic_start_attempt(tests.id('timed')) ->> 'attempt_id')::uuid);
select public.academic_save_answers(tests.id('t1'), jsonb_build_object(tests.id('q_calc'), 20));
select tests.age(tests.id('t1'), interval '11 minutes');
select tests.ok(public.academic_save_answers(tests.id('t1'), jsonb_build_object(tests.id('q_line'), 2)) ->> 'status' = 'closed', 'an answer after the time is up isn''t taken');
select tests.ok((select status = 'submitted' and submitted_at = deadline_at from public.assessment_attempts where id = tests.id('t1')) and (select count(*) from public.assessment_answers where attempt_id = tests.id('t1')) = 1, 'the attempt is handed in as of its deadline, with what was saved before');
select tests.refused($$select public.academic_start_attempt(tests.id('timed'))$$, 'and was the only one');
select tests.be('ravi');
select tests.keep('t2', (public.academic_start_attempt(tests.id('timed')) ->> 'attempt_id')::uuid);
select public.academic_save_answers(tests.id('t2'), jsonb_build_object(tests.id('q_line'), 2));
select tests.be('tara');
update public.assessments set duration_minutes = 20 where id = tests.id('timed');
select tests.ok((select deadline_at - started_at = interval '20 minutes' from public.assessment_attempts where id = tests.id('t2')), 'more time for everybody also reaches those who are at it');
select tests.age(tests.id('t2'), interval '25 minutes');
select tests.ok((select x -> 'rows' -> 1 ->> 'state' = 'marked' from public.academic_quiz_results(tests.id('timed')) x), 'somebody who never came back is closed when the teacher looks');
select tests.be('ravi');
select tests.ok((select not (x ->> 'released')::boolean and x ->> 'release_at' is not null from public.academic_attempt_result(tests.id('t2')) x), 'results wait for the end');
-- Closing early ends open attempts first, then releases.
select tests.be('tara');
select public.academic_release_grades((select id from public.grade_items where assessment_id = tests.id('timed')));
select tests.ok((select released_at = now() from public.grade_items where assessment_id = tests.id('timed')), 'unless a teacher releases them earlier');
select tests.keep('early', public.academic_save_quiz(tests.id('c1'), null, jsonb_build_object('title', 'Early', 'status', 'scheduled', 'opens_at', now() - interval '1 minute', 'closes_at', now() + interval '1 day', 'release_mode', 'after_close', 'release_level', 'answers', 'items', jsonb_build_array(tests.item('calc', 2, 1)))));
select tests.be('asha');
select tests.keep('e1', (public.academic_start_attempt(tests.id('early')) ->> 'attempt_id')::uuid);
select public.academic_save_answers(tests.id('e1'), jsonb_build_object(tests.id('q_calc'), 20));
select tests.be('tara');
update public.assessments set status = 'closed' where id = tests.id('early');
select tests.be('asha');
select tests.ok((select x ->> 'status' = 'submitted' and (x ->> 'released')::boolean and x ->> 'score' = '2.00' and x -> 'questions' -> 0 ? 'answer' from public.academic_attempt_result(tests.id('e1')) x), 'a scheduled quiz opens by itself; closing it hands in what was saved, and then the results are out');
select tests.refused($$select public.academic_start_attempt(tests.id('early'))$$, 'a closed quiz can''t be started');
select tests.be('tara');
select tests.keep('future', public.academic_save_quiz(tests.id('c1'), null, jsonb_build_object('title', 'Future', 'status', 'scheduled', 'opens_at', now() + interval '1 day', 'items', jsonb_build_array(tests.item('calc', 2, 1)))));
select tests.be('asha');
select tests.ok((select (x ->> 'upcoming')::boolean and not (x ->> 'open')::boolean from jsonb_array_elements(public.academic_student_quizzes()) x where x ->> 'title' = 'Future'), 'a scheduled quiz is announced');
select tests.refused($$select public.academic_start_attempt(tests.id('future'))$$, 'and can''t be started early');

-- ================================================================ draws, and right away
select tests.be('tara');
select tests.ok(public.academic_count_questions(jsonb_build_object('bank_id', tests.id('bank'), 'subject', 'other', 'kind', '')) = 4, 'the form says how many questions fit a draw');
select public.academic_save_quiz(tests.id('c1'), tests.id('small'), jsonb_build_object('title', 'Draws', 'status', 'published', 'max_attempts', 20, 'release_mode', 'immediately', 'release_level', 'correctness', 'items', jsonb_build_array(tests.item('tf', 1, 1)),
  'pools', jsonb_build_array(jsonb_build_object('bank_id', tests.id('bank'), 'pick', 3, 'marks', 2, 'position', 2), jsonb_build_object('bank_id', tests.id('bank'), 'pick', 1, 'marks', 4, 'position', 3, 'subject', 'timing'))));
select tests.ok((select max_marks = 11 from public.grade_items where assessment_id = tests.id('small')), 'draws count in the total');
select tests.be('asha');
do $$
declare p jsonb; i integer; sets text[] := '{}';
begin
  for i in 1..12 loop
    p := public.academic_start_attempt(tests.id('small'));
    if jsonb_array_length(p -> 'paper') <> 5 or (select count(distinct x ->> 'question_id') from jsonb_array_elements(p -> 'paper') x) <> 5 or (select sum((x ->> 'marks')::numeric) from jsonb_array_elements(p -> 'paper') x) <> 11
       or not exists (select 1 from jsonb_array_elements(p -> 'paper') x where x ->> 'question_id' = tests.id('q_calc')::text and x ->> 'marks' = '4.00') then raise exception 'FAIL: a draw: %', p; end if;
    sets := sets || (select string_agg(x ->> 'question_id', ',' order by x ->> 'question_id') from jsonb_array_elements(p -> 'paper') x);
    perform public.academic_submit_attempt((p ->> 'attempt_id')::uuid);
  end loop;
  perform tests.ok((select count(distinct s) from unnest(sets) s) > 1, 'each attempt draws its own questions: five different ones, always worth the same');
  perform tests.ok((public.academic_attempt_result((p ->> 'attempt_id')::uuid) ->> 'released')::boolean, 'results can come out at once');
end $$;
select tests.be('tara');
select tests.ok((select count(*) >= 5 and sum((x ->> 'given')::integer) = 60 from jsonb_array_elements(public.academic_quiz_questions(tests.id('small'))) x), 'the teacher sees how each question went');
select tests.ok((select count(*) from jsonb_array_elements(public.academic_list_quizzes(tests.id('c1')) -> 'rows') x where x ->> 'title' = 'Draws' and x ->> 'attempts' = '12' and x ->> 'took_part' = '1') = 1, 'and all quizzes of the course with their numbers');

-- ================================================================ pictures
reset role;
select tests.put('pic', tests.id('bank') || '/' || gen_random_uuid() || '.png'), tests.put('pic2', tests.id('bank') || '/' || gen_random_uuid() || '.png');
set local role authenticated;
select tests.be('tess');
select tests.refused($$insert into storage.objects (bucket_id, name, owner) values ('question-images', tests.val('pic'), auth.uid())$$, 'nobody uploads into a bank that isn''t theirs');
select tests.be('tara');
insert into storage.objects (bucket_id, name, owner) values ('question-images', tests.val('pic'), auth.uid()), ('question-images', tests.val('pic2'), auth.uid());
select tests.refused($$insert into storage.objects (bucket_id, name, owner) values ('question-images', tests.id('bank') || '/evil.svg', auth.uid())$$, 'or anything but a picture with a name of ours');
select public.academic_save_question(tests.id('bank'), tests.id('q_calc'), tests.q('calculation', 'Period?', '{"unit": "ns"}', '{"answer": 20}', jsonb_build_object('subject', 'timing', 'image_path', tests.val('pic'), 'image_alt', 'A clock')));
select tests.ok(tests.touched($$delete from storage.objects where name = tests.val('pic')$$) = 0 and tests.touched($$delete from storage.objects where name = tests.val('pic2')$$) = 1, 'a picture of a question stays, an unused one can go');
select tests.be('asha');
select tests.ok((select count(*) from storage.objects where bucket_id = 'question-images') = 0, 'a student doesn''t see the picture before');
select public.academic_start_attempt(tests.id('small'));
select tests.ok((select count(*) from storage.objects where bucket_id = 'question-images') = 1, 'and does once they were given the question');
select tests.be('sam_b');
select tests.ok((select count(*) from storage.objects where bucket_id = 'question-images') = 0, 'nobody else');

-- ================================================================ after all that
select tests.be('asha');
select tests.ok(public.academic_export_my_data()::text !~ 'SECRET' and public.academic_student_items() -> 'upcoming' @> '[{"title": "Future", "kind": "quiz"}]', 'the data export has no answer keys, and what comes next is on the dashboard');
set local role anon;
do $$ declare f text; begin foreach f in array array['academic_save_question(null, null, ''{}'')', 'academic_save_quiz(null, null, ''{}'')', 'academic_start_attempt(null)', 'academic_list_questions(null)', 'academic_list_quizzes(null)', 'academic_quiz_results(null)', 'academic_quiz_questions(null)',
    'academic_review_attempt(null)', 'academic_remark_question(null, null)', 'academic_student_quizzes()', 'academic_my_quiz(null)', 'academic_attempt_result(null)', 'academic_flag_questions(null, null)', 'academic_count_questions(''{}'')'] loop
  perform tests.refused('select public.' || f, 'a visitor can''t call ' || split_part(f, '(', 1)); end loop; end $$;
reset role;
select tests.ok((select count(*) from public.quiz_attempts) = 0 and (select count(*) from public.quizzes) > 0, 'nothing of this touches the public quizzes');
rollback;
