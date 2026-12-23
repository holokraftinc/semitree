-- Chip Lab release hardening (migration 24) checks: monitoring without source code, the storage limit, unused files, and a
-- second client of the same account (the shape the Windows app would use) that writes to the table directly.
\set ON_ERROR_STOP 1
set client_min_messages = notice;
begin;
create schema tests;
grant usage on schema tests to anon, authenticated;
insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-4000-8000-000000000a19', 'asha19@example.test', '{}'),
  ('00000000-0000-4000-8000-000000000b19', 'ravi19@example.test', '{}');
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
  exception when insufficient_privilege or check_violation or unique_violation or not_null_violation or foreign_key_violation or raise_exception or invalid_text_representation or undefined_table then
    if sqlerrm like 'FAIL:%' then raise; end if;
    raise notice 'ok - % (refused: %)', what, sqlstate;
    return;
  end;
  raise exception 'FAIL: % (statement was allowed)', what;
end $$;
grant execute on function tests.refused(text, text) to anon, authenticated;
create table tests.kv (k text primary key, v text);
grant all on tests.kv to anon, authenticated;
create function tests.get(key text) returns text language sql as $$ select v from tests.kv where k = key $$;
grant execute on function tests.get(text) to anon, authenticated;

set local role authenticated;
set local request.jwt.claims to '{"sub": "00000000-0000-4000-8000-000000000a19", "role": "authenticated"}';
insert into public.chip_lab_designs (client_id, name, files, top_module)
  values ('m', 'Secret project name', '{"rtl/top.v": "module top; /* topsecret */ endmodule"}', 'top');
insert into tests.kv select 'd', id::text from public.chip_lab_designs where client_id = 'm';

-- ---------------------------------------------------------------- monitoring
select public.chip_lab_record_run(tests.get('d')::uuid, jsonb_build_object('id', '11111111-1111-4111-8111-000000000019', 'kind', 'compile', 'engine', 'Semitree RTL Compiler', 'engine_version', 's1',
  'status', 'success', 'duration_ms', 100, 'top_module', 'top', 'summary', '{"diagnostics": [{"message": "topsecret"}]}'::jsonb));
select public.chip_lab_record_run(tests.get('d')::uuid, jsonb_build_object('id', '22222222-2222-4222-8222-000000000019', 'kind', 'simulate', 'engine', 'Semitree Simulation Engine', 'engine_version', 's1',
  'status', 'timeout', 'duration_ms', 15000, 'sim_state', 'timed-out', 'functional_status', 'inconclusive', 'environment', 'browser: Chrome 143', 'summary', '{"limit": "wall-clock"}'::jsonb));
select public.chip_lab_record_run(tests.get('d')::uuid, jsonb_build_object('id', '33333333-3333-4333-8333-000000000019', 'kind', 'simulate', 'engine', 'Semitree Simulation Engine', 'engine_version', 's1',
  'status', 'crashed', 'duration_ms', 300, 'sim_state', 'simulation-failed', 'functional_status', 'not-run'));
select tests.refused('select * from private.chip_lab_job_events', 'a student can''t read the job log');
select tests.refused('select * from private.chip_lab_health(24)', 'a student can''t read the health numbers');
select tests.refused('select private.chip_lab_job(''11111111-1111-4111-8111-000000000019'')', 'a student can''t look a job up as an administrator');
delete from public.chip_lab_runs where id = '33333333-3333-4333-8333-000000000019';
reset role;
select tests.ok((select count(*) from private.chip_lab_job_events where user_id = '00000000-0000-4000-8000-000000000a19') = 3, 'every run is logged, and stays logged when the student deletes it');
select tests.ok(not exists (select 1 from private.chip_lab_job_events e where to_jsonb(e)::text ~* 'secret|asha19'), 'the log holds no code, project name, message or email');
select tests.ok((select jobs = 2 and timeouts = 1 and service_failures = 1 and design_errors = 0 and timeout_percent = 50.0 and longest_ms = 15000 from private.chip_lab_health(24) where kind = 'simulate'), 'health counts jobs, timeouts and engine failures apart');
select tests.ok((select count(*) from private.chip_lab_failed_jobs(24, 10)) = 2 and (select limit_hit from private.chip_lab_failed_jobs(24, 10) where status = 'timeout') = 'wall-clock', 'failed jobs are listed with the limit they hit');
select tests.ok((private.chip_lab_job('22222222-2222-4222-8222-000000000019') ->> 'state') = 'timed-out' and private.chip_lab_job('22222222-2222-4222-8222-000000000019')::text !~* 'secret', 'one job can be looked up without its code');
select tests.ok(private.chip_lab_job('33333333-3333-4333-8333-000000000019') ->> 'run_kept' = 'false', 'a deleted run is shown as deleted');

