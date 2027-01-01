-- The gradebook (migration 35, docs/GRADEBOOK.md): what counts and what doesn't, added up and weighted, bonus, pass mark and grades; changes of marks with a reason
-- and their history; final results that don't change by themselves; what students see; who may see, change and export what; and that the analytics add up.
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

insert into tests.kv select who, ('00000000-0000-4000-8000-0000000028' || lpad(to_hex(n), 2, '0'))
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

create function tests.st(who text, rel boolean default false) returns jsonb language sql security definer as $$ select standing || jsonb_build_object('cells', cells) from private.academic_standing(tests.id('c1'), array[tests.id('e_' || who)], rel) $$;
create function tests.cell(who text, item text, rel boolean default false) returns text language sql security definer as $$ select concat_ws(' ', c ->> 's', c ->> 'm', c ->> 'src', case when c ? 'new' then 'new' end) from (select tests.st(who, rel) -> 'cells' -> tests.val('g_' || item) as c) x $$;
create function tests.last(ent text) returns jsonb language sql security definer as $$ select detail || jsonb_build_object('actor', actor_id, 'entity_id', entity_id) from public.academic_audit_log where entity = ent order by id desc limit 1 $$;
create function tests.item_id(p_title text) returns uuid language sql security definer as $$ select id from public.grade_items where title = p_title $$;
create function tests.as_owner(stmt text) returns void language plpgsql security definer as $$ begin execute stmt; end $$;
grant execute on all functions in schema tests to anon, authenticated;
insert into public.institution_memberships (institution_id, user_id, role, display_name, roll_number) values (tests.id('A'), tests.id('stranger'), 'student', 'Zoya', 'E9');
insert into public.course_enrolments (course_id, membership_id, section_id, status) select tests.id('c1'), id, tests.id('s2'), 'withdrawn' from public.institution_memberships where display_name = 'Zoya';
insert into public.course_topics (course_id, title, status) values (tests.id('c1'), 'Counters', 'published');

-- ================================================================ work of every kind
set local role authenticated;
select tests.be('tara');
insert into public.assignments (course_id, title, max_marks, status, due_at, type_id, submission_format, topic_id) values
  (tests.id('c1'), 'Counter', 20, 'published', now() + interval '1 day', 'predict_output', 'text', (select id from public.course_topics)), (tests.id('c1'), 'FSM', 30, 'published', now() + interval '9 days', 'predict_output', 'text', null), (tests.id('c1'), 'Not ready', 50, 'draft', null, 'predict_output', 'text', null);
insert into public.question_banks (course_id, name) values (tests.id('c1'), 'Bank') returning tests.keep('bank', id);
select tests.keep('q_mcq', (public.academic_save_question(tests.id('bank'), null, tests.q('mcq', 'Which gate?', '{"options": ["AND", "OR"]}', '{"answer": 1}', '{"topic": "Gates"}')) ->> 'id')::uuid),
       tests.keep('q_code', (public.academic_save_question(tests.id('bank'), null, tests.q('code', 'Write an AND gate.', '{}', '{}', '{"subject": "rtl_design"}')) ->> 'id')::uuid);
select tests.keep('quiz', public.academic_save_quiz(tests.id('c1'), null, jsonb_build_object('title', 'Quiz 1', 'opens_at', now() - interval '1 hour', 'closes_at', now() + interval '2 days', 'max_attempts', 2, 'release_level', 'correctness',
  'items', jsonb_build_array(tests.item('mcq', 2, 1), tests.item('code', 3, 2)), 'pools', '[]'::jsonb)));
update public.assessments set status = 'published' where id = tests.id('quiz');
insert into public.grade_items (course_id, title, max_marks) values (tests.id('c1'), 'Lab record', 10);
insert into public.grade_items (course_id, title, max_marks, category) values (tests.id('c1'), 'Extra', 5, 'bonus');
select tests.keep('g_' || k, tests.item_id(t)) from (values ('counter', 'Counter'), ('fsm', 'FSM'), ('quiz', 'Quiz 1'), ('lab', 'Lab record'), ('extra', 'Extra')) x (k, t);
select tests.ok(not (tests.st('asha') -> 'cells') ? tests.item_id('Not ready')::text and (select count(*) from jsonb_object_keys(tests.st('asha') -> 'cells')) = 5, 'every published activity and added column is in the gradebook, drafts are not');
select tests.ok(tests.st('asha') ->> 'percent' is null and tests.st('asha') ->> 'total' is null, 'without marks there is no percentage, and no 0 either');

