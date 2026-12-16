-- Migration 17 checks: quizzes need an account, attempts are tracked and graded in the database,
-- history cannot be edited, and the approximate location is stored only with consent.
-- Runs in one transaction that is rolled back.
\set ON_ERROR_STOP 1
set client_min_messages = notice;
begin;
create schema tests;
grant usage on schema tests to anon, authenticated, service_role;

insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-4000-8000-0000000011a0', 'asha11@example.test', '{"full_name": "Asha K"}'),
  ('00000000-0000-4000-8000-0000000011b0', 'ravi11@example.test', '{"full_name": "Ravi M"}');

create table tests.kv (k text primary key, v text);
grant all on tests.kv to anon, authenticated, service_role;
create function tests.put(k text, v text) returns void language sql as $$ insert into tests.kv values (k, v) on conflict (k) do update set v = excluded.v $$;
create function tests.get(k text) returns text language sql stable as $$ select v from tests.kv where tests.kv.k = get.k $$;

create function tests.ok(cond boolean, what text) returns void language plpgsql as $$
begin
  if cond is not true then raise exception 'FAIL: %', what; end if;
  raise notice 'ok - %', what;
end $$;

create function tests.refused(stmt text, what text) returns void language plpgsql as $$
begin
  begin
    execute stmt;
  exception when insufficient_privilege or check_violation or unique_violation or not_null_violation or foreign_key_violation or raise_exception or invalid_schema_name or undefined_table then
    if sqlerrm like 'FAIL:%' then raise; end if;
    raise notice 'ok - % (refused: %)', what, sqlstate;
    return;
  end;
  raise exception 'FAIL: % (statement was allowed)', what;
end $$;
grant execute on all functions in schema tests to anon, authenticated, service_role;

insert into public.quizzes (id, title, difficulty, time_limit_sec, questions, published) values
  ('t11', 'Tracking quiz', 'easy', 60, '[{"id":"a","kind":"mcq","prompt":"p","options":["x","y"]},{"id":"b","kind":"true-false","prompt":"p"},{"id":"c","kind":"calculation","prompt":"p"},{"id":"d","kind":"mcq","prompt":"p","options":["x","y"]}]', true),
  ('t11-draft', 'Draft', 'easy', null, '[]', false);
insert into public.quiz_answer_keys (quiz_id, keys) values
  ('t11', '{"a":{"kind":"mcq","answer":1,"display":"y","explanation":"y is right"},"b":{"kind":"true-false","answer":true,"explanation":"yes"},"c":{"kind":"calculation","answer":5,"tolerance":0.1,"explanation":"5"},"d":{"kind":"mcq","answer":0,"explanation":"x"}}'),
  ('t11-draft', '{"a":{"kind":"mcq","answer":0,"explanation":"x"}}');

-- ---------------------------------------------------------------- visitors
set local role anon;
set local request.jwt.claims to '{"role": "anon"}';
select tests.refused($$select * from public.quizzes$$, 'a visitor cannot read quiz questions');
select tests.refused($$select public.start_quiz_attempt('t11')$$, 'a visitor cannot start a quiz');
select tests.refused($$select public.submit_quiz_attempt(gen_random_uuid(), '{}'::jsonb)$$, 'a visitor cannot submit a quiz');
select tests.refused($$select public.get_quiz_attempt_result(gen_random_uuid())$$, 'a visitor cannot read a result');
select tests.refused($$select * from public.quiz_attempts$$, 'a visitor cannot read attempts');
select tests.refused($$select * from public.quiz_attempt_answers$$, 'a visitor cannot read answers');
select tests.refused($$select * from public.quiz_attempt_summary$$, 'a visitor cannot read the attempt summary');
select tests.refused($$select * from public.student_locations$$, 'a visitor cannot read locations');
select tests.refused($$select public.set_location_consent('granted')$$, 'a visitor cannot set location consent');
select tests.refused($$select public.record_ip_location('00000000-0000-4000-8000-0000000011a0', 'ok', 'IN', 'India', 'Karnataka', 'Bengaluru', 'Asia/Kolkata')$$, 'a visitor cannot record a location');
select tests.refused($$select * from reporting.quiz_overview$$, 'a visitor cannot read the reporting views');

