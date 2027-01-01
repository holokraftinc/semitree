-- The academic platform as a whole (Phase 9, docs/PRODUCTION_READINESS.md). Not one feature after the other, as 021 to 028, but every function and every table:
--   1. rules that hold for the whole schema: access rules on every table, no open functions, indexes behind foreign keys;
--   2. a college with everything in it, and nine people who call EVERY academic function with its ids and read, change and delete in EVERY table.
-- New functions and tables are found by themselves. A parameter this file doesn't know makes it fail, so that nobody forgets to add it.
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

insert into tests.kv select who, ('00000000-0000-4000-8000-0000000029' || lpad(to_hex(n), 2, '0'))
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


-- ================================================================ a college with everything in it
-- ALPHA7: belongs to college A. SECRET: answers, private tests and solutions. PRIVATE: about Asha, not released or nobody else's business.
update public.institutions set name = 'ALPHA7 College', status_note = 'ALPHA7 note' where id = tests.id('A');
update public.departments set name = 'ALPHA7 ' || name where institution_id = tests.id('A');
update public.academic_terms set name = 'ALPHA7 ' || name where institution_id = tests.id('A');
update public.courses set title = 'ALPHA7 ' || title, description = 'ALPHA7' where institution_id = tests.id('A');
update public.institution_memberships set display_name = 'ALPHA7 ' || display_name where institution_id = tests.id('A');
insert into public.institution_contacts (institution_id, official_email, contact_name, contact_email) values (tests.id('A'), 'alpha7-office@a.test', 'ALPHA7 Office', 'alpha7@a.test') on conflict (institution_id) do update set official_email = excluded.official_email;
set local role authenticated;
select tests.be('admin');
select tests.put('invitation_link', public.academic_create_invitation(tests.id('A'), 'alpha7-invited@mail.test', 'faculty', p_display_name => 'ALPHA7 Ina')::text);
select tests.be('tara');
insert into public.course_topics (course_id, title, status) values (tests.id('c1'), 'ALPHA7 Counters', 'published') returning tests.keep('topic', id);
insert into public.course_resources (course_id, title, url, kind, status) values (tests.id('c1'), 'ALPHA7 Notes', 'https://example.org/ALPHA7', 'link', 'published') returning tests.keep('resource', id);
insert into public.course_announcements (course_id, title, body, status) values (tests.id('c1'), 'ALPHA7 News', 'ALPHA7', 'published');
select tests.put('join_code', public.academic_create_join_code(tests.id('c1'), tests.id('s1')));
insert into public.question_banks (course_id, name) values (tests.id('c1'), 'ALPHA7 bank') returning tests.keep('bank', id);
select tests.keep('q_mcq', (public.academic_save_question(tests.id('bank'), null, tests.q('mcq', 'ALPHA7 Which gate?', '{"options": ["AND", "OR"]}', '{"answer": 1, "explanation": "SECRET why"}')) ->> 'id')::uuid),
       tests.keep('q_text', (public.academic_save_question(tests.id('bank'), null, tests.q('text', 'ALPHA7 Name the edge.', '{}', '{"answer": "SECRET rising", "accepted": ["SECRET posedge"]}')) ->> 'id')::uuid);
-- An assignment with private tests.
insert into public.assignments (course_id, title, type_id, instructions, top_module, ports, max_marks, max_versions, status, due_at, starter_files) values
  (tests.id('c1'), 'ALPHA7 Adder', 'write_module', 'ALPHA7 add', 'adder', '[{"name": "y", "direction": "output", "width": 1}]', 20, 3, 'published', now() + interval '1 day', '{"adder.v": "module adder(output y); endmodule"}') returning tests.keep('assignment', id);
insert into public.assignment_materials (assignment_id, hidden_files, solution_files, test_cases, answer_key, marking_notes) values (tests.id('assignment'), '{"tb.v": "module SECRET_TB; endmodule"}', '{"adder.v": "// SECRET solution"}',
  '[{"name": "SECRET case", "testbench": "tb.v", "expected": "SECRET 1", "marks": 20}]', 'SECRET key', 'SECRET marking');
