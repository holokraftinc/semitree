-- Phase 7 checks: project progress is private, validated, conflict-safe and limited.
-- Runs in one transaction that is rolled back.
\set ON_ERROR_STOP 1
set client_min_messages = notice;
begin;
create schema tests;
grant usage on schema tests to anon, authenticated;

insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-4000-8000-0000000000a1', 'asha@example.test', '{"full_name": "Asha K"}'),
  ('00000000-0000-4000-8000-0000000000b1', 'ravi@example.test', '{"full_name": "Ravi M"}');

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

-- ---------------------------------------------------------------- Asha
set local role authenticated;
set local request.jwt.claims to '{"sub": "00000000-0000-4000-8000-0000000000a1", "role": "authenticated"}';

insert into public.project_progress (copy_id, project_id, name, steps_done, notes, client_updated_at)
  values ('half-adder', 'half-adder', 'Build a half adder', '{0,1}', 'First notes', '2026-12-05T10:00:00Z');
select tests.ok((select count(*) from public.project_progress) = 1, 'a learner can save a project copy');
select tests.ok((select user_id from public.project_progress) = '00000000-0000-4000-8000-0000000000a1', 'the owner comes from the session');
insert into public.project_progress (copy_id, project_id, name, revision) values ('half-adder~2', 'half-adder', 'Copy 1', 99);
select tests.ok((select revision from public.project_progress where copy_id = 'half-adder~2') = 1, 'a new copy starts at revision 1 whatever the client sends');

select tests.refused($$insert into public.project_progress (copy_id, project_id, name) values ('half-adder', 'half-adder', 'Again')$$, 'the same copy cannot be saved twice (upsert instead)');
select tests.refused($$insert into public.project_progress (copy_id, project_id, name) values ('Bad Id!', 'half-adder', 'x')$$, 'a bad copy id is refused');
select tests.refused($$insert into public.project_progress (copy_id, project_id, name) values ('mux', 'mux', '')$$, 'an empty name is refused');
select tests.refused($$insert into public.project_progress (copy_id, project_id, name, notes) values ('mux', 'mux', 'x', repeat('n', 5001))$$, 'overlong notes are refused');
select tests.refused($$insert into public.project_progress (copy_id, project_id, name, status) values ('mux', 'mux', 'x', 'completed')$$, 'a completed copy needs a submission time');
select tests.refused($$insert into public.project_progress (copy_id, project_id, name, thumbnail) values ('mux', 'mux', 'x', 'javascript:alert(1)')$$, 'a thumbnail must be an image data URL');
select tests.refused($$insert into public.project_progress (copy_id, project_id, name, answers) values ('mux', 'mux', 'x', '[1]')$$, 'answers must be an object');
select tests.refused($$insert into public.project_progress (user_id, copy_id, project_id, name) values ('00000000-0000-4000-8000-0000000000b1', 'mux', 'mux', 'x')$$, 'a learner cannot save a copy for someone else');

-- A newer write wins; an older one is ignored.
update public.project_progress set notes = 'Newer from laptop', client_updated_at = '2026-12-05T12:00:00Z' where copy_id = 'half-adder';
select tests.ok((select notes from public.project_progress where copy_id = 'half-adder') = 'Newer from laptop', 'a newer update is applied');
update public.project_progress set notes = 'Stale from phone', client_updated_at = '2026-12-05T11:00:00Z' where copy_id = 'half-adder';
select tests.ok((select notes from public.project_progress where copy_id = 'half-adder') = 'Newer from laptop', 'an update carrying an older time changes nothing');
select tests.ok((select revision from public.project_progress where copy_id = 'half-adder') = 2, 'only the applied update bumped the revision');
update public.project_progress set status = 'completed', submitted_at = '2026-12-05T13:00:00Z', client_updated_at = '2026-12-05T13:00:00Z' where copy_id = 'half-adder';
select tests.ok((select status from public.project_progress where copy_id = 'half-adder') = 'completed', 'a project can be submitted');

-- A learner is limited to 100 copies.
insert into public.project_progress (copy_id, project_id, name)
  select 'bulk-' || g, 'bulk', 'Bulk ' || g from generate_series(1, 98) g;
select tests.refused($$insert into public.project_progress (copy_id, project_id, name) values ('one-too-many', 'bulk', 'x')$$, 'the 101st copy is refused');

-- ---------------------------------------------------------------- Ravi and visitors
reset role;
set local role authenticated;
set local request.jwt.claims to '{"sub": "00000000-0000-4000-8000-0000000000b1", "role": "authenticated"}';
select tests.ok((select count(*) from public.project_progress) = 0, 'another learner sees none of the copies');
update public.project_progress set notes = 'hijack' where copy_id = 'half-adder';
delete from public.project_progress where copy_id = 'half-adder';
insert into public.project_progress (copy_id, project_id, name) values ('half-adder', 'half-adder', 'Ravi''s own copy');
select tests.ok((select count(*) from public.project_progress) = 1, 'two learners can each keep a copy with the same id');

reset role;
set local role anon;
set local request.jwt.claims to '{"role": "anon"}';
select tests.refused($$select * from public.project_progress$$, 'visitors cannot read project progress');
select tests.refused($$insert into public.project_progress (user_id, copy_id, project_id, name) values ('00000000-0000-4000-8000-0000000000a1', 'x', 'x', 'x')$$, 'visitors cannot write project progress');

reset role;
select tests.ok((select notes from public.project_progress where user_id = '00000000-0000-4000-8000-0000000000a1' and copy_id = 'half-adder') = 'Newer from laptop', 'the other learner''s update and delete changed nothing');
select tests.ok((select count(*) from public.project_progress where user_id = '00000000-0000-4000-8000-0000000000a1') = 100, 'Asha still has all 100 copies');

-- Deleting the account removes the copies.
delete from auth.users where id = '00000000-0000-4000-8000-0000000000a1';
select tests.ok((select count(*) from public.project_progress where user_id = '00000000-0000-4000-8000-0000000000a1') = 0, 'deleting an account deletes its copies');

rollback;