-- ---------------------------------------------------------------- Asha
reset role;
set local role authenticated;
set local request.jwt.claims to '{"sub": "00000000-0000-4000-8000-0000000011a0", "role": "authenticated"}';

select tests.refused($$select public.start_quiz_attempt('t11-draft')$$, 'an unpublished quiz cannot be started');
select tests.refused($$select public.start_quiz_attempt('nope')$$, 'an unknown quiz cannot be started');

select public.start_quiz_attempt('t11') as s1 \gset
select tests.put('a1', :'s1'::jsonb ->> 'attempt_id');
select tests.ok((:'s1'::jsonb ->> 'resumed')::boolean = false and jsonb_array_length(:'s1'::jsonb -> 'quiz' -> 'questions') = 4, 'starting a quiz creates an attempt and returns the questions');
select tests.ok((:'s1'::jsonb -> 'quiz')::text not like '%"answer"%' and (:'s1'::jsonb -> 'quiz')::text not like '%explanation%', 'the questions come without answers or explanations');
select tests.ok((select status from public.quiz_attempts where id = tests.get('a1')::uuid) = 'in_progress'
            and (select user_id from public.quiz_attempts where id = tests.get('a1')::uuid) = '00000000-0000-4000-8000-0000000011a0'
            and (select quiz_version from public.quiz_attempts where id = tests.get('a1')::uuid) = 1
            and (select quiz_title from public.quiz_attempts where id = tests.get('a1')::uuid) = 'Tracking quiz'
            and (select started_at from public.quiz_attempts where id = tests.get('a1')::uuid) is not null,
            'the attempt belongs to the session user, is in progress and records the quiz, version and start time');
select tests.ok((public.get_quiz_attempt_result(tests.get('a1')::uuid) -> 'results') is null, 'an unfinished attempt shows no answers');

select tests.ok((public.start_quiz_attempt('t11') ->> 'attempt_id') = tests.get('a1'), 'opening the quiz again resumes the open attempt (no duplicate)');
select public.start_quiz_attempt('t11', true) as s2 \gset
select tests.put('a2', :'s2'::jsonb ->> 'attempt_id');
select tests.ok(tests.get('a2') <> tests.get('a1') and (select status from public.quiz_attempts where id = tests.get('a1')::uuid) = 'abandoned', 'starting fresh closes the open attempt as abandoned');
select tests.refused(format($f$select public.submit_quiz_attempt(%L::uuid, '{}'::jsonb)$f$, tests.get('a1')), 'an abandoned attempt cannot be submitted');

-- Students cannot write attempts or scores themselves.
select tests.refused($$insert into public.quiz_attempts (quiz_id, score, total_questions, status) values ('t11', 4, 4, 'completed')$$, 'a student cannot insert an attempt');
select tests.refused(format($f$update public.quiz_attempts set score = 4 where id = %L$f$, tests.get('a2')), 'a student cannot change a score');
select tests.refused(format($f$insert into public.quiz_attempt_answers (attempt_id, user_id, question_id, is_correct) values (%L, '00000000-0000-4000-8000-0000000011a0', 'a', true)$f$, tests.get('a2')), 'a student cannot insert graded answers');
select tests.refused($$select public.submit_quiz_attempt(gen_random_uuid(), '{}'::jsonb)$$, 'an unknown attempt is refused');
select tests.refused(format($f$select public.submit_quiz_attempt(%L::uuid, '[1]'::jsonb)$f$, tests.get('a2')), 'answers must be an object');

-- Submit: one right, one wrong, one wrong type, one unanswered. Any score sent along is ignored.
select public.submit_quiz_attempt(tests.get('a2')::uuid, '{"a": 1, "b": false, "c": "5", "score": 4, "percentage": 100}'::jsonb) as r \gset
select tests.ok((:'r'::jsonb ->> 'score')::int = 1 and (:'r'::jsonb ->> 'total')::int = 4 and (:'r'::jsonb ->> 'correct')::int = 1
            and (:'r'::jsonb ->> 'incorrect')::int = 2 and (:'r'::jsonb ->> 'unanswered')::int = 1 and (:'r'::jsonb ->> 'percentage')::numeric = 25,
            'the score, right, wrong and unanswered counts are computed in the database');
