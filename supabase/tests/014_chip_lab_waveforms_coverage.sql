-- Chip Lab waveforms and coverage (migration 20) checks: stored waveform paths are checked and capped per design,
-- coverage results are recorded only through chip_lab_record_run, kept apart by category, owner-only, and exported.
\set ON_ERROR_STOP 1
set client_min_messages = notice;
begin;
create schema tests;
grant usage on schema tests to anon, authenticated;
insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-4000-8000-000000000a14', 'asha14@example.test', '{}'),
  ('00000000-0000-4000-8000-000000000b14', 'ravi14@example.test', '{}');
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

-- ---------------------------------------------------------------- Asha records a run with a waveform and coverage
set local role authenticated;
set local request.jwt.claims to '{"sub": "00000000-0000-4000-8000-000000000a14", "role": "authenticated"}';
insert into public.chip_lab_designs (client_id, name, files, top_module)
  values ('cov', 'Coverage', '{"rtl/top.sv": "module top; endmodule", "tb/top_tb.sv": "module top_tb; endmodule"}', 'top');
insert into tests.kv select 'd', id::text from public.chip_lab_designs where client_id = 'cov';
insert into tests.kv values ('rid', '11111111-1111-4111-8111-111111111114');
insert into tests.kv select 'run', public.chip_lab_record_run(tests.get('d')::uuid, jsonb_build_object(
  'id', tests.get('rid'), 'kind', 'simulate', 'engine', 'Semitree Simulation Engine', 'engine_version', 's20260301-wasm1', 'status', 'completed',
  'verdict', 'PASS', 'duration_ms', 80, 'testbench', 'tb/top_tb.sv',
  'wave_path', '00000000-0000-4000-8000-000000000a14/' || tests.get('d') || '/' || tests.get('rid') || '.vcd.gz', 'wave_bytes', 5120,
  'coverage', jsonb_build_array(
    jsonb_build_object('category', 'code', 'metric', 'toggle', 'covered', 6, 'total', 8, 'source', 'From the waveform: dumped signals only',
                       'items', jsonb_build_array(jsonb_build_object('path', 'top_tb.q', 'width', 4, 'rise', 15, 'fall', 7))),
    jsonb_build_object('category', 'assertion', 'metric', 'assertion', 'covered', 2, 'total', 3, 'source', 'Assertion counters')))) ->> 'id';
select tests.ok((select wave_path like '%.vcd.gz' and wave_bytes = 5120 from public.chip_lab_runs where id = tests.get('run')::uuid), 'a run keeps its waveform path and size');
select tests.ok((select count(*) = 2 and bool_and(user_id = '00000000-0000-4000-8000-000000000a14') from public.chip_lab_run_coverage where run_id = tests.get('run')::uuid), 'its two coverage results are stored, owned by the caller');
select tests.ok((select items -> 0 ->> 'path' = 'top_tb.q' from public.chip_lab_run_coverage where metric = 'toggle'), 'with their per-item detail');
select tests.refused($$select public.chip_lab_record_run(tests.get('d')::uuid, jsonb_build_object('kind', 'simulate', 'engine', 'x', 'engine_version', '1', 'status', 'completed', 'duration_ms', 1,
  'id', '22222222-2222-4222-8222-222222222214', 'wave_path', '00000000-0000-4000-8000-000000000b14/' || tests.get('d') || '/22222222-2222-4222-8222-222222222214.vcd.gz'))$$, 'a waveform in someone else''s folder is refused');
select tests.refused($$select public.chip_lab_record_run(tests.get('d')::uuid, '{"kind": "simulate", "engine": "x", "engine_version": "1", "status": "completed", "duration_ms": 1, "coverage": [{"category": "code", "metric": "covergroup", "covered": 1, "total": 1, "source": "x"}]}')$$, 'a metric filed under the wrong category is refused');
select tests.refused($$select public.chip_lab_record_run(tests.get('d')::uuid, '{"kind": "simulate", "engine": "x", "engine_version": "1", "status": "completed", "duration_ms": 1, "coverage": [{"category": "code", "metric": "toggle", "covered": 9, "total": 8, "source": "x"}]}')$$, 'more covered than total is refused');
select tests.refused($$select public.chip_lab_record_run(tests.get('d')::uuid, '{"kind": "simulate", "engine": "x", "engine_version": "1", "status": "completed", "duration_ms": 1, "coverage": [{"category": "code", "metric": "overall", "covered": 1, "total": 1, "source": "x"}]}')$$, 'a combined "overall" percentage can''t be stored');
select tests.refused($$select public.chip_lab_record_run(tests.get('d')::uuid, jsonb_build_object('kind', 'simulate', 'engine', 'x', 'engine_version', '1', 'status', 'completed', 'duration_ms', 1,
  'coverage', jsonb_build_array(jsonb_build_object('category', 'code', 'metric', 'toggle', 'covered', 0, 'total', 1, 'source', 'x',
    'items', (select jsonb_agg(jsonb_build_object('path', 's' || i)) from generate_series(1, 2001) i)))))$$, 'more than 2000 coverage items are refused');
