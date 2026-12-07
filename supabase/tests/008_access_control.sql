-- Access Control Phase 1 checks: roles, visibility, admin-only writes, lab asset storage.
-- Runs after the seed in one transaction that is rolled back.
\set ON_ERROR_STOP 1
set client_min_messages = notice;
begin;
create schema tests;
grant usage on schema tests to anon, authenticated;
insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-4000-8000-0000000000a8', 'asha8@example.test', '{}'),
  ('00000000-0000-4000-8000-0000000000b8', 'ravi8@example.test', '{}'),
  ('00000000-0000-4000-8000-0000000000c8', 'admin8@example.test', '{}');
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
  exception when insufficient_privilege or check_violation or unique_violation or not_null_violation or foreign_key_violation or raise_exception or invalid_text_representation then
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

-- The first administrator is added by hand as the database owner.
insert into public.user_roles (user_id, role) values ('00000000-0000-4000-8000-0000000000c8', 'admin');
insert into public.quizzes (id, title, questions, published, visibility) values ('t-admin-quiz', 'Admin only', '[]', true, 'admin_only');
insert into public.quiz_answer_keys (quiz_id, keys) values ('t-admin-quiz', '{"q1": {"kind":"mcq","answer":0,"explanation":"x"}}');

-- ---------------------------------------------------------------- visitors
set local role anon;
select tests.ok(public.my_access_level() = 'anon', 'a visitor is anon');
select tests.ok(public.is_admin() = false, 'a visitor is not an admin');
select tests.ok((select count(*) from public.project_templates where visibility = 'public') = 2
            and (select count(*) from public.project_templates where id in ('transistor-switch', 'half-adder')) = 2,
  'visitors read exactly the two designated public projects');
select tests.ok((select count(*) from public.project_templates where id = 'logic-gate') = 0, 'visitors cannot read the other beginner projects');
select tests.ok((select count(*) from public.quizzes where visibility = 'authenticated_only') = 0, 'visitors cannot read signed-in-only quizzes');
select tests.ok((select count(*) from public.quizzes where id = 't-admin-quiz') = 0, 'visitors cannot read admin-only quizzes');
select tests.ok((select count(*) from public.lessons) >= 20 and (select count(*) from public.learning_paths) >= 1, 'lessons and paths (course introductions) stay public');
select tests.refused($$select * from public.user_roles$$, 'visitors cannot read roles');
select tests.refused($$insert into public.user_roles (user_id, role) values ('00000000-0000-4000-8000-0000000000a8', 'admin')$$, 'visitors cannot grant roles');
select tests.refused($$select public.submit_quiz_attempt('fundamentals-sample', '{}')$$, 'visitors cannot submit a quiz attempt');
select tests.ok((select count(*) from storage.objects where bucket_id = 'lab-assets') = 0, 'visitors see no lab-assets objects');
reset role;

-- ---------------------------------------------------------------- signed-in learner
set local role authenticated;
set local request.jwt.claims to '{"sub": "00000000-0000-4000-8000-0000000000a8", "role": "authenticated"}';
select tests.ok(public.my_access_level() = 'authenticated', 'a learner is authenticated');
select tests.ok(public.is_admin() = false, 'a learner is not an admin');
select tests.ok((select count(*) from public.project_templates where published) = 18, 'a learner reads all 18 projects');
select tests.ok((select count(*) from public.quizzes where id = 't-admin-quiz') = 0, 'a learner cannot read admin-only quizzes');
select tests.refused($$insert into public.user_roles (user_id, role, granted_by) values ('00000000-0000-4000-8000-0000000000a8', 'admin', '00000000-0000-4000-8000-0000000000a8')$$, 'a learner cannot make themselves an admin');
select tests.refused($$insert into public.user_roles (user_id, role) values ('00000000-0000-4000-8000-0000000000b8', 'admin')$$, 'a learner cannot make someone else an admin');
select tests.ok((select count(*) from public.user_roles) = 0, 'a learner sees no roles');
select tests.blocked($$update public.project_templates set visibility = 'public' where id = 'logic-gate'$$, 'a learner cannot publish a project to visitors');
select tests.refused($$insert into public.resource_access values ('project', 'logic-gate', 'public', '00000000-0000-4000-8000-0000000000a8', now())$$, 'a learner cannot configure public projects');
select tests.refused($$insert into storage.objects (bucket_id, name, owner) values ('lab-assets', 'x.glb', '00000000-0000-4000-8000-0000000000a8')$$, 'a learner cannot upload lab assets');
select tests.refused($$select public.submit_quiz_attempt('t-admin-quiz', '{"q1": 0}')$$, 'a learner cannot take an admin-only quiz');
select tests.ok((select (public.submit_quiz_attempt('fundamentals-sample', '{}') ->> 'total')::int) > 0, 'a learner can submit a normal quiz');
reset role;