select tests.be('asha');
select public.academic_hand_in(id, null, 'It counts') from public.assignments where title in ('Counter', 'FSM');
select tests.keep('att', (public.academic_start_attempt(tests.id('quiz')) ->> 'attempt_id')::uuid);
select public.academic_save_answers(tests.id('att'), jsonb_build_object(tests.val('q_mcq'), 1, tests.val('q_code'), 'assign y = a & b;'));
select public.academic_submit_attempt(tests.id('att'));
reset role;
update public.assignments set due_at = now() - interval '1 hour' where title = 'Counter';
set local role authenticated;
select tests.ok(tests.cell('asha', 'counter') = 'pending' and tests.cell('ravi', 'counter') = 'missing' and tests.cell('asha', 'fsm') = 'pending' and tests.cell('ravi', 'fsm') = 'open' and tests.cell('ravi', 'quiz') = 'open' and tests.cell('ravi', 'lab') = 'pending' and tests.cell('ravi', 'extra') = 'open', 'handed in, missing, still open and not marked yet are told apart');
select tests.ok(tests.cell('asha', 'quiz') = 'pending 2.00 automatic', 'a quiz with code to mark has its automatic marks and waits');
select tests.ok(tests.st('asha') ->> 'max' = '0' and (tests.st('asha') ->> 'pending')::int = 4, 'waiting work isn''t in the total');

-- ================================================================ marks by hand, partial marks, and the sum
select tests.be('tara');
select public.academic_review_submission(s.id, 'reviewed', p_marks => 16) from public.assignment_submissions s join public.assignments a on a.id = s.assignment_id where a.title = 'Counter';
select public.academic_mark_answer(tests.id('att'), tests.id('q_code'), 1.5);
select public.academic_record_grade(tests.id('g_lab'), tests.id('e_asha'), 8), public.academic_record_grade(tests.id('g_lab'), tests.id('e_ravi'), 5), public.academic_record_grade(tests.id('g_extra'), tests.id('e_asha'), 3);
select tests.ok(tests.cell('asha', 'quiz') = 'final 3.50 automatic', 'partial marks of a question are added to the automatic ones, in the one place for the marks of the quiz');
select tests.ok((tests.st('asha') ->> 'marks')::numeric = 27.5 and (tests.st('asha') ->> 'max')::numeric = 35 and (tests.st('asha') ->> 'percent')::numeric = 78.57 and (tests.st('asha') ->> 'total')::numeric = 78.57, 'by points: 16/20 + 3.5/5 + 8/10 = 27.5/35 = 78.57 %');
select tests.ok((tests.st('ravi') ->> 'percent')::numeric = 16.67 and (tests.st('ravi') ->> 'missing')::int = 1, 'missing work counts 0: 5 of 30');
select tests.ok((tests.st('asha') ->> 'by_hand')::numeric = 28.5 and tests.st('asha') -> 'coding' = '{"max": 3.00, "marks": 1.50}', 'marks given by hand (16 + 1.5 + 8 + 3) and marks for code (1.5/3, a written assignment is none) are shown apart');
reset role;
set local session_replication_role = replica;
update public.assignments set kind = 'chip_lab' where title = 'Counter';
set local session_replication_role = origin;
set local role authenticated;
select tests.ok(tests.st('asha') -> 'coding' = '{"max": 23.00, "marks": 17.50}', 'an assignment done in Chip Lab is code: 16/20 + 1.5/3');

-- ================================================================ rules
select public.academic_save_rules(tests.id('c1'), '{"method": "weighted", "total_marks": 200, "weights": {"assignment": 40, "quiz": 20, "internal": 40}, "passing_marks": 80, "bonus_max": 2, "boundaries": [{"grade": "F", "from": 0}, {"grade": "A", "from": 78}, {"grade": "B", "from": 40}]}');
select tests.ok((tests.st('asha') ->> 'base')::numeric = 78 and (tests.st('asha') ->> 'bonus')::numeric = 2 and (tests.st('asha') ->> 'total')::numeric = 158 and (tests.st('asha') ->> 'percent')::numeric = 79 and tests.st('asha') ->> 'grade' = 'A' and (tests.st('asha') ->> 'passed')::boolean,
  'weighted: 40 x 0.8 + 20 x 0.7 + 40 x 0.8 = 78 %, of 200 marks 156, and 2 of the 3 bonus marks');
