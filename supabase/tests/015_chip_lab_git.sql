-- Chip Lab Git integration (migration 21) checks: GitHub links, installations and audit rows are owner-read-only, only
-- the service role (the Edge Function) writes them, students can unlink and forget through functions, the rate limit
-- counts audit rows, runs keep their source revision, and nothing token-like has anywhere to live.
\set ON_ERROR_STOP 1
set client_min_messages = notice;
begin;
create schema tests;
grant usage on schema tests to anon, authenticated, service_role;
insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-4000-8000-000000000a15', 'asha15@example.test', '{}'),
  ('00000000-0000-4000-8000-000000000b15', 'ravi15@example.test', '{}');
create function tests.ok(cond boolean, what text) returns void language plpgsql as $$
begin
  if cond is not true then raise exception 'FAIL: %', what; end if;
  raise notice 'ok - %', what;
end $$;
grant execute on function tests.ok(boolean, text) to anon, authenticated, service_role;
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
grant execute on function tests.refused(text, text) to anon, authenticated, service_role;
create table tests.kv (k text primary key, v text);
grant all on tests.kv to anon, authenticated, service_role;
create function tests.get(key text) returns text language sql as $$ select v from tests.kv where k = key $$;
grant execute on function tests.get(text) to anon, authenticated, service_role;

-- ---------------------------------------------------------------- Asha has a design
set local role authenticated;
set local request.jwt.claims to '{"sub": "00000000-0000-4000-8000-000000000a15", "role": "authenticated"}';
insert into public.chip_lab_designs (client_id, name, files, top_module) values ('git', 'Git design', '{"rtl/top.sv": "module top; endmodule"}', 'top');
insert into tests.kv select 'd', id::text from public.chip_lab_designs where client_id = 'git';

-- Students can't write any GitHub table themselves.
select tests.refused($$insert into public.chip_lab_github_accounts (user_id, github_user_id, login) values ('00000000-0000-4000-8000-000000000a15', 1, 'asha')$$, 'a student can''t link a GitHub account directly');
select tests.refused($$insert into public.chip_lab_github_installations (user_id, installation_id, account_login, account_type, repository_selection) values ('00000000-0000-4000-8000-000000000a15', 7, 'asha', 'User', 'all')$$, 'or claim an App installation');
select tests.refused($$insert into public.chip_lab_repo_links (design_id, user_id, installation_id, repo_id, repo_full_name, private, default_branch, branch) values (tests.get('d')::uuid, '00000000-0000-4000-8000-000000000a15', 7, 9, 'asha/chip', true, 'main', 'main')$$, 'or link a repository');
select tests.refused($$insert into public.chip_lab_git_audit (user_id, action, ok) values ('00000000-0000-4000-8000-000000000a15', 'commit', true)$$, 'or write the audit log');
select tests.refused($$select public.chip_lab_git_rate_ok('00000000-0000-4000-8000-000000000a15', 'commit')$$, 'or call the rate-limit check');

-- ---------------------------------------------------------------- the Edge Function (service role) links things
reset role;
set local role service_role;
insert into public.chip_lab_github_accounts (user_id, github_user_id, login) values ('00000000-0000-4000-8000-000000000a15', 1001, 'asha-dev');
insert into public.chip_lab_github_installations (user_id, installation_id, account_login, account_type, repository_selection) values ('00000000-0000-4000-8000-000000000a15', 77, 'asha-dev', 'User', 'selected');
insert into public.chip_lab_repo_links (design_id, user_id, installation_id, repo_id, repo_full_name, private, default_branch, branch, base_commit, base_blobs, mapping)
  values (tests.get('d')::uuid, '00000000-0000-4000-8000-000000000a15', 77, 501, 'asha-dev/alu-core', true, 'main', 'main', repeat('a', 40),
          '{"src/alu.sv": "0123456789abcdef0123456789abcdef01234567"}', '[{"repo": "src/", "chip": "rtl/"}]');