-- An examination with a section of questions and one with a coding task.
select tests.put('exam_data', jsonb_build_object('kind', 'exam', 'exam_type', 'combined', 'title', 'ALPHA7 Midterm', 'section_ids', jsonb_build_array(tests.id('s1'), tests.id('s2')),
  'opens_at', now() - interval '5 minutes', 'closes_at', now() + interval '4 hours', 'duration_minutes', 60, 'max_attempts', 2, 'release_level', 'explanations',
  'parts', jsonb_build_array(tests.part('pa', 1, 'ALPHA7 Choices'), tests.part('pd', 2, 'ALPHA7 RTL')),
  'items', jsonb_build_array(tests.q_in('mcq', 2, 1, 'pa'), tests.q_in('text', 3, 2, 'pa')), 'pools', '[]'::jsonb)::text);
select tests.keep('exam', public.academic_save_quiz(tests.id('c1'), null, tests.val('exam_data')::jsonb));
insert into public.assignments (course_id, exam_id, part_id, exam_position, title, type_id, instructions, top_module, ports, max_marks) values
  (tests.id('c1'), tests.id('exam'), tests.id('pd'), 1, 'ALPHA7 Counter', 'write_module', 'ALPHA7 count', 'counter', '[{"name": "q", "direction": "output", "width": 4}]', 10) returning tests.keep('task', id);
insert into public.assignment_materials (assignment_id, hidden_files, solution_files, test_cases) values (tests.id('task'), '{"tb.v": "module SECRET_TB; endmodule"}', '{"counter.v": "// SECRET solution"}', '[{"name": "SECRET case", "testbench": "tb.v", "expected": "SECRET 1", "marks": 10}]');
select public.academic_save_quiz(tests.id('c1'), tests.id('exam'), tests.val('exam_data')::jsonb || '{"status": "published"}');
-- The worker has tried both solutions.
select public.academic_check_solution(tests.id('assignment')), public.academic_check_solution(tests.id('task'));
reset role;
select tests.claim('j1'); select tests.answer('j1', tests.ran('SECRET 1'));
select tests.claim('j2'); select tests.answer('j2', tests.ran('SECRET 1'));
set local role authenticated;
select public.academic_save_grading(tests.id('assignment'), '{"enabled": true, "show_results": "released"}'), public.academic_save_grading(tests.id('task'), '{"enabled": true}');
-- Asha does it all.
select tests.be('asha');
select tests.keep('design', (public.academic_start_assignment(tests.id('assignment')) ->> 'design_id')::uuid);
update public.chip_lab_designs set files = '{"adder.v": "module adder(output y); /* PRIVATE code */ endmodule"}' where id = tests.id('design');
select public.academic_hand_in(tests.id('assignment'), (tests.design(tests.id('design'))).revision);
select tests.keep('att', (public.academic_start_attempt(tests.id('exam')) ->> 'attempt_id')::uuid);
select public.academic_save_answers(tests.id('att'), jsonb_build_object(tests.id('q_mcq'), 1, tests.id('q_text'), 'PRIVATE answer'));
select public.academic_submit_attempt(tests.id('att'));
reset role;
select tests.claim('j3'); select tests.answer('j3', tests.ran('SECRET 1'));
select tests.keep('submission', s.id), tests.keep('version', v.id) from public.assignment_submissions s join public.submission_versions v on v.submission_id = s.id where s.assignment_id = tests.id('assignment');
select tests.keep('grade_item', id) from public.grade_items where assignment_id = tests.id('assignment');
select tests.keep('staff', id) from public.course_staff where membership_id = tests.id('m_tara');
select tests.keep('invitation', id) from public.institution_invitations where email = 'alpha7-invited@mail.test';
select tests.keep('code', id) from public.course_join_codes limit 1;
set local role authenticated;
select tests.be('tara');
insert into public.teacher_feedback (course_id, enrolment_id, grade_item_id, submission_version_id, body, status) values (tests.id('c1'), tests.id('e_asha'), tests.id('grade_item'), tests.id('version'), 'PRIVATE feedback', 'published');
reset role;
insert into storage.objects (bucket_id, name, owner) select b.id, case b.id when 'course-files' then tests.id('c1')::text when 'question-images' then tests.id('bank')::text when 'institution-logos' then tests.id('A')::text else tests.id('asha')::text end || '/ALPHA7-PRIVATE.bin', tests.id('asha') from storage.buckets b where not b.public;