select tests.ok((tests.st('ravi') ->> 'percent')::numeric = 25 and tests.st('ravi') ->> 'grade' = 'F' and not (tests.st('ravi') ->> 'passed')::boolean, 'kinds without marks so far leave their share to the others: (40 x 0 + 40 x 0.5) / 80');
select tests.ok((tests.st('asha') -> 'categories' -> 'assignment') @> '{"marks": 16, "max": 20, "percent": 80, "weight": 40, "weighted": 32}', 'raw marks and the share of a kind stand side by side');
select tests.refused($$select public.academic_save_rules(tests.id('c1'), '{"method": "weighted", "weights": {"quiz": 99}}')$$, 'shares that don''t add up to 100');
select tests.refused($$select public.academic_save_rules(tests.id('c1'), '{"total_marks": 50, "passing_marks": 51}')$$, 'a pass mark above the marks of the course');
select tests.refused($$select public.academic_save_rules(tests.id('c1'), '{"boundaries": [{"grade": "A", "from": 50}]}')$$, 'grades that don''t start at 0');
select tests.refused($$select public.academic_save_rules(tests.id('c1'), '{"boundaries": [{"grade": "A", "from": 0}, {"grade": "a", "from": 50}]}')$$, 'two grades with one name');
select public.academic_save_rules(tests.id('c1'), '{"method": "points", "missing_zero": false}');
select tests.ok((tests.st('ravi') ->> 'percent')::numeric = 50, 'missing work can be left out');
select public.academic_save_rules(tests.id('c1'), '{"method": "points", "bonus_max": 50}');
update public.grade_items set weight = 2 where id = tests.id('g_lab');
select tests.ok((tests.st('asha') ->> 'percent')::numeric = 81.89, 'a column can count twice: (16 + 3.5 + 2 x 8) / 45, and the bonus');
update public.grade_items set weight = 0 where id = tests.id('g_lab');
select tests.ok((tests.st('asha') ->> 'percent')::numeric = 81, 'or not at all: 19.5 / 25 and 3');
update public.grade_items set weight = 1, category = 'practical' where id = tests.id('g_lab');
select tests.ok(tests.st('asha') -> 'categories' ? 'practical', 'and change its kind');
update public.grade_items set category = null where id = tests.id('g_lab');
reset role;
insert into public.assessments (course_id, institution_id, kind, exam_type, title) values (tests.id('c1'), tests.id('A'), 'exam', 'practical', 'Pract'), (tests.id('c1'), tests.id('A'), 'exam', 'theory', 'Theory');
select tests.ok((select string_agg(private.academic_category(g), ',' order by g.title) from public.grade_items g where title in ('Pract', 'Theory', 'Counter', 'Quiz 1', 'Lab record')) = 'assignment,internal,practical,quiz,exam', 'an examination of code only is a practical one by itself');
delete from public.assessments where title in ('Pract', 'Theory');