select tests.ok((:'r'::jsonb ->> 'duplicate')::boolean = false and (:'r'::jsonb ->> 'status') = 'completed', 'the attempt is completed');
select tests.ok((select count(*) from public.quiz_attempt_answers where attempt_id = tests.get('a2')::uuid) = 4
            and (select count(*) from public.quiz_attempt_answers where attempt_id = tests.get('a2')::uuid and is_correct) = 1
            and (select selected_answer from public.quiz_attempt_answers where attempt_id = tests.get('a2')::uuid and question_id = 'd') is null,
            'each answer is stored with its grade (unanswered stays empty)');
select tests.ok((select submitted_at is not null and completed_at is not null and duration_seconds >= 0 and answers = '{"a": 1, "b": false, "c": "5"}'::jsonb
                   from public.quiz_attempts where id = tests.get('a2')::uuid),
            'submission time and duration are recorded, and only real question ids are kept');
select tests.ok((:'r'::jsonb -> 'results' -> 0 ->> 'explanation') = 'y is right' and (:'r'::jsonb -> 'results' -> 0 ->> 'answer') = 'y', 'right answers and explanations come back after submission');

select public.submit_quiz_attempt(tests.get('a2')::uuid, '{"a": 1, "b": true, "c": 5, "d": 0}'::jsonb) as again \gset
select tests.ok((:'again'::jsonb ->> 'duplicate')::boolean and (:'again'::jsonb ->> 'score')::int = 1
            and (select count(*) from public.quiz_attempts where quiz_id = 't11') = 2
            and (select count(*) from public.quiz_attempt_answers where attempt_id = tests.get('a2')::uuid) = 4,
            'submitting the same attempt again returns the stored result and creates nothing');

-- Retrying makes a new attempt and keeps the old one.
select public.start_quiz_attempt('t11') as s3 \gset
select tests.put('a3', :'s3'::jsonb ->> 'attempt_id');
select tests.ok(tests.get('a3') not in (tests.get('a1'), tests.get('a2')) and (:'s3'::jsonb ->> 'resumed')::boolean = false, 'retrying a finished quiz starts a new attempt');
select tests.ok((public.submit_quiz_attempt(tests.get('a3')::uuid, '{"a": 1, "b": true, "c": 5.05, "d": 0}'::jsonb) ->> 'percentage')::numeric = 100, 'a perfect retry scores 100 %');
select tests.ok((select score from public.quiz_attempts where id = tests.get('a2')::uuid) = 1, 'the earlier attempt is unchanged');
select tests.ok((select attempts = 3 and completed = 2 and best_percentage = 100 and latest_percentage = 100 from public.quiz_attempt_summary where quiz_id = 't11'),
            'the summary gives attempts, completed, best and latest score');
select tests.ok((public.get_quiz_attempt_result(tests.get('a2')::uuid) ->> 'score')::int = 1, 'an earlier result can be reopened');

-- The database's clock decides whether time ran out.
select public.start_quiz_attempt('t11') as s4 \gset
select tests.put('a4', :'s4'::jsonb ->> 'attempt_id');
reset role;
update public.quiz_attempts set started_at = now() - interval '5 minutes' where id = tests.get('a4')::uuid;
set local role authenticated;
set local request.jwt.claims to '{"sub": "00000000-0000-4000-8000-0000000011a0", "role": "authenticated"}';
select public.submit_quiz_attempt(tests.get('a4')::uuid, '{"a": 1}'::jsonb, true) as r4 \gset
select tests.ok((:'r4'::jsonb ->> 'timed_out')::boolean and (:'r4'::jsonb ->> 'duration_seconds')::int >= 299, 'a timed attempt over the limit is marked as timed out, with the duration measured by the database');

-- Attempts left open for over a day are abandoned.
select public.start_quiz_attempt('t11') as s5 \gset
select tests.put('a5', :'s5'::jsonb ->> 'attempt_id');
reset role;
update public.quiz_attempts set started_at = now() - interval '2 days' where id = tests.get('a5')::uuid;
set local role authenticated;
set local request.jwt.claims to '{"sub": "00000000-0000-4000-8000-0000000011a0", "role": "authenticated"}';
select tests.put('a6', public.start_quiz_attempt('t11') ->> 'attempt_id');
select tests.ok(tests.get('a6') <> tests.get('a5') and (select status from public.quiz_attempts where id = tests.get('a5')::uuid) = 'abandoned',
            'an attempt left open for more than a day is abandoned');