-- ================================================================ 1. the whole schema
select tests.ok(not exists (select 1 from pg_class where relnamespace = 'public'::regnamespace and relkind in ('r', 'p') and not relrowsecurity), 'every table has access rules');
select tests.ok((select array_agg(relname::text order by relname) from pg_class c where relnamespace = 'public'::regnamespace and relkind = 'r' and not exists (select 1 from pg_policy p where p.polrelid = c.oid))
  = array['assignment_grading', 'evaluation_configs', 'evaluation_jobs', 'evaluation_log', 'quiz_answer_keys', 'submission_evaluations'], 'tables without a rule are closed to everybody, on purpose: answer keys and the evaluation');
select tests.ok(not exists (select 1 from information_schema.role_table_grants where table_schema = 'public' and grantee in ('anon', 'PUBLIC') and (privilege_type <> 'SELECT' or table_name not in ('learning_paths', 'lessons', 'project_templates'))), 'a visitor can read three tables of public content and change none');
select tests.ok(not exists (select 1 from pg_proc p where pronamespace in ('public'::regnamespace, 'private'::regnamespace) and not exists (select 1 from unnest(coalesce(proconfig, '{}')) x where x like 'search_path=%')), 'every function has a fixed search path');
select tests.ok((select array_agg(distinct proname::text order by proname::text) from pg_proc where pronamespace = 'public'::regnamespace and prosecdef and has_function_privilege('anon', oid, 'execute'))
  = array['academic_open_invitation', 'evaluation_worker_claim', 'evaluation_worker_complete', 'evaluation_worker_fail', 'evaluation_worker_heartbeat', 'get_chip_lab_share', 'get_public_profile', 'get_shared_exploration', 'is_shared_thumbnail', 'list_public_explorations'],
  'a visitor can call the functions that are meant for it: public content, an invitation, and the worker''s, which ask for its token');
select tests.ok(not exists (select 1 from pg_proc where pronamespace = 'private'::regnamespace and has_schema_privilege('authenticated', 'private', 'usage') and has_function_privilege('authenticated', oid, 'execute')) and not has_schema_privilege('anon', 'private', 'usage'), 'functions in private can''t be called from outside');
select tests.ok((select array_agg(proname::text order by proname::text) from pg_proc where pronamespace = 'public'::regnamespace and proname like 'academic\_%' and prorettype <> 'trigger'::regtype and not has_function_privilege('authenticated', oid, 'execute')) = array['academic_mail_invitations', 'academic_mail_invitations_failed', 'academic_mail_notices', 'academic_mail_notices_failed'], 'the four functions of the email service are closed to everybody signed in');
select tests.ok(not exists (select 1 from pg_class c where relnamespace = 'public'::regnamespace and relkind in ('v', 'm') and not coalesce(reloptions, '{}') @> '{security_invoker=true}'), 'views follow the rules of their tables');
select tests.ok(not exists (select 1 from pg_policy where coalesce(pg_get_expr(polqual, polrelid), '') || coalesce(pg_get_expr(polwithcheck, polrelid), '') ~* 'user_meta_?data'), 'no rule trusts what people can write about themselves in their account');
select tests.ok(not exists (select 1 from pg_constraint where not convalidated), 'every constraint was checked against the data');
-- Deleting or joining must not read a whole table. institution_id alone isn't enough: a table can be one college.
select tests.ok(x is null, 'an index stands behind every foreign key' || coalesce(', but not ' || x, '')) from (select string_agg(conrelid::regclass || '.' || conname, ', ') as x from pg_constraint c where contype = 'f' and connamespace in ('public'::regnamespace, 'private'::regnamespace)
    and not exists (select 1 from pg_index i where i.indrelid = c.conrelid and (i.indpred is null or pg_get_expr(i.indpred, i.indrelid) ~ '^\(\w+ IS NOT NULL\)$') and i.indkey[0] = any (c.conkey)
      and (cardinality(c.conkey) = 1 or i.indkey[1] = any (c.conkey) or (select attname from pg_attribute where attrelid = c.conrelid and attnum = i.indkey[0]) <> 'institution_id'))) t;
