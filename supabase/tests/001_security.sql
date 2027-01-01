-- Security tests for the Semitree schema. Each check raises an exception on failure,
-- so the file stops at the first problem. Everything runs in one transaction that is rolled back.
--   npm run db:test
\set ON_ERROR_STOP 1
set client_min_messages = notice;
begin;
create schema tests;
grant usage on schema tests to anon, authenticated;

-- Two users, Alice and Bob, signed up through auth (the trigger creates their profiles).
insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-4000-8000-00000000000a', 'alice@example.test', '{"full_name": "Alice Rao", "avatar_url": "https://example.test/a.png"}'),
  ('00000000-0000-4000-8000-00000000000b', 'bob@example.test', '{"given_name": "Bob", "family_name": "Iyer"}');

create function tests.ok(cond boolean, what text) returns void language plpgsql as $$
begin
  if cond is not true then raise exception 'FAIL: %', what; end if;
  raise notice 'ok - %', what;
end $$;
grant execute on function tests.ok(boolean, text) to anon, authenticated;

-- Rows changed by a statement (0 when RLS hides the target rows).
create function tests.affected(stmt text) returns bigint language plpgsql as $$
declare n bigint;
begin
  execute stmt;
  get diagnostics n = row_count;
  return n;
end $$;
grant execute on function tests.affected(text) to anon, authenticated;

-- Expect a statement to be refused (permission, RLS or constraint).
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

-- ---------------------------------------------------------------- sign-up trigger
select tests.ok((select first_name = 'Alice' and avatar_url = 'https://example.test/a.png' from public.profiles where id = '00000000-0000-4000-8000-00000000000a'), 'sign-up creates a profile with the provider name and avatar');
select tests.ok((select first_name = 'Bob' and last_name = 'Iyer' from public.profiles where id = '00000000-0000-4000-8000-00000000000b'), 'given and family names are used');
select tests.ok((select count(*) = 2 from public.user_preferences), 'sign-up creates default preferences');
select tests.ok((select profile_visibility = 'private' and onboarding_completed = false from public.profiles where id = '00000000-0000-4000-8000-00000000000a'), 'profiles start private and not onboarded');

-- ---------------------------------------------------------------- every table is protected
select tests.ok(not exists (
  select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity), 'RLS is enabled on every table in public');
select tests.ok(not exists (
  select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and c.relkind = 'r' and c.relname not in ('quiz_answer_keys', 'assignment_grading', 'evaluation_configs', 'evaluation_jobs', 'evaluation_log', 'submission_evaluations') and not exists (select 1 from pg_policy p where p.polrelid = c.oid)), 'every table has at least one policy (the answer keys and the evaluation tables deliberately have none)');
select tests.ok(not exists (
  select 1 from unnest(array['anon', 'authenticated']) r, unnest(array['assignment_grading', 'evaluation_configs', 'evaluation_jobs', 'evaluation_log', 'submission_evaluations']) t, unnest(array['select', 'insert', 'update', 'delete']) a
  where has_table_privilege(r, 'public.' || t, a) or has_any_column_privilege(r, 'public.' || t, case a when 'delete' then 'select' else a end)), 'nobody can touch the evaluation tables through the API');
select tests.ok(not exists (
  select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.prosecdef and not exists (select 1 from unnest(p.proconfig) c where c like 'search_path=%')), 'every security definer function pins its search_path');
select tests.ok(not has_table_privilege('anon', 'public.saved_explorations', 'select') and not has_table_privilege('anon', 'public.profiles', 'select'), 'anon has no table privileges');
select tests.ok(not has_function_privilege('authenticated', 'public.handle_new_user()', 'execute'), 'internal trigger functions are not callable');

-- ---------------------------------------------------------------- Alice signs in
set local role authenticated;
set local request.jwt.claims to '{"sub": "00000000-0000-4000-8000-00000000000a", "role": "authenticated"}';

