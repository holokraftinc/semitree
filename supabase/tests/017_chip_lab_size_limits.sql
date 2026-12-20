-- Chip Lab project size (Phase 6 audit). The browser refuses to save a project over MAX_PROJECT_BYTES (1,000,000
-- bytes of UTF-8 text, project-files.ts) and the Git import stops at the same size. The database's own check
-- (migration 18: pg_column_size(files) <= 1 MiB) measures the jsonb value as written, before compression, so the two
-- must agree: the largest project the browser allows must save, and a larger one must be refused, not half-saved.
\set ON_ERROR_STOP 1
set client_min_messages = notice;
begin;
create schema tests;
grant usage on schema tests to anon, authenticated, service_role;
insert into auth.users (id, email, raw_user_meta_data) values ('00000000-0000-4000-8000-000000000a17', 'asha17@example.test', '{}');
create function tests.ok(cond boolean, what text) returns void language plpgsql as $$
begin
  if cond is not true then raise exception 'FAIL: %', what; end if;
  raise notice 'ok - %', what;
end $$;
grant execute on function tests.ok(boolean, text) to anon, authenticated, service_role;
create table tests.kv (k text primary key, v text);
grant all on tests.kv to anon, authenticated, service_role;
create function tests.get(key text) returns text language sql as $$ select v from tests.kv where k = key $$;
grant execute on function tests.get(text) to anon, authenticated, service_role;
-- 63 files with long names holding `total` bytes of UTF-8 text in all (one file mostly non-ASCII), plus settings.
create function tests.project(total integer) returns jsonb language plpgsql as $$
declare
  files jsonb := jsonb_build_object('chiplab.project.json', '{"version": 1}');
  per integer := (total - 20) / 63;  -- the settings file takes the other ~20 bytes
  hindi text := repeat('गणक ', per / 13);
  name text;
begin
  for i in 1..62 loop
    name := format('rtl/very/deeply/nested/folder/with/a/long/name/module_number_%s_of_the_design.sv', lpad(i::text, 3, '0'));
    files := files || jsonb_build_object(name, rpad('// ', per, 'x'));
  end loop;
  files := files || jsonb_build_object('rtl/notes_hindi.sv', '// ' || hindi || rpad('', per - octet_length('// ' || hindi), 'y'));
  return files;
end $$;
grant execute on function tests.project(integer) to authenticated;

set local role authenticated;
set local request.jwt.claims to '{"sub": "00000000-0000-4000-8000-000000000a17", "role": "authenticated"}';
insert into public.chip_lab_designs (client_id, name, files, top_module) values ('big', 'Big', '{"a.sv": "module a; endmodule"}', 'a');
insert into tests.kv select 'd', id::text from public.chip_lab_designs where client_id = 'big';

select tests.ok((select sum(octet_length(value)) from jsonb_each_text(tests.project(1000000))) between 990000 and 1000000,
                'the test project holds just under 1,000,000 bytes of text');
select tests.ok((public.chip_lab_save_design(tests.get('d')::uuid, 1, 'save', null, null, tests.project(1000000)) ->> 'status') = 'saved',
                'the largest project the browser allows (1,000,000 bytes, 64 files, long names, non-ASCII text) saves');
select tests.ok((select count(*) from jsonb_object_keys((select files from public.chip_lab_designs where id = tests.get('d')::uuid))) = 64,
                'all 64 files are stored');
do $$
begin
  perform public.chip_lab_save_design(tests.get('d')::uuid, 2, 'save', null, null, tests.project(1100000));
  raise exception 'FAIL: a project over the database limit was saved';
exception when check_violation then
  raise notice 'ok - a larger project (1,100,000 bytes) is refused whole by the database (%)', sqlstate;
end $$;
select tests.ok((select revision from public.chip_lab_designs where id = tests.get('d')::uuid) = 2, 'and the stored project is unchanged');
rollback;