-- ================================================================ no mark is replaced in silence
set local role authenticated;
select tests.be('tara');
select tests.ok(tests.says($$select public.academic_record_grade(tests.id('g_lab'), tests.id('e_asha'), 9)$$) = 'This student already has 8 marks. Give a reason for the change.', 'final marks aren''t replaced without a reason');
select tests.refused($$select public.academic_record_grade(tests.id('g_lab'), tests.id('e_asha'), null, 'excused')$$, 'excusing somebody with marks needs one too');
select tests.refused($$select public.academic_mark_answer(tests.id('att'), tests.id('q_code'), 3)$$, 'and the marks of a question');
select tests.refused($$select public.academic_mark_answer(tests.id('att'), tests.id('q_mcq'), 0)$$, 'also those given automatically');
select tests.refused($$select public.academic_record_grade(tests.id('g_quiz'), tests.id('e_asha'), 5)$$, 'and the total of a quiz');
select tests.refused($$select public.academic_review_submission(s.id, 'reviewed', p_marks => 17) from public.assignment_submissions s join public.assignments a on a.id = s.assignment_id where a.title = 'Counter'$$, 'and of an assignment');
select tests.ok(tests.says($$select public.academic_record_grade(tests.id('g_lab'), tests.id('e_asha'), 8)$$) is null, 'the same marks again are no change');
select public.academic_record_grade(tests.id('g_lab'), tests.id('e_asha'), 9, p_reason => '  Missed a page  ');
select tests.ok(tests.last('grade_entries') @> jsonb_build_object('reason', 'Missed a page', 'actor', tests.val('tara'), 'enrolment_id', tests.val('e_asha'), 'old', '{"marks": 8, "status": "final", "source": "teacher"}'::jsonb, 'new', '{"marks": 9, "status": "final", "source": "teacher"}'::jsonb), 'the log has the old and new marks, the teacher and the reason');
select tests.refused($$select public.academic_record_grade(tests.id('g_lab'), tests.id('e_asha'), 8)$$, 'a reason is for one change only');
select public.academic_mark_answer(tests.id('att'), tests.id('q_code'), 2, 'Second look');
select tests.ok(tests.last('assessment_marks') @> jsonb_build_object('reason', 'Second look', 'question_id', tests.val('q_code'), 'old', '{"marks": 1.5}'::jsonb, 'new', '{"marks": 2}'::jsonb) and tests.last('grade_entries') @> '{"reason": "Second look", "old": {"marks": 3.5, "source": "automatic"}, "new": {"marks": 4}}', 'a question and the total that follows from it are both logged');
select public.academic_record_grade(tests.id('g_quiz'), tests.id('e_asha'), 5, p_reason => 'Question was unclear');
select tests.ok(tests.cell('asha', 'quiz') = 'final 5.00 teacher', 'a teacher can replace the total');
select public.academic_mark_answer(tests.id('att'), tests.id('q_code'), 1, 'Third look');
select tests.ok(tests.cell('asha', 'quiz') = 'final 5.00 teacher', 'which the automatic marks never touch again');
select tests.refused($$select public.academic_use_calculated(tests.id('g_quiz'), tests.id('e_asha'), null)$$, 'unless the teacher asks for it, with a reason');
select public.academic_use_calculated(tests.id('g_quiz'), tests.id('e_asha'), 'Back to the questions');
select tests.ok(tests.cell('asha', 'quiz') = 'final 3.00 automatic', 'then the questions count again');
select public.academic_record_grade(tests.id('g_lab'), tests.id('e_ravi'), null, 'excused', 'Was ill');
select tests.ok(tests.cell('ravi', 'lab') = 'excused' || ' teacher' and (tests.st('ravi') ->> 'max')::numeric = 20, 'excused work is left out');
select public.academic_record_grade(tests.id('g_lab'), tests.id('e_ravi'), 5, p_reason => 'Did it after all');
select tests.refused($$select public.academic_record_grade(tests.id('g_lab'), tests.id('e_ravi'), 11, p_reason => 'More than possible')$$, 'never more than the maximum');
-- Reviewed.
select tests.ok((select reviewed_by = tests.id('tara') from public.grade_entries where grade_item_id = tests.id('g_lab') and enrolment_id = tests.id('e_asha')) and (select reviewed_at is null from public.grade_entries where grade_item_id = tests.id('g_quiz')), 'marks a teacher gives are reviewed, automatic ones are not');
select tests.then_ok($$select public.academic_mark_reviewed(tests.id('g_quiz'), array[tests.id('e_asha')])$$, $$$1 = '1' and (select reviewed_by = tests.id('tara') from public.grade_entries where grade_item_id = tests.id('g_quiz'))$$, 'until somebody says so');
select tests.ok(tests.last('grade_entries') @> '{"old": {"marks": 3, "reviewed": false}, "new": {"marks": 3, "reviewed": true}}', 'which is logged');
select public.academic_mark_answer(tests.id('att'), tests.id('q_code'), 1.5, 'Fourth look');
select tests.ok((select reviewed_at is null from public.grade_entries where grade_item_id = tests.id('g_quiz')), 'marks that change afterwards have to be looked at again');
-- A new version after it was marked.
reset role;
update public.assignments set due_at = now() + interval '1 hour' where title = 'Counter';
set local role authenticated;
select tests.be('asha');
select public.academic_hand_in(id, null, 'Better') from public.assignments where title = 'Counter';
reset role;
-- Inside one transaction now() stands still.
update public.assignment_submissions set submitted_at = now() + interval '1 minute' where assignment_id = (select id from public.assignments where title = 'Counter');
update public.assignments set due_at = now() - interval '1 hour' where title = 'Counter';
set local role authenticated;
select tests.ok(tests.cell('asha', 'counter') = 'final 16.00 teacher new' and not (tests.st('asha') ->> 'complete')::boolean, 'marks for an older version still count, but the new one waits for the teacher');
select tests.be('tara');
select public.academic_review_submission(s.id, 'reviewed') from public.assignment_submissions s join public.assignments a on a.id = s.assignment_id where a.title = 'Counter';