insert into public.chip_lab_git_audit (user_id, design_id, action, repo_full_name, ref, commit_sha, ok) values ('00000000-0000-4000-8000-000000000a15', tests.get('d')::uuid, 'import', 'asha-dev/alu-core', 'main', repeat('a', 40), true);
select tests.refused($$insert into public.chip_lab_repo_links (design_id, user_id, installation_id, repo_id, repo_full_name, private, default_branch, branch) values (gen_random_uuid(), '00000000-0000-4000-8000-000000000a15', 77, 1, '../../etc', false, 'main', 'main')$$, 'a repository name with path characters is refused');
select tests.refused($$update public.chip_lab_repo_links set base_commit = 'HEAD'$$, 'a base commit must be a full commit id');
select tests.refused($$update public.chip_lab_repo_links set mapping = '[]'$$, 'a mapping needs at least one folder pair');
select tests.refused($$update public.chip_lab_github_installations set status = 'stolen'$$, 'an installation status must be known');

-- Rate limit: 60 writes an hour, 300 actions in all.
select tests.ok(public.chip_lab_git_rate_ok('00000000-0000-4000-8000-000000000a15', 'commit'), 'a fresh user may commit');
insert into public.chip_lab_git_audit (user_id, action, ok) select '00000000-0000-4000-8000-000000000a15', 'commit', true from generate_series(1, 59);
select tests.ok(not public.chip_lab_git_rate_ok('00000000-0000-4000-8000-000000000a15', 'commit'), 'the 61st write in an hour is refused');
select tests.ok(public.chip_lab_git_rate_ok('00000000-0000-4000-8000-000000000a15', 'history'), 'reads are still allowed');
insert into public.chip_lab_git_audit (user_id, action, ok) select '00000000-0000-4000-8000-000000000a15', 'history', true from generate_series(1, 240);
select tests.ok(not public.chip_lab_git_rate_ok('00000000-0000-4000-8000-000000000a15', 'history'), 'the 301st action in an hour is refused');
select tests.ok(public.chip_lab_git_rate_ok('00000000-0000-4000-8000-000000000b15', 'commit'), 'limits are per user');
update public.chip_lab_git_audit set created_at = now() - interval '2 hours' where action in ('commit', 'history');
select tests.ok(public.chip_lab_git_rate_ok('00000000-0000-4000-8000-000000000a15', 'commit'), 'the limits reset after an hour');
delete from public.chip_lab_git_audit where action in ('commit', 'history');

-- The Edge Function's bookkeeping functions.
select public.chip_lab_git_save_connection('00000000-0000-4000-8000-000000000a15', 1001, 'asha-dev',
  '[{"installation_id": 77, "account_login": "asha-dev", "account_type": "User", "repository_selection": "selected", "repo_ids": [501, 502]}]');
select tests.ok((select repo_ids = '{501,502}' and status = 'active' from public.chip_lab_github_installations where installation_id = 77), 'connecting stores the repositories the GitHub user proved access to');
select tests.ok((select (public.chip_lab_git_context('00000000-0000-4000-8000-000000000a15', tests.get('d')::uuid) -> 'link' ->> 'repo_full_name') = 'asha-dev/alu-core'), 'the context has the design''s link');
select tests.ok((select (public.chip_lab_git_context('00000000-0000-4000-8000-000000000b15', tests.get('d')::uuid) ->> 'design')::boolean = false
  and (public.chip_lab_git_context('00000000-0000-4000-8000-000000000b15', tests.get('d')::uuid) -> 'link') = 'null'::jsonb), 'another user''s context has neither the design nor its link');
select tests.refused($$select public.chip_lab_git_save_link('00000000-0000-4000-8000-000000000a15', tests.get('d')::uuid, '{"installation_id": 77, "repo_id": 999, "repo_full_name": "someone/secret", "private": true, "default_branch": "main", "branch": "main"}')$$,
  'a repository outside the user''s installation can''t be linked');