select tests.ok((select count(*) = 1 from public.profiles), 'Alice sees only her own profile');
update public.profiles set username = 'alice', bio = 'Learning lithography', profile_visibility = 'private' where id = auth.uid();
select tests.ok((select username = 'alice' from public.profiles), 'Alice updates her profile');
select tests.ok(tests.affected($q$update public.profiles set bio = 'x' where id = '00000000-0000-4000-8000-00000000000b'$q$) = 0, 'Alice cannot update Bob''s profile');
select tests.refused($$insert into public.profiles (id) values ('00000000-0000-4000-8000-0000000000cc')$$, 'users cannot insert profiles');
select tests.refused($$delete from public.profiles$$, 'users cannot delete profiles');
select tests.refused($$update public.profiles set id = '00000000-0000-4000-8000-00000000000b' where id = auth.uid()$$, 'Alice cannot take over Bob''s profile id');

-- Saved exploration: user_id comes from the session, not the client.
insert into public.saved_explorations (id, title, model_id, model_version, exploration_level, selected_component_id, snapshot, thumbnail_url)
values ('10000000-0000-4000-8000-000000000001', 'My FinFET', 'finfet', 1, 'device', 'fins',
  '{"format": "semitree.exploration", "version": 1, "engineVersion": "1.0.0", "model": {"id": "finfet", "version": 1, "levelId": "device"}}',
  '00000000-0000-4000-8000-00000000000a/finfet.webp');
select tests.ok((select user_id = auth.uid() from public.saved_explorations where id = '10000000-0000-4000-8000-000000000001'), 'user_id defaults to the signed-in user');
select tests.refused($$insert into public.saved_explorations (user_id, title, model_id, model_version, snapshot)
  values ('00000000-0000-4000-8000-00000000000b', 'Spoof', 'finfet', 1, '{"format": "semitree.exploration", "version": 1, "model": {"id": "finfet"}}')$$,
  'a client-supplied user_id for someone else is rejected');
select tests.refused($$insert into public.saved_explorations (title, model_id, model_version, snapshot) values ('Bad', 'finfet', 1, '{"format": "other", "version": 1, "model": {"id": "finfet"}}')$$,
  'a snapshot that is not the engine export format is rejected');
select tests.refused($$insert into public.saved_explorations (title, model_id, model_version, snapshot) values ('Bad', 'finfet', 1, '{"format": "semitree.exploration", "version": 1, "model": {"id": "planar-mosfet"}}')$$,
  'snapshot and model_id must name the same model');
select tests.refused($$insert into public.saved_explorations (title, model_id, model_version, snapshot, thumbnail_url) values ('Bad', 'finfet', 1, '{"format": "semitree.exploration", "version": 1, "model": {"id": "finfet"}}', '00000000-0000-4000-8000-00000000000b/x.webp')$$,
  'a thumbnail outside the owner''s folder is rejected');
select tests.refused($$update public.saved_explorations set user_id = '00000000-0000-4000-8000-00000000000b' where id = '10000000-0000-4000-8000-000000000001'$$,
  'an exploration cannot be given to another user');

insert into public.exploration_notes (exploration_id, component_id, learning_module_id, title, content)
values ('10000000-0000-4000-8000-000000000001', 'fins', 'learn:finfet', 'Fin height', 'Effective width is about 2H + W.');
insert into public.bookmarks (resource_type, resource_id) values ('lesson', 'learn:finfet');
select public.record_progress('transistors', 'learn:finfet', 40::smallint);
select public.record_progress('transistors', 'learn:finfet', 20::smallint);
select tests.ok((select completion_percentage = 40 and status = 'in_progress' from public.learning_progress where lesson_id = 'learn:finfet'), 'progress never goes down');
select public.record_progress('transistors', 'learn:finfet', 100::smallint);
select public.record_progress('transistors', 'learn:finfet', 10::smallint);
select tests.ok((select completion_percentage = 100 and status = 'completed' and completed_at is not null from public.learning_progress where lesson_id = 'learn:finfet'), 'a completion is never undone');
insert into public.learning_activity (activity_type, resource_type, resource_id, metadata) values ('quiz_attempt', 'quiz', 'transistors-sample', '{"score": 4, "total": 5}');
select tests.refused($$update public.learning_activity set metadata = '{}'$$, 'activity cannot be edited');
select tests.refused($$insert into public.bookmarks (resource_type, resource_id) values ('lesson', 'bad key with spaces')$$, 'resource keys are validated');