-- ================================================================ final results
select public.academic_save_rules(tests.id('c1'), '{"method": "weighted", "total_marks": 100, "weights": {"assignment": 50, "quiz": 20, "exam": 30}, "passing_marks": 40, "boundaries": [{"grade": "P", "from": 40}, {"grade": "F", "from": 0}]}');
select tests.then_ok($$select public.academic_approve_results(tests.id('c1'), array[tests.id('e_asha'), tests.id('e_ravi')])$$, $$$1::jsonb = '{"approved": 0, "unchanged": 0, "incomplete": 2}'$$, 'a result with open work can''t be approved');
select public.academic_save_rules(tests.id('c1'), '{"method": "weighted", "total_marks": 100, "weights": {"assignment": 50, "quiz": 20, "internal": 30}, "passing_marks": 40, "boundaries": [{"grade": "P", "from": 40}, {"grade": "F", "from": 0}]}');
select public.academic_review_submission(s.id, 'reviewed', p_marks => 24) from public.assignment_submissions s join public.assignments a on a.id = s.assignment_id where a.title = 'FSM';
select tests.ok((tests.st('asha') ->> 'complete')::boolean and (tests.st('asha') ->> 'total')::numeric = 81, 'all marked: 50 x 40/50 + 20 x 3.5/5 + 30 x 9/10 = 81');
select tests.ok((tests.st('ravi') -> 'empty') = '[]' and not (tests.st('ravi') ->> 'complete')::boolean, 'Ravi still has time for some work');
select tests.then_ok($$select public.academic_approve_results(tests.id('c1'), array[tests.id('e_asha'), tests.id('e_ravi')])$$, $$$1::jsonb = '{"approved": 1, "unchanged": 0, "incomplete": 1}'$$, 'whoever is complete is approved');
select tests.then_ok($$select public.academic_approve_results(tests.id('c1'), array[tests.id('e_asha')])$$, $$$1::jsonb ->> 'unchanged' = '1' and (select count(*) = 1 from public.course_results)$$, 'twice changes nothing');
select tests.ok((select total = 81 and grade = 'P' and passed and revision = 1 and approved_by = tests.id('tara') and released_at is null and rules ->> 'method' = 'weighted' and breakdown -> 'cells' -> tests.val('g_counter') ->> 'm' = '16.00' from public.course_results), 'the result keeps its marks and rules');
select public.academic_save_rules(tests.id('c1'), '{"method": "points", "boundaries": [{"grade": "Z", "from": 0}]}');
select public.academic_record_grade(tests.id('g_lab'), tests.id('e_asha'), 10, p_reason => 'Recount');
select tests.ok((select total = 81 and grade = 'P' from public.course_results), 'new marks and new rules don''t touch it');
select tests.then_ok($$select public.academic_gradebook(tests.id('c1'), p_enrolment => tests.id('e_asha'))$$, $$($1::jsonb -> 'rows' -> 0) @> '{"outdated": true, "result": {"total": 81, "revision": 1}}'$$, 'the gradebook says that it is out of date');
select tests.then_ok($$select public.academic_release_results(tests.id('c1'), array[tests.id('e_asha'), tests.id('e_ravi')])$$, $$$1 = '1'$$, 'only approved results can be released');
select tests.ok(tests.says($$select public.academic_approve_results(tests.id('c1'), array[tests.id('e_asha')])$$) = 'A student already has a released result. Give a reason for the correction.', 'a released result is corrected with a reason only');
select public.academic_approve_results(tests.id('c1'), array[tests.id('e_asha')], 'Lab record recounted');
select tests.ok((select string_agg(revision || ':' || total || ':' || coalesce(reason, '-') || ':' || (released_at is not null), ' ' order by revision) from public.course_results) = '1:81.00:-:true 2:82.31:Lab record recounted:false', 'the correction is a second revision, and the first is kept');
reset role;
select tests.refused($$update public.course_results set total = 1 where revision = 1$$, 'not even the owner of the database changes a result');
select tests.refused($$delete from public.course_results$$, 'or deletes one');
select tests.refused($$update public.course_results set released_at = null where revision = 1$$, 'or takes a release back');
select tests.ok((select count(*) = 1 from public.notifications where kind = 'result_released' and user_id = tests.id('asha')), 'the student is told');