select tests.ok(not exists (select 1 from storage.buckets where public and id not in ('avatars', 'model-assets')) and not exists (select 1 from storage.buckets where file_size_limit is null or allowed_mime_types is null), 'only profile pictures and the site''s own models are public files, and every bucket limits size and type');

-- ================================================================ 2. everybody tries everything
-- The ids somebody guessed, copied from a link, or was sent by a friend: all of college A.
create function tests.arg(p_func text, p_name text, p_type regtype) returns text language plpgsql as $$
declare k text;
begin
  if p_type in ('uuid'::regtype, 'uuid[]'::regtype) then
    k := case p_name when 'p_course' then 'c1' when 'p_section' then 's1' when 'p_institution' then 'A' when 'p_department' then 'ece' when 'p_term' then 'term' when 'p_assignment' then 'assignment' when 'p_task' then 'task'
      when 'p_quiz' then 'exam' when 'p_exam' then 'exam' when 'p_assessment' then 'exam' when 'p_attempt' then 'att' when 'p_part' then 'pd' when 'p_bank' then 'bank' when 'p_question' then 'q_mcq' when 'p_enrolment' then 'e_asha'
      when 'p_membership' then 'm_asha' when 'p_staff' then 'staff' when 'p_submission' then 'submission' when 'p_version' then 'version' when 'p_grade_item' then 'grade_item' when 'p_resource' then 'resource'
      when 'p_invitation' then 'invitation' when 'p_code_id' then 'code' when 'p_design' then 'design' when 'p_owner' then 'asha'
      when 'p_enrolments' then 'e_asha' when 'p_memberships' then 'm_asha' when 'p_questions' then 'q_mcq' when 'p_topics' then 'topic' end;
    if k is null then raise exception 'FAIL: % has the new parameter %. Add it to tests.arg().', p_func, p_name; end if;
    return quote_literal(case when p_type = 'uuid'::regtype then tests.val(k) else '{' || tests.val(k) || '}' end);
  end if;
  return case
    when p_type = 'boolean'::regtype then 'true'
    when p_type in ('integer'::regtype, 'numeric'::regtype) then case p_name when 'p_limit' then '100' when 'p_offset' then '0' when 'p_revision' then '2' when 'p_max_uses' then 'null' else '1' end
    when p_type not in ('text'::regtype, 'text[]'::regtype, 'jsonb'::regtype) then 'null'
    when p_name in ('p_search', 'p_academic_year', 'p_state', 'p_roles') then 'null'
    else quote_literal(case p_name
      when 'p_kind' then 'exam'
      when 'p_status' then case when p_func = 'academic_review_institution' then 'suspended' when p_func = 'academic_review_submission' then 'reviewed' when p_func = 'academic_record_grade' then 'final' when p_func like '%update_enrolment%' then 'withdrawn' else 'active' end
      when 'p_role' then case p_func when 'academic_course_directory' then 'student' when 'academic_assign_staff' then 'instructor' when 'academic_add_role' then 'faculty' else 'institution_admin' end
      when 'p_permissions' then '{grade}' when 'p_capability' then 'grade' when 'p_lines' then '{E1}' when 'p_email' then 'intruder@mail.test' when 'p_admin' then 'applicant' when 'p_path' then tests.val('c1') || '/x.pdf'
      when 'p_rules' then '{"method": "points", "total_marks": 50}' when 'p_settings' then '{"enabled": false}' when 'p_rows' then '[{"email": "new@mail.test", "name": "New", "roll_number": "N1"}]'
      when 'p_pool' then format('{"bank_id": "%s"}', tests.val('bank')) when 'p_answers' then format('{"%s": "changed later"}', tests.val('q_text')) when 'p_events' then '[{"kind": "left", "seconds": 4}]'
      when 'p_data' then case p_func when 'academic_save_question' then '{"kind": "true-false", "prompt": "Mine", "body": {}, "key": {"answer": true}}' else '{"title": "Mine", "status": "draft"}' end
      else case p_type when 'jsonb'::regtype then '{}' when 'text[]'::regtype then '{abc}' else 'abc' end end) end;