select tests.refused($$select public.chip_lab_git_save_link('00000000-0000-4000-8000-000000000b15', tests.get('d')::uuid, '{"installation_id": 77, "repo_id": 501, "repo_full_name": "asha-dev/alu-core", "private": true, "default_branch": "main", "branch": "main"}')$$,
  'nobody can link a repository to someone else''s design');
select public.chip_lab_git_update_link('00000000-0000-4000-8000-000000000a15', tests.get('d')::uuid, jsonb_build_object('base_commit', repeat('b', 40), 'base_blobs', '{"src/alu.sv": "1111111111111111111111111111111111111111"}'::jsonb));
select tests.ok((select base_commit = repeat('b', 40) and synced_at is not null from public.chip_lab_repo_links), 'syncing stores the new base commit and time');
select public.chip_lab_git_repos_removed(77, '{501}');
select tests.ok((select status = 'revoked' from public.chip_lab_repo_links) and (select repo_ids = '{502}' from public.chip_lab_github_installations where installation_id = 77), 'removing the repository from the installation revokes the link');
select tests.refused($$select public.chip_lab_git_update_link('00000000-0000-4000-8000-000000000a15', tests.get('d')::uuid, '{"branch": "dev"}')$$, 'a revoked link can''t be used');
select public.chip_lab_git_save_connection('00000000-0000-4000-8000-000000000a15', 1001, 'asha-dev',
  '[{"installation_id": 77, "account_login": "asha-dev", "account_type": "User", "repository_selection": "selected", "repo_ids": [501, 502]}]');
select tests.ok((select status = 'active' from public.chip_lab_repo_links), 'granting access again (reconnecting) restores it');
select public.chip_lab_git_set_installation(77, 'suspended');
select tests.ok((select status = 'revoked' from public.chip_lab_repo_links), 'suspending the installation revokes the link');
select public.chip_lab_git_set_installation(77, 'active');
select tests.ok((select status = 'active' from public.chip_lab_repo_links), 'unsuspending restores it');
select public.chip_lab_git_log('00000000-0000-4000-8000-000000000a15', tests.get('d')::uuid, 'history', 'asha-dev/alu-core', 'main', 'nope', false, repeat('x', 400));
select tests.ok((select commit_sha is null and char_length(detail) = 300 from public.chip_lab_git_audit where action = 'history'), 'audit rows are trimmed and keep only real commit ids');
select public.chip_lab_git_log('00000000-0000-4000-8000-000000000b15', tests.get('d')::uuid, 'history', null, null, null, true, null);
select tests.ok((select design_id is null from public.chip_lab_git_audit where user_id = '00000000-0000-4000-8000-000000000b15'), 'an audit row never points at someone else''s design');
delete from public.chip_lab_git_audit where action in ('history', 'connect');

-- ---------------------------------------------------------------- Asha reads her own rows; runs keep their revision
reset role;
set local role authenticated;
set local request.jwt.claims to '{"sub": "00000000-0000-4000-8000-000000000a15", "role": "authenticated"}';
select tests.ok((select count(*) from public.chip_lab_repo_links) = 1 and (select count(*) from public.chip_lab_github_installations) = 1 and (select count(*) from public.chip_lab_git_audit) = 1, 'the owner reads their link, installation and audit row');
select tests.refused($$update public.chip_lab_repo_links set branch = 'evil'$$, 'but can''t edit the link');
insert into tests.kv select 'run', public.chip_lab_record_run(tests.get('d')::uuid, jsonb_build_object('kind', 'simulate', 'engine', 'x', 'engine_version', '1', 'status', 'completed', 'duration_ms', 1,
  'git_repo', 'asha-dev/alu-core', 'git_branch', 'main', 'git_commit', repeat('a', 40), 'git_dirty', true)) ->> 'id';