-- ---------------------------------------------------------------- storage limit
set local role authenticated;
select tests.ok(public.chip_lab_storage_ok(), 'an account under the limit may upload');
create function pg_temp.up(bucket text, uid text, f text) returns void language sql as $$ insert into storage.objects (bucket_id, name) values (bucket, uid || '/' || tests.get('d') || '/' || f) $$;
select pg_temp.up('chip-lab-logs', '00000000-0000-4000-8000-000000000a19', '11111111-1111-4111-8111-000000000019.log');
select pg_temp.up('chip-lab-logs', '00000000-0000-4000-8000-000000000a19', '44444444-4444-4444-8444-000000000019.log');
select pg_temp.up('chip-lab-logs', '00000000-0000-4000-8000-000000000a19', '55555555-5555-4555-8555-000000000019.log');
select tests.refused($q$select pg_temp.up('chip-lab-logs', '00000000-0000-4000-8000-000000000b19', '44444444-4444-4444-8444-000000000019.log')$q$, 'the owner rules still hold: nobody uploads into another account''s folder');
reset role;
update storage.objects set metadata = '{"size": 524288000}' where name like '%/44444444-4444-4444-8444-000000000019.log';
set local role authenticated;
select tests.ok(not public.chip_lab_storage_ok(), 'an account at the limit is told so');
select tests.refused($q$select pg_temp.up('chip-lab-logs', '00000000-0000-4000-8000-000000000a19', '66666666-6666-4666-8666-000000000019.log')$q$, 'an account at the limit can''t upload more');
select tests.refused($q$select pg_temp.up('chip-lab-waves', '00000000-0000-4000-8000-000000000a19', '66666666-6666-4666-8666-000000000019.vcd.gz')$q$, 'in any of the Chip Lab folders');
set local request.jwt.claims to '{"sub": "00000000-0000-4000-8000-000000000b19", "role": "authenticated"}';
select tests.ok(public.chip_lab_storage_ok(), 'another account isn''t affected');
reset role;
select tests.ok((select total_mb from private.chip_lab_storage_report() where bucket = 'chip-lab-logs') = 500.00, 'the storage report adds up');
select tests.ok((select percent_of_limit from private.chip_lab_storage_by_user(1)) = 100.0, 'and names the biggest account');

-- ---------------------------------------------------------------- files nothing refers to
update public.chip_lab_runs set log_path = '00000000-0000-4000-8000-000000000a19/' || tests.get('d') || '/11111111-1111-4111-8111-000000000019.log' where id = '11111111-1111-4111-8111-000000000019';
update storage.objects set created_at = now() - interval '2 days' where name like '%a19/%' and name not like '%/55555555%';
set local role authenticated;
select tests.ok((select count(*) from public.chip_lab_unused_files()) = 0, 'nobody is shown another account''s unused files');
set local request.jwt.claims to '{"sub": "00000000-0000-4000-8000-000000000a19", "role": "authenticated"}';
select tests.ok((select array_agg(path) from public.chip_lab_unused_files()) = array['00000000-0000-4000-8000-000000000a19/' || tests.get('d') || '/44444444-4444-4444-8444-000000000019.log'],
  'the owner is shown only the day-old file no run names, not the run''s log nor a fresh upload');
reset role;
set local role anon;
set local request.jwt.claims to '{"role": "anon"}';
select tests.refused('select * from public.chip_lab_unused_files()', 'a visitor can''t ask for unused files');
select tests.refused('select public.chip_lab_storage_ok()', 'or about storage');
reset role;

