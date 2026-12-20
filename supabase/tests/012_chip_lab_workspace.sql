-- Chip Lab HDL workspace (migration 18) checks: projects with up to 64 files in folders, run history owner-only,
-- run log paths and the chip-lab-logs bucket, the 100-run limit, and the data export.
\set ON_ERROR_STOP 1
set client_min_messages = notice;
begin;
create schema tests;
grant usage on schema tests to anon, authenticated;
insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-4000-8000-000000000a12', 'asha12@example.test', '{}'),
  ('00000000-0000-4000-8000-000000000b12', 'ravi12@example.test', '{}');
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

-- ---------------------------------------------------------------- Asha: a project with many files in folders
set local role authenticated;
set local request.jwt.claims to '{"sub": "00000000-0000-4000-8000-000000000a12", "role": "authenticated"}';
insert into public.chip_lab_designs (client_id, name, files, top_module)
  values ('ws', 'Workspace', '{"rtl/top.v": "module top; endmodule", "tb/top_tb.v": "module top_tb; endmodule"}', 'top');
insert into tests.kv select 'd', id::text from public.chip_lab_designs where client_id = 'ws';
insert into tests.kv select 'files40', (select jsonb_object_agg('rtl/m' || i || '.v', 'module m' || i || '; endmodule')::text from generate_series(1, 40) i);
select tests.ok((public.chip_lab_save_design(tests.get('d')::uuid, 1, 'save', null, null, tests.get('files40')::jsonb) ->> 'status') = 'saved', 'a project can save 40 files in folders (more than the old 16)');
insert into tests.kv select 'files65', (select jsonb_object_agg('rtl/m' || i || '.v', 'x')::text from generate_series(1, 65) i);
select tests.refused($$select public.chip_lab_save_design(tests.get('d')::uuid, 2, 'save', null, null, tests.get('files65')::jsonb)$$, '65 files are refused');
select tests.refused($$select public.chip_lab_save_design(tests.get('d')::uuid, 2, 'save', null, null, '{"../etc/x.v": "x"}'::jsonb)$$, 'a path with .. is refused');
insert into tests.kv select 'big', jsonb_build_object('big.v', (select string_agg(md5(i::text), E'\n') from generate_series(1, 9000) i))::text;
select tests.ok((public.chip_lab_save_design(tests.get('d')::uuid, 2, 'save', null, null, tests.get('big')::jsonb) ->> 'status') = 'saved', 'a ~300 KB file saves (over the old 256 KB compressed limit)');

-- ---------------------------------------------------------------- run history
insert into tests.kv select 'run1', gen_random_uuid()::text;
select tests.ok((public.chip_lab_record_run(tests.get('d')::uuid, jsonb_build_object(
  'id', tests.get('run1'), 'kind', 'compile', 'engine', 'Semitree HDL compiler', 'engine_version', 's20260301-wasm1', 'status', 'syntax-error',
  'duration_ms', 120, 'errors', 1, 'summary', '{"first": "rtl/top.v:2: syntax error"}'::jsonb,
  'log_path', '00000000-0000-4000-8000-000000000a12/' || tests.get('d') || '/' || tests.get('run1') || '.log', 'log_bytes', 40)) ->> 'id') = tests.get('run1'), 'the owner records a compile run with its log path');
select tests.ok((select status = 'syntax-error' and errors = 1 and user_id = '00000000-0000-4000-8000-000000000a12' from public.chip_lab_runs where id = tests.get('run1')::uuid), 'the run is stored as sent, owned by the caller');
select tests.refused($$select public.chip_lab_record_run(tests.get('d')::uuid, '{"kind": "compile", "engine": "x", "engine_version": "1", "status": "great", "duration_ms": 1}')$$, 'an unknown status is refused');
select tests.refused($$select public.chip_lab_record_run(tests.get('d')::uuid, '{"kind": "compile", "engine": "x", "engine_version": "1", "status": "success", "duration_ms": 1, "log_path": "00000000-0000-4000-8000-000000000b12/x/y.log"}')$$, 'a log path outside the caller''s folder is refused');
select tests.refused($$insert into public.chip_lab_runs (design_id, design_revision, kind, engine, engine_version, status, duration_ms) values (tests.get('d')::uuid, 1, 'compile', 'x', '1', 'success', 1)$$, 'runs can''t be inserted directly');
select tests.refused($$update public.chip_lab_runs set status = 'success' where id = tests.get('run1')::uuid$$, 'runs can''t be edited');

