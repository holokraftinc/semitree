-- Phase 10 checks: every kind of bookmark can be saved, is private, and is unique per user.
\set ON_ERROR_STOP 1
set client_min_messages = notice;
begin;
create schema tests;
grant usage on schema tests to anon, authenticated;
insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-4000-8000-0000000000a7', 'asha7@example.test', '{}'),
  ('00000000-0000-4000-8000-0000000000b7', 'ravi7@example.test', '{}');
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

set local role authenticated;
set local request.jwt.claims to '{"sub": "00000000-0000-4000-8000-0000000000a7", "role": "authenticated"}';
insert into public.bookmarks (resource_type, resource_id) values
  ('lesson', 'learn:finfet'), ('lab', '/labs/cpu/'), ('quiz', 'logic-outputs'), ('project', 'half-adder'),
  ('model_component', 'finfet:gate'), ('industry_resource', '/supply-chain/');
select tests.ok((select count(*) from public.bookmarks) = 6, 'lessons, labs, quizzes, projects, components and industry pages can be bookmarked');
select tests.refused($$insert into public.bookmarks (resource_type, resource_id) values ('project', 'half-adder')$$, 'the same bookmark cannot be saved twice');
select tests.refused($$insert into public.bookmarks (resource_type, resource_id) values ('project', 'bad id with spaces')$$, 'a bad resource key is refused');
select tests.refused($$insert into public.bookmarks (resource_type, resource_id) values ('secret', 'x')$$, 'an unknown kind is refused');
set local request.jwt.claims to '{"sub": "00000000-0000-4000-8000-0000000000b7", "role": "authenticated"}';
select tests.ok((select count(*) from public.bookmarks) = 0, 'another student sees none of them');
delete from public.bookmarks;
set local request.jwt.claims to '{"sub": "00000000-0000-4000-8000-0000000000a7", "role": "authenticated"}';
select tests.ok((select count(*) from public.bookmarks) = 6, 'and cannot delete them');
set local role anon;
select tests.refused($$select * from public.bookmarks$$, 'visitors cannot read bookmarks');
rollback;
