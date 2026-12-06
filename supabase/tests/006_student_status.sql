-- Phase 9 checks: student status columns are private, owner-editable and validated.
\set ON_ERROR_STOP 1
set client_min_messages = notice;
begin;
create schema tests;
grant usage on schema tests to anon, authenticated;
insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-4000-8000-0000000000a6', 'asha6@example.test', '{"full_name": "Asha K"}'),
  ('00000000-0000-4000-8000-0000000000b6', 'ravi6@example.test', '{"full_name": "Ravi M"}');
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

set local role authenticated;
set local request.jwt.claims to '{"sub": "00000000-0000-4000-8000-0000000000a6", "role": "authenticated"}';
update public.profiles set username = 'asha6', user_type = 'student', education_stage = 'diploma', branch = 'Electronics', current_year = 2, profile_visibility = 'public' where id = '00000000-0000-4000-8000-0000000000a6';
select tests.ok((select education_stage from public.profiles where id = '00000000-0000-4000-8000-0000000000a6') = 'diploma', 'a learner can save their student status');
select tests.refused($$update public.profiles set education_stage = 'phd' where id = '00000000-0000-4000-8000-0000000000a6'$$, 'an unknown student status is refused');
select tests.refused($$update public.profiles set current_year = 0 where id = '00000000-0000-4000-8000-0000000000a6'$$, 'a current year of 0 is refused');
select tests.refused($$update public.profiles set branch = repeat('b', 161) where id = '00000000-0000-4000-8000-0000000000a6'$$, 'an overlong branch is refused');
set local request.jwt.claims to '{"sub": "00000000-0000-4000-8000-0000000000b6", "role": "authenticated"}';
update public.profiles set branch = 'stolen' where id = '00000000-0000-4000-8000-0000000000a6';
select tests.ok((select count(*) from public.profiles where id = '00000000-0000-4000-8000-0000000000a6') = 0, 'another learner cannot see the profile row');
set local role anon;
select tests.ok(not exists (select 1 from public.get_public_profile('asha6') p where to_jsonb(p)::text ~ 'education_stage|branch|current_year|Electronics'), 'the public profile never shows the student details');
rollback;