select tests.ok((select git_repo = 'asha-dev/alu-core' and git_branch = 'main' and git_commit = repeat('a', 40) and git_dirty from public.chip_lab_runs where id = tests.get('run')::uuid), 'a run keeps the repository, branch and commit it ran, and that it had local changes');
insert into tests.kv select 'run2', public.chip_lab_record_run(tests.get('d')::uuid, '{"kind": "simulate", "engine": "x", "engine_version": "1", "status": "completed", "duration_ms": 1, "git_commit": "not-a-sha"}') ->> 'id';
select tests.ok((select git_commit is null from public.chip_lab_runs where id = tests.get('run2')::uuid), 'a malformed commit id is not stored');
select tests.ok((select (e -> 'chip_lab_repo_links') is not null and jsonb_array_length(e -> 'chip_lab_git_audit') = 1 from (select public.export_my_data() e) x), 'the data export includes the GitHub tables');

-- ---------------------------------------------------------------- Ravi sees and changes nothing of Asha's
set local request.jwt.claims to '{"sub": "00000000-0000-4000-8000-000000000b15", "role": "authenticated"}';
select tests.ok((select count(*) from public.chip_lab_repo_links) + (select count(*) from public.chip_lab_github_installations) + (select count(*) from public.chip_lab_github_accounts) + (select count(*) from public.chip_lab_git_audit) = 0, 'another user sees no GitHub rows');
select public.chip_lab_unlink_repo(tests.get('d')::uuid);
set local request.jwt.claims to '{"sub": "00000000-0000-4000-8000-000000000a15", "role": "authenticated"}';
select tests.ok((select count(*) from public.chip_lab_repo_links) = 1, 'another user can''t unlink Asha''s repository');

-- ---------------------------------------------------------------- unlink and forget
select public.chip_lab_unlink_repo(tests.get('d')::uuid);
select tests.ok((select count(*) from public.chip_lab_repo_links) = 0, 'the owner can unlink their repository');
select tests.ok((select count(*) from public.chip_lab_git_audit where action = 'unlink') = 1, 'unlinking is audited');
select public.chip_lab_forget_github();
select tests.ok((select count(*) from public.chip_lab_github_installations) + (select count(*) from public.chip_lab_github_accounts) = 0, 'disconnecting GitHub forgets the account and installations');
select tests.ok((select count(*) from public.chip_lab_git_audit where action = 'disconnect-github') = 1, 'and is audited');

reset role;
set local role service_role;
insert into public.chip_lab_github_accounts (user_id, github_user_id, login) values ('00000000-0000-4000-8000-000000000b15', 2002, 'ravi-dev');
select public.chip_lab_git_forget_github_user(2002);
select tests.ok((select count(*) from public.chip_lab_github_accounts where github_user_id = 2002) = 0 and (select count(*) from public.chip_lab_git_audit where action = 'github-revoked') = 1,
  'revoking the App on GitHub forgets that GitHub user');
reset role;
set local role authenticated;
set local request.jwt.claims to '{"sub": "00000000-0000-4000-8000-000000000a15", "role": "authenticated"}';
select tests.refused($$select public.chip_lab_git_context('00000000-0000-4000-8000-000000000a15', null)$$, 'students can''t call the Edge Function''s functions');

set local role anon;
set local request.jwt.claims to '{"role": "anon"}';
select tests.refused($$select count(*) from public.chip_lab_repo_links$$, 'signed-out visitors can''t read repository links');
select tests.refused($$select public.chip_lab_forget_github()$$, 'or call the GitHub functions');

reset role;
select tests.ok(not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name in ('chip_lab_github_accounts', 'chip_lab_github_installations', 'chip_lab_repo_links', 'chip_lab_git_audit', 'chip_lab_runs') and column_name ~ '(token|secret|password|private_key)'),
  'no GitHub table (or run) has a column for a token or secret');
rollback;
