-- Chip Lab verification (migration 19) checks: runs keep their testbench, assertion results are recorded only through
-- chip_lab_record_run, are owner-only, follow their run, and are in the data export.
\set ON_ERROR_STOP 1
set client_min_messages = notice;
begin;
create schema tests;
grant usage on schema tests to anon, authenticated;
insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-4000-8000-000000000a13', 'asha13@example.test', '{}'),
  ('00000000-0000-4000-8000-000000000b13', 'ravi13@example.test', '{}');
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

-- ---------------------------------------------------------------- Asha records a testbench run with assertion results
set local role authenticated;
set local request.jwt.claims to '{"sub": "00000000-0000-4000-8000-000000000a13", "role": "authenticated"}';
insert into public.chip_lab_designs (client_id, name, files, top_module)
  values ('ver', 'Verification', '{"rtl/top.sv": "module top; endmodule", "tb/top_tb.sv": "module top_tb; endmodule", "tb/edge_tb.sv": "module edge_tb; endmodule"}', 'top');
insert into tests.kv select 'd', id::text from public.chip_lab_designs where client_id = 'ver';
insert into tests.kv select 'run', public.chip_lab_record_run(tests.get('d')::uuid, jsonb_build_object(
  'kind', 'simulate', 'engine', 'Semitree Simulation Engine', 'engine_version', 's20260301-wasm1', 'status', 'completed', 'verdict', 'FAIL',
  'duration_ms', 80, 'testbench', 'tb/top_tb.sv',
  'assertions', jsonb_build_array(
    jsonb_build_object('file', 'tb/top_tb.sv', 'line', 12, 'label', 'a_reset', 'kind', 'immediate', 'status', 'passed', 'pass_count', 4),
    jsonb_build_object('file', 'tb/top_tb.sv', 'line', 15, 'kind', 'immediate', 'status', 'failed', 'pass_count', 3, 'fail_count', 1, 'message', 'q was 4'),
    jsonb_build_object('file', 'tb/top_tb.sv', 'line', 20, 'kind', 'immediate', 'status', 'not-executed')))) ->> 'id';
select tests.ok((select testbench = 'tb/top_tb.sv' from public.chip_lab_runs where id = tests.get('run')::uuid), 'a run keeps the testbench it ran');
select tests.ok((select count(*) = 3 and sum(pass_count) = 7 and sum(fail_count) = 1 from public.chip_lab_run_assertions where run_id = tests.get('run')::uuid), 'its three assertion results are stored with their counts');
select tests.ok((select bool_and(user_id = '00000000-0000-4000-8000-000000000a13' and design_id = tests.get('d')::uuid) from public.chip_lab_run_assertions), 'owned by the caller and tied to the design');
select tests.refused($$select public.chip_lab_record_run(tests.get('d')::uuid, '{"kind": "simulate", "engine": "x", "engine_version": "1", "status": "completed", "duration_ms": 1, "assertions": [{"file": "a.sv", "line": 1, "kind": "immediate", "status": "probably-fine"}]}')$$, 'an assertion status the engine can''t report is refused');
select tests.refused($$select public.chip_lab_record_run(tests.get('d')::uuid, '{"kind": "simulate", "engine": "x", "engine_version": "1", "status": "completed", "duration_ms": 1, "assertions": [{"file": "a.sv", "line": 0, "kind": "immediate", "status": "passed"}]}')$$, 'a line number below 1 is refused');
select tests.refused($$select public.chip_lab_record_run(tests.get('d')::uuid, jsonb_build_object('kind', 'simulate', 'engine', 'x', 'engine_version', '1', 'status', 'completed', 'duration_ms', 1,
  'assertions', (select jsonb_agg(jsonb_build_object('file', 'a.sv', 'line', i, 'kind', 'immediate', 'status', 'passed')) from generate_series(1, 501) i)))$$, 'more than 500 assertion results are refused');
select tests.refused($$select public.chip_lab_record_run(tests.get('d')::uuid, '{"kind": "simulate", "engine": "x", "engine_version": "1", "status": "completed", "duration_ms": 1, "testbench": ""}' ::jsonb || jsonb_build_object('testbench', repeat('x', 129)))$$, 'an over-long testbench path is refused');
select tests.ok((select count(*) from public.chip_lab_runs where design_id = tests.get('d')::uuid) = 1, 'refused records leave nothing behind');
select tests.refused($$insert into public.chip_lab_run_assertions (run_id, design_id, file, line, kind, status) values (tests.get('run')::uuid, tests.get('d')::uuid, 'a.sv', 1, 'immediate', 'passed')$$, 'assertion results can''t be inserted directly');
select tests.refused($$update public.chip_lab_run_assertions set status = 'passed'$$, 'or edited');
select tests.ok((select jsonb_array_length((public.export_my_data()) -> 'chip_lab_run_assertions')) = 3, 'the data export includes assertion results');
-- A second testbench of the same design: runs can be listed per testbench.
select public.chip_lab_record_run(tests.get('d')::uuid, '{"kind": "simulate", "engine": "x", "engine_version": "1", "status": "completed", "verdict": "PASS", "duration_ms": 1, "testbench": "tb/edge_tb.sv"}');
select tests.ok((select count(*) from public.chip_lab_runs where design_id = tests.get('d')::uuid and testbench = 'tb/edge_tb.sv') = 1, 'runs of each testbench can be told apart');

-- ---------------------------------------------------------------- Ravi sees nothing
set local request.jwt.claims to '{"sub": "00000000-0000-4000-8000-000000000b13", "role": "authenticated"}';
select tests.ok((select count(*) from public.chip_lab_run_assertions) = 0, 'another user sees none of the assertion results');
delete from public.chip_lab_run_assertions;
set local request.jwt.claims to '{"sub": "00000000-0000-4000-8000-000000000a13", "role": "authenticated"}';
select tests.ok((select count(*) from public.chip_lab_run_assertions) = 3, 'and can''t delete them');
delete from public.chip_lab_runs where id = tests.get('run')::uuid;
select tests.ok((select count(*) from public.chip_lab_run_assertions) = 0, 'deleting a run deletes its assertion results');

set local role anon;
set local request.jwt.claims to '{"role": "anon"}';
select tests.refused($$select count(*) from public.chip_lab_run_assertions$$, 'signed-out visitors can''t read assertion results');
rollback;