-- A changed quiz gets a new version, and an open attempt from the old version is not resumed.
reset role;
update public.quiz_answer_keys set keys = jsonb_set(keys, '{d,answer}', '1') where quiz_id = 't11';
select tests.ok((select version from public.quizzes where id = 't11') = 2, 'changing the answer key bumps the quiz version');
update public.quizzes set questions = questions || '[{"id":"e","kind":"true-false","prompt":"p"}]'::jsonb where id = 't11';
select tests.ok((select version from public.quizzes where id = 't11') = 3, 'changing the questions bumps the quiz version');
update public.quizzes set title = 'Tracking quiz' where id = 't11';
select tests.ok((select version from public.quizzes where id = 't11') = 3, 'a change that does not touch questions keeps the version');
set local role authenticated;
set local request.jwt.claims to '{"sub": "00000000-0000-4000-8000-0000000011a0", "role": "authenticated"}';
select public.start_quiz_attempt('t11') as s6 \gset
select tests.ok((:'s6'::jsonb ->> 'resumed')::boolean = false and (:'s6'::jsonb -> 'quiz' ->> 'version')::int = 3, 'an open attempt from an older version is not resumed');

-- ---------------------------------------------------------------- Ravi cannot see or touch Asha's attempts
reset role;
set local role authenticated;
set local request.jwt.claims to '{"sub": "00000000-0000-4000-8000-0000000011b0", "role": "authenticated"}';
select tests.ok((select count(*) from public.quiz_attempts) = 0 and (select count(*) from public.quiz_attempt_answers) = 0 and (select count(*) from public.quiz_attempt_summary) = 0,
            'another student sees none of Asha''s attempts, answers or summary');
select tests.refused(format($f$select public.get_quiz_attempt_result(%L::uuid)$f$, tests.get('a2')), 'another student cannot open Asha''s result');
select tests.refused(format($f$select public.submit_quiz_attempt(%L::uuid, '{}'::jsonb)$f$, tests.get('a3')), 'another student cannot submit Asha''s attempt');
select tests.refused(format($f$update public.quiz_attempts set score = 0 where id = %L$f$, tests.get('a2')), 'another student cannot change Asha''s score');
select tests.refused(format($f$delete from public.quiz_attempt_answers where attempt_id = %L$f$, tests.get('a2')), 'another student cannot delete Asha''s answers');

-- ---------------------------------------------------------------- location
reset role;
set local role authenticated;
set local request.jwt.claims to '{"sub": "00000000-0000-4000-8000-0000000011a0", "role": "authenticated"}';
select tests.ok((select count(*) from public.student_locations) = 0, 'nothing is stored before the student answers the disclosure');
reset role;
set local role service_role;
select tests.ok((public.record_ip_location('00000000-0000-4000-8000-0000000011a0', 'ok', 'IN', 'India', 'Karnataka', 'Bengaluru', 'Asia/Kolkata') ->> 'reason') = 'no_consent', 'the server stores nothing without consent');
reset role;
set local role authenticated;
set local request.jwt.claims to '{"sub": "00000000-0000-4000-8000-0000000011a0", "role": "authenticated"}';
select tests.refused($$select public.set_location_consent('maybe')$$, 'only granted or declined are accepted');
select tests.refused($$select public.correct_my_location('IN', 'India', null, null)$$, 'a location cannot be set before sharing is turned on');
select tests.ok((public.set_location_consent('granted') ->> 'consent') = 'granted', 'the student agrees to share an approximate location');
select tests.refused($$select public.record_ip_location('00000000-0000-4000-8000-0000000011a0', 'ok', 'IN', 'India', 'Karnataka', 'Bengaluru', 'Asia/Kolkata')$$, 'a student cannot record a location as if it came from the server');
select tests.refused($$update public.student_locations set city = 'Paris'$$, 'a student cannot write the location table directly');
select tests.refused($$insert into public.student_locations (user_id, consent) values ('00000000-0000-4000-8000-0000000011b0', 'granted')$$, 'a student cannot create a location row for anyone');
reset role;
set local role service_role;
select tests.ok((public.record_ip_location('00000000-0000-4000-8000-0000000011a0', 'failed', null, null, null, null, null) ->> 'stored')::boolean = false, 'a failed lookup stores nothing');
select tests.ok((public.record_ip_location('00000000-0000-4000-8000-0000000011a0', 'ok', 'in', 'India', 'Karnataka', 'Bengaluru', 'Asia/Kolkata') ->> 'stored')::boolean, 'with consent the server stores the approximate location');
select tests.ok((public.record_ip_location('00000000-0000-4000-8000-0000000011a0', 'ok', 'IN', 'India', 'Maharashtra', 'Mumbai', 'Asia/Kolkata') ->> 'reason') = 'already_collected', 'the registration snapshot is not overwritten on later sign-ins');
reset role;
select tests.ok((select country_code = 'IN' and region = 'Karnataka' and city = 'Bengaluru' and timezone = 'Asia/Kolkata' and location_source = 'ip_geolocation' and location_collected_at is not null and lookup_status = 'ok'
                   from public.student_locations where user_id = '00000000-0000-4000-8000-0000000011a0'), 'country, region, city, time zone, source and time are saved');