end $$;
-- Every row of college A, except what belongs to the caller's own enrolment.
create function tests.state(p_own uuid) returns text language plpgsql security definer as $$
declare t record; part text; total text := '';
begin
  for t in select c.relname, exists (select 1 from pg_attribute a where a.attrelid = c.oid and a.attname = 'enrolment_id' and not attisdropped) as enrolled, exists (select 1 from pg_attribute a where a.attrelid = c.oid and a.attname = 'institution_id' and not attisdropped) as tenant
             from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and c.relname ~ '^(institution|academic_term|department|course|assign|assess|submission|question_bank|bank_|grade_|teacher_feedback|attempt_|evaluation)' order by 1 loop
    execute format('select md5(coalesce(string_agg(x::text, %L order by x::text), %L)) from public.%I x where %s and %s', ',', '', t.relname,
      case when t.tenant then 'institution_id is not distinct from ' || quote_literal(tests.id('A')) when t.relname = 'institutions' then 'id = ' || quote_literal(tests.id('A')) else 'true' end,
      case when t.enrolled then 'enrolment_id is distinct from ' || quote_nullable(p_own) else 'true' end) into part;
    total := total || t.relname || ' ' || part || ' ';
  end loop;
  return total || coalesce((select md5(string_agg(p::text, ',' order by p::text)) from private.platform_admins p), '');
end $$;
create function tests.as_(p_who text) returns void language plpgsql as $$
begin
  if p_who = 'anon' then perform set_config('request.jwt.claims', '{"role": "anon"}', true); else perform tests.be(p_who); end if;
end $$;
-- Calls every function as this person. p_never: what may not come back. p_may: functions with which this person may change something of their own.
create function tests.calls(p_who text, p_never text, p_may text[] default '{}') returns void language plpgsql as $$
declare f record; stmt text; got text; n integer := 0; was text; own uuid := (select v::uuid from tests.kv where k = 'e_' || p_who and p_who <> 'asha'); answered text[] := '{}'; r text := case when p_who = 'anon' then 'anon' else 'authenticated' end;
begin
  perform tests.as_(p_who);
  was := tests.state(own);
  for f in select p.proname::text as name, (select coalesce(string_agg(format('%I => %s', a.n, tests.arg(p.proname::text, a.n, a.t)), ', '), '') from unnest(p.proargnames[1:p.pronargs], p.proargtypes::oid[]::regtype[]) a (n, t)) as args
             from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like 'academic\_%' and p.prorettype <> 'trigger'::regtype and has_function_privilege('authenticated', p.oid, 'execute') order by p.proname loop
    n := n + 1; got := null;
    stmt := format('select string_agg(x::text, %L) from public.%I(%s) x', ' ', f.name, f.args);
    begin
      execute format('set local role %I', r);
      execute stmt into got;
      reset role;
      if got ~ p_never then raise exception 'FAIL: % got from %: %', p_who, f.name, substr(got, greatest(1, regexp_instr(got, p_never) - 200), 500) using errcode = 'P0099'; end if;
      if not f.name = any (p_may) and tests.state(own) <> was then raise exception 'FAIL: % changed something with %', p_who, stmt using errcode = 'P0099'; end if;
      if coalesce(got, '') not in ('', 'f', '[]', 'null', '()') then answered := answered || f.name; end if;
      raise exception 'undo' using errcode = 'P0098';
    exception when sqlstate 'P0099' then raise; when undefined_function or syntax_error or undefined_column or undefined_table or ambiguous_function then raise exception 'FAIL: % is broken or called wrongly: %', stmt, sqlerrm; when others then null;
    end;
  end loop;
  perform tests.ok(tests.state(own) = was, format('%s called %s functions with the ids of college A; answers came from: %s', p_who, n, coalesce(nullif(array_to_string(answered, ', '), ''), 'none')));