select tests.ok((select count(*) from public.chip_lab_runs where design_id = tests.get('d')::uuid) = 1, 'refused records leave nothing behind');
select tests.refused($$insert into public.chip_lab_run_coverage (run_id, design_id, category, metric, covered, total, source) values (tests.get('run')::uuid, tests.get('d')::uuid, 'code', 'line', 1, 1, 'x')$$, 'coverage can''t be inserted directly');
select tests.refused($$update public.chip_lab_run_coverage set covered = total$$, 'or edited');
select tests.ok((select jsonb_array_length((public.export_my_data()) -> 'chip_lab_run_coverage')) = 2, 'the data export includes coverage');

-- Only the newest 20 waveforms of a design are kept; the record says which files to delete.
select public.chip_lab_record_run(tests.get('d')::uuid, jsonb_build_object('id', u, 'kind', 'simulate', 'engine', 'x', 'engine_version', '1', 'status', 'completed', 'duration_ms', 1,
  'wave_path', '00000000-0000-4000-8000-000000000a14/' || tests.get('d') || '/' || u || '.vcd.gz'))
  from (select gen_random_uuid()::text u from generate_series(1, 19)) g;
-- Everything here shares one transaction time: date the earlier runs back so their order is clear.
reset role;
update public.chip_lab_runs set created_at = now() - interval '30 minutes' where design_id = tests.get('d')::uuid;
update public.chip_lab_runs set created_at = now() - interval '1 hour' where id = tests.get('run')::uuid;
set local role authenticated;
insert into tests.kv select 'r21', public.chip_lab_record_run(tests.get('d')::uuid, jsonb_build_object('id', '33333333-3333-4333-8333-333333333314', 'kind', 'simulate', 'engine', 'x', 'engine_version', '1',
  'status', 'completed', 'duration_ms', 1, 'wave_path', '00000000-0000-4000-8000-000000000a14/' || tests.get('d') || '/33333333-3333-4333-8333-333333333314.vcd.gz'))::text;
select tests.ok((tests.get('r21')::jsonb -> 'removed_waves' ->> 0) like '%' || tests.get('rid') || '.vcd.gz', 'the 21st waveform drops the oldest file');
select tests.ok((select count(*) from public.chip_lab_runs where design_id = tests.get('d')::uuid and wave_path is not null) = 20, 'twenty waveforms stay');
select tests.ok((select wave_path is null and log_path is null from public.chip_lab_runs where id = tests.get('run')::uuid) and (select count(*) from public.chip_lab_run_coverage where run_id = tests.get('run')::uuid) = 2,
  'the oldest run keeps its row and coverage');

-- ---------------------------------------------------------------- Ravi sees nothing
set local request.jwt.claims to '{"sub": "00000000-0000-4000-8000-000000000b14", "role": "authenticated"}';
select tests.ok((select count(*) from public.chip_lab_run_coverage) = 0, 'another user sees none of the coverage results');
delete from public.chip_lab_run_coverage;
select tests.ok((select count(*) from storage.objects where bucket_id = 'chip-lab-waves') = 0, 'nor any waveform file');
set local request.jwt.claims to '{"sub": "00000000-0000-4000-8000-000000000a14", "role": "authenticated"}';
select tests.ok((select count(*) from public.chip_lab_run_coverage) = 2, 'and can''t delete them');
delete from public.chip_lab_runs where id = tests.get('run')::uuid;
select tests.ok((select count(*) from public.chip_lab_run_coverage) = 0, 'deleting a run deletes its coverage results');

set local role anon;
set local request.jwt.claims to '{"role": "anon"}';
select tests.refused($$select count(*) from public.chip_lab_run_coverage$$, 'signed-out visitors can''t read coverage');
rollback;
