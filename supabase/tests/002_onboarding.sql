-- Phase 7 checks: onboarding fields, public-field choices, username check, avatars, account deletion.
-- Runs in one transaction that is rolled back.
\set ON_ERROR_STOP 1
set client_min_messages = notice;
begin;
create schema tests;
grant usage on schema tests to anon, authenticated;

insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-4000-8000-00000000000a', 'alice@example.test', '{"full_name": "Alice Rao"}'),
  ('00000000-0000-4000-8000-00000000000b', 'bob@example.test', '{"given_name": "Bob"}');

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
  exception when insufficient_privilege or check_violation or not_null_violation or foreign_key_violation or raise_exception then
    if sqlerrm like 'FAIL:%' then raise; end if;
    raise notice 'ok - % (refused: %)', what, sqlstate;
    return;
  end;
  raise exception 'FAIL: % (statement was allowed)', what;
end $$;
grant execute on function tests.refused(text, text) to anon, authenticated;

-- ---------------------------------------------------------------- Alice completes onboarding
set local role authenticated;
set local request.jwt.claims to '{"sub": "00000000-0000-4000-8000-00000000000a", "role": "authenticated"}';
select tests.ok(public.username_available('alice'), 'a free username is available');
select tests.ok(not public.username_available('A!'), 'an invalid username is not available');
update public.profiles set
  username = 'alice', user_type = 'working_professional', experience_level = 'expert',
  company = 'Fab Co', job_title = 'Process engineer', industry = 'Semiconductors', years_of_experience = 6,
  institution = 'IIT Example', field_of_study = 'Electrical engineering', research_field = 'Lithography',
  startup_name = 'Tiny Fab', business_interest = 'Test equipment',
  areas_of_interest = '["manufacturing", "packaging"]', learning_goals = '["learn-manufacturing"]',
  profile_visibility = 'public', show_company = true, show_institution = false, show_job_title = false,
  onboarding_completed = true
where id = auth.uid();
select tests.ok((select onboarding_completed and user_type = 'working_professional' and experience_level = 'expert' from public.profiles), 'the new categories, fields and expert level are saved');
select tests.ok(public.username_available('alice'), 'your own username counts as available to you');
select tests.refused($$update public.profiles set field_of_study = repeat('x', 161)$$, 'over-long onboarding answers are refused');

-- ---------------------------------------------------------------- what others see
reset role;
set local role authenticated;
set local request.jwt.claims to '{"sub": "00000000-0000-4000-8000-00000000000b", "role": "authenticated"}';
select tests.ok(not public.username_available('ALICE'), 'a taken username is not available, in any letter case');
select tests.ok((select company = 'Fab Co' and institution is null and job_title is null from public.get_public_profile('alice')),
  'a public profile shows company, institution and job title only when ticked');
select tests.ok((select count(*) = 0 from public.profiles where username = 'alice'), 'Bob still cannot read Alice''s profile row');
update public.profiles set show_company = false where id = '00000000-0000-4000-8000-00000000000a';
reset role;
select tests.ok((select show_company from public.profiles where id = '00000000-0000-4000-8000-00000000000a'), 'Bob cannot change Alice''s privacy choices');

set local role anon;
set local request.jwt.claims to '{"role": "anon"}';
select tests.refused($$select public.username_available('x_y_z')$$, 'visitors cannot probe usernames');
select tests.refused($$select public.delete_my_account()$$, 'visitors cannot call account deletion');

-- ---------------------------------------------------------------- avatars
reset role;
select tests.ok((select public and file_size_limit = 1048576 from storage.buckets where id = 'avatars'), 'the avatars bucket exists, public read, 1 MB');
set local role authenticated;
set local request.jwt.claims to '{"sub": "00000000-0000-4000-8000-00000000000a", "role": "authenticated"}';
insert into storage.objects (bucket_id, name) values ('avatars', '00000000-0000-4000-8000-00000000000a/me.webp');
select tests.ok((select count(*) = 1 from storage.objects where bucket_id = 'avatars'), 'Alice uploads her avatar into her folder');
select tests.refused($$insert into storage.objects (bucket_id, name) values ('avatars', '00000000-0000-4000-8000-00000000000b/x.webp')$$, 'avatars cannot go into another user''s folder');

-- ---------------------------------------------------------------- account deletion
reset role;
set local role authenticated;
set local request.jwt.claims to '{"sub": "00000000-0000-4000-8000-00000000000b", "role": "authenticated"}';
insert into public.bookmarks (resource_type, resource_id) values ('lesson', 'learn:finfet');
select public.delete_my_account();
reset role;
select tests.ok((select count(*) = 1 from auth.users) and (select count(*) = 1 from public.profiles)
  and exists (select 1 from auth.users where id = '00000000-0000-4000-8000-00000000000a'),
  'delete_my_account removes only the caller');
select tests.ok((select count(*) = 0 from public.bookmarks) and (select count(*) = 0 from public.user_preferences where user_id = '00000000-0000-4000-8000-00000000000b'),
  'the caller''s rows go with the account');

rollback;