end $$;
-- Reads, changes and deletes in every table as this person.
create function tests.tables(p_who text, p_never text) returns void language plpgsql as $$
declare t record; got text; hit bigint; n integer := 0; r text := case when p_who = 'anon' then 'anon' else 'authenticated' end; what text;
begin
  perform tests.as_(p_who);
  for t in select c.relname, (select string_agg(format('%I', a.attname), ', ' order by attnum) from pg_attribute a where a.attrelid = c.oid and attnum > 0 and not attisdropped and has_column_privilege(r, c.oid, a.attnum, 'select')) as readable,
                  (select format('%I', a.attname) from pg_attribute a where a.attrelid = c.oid and attnum > 0 and not attisdropped and has_column_privilege(r, c.oid, a.attnum, 'update') limit 1) as writable,
                  (select a.attname from pg_attribute a where a.attrelid = c.oid and not attisdropped and a.attname = case c.relname when 'institutions' then 'id' else 'institution_id' end) as tenant
             from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'v') order by 1 loop
    n := n + 1;
    if t.readable is not null then
      execute format('set local role %I', r);
      execute format('select string_agg(row(%s)::text, %L) from public.%I', t.readable, ' ', t.relname) into got;
      reset role;
      if got ~ p_never then raise exception 'FAIL: % reads in %: %', p_who, t.relname, substr(got, greatest(1, regexp_instr(got, p_never) - 200), 500); end if;
    end if;
    continue when t.tenant is null or t.relname = 'notifications';
    foreach what in array array[format('delete from public.%I where %I = %L', t.relname, t.tenant, tests.val('A'))] || case when t.writable is not null then array[format('update public.%I set %s = %s where %I = %L', t.relname, t.writable, t.writable, t.tenant, tests.val('A'))] else '{}' end loop
      begin
        execute format('set local role %I', r);
        execute what;
        get diagnostics hit = row_count;
        reset role;
        if hit > 0 then raise exception 'FAIL: % could: %', p_who, what using errcode = 'P0099'; end if;
      exception when sqlstate 'P0099' then raise; when insufficient_privilege or check_violation or foreign_key_violation then null; end;
    end loop;
  end loop;
  raise notice 'ok - % read % tables and could change nothing of college A in them', p_who, n;
end $$;