-- Storage: the owner may upload a log for their own design only.
reset role;
select tests.ok((select count(*) from storage.buckets where id = 'chip-lab-logs' and not public) = 1, 'the log bucket exists and is private');
set local role authenticated;
insert into storage.objects (bucket_id, name) values ('chip-lab-logs', '00000000-0000-4000-8000-000000000a12/' || tests.get('d') || '/' || tests.get('run1') || '.log');
select tests.ok((select count(*) from storage.objects where bucket_id = 'chip-lab-logs') = 1, 'the owner can upload and read a run log');
select tests.refused($$insert into storage.objects (bucket_id, name) values ('chip-lab-logs', '00000000-0000-4000-8000-000000000a12/' || gen_random_uuid() || '/' || gen_random_uuid() || '.log')$$, 'a log for a design the user doesn''t own is refused');
select tests.refused($$insert into storage.objects (bucket_id, name) values ('chip-lab-logs', '00000000-0000-4000-8000-000000000a12/' || tests.get('d') || '/notes.txt')$$, 'only <design>/<run>.log names are allowed');

-- The 100-run limit returns the dropped logs.
select public.chip_lab_record_run(tests.get('d')::uuid, jsonb_build_object('kind', 'simulate', 'engine', 'x', 'engine_version', '1', 'status', 'completed', 'verdict', 'PASS', 'duration_ms', 5)) from generate_series(1, 99);
reset role;
update public.chip_lab_runs set created_at = now() - interval '1 day' where id = tests.get('run1')::uuid;
set local role authenticated;
select tests.ok((select count(*) from public.chip_lab_runs where design_id = tests.get('d')::uuid) = 100, 'a design keeps 100 runs');
insert into tests.kv select 'gone', public.chip_lab_record_run(tests.get('d')::uuid, '{"kind": "simulate", "engine": "x", "engine_version": "1", "status": "completed", "duration_ms": 5}') ->> 'removed_logs';
select tests.ok((select count(*) from public.chip_lab_runs where design_id = tests.get('d')::uuid) = 100 and not exists (select 1 from public.chip_lab_runs where id = tests.get('run1')::uuid), 'the 101st run drops the oldest');
select tests.ok(tests.get('gone')::jsonb ? ('00000000-0000-4000-8000-000000000a12/' || tests.get('d') || '/' || tests.get('run1') || '.log'), 'and returns its log path for deletion');
select tests.ok((select jsonb_typeof((public.export_my_data()) -> 'chip_lab_runs')) = 'array', 'the data export includes run history');

-- ---------------------------------------------------------------- Ravi can't see or use Asha's project
set local request.jwt.claims to '{"sub": "00000000-0000-4000-8000-000000000b12", "role": "authenticated"}';
select tests.ok((select count(*) from public.chip_lab_runs) = 0, 'another user sees none of the runs');
select tests.ok((select count(*) from storage.objects where bucket_id = 'chip-lab-logs') = 0, 'or the logs');
select tests.refused($$select public.chip_lab_record_run(tests.get('d')::uuid, '{"kind": "compile", "engine": "x", "engine_version": "1", "status": "success", "duration_ms": 1}')$$, 'or record a run on it');
delete from public.chip_lab_runs;
set local request.jwt.claims to '{"sub": "00000000-0000-4000-8000-000000000a12", "role": "authenticated"}';
select tests.ok((select count(*) from public.chip_lab_runs) = 100, 'and can''t delete them');
delete from public.chip_lab_designs where id = tests.get('d')::uuid;
select tests.ok((select count(*) from public.chip_lab_runs) = 0, 'deleting the design deletes its runs');

set local role anon;
set local request.jwt.claims to '{"role": "anon"}';
select tests.refused($$select public.chip_lab_record_run(gen_random_uuid(), '{}')$$, 'signed-out visitors can''t record runs');
rollback;