-- A file placed in lab-assets by an admin is readable by learners, not visitors.
insert into storage.objects (bucket_id, name) values ('lab-assets', 'models/chip.glb'), ('lab-previews', 'trial/package.glb');
set local role anon;
select tests.ok((select count(*) from storage.objects where bucket_id = 'lab-assets') = 0 and (select count(*) from storage.objects where bucket_id = 'lab-previews') = 1,
  'visitors read the public preview bucket only');
reset role;
set local role authenticated;
set local request.jwt.claims to '{"sub": "00000000-0000-4000-8000-0000000000a8", "role": "authenticated"}';
select tests.ok((select count(*) from storage.objects where bucket_id = 'lab-assets') = 1, 'learners read lab-assets');
reset role;

-- ---------------------------------------------------------------- administrator
set local role authenticated;
set local request.jwt.claims to '{"sub": "00000000-0000-4000-8000-0000000000c8", "role": "authenticated"}';
select tests.ok(public.my_access_level() = 'admin' and public.is_admin(), 'an admin is recognised');
select tests.ok((select count(*) from public.quizzes where id = 't-admin-quiz') = 1, 'an admin reads admin-only quizzes');
update public.project_templates set visibility = 'public' where id = 'full-adder';
select tests.ok((select visibility from public.project_templates where id = 'full-adder') = 'public', 'an admin can configure a public project');
update public.project_templates set published = false where id = 'full-adder';
select tests.ok((select count(*) from public.project_templates where id = 'full-adder') = 1, 'an admin still sees an unpublished project');
insert into public.resource_access values ('lab', 'chip', 'authenticated_only', '00000000-0000-4000-8000-0000000000c8', now());
select tests.ok((select count(*) from public.resource_access) = 1, 'an admin can manage lab access');
select tests.refused($$insert into public.resource_access values ('lab', 'cpu', 'public', '00000000-0000-4000-8000-0000000000a8', now())$$, 'an admin cannot record changes under someone else''s name');
insert into public.user_roles (user_id, role, granted_by) values ('00000000-0000-4000-8000-0000000000b8', 'admin', '00000000-0000-4000-8000-0000000000c8');
select tests.ok((select count(*) from public.user_roles) = 2, 'an admin can grant a role');
delete from public.user_roles where user_id = '00000000-0000-4000-8000-0000000000c8';
select tests.ok((select count(*) from public.user_roles where user_id = '00000000-0000-4000-8000-0000000000c8') = 1, 'an admin cannot remove their own role');
delete from public.user_roles where user_id = '00000000-0000-4000-8000-0000000000b8';
select tests.ok((select count(*) from public.user_roles) = 1, 'an admin can revoke another admin');
insert into storage.objects (bucket_id, name, owner) values ('lab-assets', 'models/new.glb', '00000000-0000-4000-8000-0000000000c8');
select tests.ok((select count(*) from storage.objects where name = 'models/new.glb') = 1, 'an admin can upload lab assets');
select tests.refused($$select keys from public.quiz_answer_keys$$, 'even an admin cannot read answer keys from the browser');
reset role;
rollback;