-- Strangers: nothing of the college at all. They belong to another college, to none (whatever their account says about itself), or aren't signed in.
insert into tests.kv values ('nobody', '00000000-0000-4000-8000-0000000029ff');
insert into auth.users (id, email, raw_user_meta_data, email_confirmed_at) values (tests.id('nobody'), 'nobody@mail.test', jsonb_build_object('role', 'institution_admin', 'institution_id', tests.id('A')), now());
select tests.calls(w, 'ALPHA7|alpha7|SECRET|PRIVATE') from unnest(array['anon', 'nobody', 'sam_b', 'tim_b', 'admin_b']) w;
select tests.tables(w, 'ALPHA7|alpha7|SECRET|PRIVATE') from unnest(array['anon', 'nobody', 'sam_b', 'tim_b', 'admin_b']) w;
-- Of the same college, but a student and a teacher of other courses.
select tests.calls('meera', 'SECRET|PRIVATE|alpha7'); select tests.tables('meera', 'SECRET|PRIVATE|alpha7');
select tests.calls('tess', 'SECRET|PRIVATE|alpha7', array['academic_create_course']);
-- Another student of the course: no answers and tests, and nothing of Asha's.
select tests.calls('ravi', 'SECRET|PRIVATE|alpha7'); select tests.tables('ravi', 'SECRET|PRIVATE|alpha7');
-- Asha with her own ids. Her own rows are watched too: she can hand in again, begin her second attempt, tick off a material, and submitting
-- or saving too late is noted; nothing else changes. Her work is hers to read; the answers, the tests and the teacher's words before the release aren't.
select tests.calls('asha', 'SECRET|PRIVATE feedback|alpha7', array['academic_hand_in', 'academic_submit_assignment', 'academic_start_attempt', 'academic_mark_resource', 'academic_submit_attempt', 'academic_save_answers']); select tests.tables('asha', 'SECRET|PRIVATE feedback|alpha7');
set local role authenticated;
select tests.be('asha');
do $$ begin perform public.academic_submit_attempt(tests.id('att'), jsonb_build_object(tests.id('q_text'), 'changed later')); exception when others then null; end $$;
do $$ begin perform public.academic_save_answers(tests.id('att'), jsonb_build_object(tests.id('q_text'), 'changed later')); exception when others then null; end $$;
select tests.ok((select response = '"PRIVATE answer"' from public.assessment_answers where question_id = tests.id('q_text')), 'answers that were handed in can''t be changed any more');
reset role;
-- Files: the same, in every private bucket. Members see their college's logo.
do $$
declare who text; seen text;
begin
  foreach who in array array['anon', 'nobody', 'sam_b', 'tim_b', 'admin_b', 'meera', 'ravi'] loop
    perform tests.as_(who);
    execute format('set local role %I', case when who = 'anon' then 'anon' else 'authenticated' end);
    select string_agg(bucket_id || '/' || name, ', ') into seen from storage.objects where name like '%ALPHA7-PRIVATE%' and not (bucket_id = 'institution-logos' and who in ('meera', 'ravi'));
    reset role;
    perform tests.ok(seen is null, who || ' sees no private file' || coalesce(', but ' || seen, ''));
  end loop;
end $$;
-- And the proof that there was something to find: the teacher does get all that.
set local role authenticated;
select tests.be('tara');
select tests.ok(public.academic_review_exam(tests.id('att'))::text ~ 'PRIVATE answer' and public.academic_review_exam(tests.id('att'))::text ~ 'SECRET' and (select string_agg(x::text, '') from public.teacher_feedback x) ~ 'PRIVATE feedback' and (select string_agg(x::text, '') from public.assignment_materials x) ~ 'SECRET solution' and public.academic_evaluations(tests.id('submission'))::text ~ 'SECRET',
  'the teacher of the course reads the answers, the keys, the tests and the feedback that the others were refused');
reset role;

-- A deleted account takes its address and name off the invitation it accepted; the college keeps the row and the roll number.
insert into public.institution_invitations (institution_id, email, role, display_name, roll_number, status, membership_id)
select m.institution_id, 'asha.private@college.test', m.role, 'Asha Private', m.roll_number, 'accepted', m.id from public.institution_memberships m where m.user_id = tests.id('asha') limit 1;
insert into tests.kv select 'deleted_invitation', id::text from public.institution_invitations where email = 'asha.private@college.test';
set local role authenticated;
select tests.be('asha');
select tests.ok(public.academic_export_my_data() ->> 'format' = 'semitree.academic-export' and jsonb_array_length(public.academic_export_my_data() -> 'memberships') >= 1, 'a student can download the college records');
select public.delete_my_account();
reset role;
select tests.ok((select email = 'deleted-' || id || '@account.invalid' and display_name is null from public.institution_invitations where id = tests.id('deleted_invitation'))
                and not exists (select 1 from public.institution_memberships where display_name ilike '%asha%') and exists (select 1 from public.grade_entries), 'after deleting an account the college has no name or address of it, but still the marks');
rollback;
