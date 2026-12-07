-- Phase 8 checks: course content, answer keys, server-side grading, private projects and notes, storage.
-- Runs after the seed (supabase/seed/course_content.sql) in one transaction that is rolled back.
\set ON_ERROR_STOP 1
set client_min_messages = notice;
begin;
create schema tests;
grant usage on schema tests to anon, authenticated;

insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-4000-8000-0000000000a5', 'asha5@example.test', '{"full_name": "Asha K"}'),
  ('00000000-0000-4000-8000-0000000000b5', 'ravi5@example.test', '{"full_name": "Ravi M"}');

create function tests.ok(cond boolean, what text) returns void language plpgsql as $$
begin
  if cond is not true then raise exception 'FAIL: %', what; end if;
  raise notice 'ok - %', what;
end $$;
grant execute on function tests.ok(boolean, text) to anon, authenticated;

create function tests.refused(stmt text, what text) returns void language plpgsql as $$
begin
  begin
    execute stmt;
  exception when insufficient_privilege or check_violation or unique_violation or not_null_violation or foreign_key_violation or raise_exception then
    if sqlerrm like 'FAIL:%' then raise; end if;
    raise notice 'ok - % (refused: %)', what, sqlstate;
    return;
  end;
  raise exception 'FAIL: % (statement was allowed)', what;
end $$;
grant execute on function tests.refused(text, text) to anon, authenticated;
create function tests.blocked(stmt text, what text) returns void language plpgsql as $$
declare n bigint;
begin
  begin
    execute stmt;
    get diagnostics n = row_count;
  exception when insufficient_privilege or check_violation or unique_violation or not_null_violation or foreign_key_violation or raise_exception or invalid_text_representation then
    if sqlerrm like 'FAIL:%' then raise; end if;
    raise notice 'ok - % (refused: %)', what, sqlstate;
    return;
  end;
  if n > 0 then raise exception 'FAIL: % (changed % rows)', what, n; end if;
  raise notice 'ok - % (changed no rows)', what;
end $$;
grant execute on function tests.blocked(text, text) to anon, authenticated;

-- Fixtures (as the owner of the database): a quiz with every question kind, and an unpublished draft.
insert into public.quizzes (id, title, difficulty, questions, published, visibility) values
  ('t-all', 'All kinds', 'medium', '[{"id":"q1","kind":"mcq","prompt":"p","options":["a","b"]}]', true, 'public'),
  ('t-draft', 'Draft', 'medium', '[]', false, 'public');
insert into public.quiz_answer_keys (quiz_id, keys) values
  ('t-all', '{
    "q1": {"kind":"mcq","answer":1,"explanation":"b is right"},
    "q2": {"kind":"true-false","answer":false,"explanation":"no"},
    "q3": {"kind":"identify","answer":["gate","oxide"],"explanation":"x"},
    "q4": {"kind":"order","answer":["a","b","c"],"explanation":"x"},
    "q5": {"kind":"match","answer":{"ALU":"math","L3":"cache"},"explanation":"x"},
    "q6": {"kind":"logic","answer":1,"explanation":"x"},
    "q7": {"kind":"calculation","answer":10.5,"tolerance":0.5,"explanation":"x"},
    "q8": {"kind":"model","answer":["fin","fin-1"],"explanation":"x"}
  }'),
  ('t-draft', '{"q1": {"kind":"mcq","answer":0,"explanation":"x"}}');
insert into public.project_templates (id, title, published, visibility) values ('t-pub', 'Published', true, 'public'), ('t-hidden', 'Hidden', false, 'public');
insert into public.learning_paths (id, title, published) values ('t-path', 'Path', true), ('t-path-hidden', 'Hidden path', false);
insert into public.lessons (id, learning_path_id, title, published) values ('t-lesson', 't-path', 'Lesson', true), ('t-lesson-hidden', 't-path-hidden', 'Hidden', false);