-- ================================================================ what a student sees
set local role authenticated;
select tests.be('asha');
select tests.then_ok($$select public.academic_my_performance()$$, $$(select jsonb_array_length($1::jsonb -> 'courses') = 1 and c -> 'so_far' ->> 'percent' is null and c -> 'result' @> '{"total": 81, "grade": "P", "passed": true}' and c::text !~ 'Lab record|Extra|Recount|82.31|src' and not c -> 'so_far' ? 'grade'
  and (select count(*) = 3 and bool_and(i ->> 'marks' is null and i ->> 'state' = 'pending') from jsonb_array_elements(c -> 'items') i) from (select $1::jsonb -> 'courses' -> 0 as c) y)$$, 'before the release: that work waits, the released final result, and no marks, added columns or the correction that waits');
select tests.ok((select count(*) from public.course_results) = 0 and (select count(*) from public.grade_entries) = 0, 'reading the tables shows nothing more');
select tests.be('tara');
insert into public.teacher_feedback (course_id, grade_item_id, enrolment_id, body, kind, file, line, status) values (tests.id('c1'), tests.id('g_counter'), tests.id('e_asha'), 'Use <=', 'code', 'counter.v', 7, 'published'), (tests.id('c1'), tests.id('g_counter'), tests.id('e_asha'), 'DRAFT', 'improvement', null, null, 'draft'), (tests.id('c1'), tests.id('g_fsm'), tests.id('e_asha'), 'LATER', 'resubmission', null, null, 'published');
select tests.refused($$insert into public.teacher_feedback (course_id, grade_item_id, enrolment_id, body, line) values (tests.id('c1'), tests.id('g_counter'), tests.id('e_asha'), 'x', 7)$$, 'only comments on code have a line');
select public.academic_release_grades(tests.id('g_counter')), public.academic_release_grades(tests.id('g_lab'));
select tests.be('asha');
select tests.then_ok($$select public.academic_my_performance(tests.id('c1'))$$, $$(select c -> 'so_far' ->> 'percent' = '86.67' and c::text ~ 'Lab record' and c -> 'feedback' @> '[{"body": "Use <=", "kind": "code", "file": "counter.v", "line": 7}]' and c::text !~ 'DRAFT|LATER|Extra' from (select $1::jsonb -> 'courses' -> 0 as c) y)$$, 'after the release: those marks, 26 of 30, and their feedback; drafts and the rest still not');
select tests.ok((select count(*) from public.grade_entries) = 2 and (select count(*) from public.teacher_feedback) = 1, 'the tables agree');
select tests.ok(public.academic_export_my_data() -> 'results' -> 0 ->> 'total' = '81.00' and (select count(*) = 1 from public.course_grading), 'the result is in "Download my data", and the rules can be read');
create temp table calls as select unnest(array['academic_gradebook(tests.id(''c1''))', 'academic_export_gradebook(tests.id(''c1''))', 'academic_course_analytics(tests.id(''c1''))', 'academic_grade_history(tests.id(''c1''))', 'academic_college_analytics(tests.id(''A''))', 'academic_export_college(tests.id(''A''))',
  'academic_save_rules(tests.id(''c1''), ''{}'')', 'academic_approve_results(tests.id(''c1''), array[tests.id(''e_asha'')])', 'academic_release_results(tests.id(''c1''), array[tests.id(''e_asha'')])', 'academic_mark_reviewed(tests.id(''g_quiz''), array[tests.id(''e_asha'')])', 'academic_use_calculated(tests.id(''g_quiz''), tests.id(''e_asha''), ''Mine'')',
  'academic_record_grade(tests.id(''g_lab''), tests.id(''e_asha''), 10, p_reason => ''Mine'')', 'academic_mark_answer(tests.id(''att''), tests.id(''q_code''), 3, ''Mine'')']) as s;
do $$ declare who text; c text; begin
  foreach who in array array['asha', 'tess', 'tim_b', 'admin_b', 'ta'] loop perform tests.be(who); for c in select s from calls loop perform tests.refused('select public.' || c, who || ' can''t call ' || split_part(c, '(', 1)); end loop; end loop;
end $$;
select tests.be('ravi');
select tests.then_ok($$select public.academic_my_performance()$$, $$$1 !~ 'Use <=|"total": 81|Asha' and (select i ->> 'state' = 'missing' from jsonb_array_elements($1::jsonb -> 'courses' -> 0 -> 'items') i where i ->> 'title' = 'Counter')$$, 'another student sees nothing of it');
select tests.refused($$insert into public.grade_entries (course_id, institution_id, grade_item_id, enrolment_id, marks) values (tests.id('c1'), tests.id('A'), tests.id('g_fsm'), tests.id('e_ravi'), 30)$$, 'nobody writes marks past the functions');
select tests.refused($$insert into public.course_results (course_id, institution_id, enrolment_id, revision, total, total_marks, percent, rules, breakdown) values (tests.id('c1'), tests.id('A'), tests.id('e_ravi'), 1, 100, 100, 100, '{}', '{}')$$, 'or a result');