-- Sharing.
select tests.ok((select char_length(share_slug) = 16 and user_id = auth.uid() from public.create_exploration_share('10000000-0000-4000-8000-000000000001', 'public', 'FinFET fins', null)), 'Alice shares her exploration with a random link');
insert into public.exploration_shares (exploration_id, user_id, share_slug, visibility)
values ('10000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-00000000000b', 'alice-unlisted-01', 'unlisted');
select tests.ok((select user_id = auth.uid() from public.exploration_shares where share_slug = 'alice-unlisted-01'), 'a share always records the exploration''s real owner');

-- Storage.
insert into storage.objects (bucket_id, name) values ('exploration-thumbnails', '00000000-0000-4000-8000-00000000000a/finfet.webp');
insert into storage.objects (bucket_id, name) values ('user-attachments', '00000000-0000-4000-8000-00000000000a/notes.pdf');
insert into storage.objects (bucket_id, name) values ('exploration-thumbnails', '00000000-0000-4000-8000-00000000000a/private.webp');
select tests.refused($$insert into storage.objects (bucket_id, name) values ('exploration-thumbnails', '00000000-0000-4000-8000-00000000000b/evil.webp')$$, 'uploads into another user''s folder are refused');
select tests.refused($$insert into storage.objects (bucket_id, name) values ('model-assets', 'finfet.glb')$$, 'users cannot write standard model assets');

-- ---------------------------------------------------------------- Bob signs in
set local request.jwt.claims to '{"sub": "00000000-0000-4000-8000-00000000000b", "role": "authenticated"}';
select tests.ok((select count(*) = 0 from public.saved_explorations), 'Bob cannot see Alice''s explorations');
select tests.ok((select count(*) = 0 from public.exploration_notes), 'Bob cannot see Alice''s notes');
select tests.ok((select count(*) = 0 from public.bookmarks), 'Bob cannot see Alice''s bookmarks');
select tests.ok((select count(*) = 0 from public.learning_progress), 'Bob cannot see Alice''s progress');
select tests.ok((select count(*) = 0 from public.learning_activity), 'Bob cannot see Alice''s activity');
select tests.ok((select count(*) = 0 from public.exploration_shares), 'Bob cannot list Alice''s shares');
select tests.ok((select count(*) = 1 from public.user_preferences), 'Bob sees only his own preferences');
select tests.ok(tests.affected($q$update public.saved_explorations set title = 'Hacked'$q$) = 0, 'Bob cannot edit Alice''s exploration');
select tests.ok(tests.affected($q$delete from public.saved_explorations$q$) = 0, 'Bob cannot delete Alice''s exploration');
select tests.ok(tests.affected($q$update public.exploration_shares set revoked_at = null$q$) = 0, 'Bob cannot change Alice''s shares');
select tests.refused($$insert into public.exploration_notes (exploration_id, content) values ('10000000-0000-4000-8000-000000000001', 'sneaky')$$, 'Bob cannot add a note to Alice''s exploration');
select tests.refused($$select public.create_exploration_share('10000000-0000-4000-8000-000000000001')$$, 'Bob cannot share Alice''s exploration');
select tests.refused($$insert into public.exploration_shares (exploration_id, share_slug) values ('10000000-0000-4000-8000-000000000001', 'bob-steals-it-01')$$, 'Bob cannot insert a share for Alice''s exploration');
select tests.ok((select count(*) = 0 from public.get_public_profile('alice')), 'a private profile is hidden from other members');
select tests.ok((select count(*) = 0 from storage.objects where name like '00000000-0000-4000-8000-00000000000a/notes.pdf'), 'Bob cannot read Alice''s attachments');
select tests.ok((select count(*) = 1 from storage.objects where bucket_id = 'exploration-thumbnails'), 'Bob sees only the shared thumbnail, not Alice''s private one');
select tests.ok(tests.affected($q$delete from storage.objects$q$) = 0, 'Bob cannot delete Alice''s files');
-- The shared exploration is readable by link, without the author's name while her profile is private.
select tests.ok((select model_id = 'finfet' and snapshot ->> 'format' = 'semitree.exploration' and author_username is null and author_name is null
  from public.get_shared_exploration('alice-unlisted-01')), 'a shared exploration opens by link; a private author stays anonymous');