-- ---------------------------------------------------------------- anonymous visitors
set local role anon;
select tests.ok((select count(*) from public.quizzes where id = 't-all') = 1, 'anonymous visitors can read a published quiz');
select tests.ok((select count(*) from public.quizzes where id = 't-draft') = 0, 'an unpublished quiz is hidden');
select tests.ok((select count(*) from public.learning_paths where id = 't-path') = 1 and (select count(*) from public.learning_paths where id = 't-path-hidden') = 0, 'only published paths are public');
select tests.ok((select count(*) from public.lessons where id = 't-lesson') = 1 and (select count(*) from public.lessons where id = 't-lesson-hidden') = 0, 'only published lessons are public');
select tests.ok((select count(*) from public.project_templates where id = 't-pub') = 1 and (select count(*) from public.project_templates where id = 't-hidden') = 0, 'only published templates are public');
select tests.ok((select count(*) from public.quizzes where id in ('fundamentals-sample', 'transistors-sample')) = 2 and (select count(*) from public.quizzes where id like 'vlsi%') = 0, 'visitors read the designated public quizzes only (see 008 for the rest)');
select tests.refused($$select * from public.quiz_answer_keys$$, 'anonymous visitors cannot read answer keys');
select tests.refused($$select * from public.quiz_attempts$$, 'anonymous visitors cannot read quiz attempts');
select tests.refused($$select * from public.student_projects$$, 'anonymous visitors cannot read student projects');
select tests.refused($$select * from public.project_notes$$, 'anonymous visitors cannot read project notes');
select tests.refused($$select public.submit_quiz_attempt('t-all', '{}')$$, 'anonymous visitors cannot submit a quiz');
select tests.refused($$update public.quizzes set title = 'x'$$, 'anonymous visitors cannot edit a quiz');

-- ---------------------------------------------------------------- Asha
reset role;
set local role authenticated;
set local request.jwt.claims to '{"sub": "00000000-0000-4000-8000-0000000000a5", "role": "authenticated"}';

-- Published content cannot be changed by a learner.
select tests.blocked($$update public.quizzes set title = 'hacked' where id = 't-all'$$, 'a learner cannot edit a quiz');
select tests.refused($$insert into public.quizzes (id, title, questions, published) values ('mine', 'x', '[]', true)$$, 'a learner cannot add a quiz');
select tests.blocked($$delete from public.quizzes where id = 't-all'$$, 'a learner cannot delete a quiz');
select tests.blocked($$update public.lessons set title = 'hacked'$$, 'a learner cannot edit a lesson');
select tests.refused($$insert into public.learning_paths (id, title, published) values ('mine', 'x', true)$$, 'a learner cannot add a learning path');
select tests.blocked($$update public.project_templates set title = 'hacked'$$, 'a learner cannot edit a project template');
select tests.refused($$insert into public.quiz_answer_keys (quiz_id, keys) values ('t-draft', '{}')$$, 'a learner cannot write an answer key');
select tests.refused($$update public.quiz_answer_keys set keys = '{}'$$, 'a learner cannot change an answer key');
select tests.refused($$select keys from public.quiz_answer_keys$$, 'a learner cannot read answer keys');
select tests.ok(not exists (select 1 from public.quizzes where questions::text like '%"explanation"%' or questions::text like '%"answer"%'), 'published questions carry no answers or explanations');

-- Quiz submission: the database grades, the client cannot set a score.
select tests.refused($$insert into public.quiz_attempts (quiz_id, score, total_questions) values ('t-all', 8, 8)$$, 'a learner cannot insert an attempt with a score they chose');
select tests.refused($$select public.submit_quiz_attempt('t-draft', '{"q1": 0}')$$, 'an unpublished quiz cannot be submitted');
select tests.refused($$select public.submit_quiz_attempt('nope', '{}')$$, 'an unknown quiz is refused');
select tests.refused($$select public.submit_quiz_attempt('t-all', '[1]')$$, 'answers must be an object');

select public.submit_quiz_attempt('t-all', '{
  "q1": 1, "q2": false, "q3": "oxide", "q4": ["a","b","c"], "q5": {"ALU":"math","L3":"cache"},
  "q6": 1, "q7": 10.2, "q8": "fin-1", "score": 8
}', 42) as r \gset
select tests.ok((:'r'::jsonb ->> 'score')::int = 8 and (:'r'::jsonb ->> 'total')::int = 8, 'all eight kinds are graded correct (extra fields such as a score are ignored)');
select tests.ok((select score from public.quiz_attempts where quiz_id = 't-all') = 8 and (select seconds from public.quiz_attempts where quiz_id = 't-all') = 42, 'the attempt is stored with the computed score');
select tests.ok((:'r'::jsonb -> 'results' -> 0 ->> 'explanation') is not null, 'explanations come back only after submission');