-- ================================================================ a teacher of one section, departments, colleges
select tests.be('tom');
select tests.then_ok($$select public.academic_gradebook(tests.id('c1'))$$, $$($1::jsonb ->> 'total')::int = 1 and $1::jsonb -> 'rows' -> 0 ->> 'name' = 'Ravi' and not ($1::jsonb ->> 'can_rules')::boolean$$, 'the teacher of section B has the students of section B');
select tests.then_ok($$select public.academic_grade_history(tests.id('c1'))$$, $$$1 !~ 'Asha'$$, 'also in the history');
select tests.then_ok($$select public.academic_course_analytics(tests.id('c1'))$$, $$($1::jsonb ->> 'students')::int = 1 and $1 !~ 'Asha'$$, 'and the analytics');
select tests.then_ok($$select public.academic_export_gradebook(tests.id('c1'))$$, $$($1::jsonb ->> 'total')::int = 1 and $1 !~ 'Asha|@mail'$$, 'and the export');
select tests.ok((select count(*) from public.course_results) = 0, 'and the results');
select tests.refused($$select public.academic_grade_history(tests.id('c1'), tests.id('e_asha'))$$, 'not by the id of a student');
select tests.refused($$select public.academic_approve_results(tests.id('c1'), array[tests.id('e_asha')], 'Mine now')$$, 'or to approve');
select tests.refused($$select public.academic_save_rules(tests.id('c1'), '{}')$$, 'the rules are for the whole course');
select tests.be('hod');
select tests.then_ok($$select public.academic_college_analytics(tests.id('A'))$$, $$($1::jsonb ->> 'courses')::int = 1 and not ($1::jsonb ->> 'whole')::boolean and $1 !~ 'CS1|Computing'$$, 'an administrator of a department gets the courses of the department');
select tests.then_ok($$select public.academic_export_college(tests.id('A'))$$, $$$1 !~ 'CS1|Meera'$$, 'also in the export');
select tests.be('admin');
select tests.then_ok($$select public.academic_college_analytics(tests.id('A'))$$, $$$1::jsonb @> '{"students": 3, "courses": 2, "teachers": 3, "whole": true}' and $1 !~ 'Other' and $1::jsonb -> 'work' -> 'assignment' = '[2, 4]' and $1::jsonb -> 'work' -> 'quiz' = '[1, 2]' and jsonb_array_length($1::jsonb -> 'departments') = 2 and jsonb_array_length($1::jsonb -> 'weeks') = 12$$,
  'an administrator of the college gets all of it: 3 students, 3 teachers, 2 of 4 assignments and 1 of 2 quizzes handed in');
select tests.ok((select sum((w ->> 'assignment')::int) = 3 and sum((w ->> 'quiz')::int) = 1 from jsonb_array_elements(public.academic_college_analytics(tests.id('A')) -> 'weeks') w), 'three versions and a quiz were handed in, this week');
select tests.then_ok($$select public.academic_export_college(tests.id('A'))$$, $$(select count(*) = 3 from jsonb_array_elements($1::jsonb -> 'results')) and $1::jsonb -> 'results' @> '[{"name": "Asha", "result": {"revision": 2, "released_at": null}}, {"name": "Ravi", "result": null}]' and $1 !~ '@'$$, 'the export marks results that aren''t released, and has no addresses');
select tests.ok(tests.last('grade_export') @> jsonb_build_object('actor', tests.val('admin'), 'new', '{"what": "college", "students": 3}'::jsonb), 'an export is logged');
select tests.refused($$select public.academic_college_analytics(tests.id('B'))$$, 'another college is closed');
select tests.refused($$select public.academic_college_analytics(null)$$, 'and no college');

-- ================================================================ history and analytics
select tests.be('tara');
select tests.then_ok($$select public.academic_grade_history(tests.id('c1'), tests.id('e_asha'), tests.id('g_quiz'), null, 200)$$, $$$1::jsonb @> '[{"reason": "Question was unclear", "actor": "You", "student": "Asha", "item": "Quiz 1", "old": {"marks": 4}, "new": {"marks": 5}}, {"question": "Write an AND gate.", "old": {"marks": 1.5}, "new": {"marks": 2}}]'
  and (select count(*) = 1 from jsonb_array_elements($1::jsonb) h where h ->> 'action' = 'insert' and h ->> 'entity' = 'grade_entries' and h ->> 'actor' is null)$$, 'the history of a cell: made automatically, then changed by a teacher with a reason');