-- ---------------------------------------------------------------- a second client that writes to the table directly
set local role authenticated;
set local request.jwt.claims to '{"sub": "00000000-0000-4000-8000-000000000a19", "role": "authenticated"}';
create function pg_temp.files(t text) returns jsonb language sql as $$ select jsonb_build_object('rtl/top.v', t) $$;
create function pg_temp.d() returns public.chip_lab_designs language sql as $$ select * from public.chip_lab_designs where id = tests.get('d')::uuid $$;
create function pg_temp.kept() returns bigint language sql as $$ select count(*) from public.chip_lab_design_versions where design_id = tests.get('d')::uuid and reason = 'before-overwrite' $$;
-- The website autosaves (no version is made this soon after the last one), then the other client writes.
select tests.ok((public.chip_lab_save_design(tests.get('d')::uuid, (pg_temp.d()).revision, 'autosave', p_files => pg_temp.files('website autosave'))) ->> 'version_created' = 'false', 'the website autosaves');
insert into tests.kv select 'rev', (pg_temp.d()).revision::text;
update public.chip_lab_designs set files = pg_temp.files('other client 1') where id = tests.get('d')::uuid;
select tests.ok((pg_temp.d()).files ->> 'rtl/top.v' = 'other client 1' and (pg_temp.d()).revision = tests.get('rev')::integer + 1, 'the other client''s write is stored and raises the revision');
select tests.ok(exists (select 1 from public.chip_lab_design_versions where design_id = tests.get('d')::uuid and reason = 'before-overwrite' and files ->> 'rtl/top.v' = 'website autosave'), 'the copy it replaced is in the version history');
select tests.ok((public.chip_lab_save_design(tests.get('d')::uuid, tests.get('rev')::integer, 'save', p_files => pg_temp.files('website again'))) ->> 'status' = 'conflict', 'the website is told about the change and doesn''t overwrite it');
update public.chip_lab_designs set files = pg_temp.files('other client 2') where id = tests.get('d')::uuid;
update public.chip_lab_designs set files = pg_temp.files('other client 3') where id = tests.get('d')::uuid;
select tests.ok(pg_temp.kept() = 1, 'a client saving over its own last write doesn''t fill the history');
select tests.ok((public.chip_lab_save_design(tests.get('d')::uuid, (pg_temp.d()).revision, 'autosave', p_files => pg_temp.files('website autosave 2'))) ->> 'status' = 'saved', 'the website carries on from the newer copy');
update public.chip_lab_designs set files = pg_temp.files('other client 4') where id = tests.get('d')::uuid;
select tests.ok(pg_temp.kept() = 2 and exists (select 1 from public.chip_lab_design_versions where design_id = tests.get('d')::uuid and files ->> 'rtl/top.v' = 'website autosave 2'), 'work saved in between is kept again');
select public.chip_lab_save_design(tests.get('d')::uuid, (pg_temp.d()).revision, 'save', p_files => pg_temp.files('website version'));
update public.chip_lab_designs set files = pg_temp.files('other client 5') where id = tests.get('d')::uuid;
select tests.ok(pg_temp.kept() = 2, 'a copy that already is a version isn''t added twice');
insert into tests.kv select 'rev2', (pg_temp.d()).revision::text;
update public.chip_lab_designs set name = 'Renamed by the other client' where id = tests.get('d')::uuid;
select tests.ok(pg_temp.kept() = 2 and (pg_temp.d()).revision = tests.get('rev2')::integer + 1, 'a rename keeps no copy');
update public.chip_lab_designs set files = pg_temp.files('old'), client_updated_at = now() - interval '1 day' where id = tests.get('d')::uuid;
select tests.ok((pg_temp.d()).files ->> 'rtl/top.v' = 'other client 5', 'a write marked older than the stored copy still changes nothing');
-- What an older client reads is unchanged.
select tests.ok((select count(*) from (select id, client_id, name, kind, language, origin, top_module, revision, updated_at, files from public.chip_lab_designs) x) = 1, 'the columns an older client reads are still there');
set local request.jwt.claims to '{"sub": "00000000-0000-4000-8000-000000000b19", "role": "authenticated"}';
update public.chip_lab_designs set files = pg_temp.files('not mine') where id = tests.get('d')::uuid;
reset role;
select tests.ok((select files ->> 'rtl/top.v' from public.chip_lab_designs where id = tests.get('d')::uuid) = 'other client 5', 'another account''s direct write changes nothing');
delete from auth.users where id = '00000000-0000-4000-8000-000000000a19';
select tests.ok(not exists (select 1 from private.chip_lab_job_events where user_id = '00000000-0000-4000-8000-000000000a19') and not exists (select 1 from private.chip_lab_direct_writes), 'deleting the account deletes its job log');
rollback;