set local role service_role;
select tests.ok((public.record_ip_location('00000000-0000-4000-8000-0000000011a0', 'ok', 'IN', 'India', 'Maharashtra', 'Mumbai', 'Asia/Kolkata', true) ->> 'stored')::boolean, 'an update the student asked for replaces it');
reset role;
set local role authenticated;
set local request.jwt.claims to '{"sub": "00000000-0000-4000-8000-0000000011a0", "role": "authenticated"}';
select tests.ok((public.correct_my_location('in', 'India', ' Kerala ', 'Kochi') ->> 'city') = 'Kochi', 'the student can correct their location');
select tests.ok((select location_source = 'user_corrected' and region = 'Kerala' from public.student_locations), 'a correction is marked as such');
select tests.refused($$select public.correct_my_location('India', 'India', null, null)$$, 'a country code must be two letters');
select tests.ok((select (public.export_my_data() -> 'student_locations' -> 0 ->> 'city') = 'Kochi' and jsonb_array_length(public.export_my_data() -> 'quiz_attempt_answers') > 0), 'the data export includes the location and the graded answers');

-- Ravi cannot see or change Asha's location.
reset role;
set local role authenticated;
set local request.jwt.claims to '{"sub": "00000000-0000-4000-8000-0000000011b0", "role": "authenticated"}';
select tests.ok((select count(*) from public.student_locations) = 0, 'another student cannot see Asha''s location');
select public.set_location_consent('declined');
select tests.ok((select consent from public.student_locations) = 'declined', 'Ravi declines and has only his own row');
reset role;
select tests.ok((select city from public.student_locations where user_id = '00000000-0000-4000-8000-0000000011a0') = 'Kochi', 'Ravi''s choice did not touch Asha''s location');

-- Withdrawing consent deletes the stored location.
set local role authenticated;
set local request.jwt.claims to '{"sub": "00000000-0000-4000-8000-0000000011a0", "role": "authenticated"}';
select public.set_location_consent('declined');
select tests.ok((select consent = 'declined' and country is null and region is null and city is null and timezone is null and location_collected_at is null from public.student_locations),
            'declining deletes the stored location');
reset role;
set local role service_role;
select tests.ok((public.record_ip_location('00000000-0000-4000-8000-0000000011a0', 'ok', 'IN', 'India', 'Karnataka', 'Bengaluru', 'Asia/Kolkata', true) ->> 'reason') = 'no_consent', 'after declining the server cannot store a location, even when asked to refresh');

-- ---------------------------------------------------------------- reporting
reset role;
select tests.ok((select attempts from reporting.quiz_overview where quiz_id = 't11') >= 5 and (select completed from reporting.quiz_overview where quiz_id = 't11') = 3, 'the quiz overview counts attempts and completions');
select tests.ok((select count(*) from reporting.students_by_city) = 0, 'groups smaller than five are hidden from the geographic views');
set local role authenticated;
set local request.jwt.claims to '{"sub": "00000000-0000-4000-8000-0000000011a0", "role": "authenticated"}';
select tests.refused($$select * from reporting.students_by_country$$, 'a student cannot read the reporting views');

rollback;