select tests.then_ok($$select public.academic_grade_history(tests.id('c1'), null, null, null, 200)$$, $$(select array['grade_entries', 'assessment_marks', 'grade_items', 'course_grading', 'course_results'] <@ array_agg(h ->> 'entity') from jsonb_array_elements($1::jsonb) h)
  and $1::jsonb @> '[{"entity": "course_results", "reason": "Lab record recounted"}, {"entity": "grade_items", "item": "Counter", "old": {"released_at": null}}]'$$, 'and of the course: releases, rules, results and corrections');
select tests.ok((select count(*) from public.academic_audit_log) = 0, 'the log itself is for administrators');
select tests.then_ok($$select public.academic_course_analytics(tests.id('c1'))$$, $$(select a @> '{"students": 2, "taking_part": 1, "with_marks": 2}' and a -> 'kinds' -> 'assignment' @> '{"expected": 4, "done": 2, "students": 1, "average": 80}' and a -> 'kinds' -> 'quiz' @> '{"expected": 2, "done": 1, "average": 70}'
  and a -> 'average' = to_jsonb(round(((tests.st('asha') ->> 'percent')::numeric + (tests.st('ravi') ->> 'percent')::numeric) / 2, 2)) and (select sum(b::int) = 2 from jsonb_array_elements_text(a -> 'bands') b) from (select $1::jsonb as a) y)$$, 'participation and averages are those of the gradebook');
select tests.then_ok($$select public.academic_course_analytics(tests.id('c1'))$$, $$(select a -> 'questions' @> '[{"prompt": "Write an AND gate.", "percent": 50, "answers": 1, "full_marks": 0}, {"prompt": "Which gate?", "percent": 100, "full_marks": 1}]' and a -> 'topics' @> '[{"name": "Counters", "percent": 80}, {"name": "Gates", "percent": 100}, {"subject": "rtl_design", "percent": 50}]'
  and (select i -> 'bands' = '[0, 0, 0, 0, 0, 0, 0, 0, 1, 0]' and i @> '{"missing": 1, "marked": 1, "average": 80}' from jsonb_array_elements(a -> 'items') i where i ->> 'title' = 'Counter') and jsonb_array_length(a -> 'support') = 1 and a -> 'support' @> '[{"name": "Ravi", "missing": 1, "nothing": true}]' from (select $1::jsonb as a) y)$$, 'questions, topics, distribution and who needs support');
select tests.then_ok($$select public.academic_course_analytics(tests.id('c1'), tests.id('s2'))$$, $$($1::jsonb ->> 'students')::int = 1$$, 'for one section');
select tests.then_ok($$select public.academic_export_gradebook(tests.id('c1'), tests.id('s1'))$$, $$(select jsonb_array_length(a -> 'rows') = 1 and a -> 'rows' -> 0 -> 'total' = tests.st('asha') -> 'total' and $1 !~ '@mail|Ravi|Zoya' from (select $1::jsonb as a) y)$$, 'the export has the same totals as the gradebook, for the chosen section, without addresses');

-- ================================================================ not for visitors
reset role;
select tests.ok(not exists (select 1 from pg_proc p, unnest(array['anon', 'authenticated']) r where p.pronamespace = 'private'::regnamespace and has_function_privilege(r, p.oid, 'execute')), 'nobody can call the private functions');
select tests.ok(not exists (select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like 'academic%' and has_function_privilege('anon', p.oid, 'execute') and p.proname in ('academic_gradebook', 'academic_export_gradebook', 'academic_my_performance', 'academic_record_grade', 'academic_mark_answer', 'academic_review_submission', 'academic_college_analytics')), 'visitors can call none of this');
select tests.ok(not exists (select 1 from unnest(array['anon', 'authenticated']) r, unnest(array['course_grading', 'course_results']) t where has_any_column_privilege(r, 'public.' || t, 'insert, update') or has_table_privilege(r, 'public.' || t, 'delete')), 'rules and results are written by functions only');
set local role authenticated;
select tests.be('asha');
select public.delete_my_account();
select tests.be('tara');
select public.delete_my_account();
reset role;
select tests.ok((select count(*) = 2 and bool_and(approved_by is null) from public.course_results) and (select count(*) > 0 from public.grade_entries), 'student and teacher can delete their accounts; the college keeps marks and results');
rollback;
