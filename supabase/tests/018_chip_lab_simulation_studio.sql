-- Chip Lab Simulation Studio (migration 23) checks: states and functional results are stored apart and can't contradict
-- each other, stored inputs are checked, private and cleaned up, and everything stays with its owner.
\set ON_ERROR_STOP 1
set client_min_messages = notice;
begin;
create schema tests;
grant usage on schema tests to anon, authenticated;
insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-4000-8000-000000000a18', 'asha18@example.test', '{}'),
  ('00000000-0000-4000-8000-000000000b18', 'ravi18@example.test', '{}');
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
create table tests.kv (k text primary key, v text);
grant all on tests.kv to anon, authenticated;
create function tests.get(key text) returns text language sql as $$ select v from tests.kv where k = key $$;
grant execute on function tests.get(text) to anon, authenticated;

-- ---------------------------------------------------------------- Asha records a simulation with its inputs
set local role authenticated;
set local request.jwt.claims to '{"sub": "00000000-0000-4000-8000-000000000a18", "role": "authenticated"}';
insert into public.chip_lab_designs (client_id, name, files, top_module)
  values ('sim', 'Sim', '{"rtl/top.v": "module top; endmodule", "tb/top_tb.v": "module top_tb; endmodule"}', 'top');
insert into tests.kv select 'd', id::text from public.chip_lab_designs where client_id = 'sim';
insert into tests.kv values ('base', jsonb_build_object('kind', 'simulate', 'engine', 'Semitree Simulation Engine', 'engine_version', 's1', 'status', 'completed', 'verdict', 'PASS', 'duration_ms', 80,
  'top_module', 'top_tb', 'testbench', 'tb/top_tb.v', 'exit_code', 0, 'started_at', '2026-12-22T10:00:00Z', 'finished_at', '2026-12-22T10:00:01Z', 'config_name', 'Counter Reset Test',
  'design_top', 'top', 'design_sha256', repeat('a', 64), 'testbench_sha256', repeat('b', 64), 'sim_state', 'completed', 'functional_status', 'passed',
  'stages', '{"preparation": "succeeded", "compilation": "succeeded", "elaboration": "succeeded", "execution": "succeeded"}'::jsonb, 'environment', 'browser: Chrome 143')::text);
create function pg_temp.rec(over jsonb) returns jsonb language sql as $$ select public.chip_lab_record_run(tests.get('d')::uuid, tests.get('base')::jsonb || over) $$;
insert into tests.kv select 'run', pg_temp.rec(jsonb_build_object('id', '11111111-1111-4111-8111-111111111118', 'inputs_bytes', 900,
  'inputs_path', '00000000-0000-4000-8000-000000000a18/' || tests.get('d') || '/11111111-1111-4111-8111-111111111118.src.json.gz')) ->> 'id';
select tests.ok((select sim_state = 'completed' and functional_status = 'passed' and config_name = 'Counter Reset Test' and design_top = 'top' and top_module = 'top_tb'
    and design_sha256 = repeat('a', 64) and testbench_sha256 = repeat('b', 64) and stages ->> 'elaboration' = 'succeeded' and finished_at - started_at = interval '1 second'
    and environment = 'browser: Chrome 143' and inputs_bytes = 900 and inputs_path like '%.src.json.gz' and user_id = '00000000-0000-4000-8000-000000000a18'
    from public.chip_lab_runs where id = tests.get('run')::uuid), 'a simulation keeps its state, tops, fingerprints, times and inputs');
select pg_temp.rec('{"rerun_of": "11111111-1111-4111-8111-111111111118"}');
select tests.ok((select count(*) from public.chip_lab_runs where rerun_of = tests.get('run')::uuid) = 1, 'a rerun is a new row that names the run it repeats');
select pg_temp.rec('{"rerun_of": "99999999-9999-4999-8999-999999999999", "config_name": "Unknown origin"}');
select tests.ok((select rerun_of is null from public.chip_lab_runs where config_name = 'Unknown origin'), 'a run that isn''t part of the project can''t be named as its origin');
select public.chip_lab_record_run(tests.get('d')::uuid, '{"kind": "compile", "engine": "x", "engine_version": "1", "status": "success", "duration_ms": 1}');
select tests.ok((select sim_state is null and inputs_path is null from public.chip_lab_runs where kind = 'compile'), 'a record without the new fields (an older page) is still accepted');