select public.submit_quiz_attempt('t-all', '{
  "q1": 0, "q2": true, "q3": "metal", "q4": ["b","a","c"], "q5": {"ALU":"cache","L3":"math"},
  "q6": 0, "q7": 11.5, "q8": "channel"
}') as w \gset
select tests.ok((:'w'::jsonb ->> 'score')::int = 0, 'eight wrong answers score zero');
select public.submit_quiz_attempt('t-all', '{"q1": "1", "q2": "false", "q5": {"ALU":"math"}, "q7": "10.5", "q3": ["gate"], "q6": null}') as m \gset
select tests.ok((:'m'::jsonb ->> 'score')::int = 0, 'wrong types, partial matches, missing answers and nulls all count as wrong');
select tests.ok((select count(*) from public.quiz_attempts) = 3, 'Asha sees her own three attempts');
select tests.ok((select count(*) from public.quizzes where id = 'ai-chips-sample') = 1 and
  (public.submit_quiz_attempt('ai-chips-sample', '{"i1": 0}') ->> 'score')::int = 1, 'a seeded quiz grades from its stored key');

-- Exploration states are versioned JSON; a state missing its format or version is refused.
select tests.refused($$insert into public.saved_explorations (title, model_id, model_version, snapshot) values ('x', 'finfet', 1, '{}')$$, 'an empty exploration state is refused');
select tests.refused($$insert into public.saved_explorations (title, model_id, model_version, snapshot) values ('x', 'finfet', 1, '{"format": "semitree.exploration", "model": {"id": "finfet"}}')$$, 'an exploration state without a version is refused');
insert into public.saved_explorations (title, model_id, model_version, snapshot) values ('x', 'finfet', 1, '{"format": "semitree.exploration", "version": 1, "model": {"id": "finfet"}}');
select tests.ok((select count(*) from public.saved_explorations) = 1, 'a versioned exploration state is saved (a reference to the standard model, never a copy)');

-- Private projects and notes.
insert into public.student_projects (title, project_template_id, project_state, completion_percentage)
  values ('My half adder', 't-pub', '{"format": "semitree.project", "version": 1, "steps": [0, 1]}', 40);
select tests.ok((select user_id from public.student_projects) = '00000000-0000-4000-8000-0000000000a5', 'the owner comes from the session');
select tests.refused($$insert into public.student_projects (title, project_state) values ('x', '{"steps": []}')$$, 'a project state needs the format and a version');
select tests.refused($$insert into public.student_projects (title, project_state) values ('x', '{"format": "semitree.project", "version": "one"}')$$, 'the version must be a number');
select tests.refused($$insert into public.student_projects (title, completion_percentage) values ('x', 101)$$, 'completion above 100 is refused');
select tests.refused($$insert into public.student_projects (title, status) values ('x', 'graded')$$, 'an unknown status is refused');
select tests.refused($$insert into public.student_projects (title, project_template_id) values ('x', 'no-such-template')$$, 'a project must use a real template');
select tests.refused($$insert into public.student_projects (user_id, title) values ('00000000-0000-4000-8000-0000000000b5', 'x')$$, 'a learner cannot create a project for someone else');
insert into public.project_notes (project_id, content) select id, 'Check the carry output' from public.student_projects;
select tests.ok((select count(*) from public.project_notes) = 1, 'a learner can write a note on their project');
update public.student_projects set title = 'Half adder v2', completion_percentage = 60;
select tests.ok((select title from public.student_projects) = 'Half adder v2', 'a learner can update their project');
select tests.refused($$update public.student_projects set user_id = '00000000-0000-4000-8000-0000000000b5'$$, 'a learner cannot hand a project to someone else');