-- ---------------------------------------------------------------- not signed in
reset role;
set local role anon;
set local request.jwt.claims to '{"role": "anon"}';
select tests.refused($$select * from public.saved_explorations$$, 'anon cannot read explorations');
select tests.refused($$select * from public.profiles$$, 'anon cannot read profiles');
select tests.refused($$select * from public.exploration_shares$$, 'anon cannot read the shares table');
select tests.refused($$select public.record_progress('a', 'b', 1::smallint)$$, 'anon cannot record progress');
select tests.refused($$select public.create_exploration_share('10000000-0000-4000-8000-000000000001')$$, 'anon cannot share');
select tests.ok((select count(*) = 1 from public.get_shared_exploration('alice-unlisted-01')), 'anon can open an unlisted share by its link');
select tests.ok((select count(*) = 1 from public.list_public_explorations()), 'the public gallery lists only public shares');
select tests.ok((select count(*) = 0 from public.get_shared_exploration('no-such-share-x')), 'unknown links return nothing');
select tests.ok((select count(*) = 1 from storage.objects where bucket_id = 'exploration-thumbnails'), 'anon can read a shared thumbnail only');
select tests.ok((select count(*) = 0 from storage.objects where bucket_id = 'user-attachments'), 'anon cannot read attachments');
select tests.refused($$insert into storage.objects (bucket_id, name) values ('exploration-thumbnails', 'anything.webp')$$, 'anon cannot upload');
select tests.ok((select count(*) = 0 from public.get_public_profile('alice')), 'a private profile is hidden from visitors');

-- ---------------------------------------------------------------- profile visibility
reset role;
set local role authenticated;
set local request.jwt.claims to '{"sub": "00000000-0000-4000-8000-00000000000a", "role": "authenticated"}';
update public.profiles set profile_visibility = 'members' where id = auth.uid();
set local request.jwt.claims to '{"sub": "00000000-0000-4000-8000-00000000000b", "role": "authenticated"}';
select tests.ok((select count(*) = 1 from public.get_public_profile('alice')), 'a members-only profile is visible to signed-in members');
select tests.ok((select author_username = 'alice' from public.get_shared_exploration('alice-unlisted-01')), 'members see the author of a shared exploration');
reset role;
set local role anon;
set local request.jwt.claims to '{"role": "anon"}';
select tests.ok((select count(*) = 0 from public.get_public_profile('alice')), 'a members-only profile is hidden from visitors');
select tests.ok((select author_username is null from public.get_shared_exploration('alice-unlisted-01')), 'visitors do not see a members-only author');
reset role;
update public.profiles set profile_visibility = 'public' where id = '00000000-0000-4000-8000-00000000000a';
set local role anon;
set local request.jwt.claims to '{"role": "anon"}';
select tests.ok((select username = 'alice' and bio = 'Learning lithography' from public.get_public_profile('alice')), 'a public profile is visible to everyone');

-- ---------------------------------------------------------------- revoking a share
reset role;
set local role authenticated;
set local request.jwt.claims to '{"sub": "00000000-0000-4000-8000-00000000000a", "role": "authenticated"}';
select public.revoke_exploration_share(id) from public.exploration_shares;
select tests.ok((select count(*) = 2 from public.exploration_shares where revoked_at is not null), 'Alice revokes her shares; the rows are kept for her');
reset role;
set local role anon;
set local request.jwt.claims to '{"role": "anon"}';
select tests.ok((select count(*) = 0 from public.get_shared_exploration('alice-unlisted-01')), 'a revoked link stops working');
select tests.ok((select count(*) = 0 from public.list_public_explorations()), 'a revoked share leaves the gallery');
select tests.ok((select count(*) = 0 from storage.objects where bucket_id = 'exploration-thumbnails'), 'the thumbnail is private again');

-- ---------------------------------------------------------------- deleting the account removes the data
reset role;
delete from auth.users where id = '00000000-0000-4000-8000-00000000000a';
select tests.ok((select count(*) = 0 from public.saved_explorations) and (select count(*) = 0 from public.exploration_notes)
  and (select count(*) = 0 from public.bookmarks) and (select count(*) = 0 from public.learning_progress)
  and (select count(*) = 0 from public.learning_activity) and (select count(*) = 0 from public.exploration_shares)
  and (select count(*) = 1 from public.profiles), 'deleting a user removes all of their rows');

rollback;