select tests.refused($$select pg_temp.rec('{"sim_state": "timed-out"}')$$, 'a run that timed out can''t be stored as passed');
select tests.refused($$select pg_temp.rec('{"sim_state": null}')$$, 'nor one without a state');
select tests.refused($$select pg_temp.rec('{"sim_state": "great"}')$$, 'an unknown state is refused');
select tests.refused($$select pg_temp.rec('{"functional_status": "all good"}')$$, 'an unknown functional status is refused');
select tests.refused($$select pg_temp.rec('{"design_sha256": "abc"}')$$, 'a malformed fingerprint is refused');
select tests.refused($$select pg_temp.rec('{"design_top": "a; drop table x"}')$$, 'a design top that isn''t a module name is refused');
select tests.refused($$select pg_temp.rec('{"finished_at": "2026-12-22T09:00:00Z"}')$$, 'a run can''t end before it starts');
select tests.refused($$select pg_temp.rec('{"kind": "compile", "verdict": null}')$$, 'a compile can''t have a simulation state');
select tests.refused($$select pg_temp.rec(jsonb_build_object('stages', jsonb_build_object('x', (select string_agg(md5(i::text), '') from generate_series(1, 60) i))))$$, 'an oversized stage list is refused');
select tests.refused($$select pg_temp.rec(jsonb_build_object('id', '22222222-2222-4222-8222-222222222218', 'inputs_path', '00000000-0000-4000-8000-000000000b18/' || tests.get('d') || '/22222222-2222-4222-8222-222222222218.src.json.gz'))$$, 'inputs in someone else''s folder are refused');
select tests.refused($$select pg_temp.rec(jsonb_build_object('id', '22222222-2222-4222-8222-222222222218', 'inputs_path', '00000000-0000-4000-8000-000000000a18/' || tests.get('d') || '/11111111-1111-4111-8111-111111111118.src.json.gz'))$$, 'so are another run''s inputs');
select tests.refused($$update public.chip_lab_runs set functional_status = 'passed'$$, 'a stored result can''t be edited');

-- ---------------------------------------------------------------- storage
insert into storage.objects (bucket_id, name) values ('chip-lab-sim-inputs', (select inputs_path from public.chip_lab_runs where id = tests.get('run')::uuid));
select tests.ok((select count(*) from storage.objects where bucket_id = 'chip-lab-sim-inputs') = 1, 'the owner uploads and reads a run''s inputs');
select tests.refused($$insert into storage.objects (bucket_id, name) values ('chip-lab-sim-inputs', '00000000-0000-4000-8000-000000000a18/' || tests.get('d') || '/anything.txt')$$, 'only files named after a run are accepted');
select tests.refused($$insert into storage.objects (bucket_id, name) values ('chip-lab-sim-inputs', '00000000-0000-4000-8000-000000000a18/33333333-3333-4333-8333-333333333318/11111111-1111-4111-8111-111111111118.src.json.gz')$$, 'and only for one''s own project');
with u as (update storage.objects set name = name where bucket_id = 'chip-lab-sim-inputs' returning 1) select tests.ok((select count(*) from u) = 0, 'stored inputs can''t be changed');

set local request.jwt.claims to '{"sub": "00000000-0000-4000-8000-000000000b18", "role": "authenticated"}';
select tests.ok((select count(*) from public.chip_lab_runs) = 0 and (select count(*) from storage.objects where bucket_id = 'chip-lab-sim-inputs') = 0, 'another user sees neither the runs nor their inputs');
select tests.refused($$select pg_temp.rec('{}')$$, 'nor records a run in someone else''s project');
delete from storage.objects where bucket_id = 'chip-lab-sim-inputs';
set local role anon;
set local request.jwt.claims to '{"role": "anon"}';
select tests.refused($$select pg_temp.rec('{}')$$, 'a visitor who isn''t signed in records nothing');
select tests.ok((select count(*) from storage.objects where bucket_id = 'chip-lab-sim-inputs') = 0, 'and reads no inputs');

-- ---------------------------------------------------------------- limits, trash and delete forever
set local role authenticated;
set local request.jwt.claims to '{"sub": "00000000-0000-4000-8000-000000000a18", "role": "authenticated"}';
select tests.ok((select count(*) from storage.objects where bucket_id = 'chip-lab-sim-inputs') = 1, 'another user couldn''t delete them either');
select count(pg_temp.rec('{}')) from generate_series(1, 96);
reset role;
update public.chip_lab_runs set created_at = now() - interval '1 hour' where id = tests.get('run')::uuid;
set local role authenticated;
insert into tests.kv select 'over', pg_temp.rec('{}')::text;
select tests.ok((tests.get('over')::jsonb -> 'removed_inputs' ->> 0) like '%111118.src.json.gz' and jsonb_array_length(tests.get('over')::jsonb -> 'removed_inputs') = 1, 'the run dropped by the 100-run limit hands back its inputs for deletion');
select pg_temp.rec(jsonb_build_object('id', '44444444-4444-4444-8444-444444444418', 'inputs_path', '00000000-0000-4000-8000-000000000a18/' || tests.get('d') || '/44444444-4444-4444-8444-444444444418.src.json.gz'));
select public.chip_lab_trash_design(tests.get('d')::uuid, true);
select tests.refused($$insert into storage.objects (bucket_id, name) values ('chip-lab-sim-inputs', '00000000-0000-4000-8000-000000000a18/' || tests.get('d') || '/55555555-5555-4555-8555-555555555518.src.json.gz')$$, 'nothing is uploaded to a project in the trash');
insert into tests.kv select 'purge', public.chip_lab_purge_design(tests.get('d')::uuid, 'Sim', true)::text;
select tests.ok(jsonb_array_length(tests.get('purge')::jsonb -> 'inputs') = 1, 'delete forever lists the stored inputs to remove');
rollback;