-- ---------------------------------------------------------------- Ravi
reset role;
set local role authenticated;
set local request.jwt.claims to '{"sub": "00000000-0000-4000-8000-0000000000b5", "role": "authenticated"}';
select tests.ok((select count(*) from public.student_projects) = 0, 'Ravi cannot see Asha''s projects');
select tests.ok((select count(*) from public.project_notes) = 0, 'Ravi cannot see Asha''s notes');
select tests.ok((select count(*) from public.quiz_attempts) = 0, 'Ravi cannot see Asha''s quiz attempts');
update public.student_projects set title = 'stolen';
select tests.ok((select count(*) from public.student_projects where title = 'stolen') = 0, 'Ravi cannot edit Asha''s project');
delete from public.student_projects;
delete from public.project_notes;
delete from public.quiz_attempts;
reset role;
select tests.ok((select count(*) from public.student_projects) = 1 and (select count(*) from public.project_notes) = 1 and (select count(*) from public.quiz_attempts) = 4, 'Ravi''s deletes touched nothing of Asha''s');

-- A note cannot be attached to someone else's project even by guessing the id.
set local role authenticated;
set local request.jwt.claims to '{"sub": "00000000-0000-4000-8000-0000000000b5", "role": "authenticated"}';
reset role;
select set_config('tests.asha_project', (select id::text from public.student_projects), false);
set local role authenticated;
set local request.jwt.claims to '{"sub": "00000000-0000-4000-8000-0000000000b5", "role": "authenticated"}';
select tests.refused(format($f$insert into public.project_notes (project_id, content) values (%L, 'sneaky')$f$, current_setting('tests.asha_project')), 'Ravi cannot attach a note to Asha''s project');

-- Rate limit: 30 attempts per quiz per hour.
reset role;
insert into public.quiz_attempts (user_id, quiz_id, score, total_questions)
  select '00000000-0000-4000-8000-0000000000b5', 't-all', 0, 8 from generate_series(1, 30);
set local role authenticated;
set local request.jwt.claims to '{"sub": "00000000-0000-4000-8000-0000000000b5", "role": "authenticated"}';
select tests.refused($$select public.submit_quiz_attempt('t-all', '{}')$$, 'the 31st attempt in an hour is refused');

select tests.ok((select count(*) from information_schema.role_table_grants where table_name = 'quiz_answer_keys' and grantee in ('anon', 'authenticated')) = 0, 'no client role holds any privilege on the answer keys');

-- ---------------------------------------------------------------- storage
reset role;
select tests.ok((select count(*) from storage.buckets where id in ('avatars', 'project-attachments', 'student-submissions')) = 3, 'the three requested buckets exist');
select tests.ok((select not public from storage.buckets where id = 'project-attachments') and (select not public from storage.buckets where id = 'student-submissions') and (select public from storage.buckets where id = 'avatars'), 'avatars are public; attachments and submissions are private');
set local role authenticated;
set local request.jwt.claims to '{"sub": "00000000-0000-4000-8000-0000000000b5", "role": "authenticated"}';
select tests.refused($$insert into storage.objects (bucket_id, name, owner) values ('model-assets', 'chip.glb', null)$$, 'a learner cannot write to the shared model assets');
insert into storage.objects (bucket_id, name) values ('student-submissions', '00000000-0000-4000-8000-0000000000b5/report.pdf');
insert into storage.objects (bucket_id, name) values ('project-attachments', '00000000-0000-4000-8000-0000000000b5/p1/photo.png');
select tests.refused($$insert into storage.objects (bucket_id, name) values ('student-submissions', '00000000-0000-4000-8000-0000000000a5/fake.pdf')$$, 'a learner cannot upload into someone else''s submissions folder');
select tests.refused($$insert into storage.objects (bucket_id, name) values ('project-attachments', 'loose.png')$$, 'a file outside the learner''s own folder is refused');
reset role;
insert into storage.objects (bucket_id, name) values ('student-submissions', '00000000-0000-4000-8000-0000000000a5/asha.pdf');
set local role authenticated;
set local request.jwt.claims to '{"sub": "00000000-0000-4000-8000-0000000000b5", "role": "authenticated"}';
select tests.ok((select count(*) from storage.objects where bucket_id = 'student-submissions') = 1, 'a learner sees only their own submissions');
set local role anon;
select tests.ok((select count(*) from storage.objects where bucket_id in ('student-submissions', 'project-attachments')) = 0, 'anonymous visitors see no student files');
rollback;
