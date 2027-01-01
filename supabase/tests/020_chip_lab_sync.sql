-- Chip Lab shared synchronization (migration 25) checks: identity, revisions, manifests, commits, conflicts, deletion and
-- renaming, repeated requests, older writers, large files, account isolation, notices, runs, clean-up.
\set ON_ERROR_STOP 1
set client_min_messages = notice;
begin;
create schema tests;
grant usage on schema tests to anon, authenticated;
insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-4000-8000-000000000a20', 'asha20@example.test', '{}'),
  ('00000000-0000-4000-8000-000000000b20', 'ravi20@example.test', '{}');
create function tests.ok(cond boolean, what text) returns void language plpgsql as $$
begin
  if cond is not true then raise exception 'FAIL: %', what; end if;
  raise notice 'ok - %', what;
end $$;
create function tests.refused(stmt text, what text) returns void language plpgsql as $$
begin
  begin
    execute stmt;
  exception when insufficient_privilege or check_violation or unique_violation or not_null_violation or foreign_key_violation or raise_exception or undefined_function then
    raise notice 'ok - % (refused: %)', what, sqlstate;
    return;
  end;
  raise exception 'FAIL: % (statement was allowed)', what;
end $$;
create table tests.kv (k text primary key, v jsonb);
grant all on tests.kv to anon, authenticated;
create function tests.keep(key text, value jsonb) returns jsonb language sql as $$ insert into tests.kv values (key, value) on conflict (k) do update set v = excluded.v returning v $$;
create function tests.get(key text) returns jsonb language sql as $$ select v from tests.kv where k = key $$;
create function tests.sha(t text) returns text language sql as $$ select encode(sha256(convert_to(t, 'UTF8')), 'hex') $$;
-- Ids that are easy to read: u(1), u(2)...
create function tests.u(n integer) returns uuid language sql immutable as $$ select ('00000000-0000-4000-9000-' || lpad(n::text, 12, '0'))::uuid $$;
-- One file of the project: its id and newest revision.
create function tests.f(project uuid, p text) returns jsonb language sql as $$ select to_jsonb(x) from public.chip_lab_files x where project_id = project and path = p order by deleted_at nulls first limit 1 $$;
create function tests.rev(project uuid) returns integer language sql as $$ select revision from public.chip_lab_designs where id = project $$;
create function tests.put(p_file uuid, p_base text, p_path text, body text, p_revision uuid default gen_random_uuid()) returns jsonb language sql as $$
  select jsonb_build_object('op', 'put', 'file_id', p_file, 'revision_id', p_revision, 'base_revision_id', p_base, 'path', p_path, 'sha256', tests.sha(body), 'content', body) $$;
grant execute on all functions in schema tests to anon, authenticated;

set local role authenticated;
set local request.jwt.claims to '{"sub": "00000000-0000-4000-8000-000000000a20", "role": "authenticated"}';

-- ---------------------------------------------------------------- devices
select tests.ok(public.chip_lab_sync_create(tests.u(1), tests.u(100), tests.u(200), '{"name": "Counter"}', '[]') ->> 'code' = 'unknown_device', 'a device has to be registered before it writes');
select tests.ok(public.chip_lab_sync_register_device(tests.u(100), 'web', 'Chrome', '1') ->> 'status' = 'ok' and public.chip_lab_sync_register_device(tests.u(101), 'macos', 'MacBook', '0.1.0') ->> 'status' = 'ok', 'a browser and a Mac register');
select tests.ok(public.chip_lab_sync_register_device(tests.u(100), 'macos', 'x') ->> 'code' = 'device_mismatch', 'a browser can''t become a Mac');

-- ---------------------------------------------------------------- creating with chosen ids
select tests.keep('files', jsonb_build_array(
  jsonb_build_object('file_id', tests.u(1), 'revision_id', tests.u(11), 'path', 'rtl/top.v', 'sha256', tests.sha('module top; endmodule'), 'content', 'module top; endmodule'),
  jsonb_build_object('file_id', tests.u(2), 'revision_id', tests.u(12), 'path', 'tb/top_tb.v', 'sha256', tests.sha('module top_tb; endmodule'), 'content', 'module top_tb; endmodule'),
  jsonb_build_object('file_id', tests.u(3), 'revision_id', tests.u(13), 'path', 'chiplab.project.json', 'sha256', tests.sha('{"top": "top", "includeDirs": ["rtl"]}'), 'content', '{"top": "top", "includeDirs": ["rtl"]}')));
select tests.keep('made', public.chip_lab_sync_create(tests.u(1000), tests.u(101), tests.u(200), '{"name": "Counter", "language": "systemverilog", "top_module": "top"}', tests.get('files')));
select tests.ok(tests.get('made') ->> 'status' = 'committed' and tests.get('made') ->> 'project_id' = tests.u(200)::text, 'a Mac makes a project with an id of its own');
select tests.ok(public.chip_lab_sync_create(tests.u(1000), tests.u(101), tests.u(200), '{"name": "Counter", "language": "systemverilog", "top_module": "top"}', tests.get('files')) ->> 'replayed' = 'true'
  and (select count(*) = 1 from public.chip_lab_designs) and (select count(*) = 3 from public.chip_lab_file_revisions), 'the same request again gets the same answer and makes nothing');
select tests.ok(public.chip_lab_sync_create(tests.u(1001), tests.u(101), tests.u(200), '{"name": "Counter"}', tests.get('files')) ->> 'code' = 'project_exists', 'another request with that project id is told the project exists');
select tests.ok(public.chip_lab_sync_create(tests.u(1000), tests.u(101), tests.u(201), '{"name": "Other"}', tests.get('files')) ->> 'code' = 'operation_mismatch', 'an operation id can''t be used for something else');
select tests.keep('m', public.chip_lab_sync_manifest(tests.u(200)));
select tests.ok(tests.get('m') ->> 'name' = 'Counter' and tests.get('m') ->> 'language' = 'systemverilog' and tests.get('m') ->> 'top_module' = 'top' and tests.get('m') #>> '{settings,includeDirs,0}' = 'rtl'
  and jsonb_array_length(tests.get('m') -> 'files') = 3 and tests.get('m') ->> 'source_client' = 'macos', 'the manifest holds language, top module, include directories and the exact file revisions');
select tests.ok(tests.get('m') #>> '{files,1,file_id}' = tests.u(1)::text and tests.get('m') #>> '{files,1,revision_id}' = tests.u(11)::text, 'file and revision ids are the ones the client chose');
select tests.ok(tests.get('m') ->> 'tree_sha256' = tests.sha('chiplab.project.json' || E'\n' || tests.sha('{"top": "top", "includeDirs": ["rtl"]}') || E'\nrtl/top.v\n' || tests.sha('module top; endmodule') || E'\ntb/top_tb.v\n' || tests.sha('module top_tb; endmodule') || E'\n'),
  'the tree''s hash is what the documentation says');

-- ---------------------------------------------------------------- commits and conflicts
select tests.keep('c1', public.chip_lab_sync_commit(tests.u(1010), tests.u(100), tests.u(200), 1, jsonb_build_array(tests.put(tests.u(1), tests.u(11)::text, 'rtl/top.v', 'module top; wire a; endmodule', tests.u(21)))));
select tests.ok(tests.get('c1') ->> 'status' = 'committed' and tests.get('c1') ->> 'revision' = '2', 'an edit in the browser is committed');
select tests.ok((select parent_id = tests.u(11) and content_changed and not path_changed and source_client = 'web' and device_id = tests.u(100) and operation_id = tests.u(1010) and project_revision = 2 from public.chip_lab_file_revisions where id = tests.u(21)),
  'its revision names its parent, client, device and operation');
select tests.ok((select count(*) = 1 from public.chip_lab_file_revisions where project_revision = 2), 'only the changed file has a new revision');
select tests.keep('stale', public.chip_lab_sync_commit(tests.u(1011), tests.u(101), tests.u(200), 1, jsonb_build_array(tests.put(tests.u(1), tests.u(11)::text, 'rtl/top.v', 'module top; wire b; endmodule'))));
select tests.ok(tests.get('stale') ->> 'status' = 'conflict' and tests.get('stale') ->> 'code' = 'stale_base' and tests.get('stale') ->> 'revision' = '2'
  and tests.get('stale') #>> '{changes,0,revision_id}' = tests.u(21)::text and tests.get('stale') #>> '{changes,0,previous,revision_id}' = tests.u(11)::text, 'an edit made from revision 1 gets a conflict that says what is there now');
select tests.ok((select files ->> 'rtl/top.v' = 'module top; wire a; endmodule' and revision = 2 from public.chip_lab_designs), 'and nothing was written');
select tests.ok(public.chip_lab_sync_operation(tests.u(1011)) ->> 'state' = 'unknown' and public.chip_lab_sync_operation(tests.u(1010)) ->> 'state' = 'committed'
  and public.chip_lab_sync_operation(tests.u(1010)) -> 'response' = tests.get('c1'), 'a client can ask whether an operation was carried out');
select tests.ok(public.chip_lab_sync_commit(tests.u(1012), tests.u(101), tests.u(200), 2, jsonb_build_array(tests.put(tests.u(1), tests.u(11)::text, 'rtl/top.v', 'module top; wire b; endmodule'))) ->> 'code' = 'stale_file',
  'naming the newest project revision doesn''t help if the file was edited from an older one');
select tests.ok(public.chip_lab_sync_commit(tests.u(1013), tests.u(101), tests.u(200), 2, jsonb_build_array(tests.put(tests.u(1), tests.u(21)::text, 'rtl/top.v', 'x') || '{"content": "y"}')) ->> 'code' = 'hash_mismatch', 'content that isn''t what its hash says is refused');
select tests.ok(public.chip_lab_sync_commit(tests.u(1014), tests.u(101), tests.u(200), 2, jsonb_build_array(tests.put(tests.u(1), tests.u(21)::text, '../x.v', 'x'))) ->> 'code' = 'invalid_path', 'a path outside the project is refused');
select tests.ok(public.chip_lab_sync_commit(tests.u(1015), tests.u(101), tests.u(200), 2, jsonb_build_array(tests.put(tests.u(1), tests.u(21)::text, 'tb/top_tb.v', 'x'))) ->> 'code' = 'path_taken', 'two files can''t have one name');
select tests.ok(public.chip_lab_sync_commit(tests.u(1016), tests.u(101), tests.u(200), 2, jsonb_build_array(tests.put(tests.u(4), null, 'a.v', 'x') - 'content')) ->> 'code' = 'content_missing', 'a hash without content is refused if the account has no such content');
select tests.ok(public.chip_lab_sync_commit(tests.u(1017), tests.u(101), tests.u(200), 2, '[{"op": "put", "file_id": "nonsense"}]') ->> 'code' = 'invalid_change' and public.chip_lab_sync_commit(tests.u(1018), tests.u(101), tests.u(999), 2) ->> 'code' = 'not_found', 'nonsense gets a code, not an exception');
select tests.ok(tests.rev(tests.u(200)) = 2 and (select count(*) = 2 from public.chip_lab_manifests), 'none of the refused commits left anything behind');

-- ---------------------------------------------------------------- renaming and deleting
select tests.keep('mv', public.chip_lab_sync_commit(tests.u(1020), tests.u(100), tests.u(200), 2, jsonb_build_array(
  jsonb_build_object('op', 'rename', 'file_id', tests.u(1), 'revision_id', tests.u(31), 'base_revision_id', tests.u(21), 'path', 'tb/top_tb.v'),
  jsonb_build_object('op', 'rename', 'file_id', tests.u(2), 'revision_id', tests.u(32), 'base_revision_id', tests.u(12), 'path', 'rtl/top.v'))));
select tests.ok(tests.get('mv') ->> 'status' = 'committed' and (select files ->> 'tb/top_tb.v' = 'module top; wire a; endmodule' and files ->> 'rtl/top.v' = 'module top_tb; endmodule' from public.chip_lab_designs)
  and (select path_changed and not content_changed and parent_id = tests.u(21) from public.chip_lab_file_revisions where id = tests.u(31)), 'two files swap names in one commit, and keep their ids');
select public.chip_lab_sync_commit(tests.u(1021), tests.u(100), tests.u(200), 3, jsonb_build_array(jsonb_build_object('op', 'delete', 'file_id', tests.u(2), 'revision_id', tests.u(42), 'base_revision_id', tests.u(32))));
select tests.ok((select deleted_at is not null and head_revision_id = tests.u(42) from public.chip_lab_files where id = tests.u(2))
  and (select change = 'deleted' and parent_id = tests.u(32) and device_id = tests.u(100) and user_id = auth.uid() from public.chip_lab_file_revisions where id = tests.u(42)), 'a deletion leaves a marker: what, from which revision, who, where, when');
select tests.keep('gone', public.chip_lab_sync_commit(tests.u(1022), tests.u(101), tests.u(200), 4, jsonb_build_array(tests.put(tests.u(2), tests.u(32)::text, 'rtl/top.v', 'offline edit'))));
select tests.ok(tests.get('gone') ->> 'code' = 'stale_file' and tests.get('gone') #>> '{files,0,code}' = 'file_deleted', 'an edit of a deleted file is a conflict');
select tests.ok(public.chip_lab_sync_changes(tests.u(200), 2) #>> '{files,0,deleted}' = 'true' and jsonb_array_length(public.chip_lab_sync_changes(tests.u(200), 2) -> 'files') = 2 and public.chip_lab_sync_changes(tests.u(200), 77) ->> 'code' = 'revision_unknown',
  'the changes since a revision include the deletion');
select tests.keep('r', public.chip_lab_sync_commit(tests.u(1023), tests.u(101), tests.u(200), 4, jsonb_build_array(tests.put(tests.u(2), tests.u(42)::text, 'rtl/top.v', 'offline edit'))));
select tests.ok(tests.get('r') ->> 'status' = 'committed'
  and (select deleted_at is null from public.chip_lab_files where id = tests.u(2)) and (select change = 'restored' from public.chip_lab_file_revisions where file_id = tests.u(2) order by project_revision desc limit 1), 'keeping the edit brings the same file back');
select tests.ok(public.chip_lab_sync_download(tests.u(200), array[tests.u(11), tests.u(21)]) @> jsonb_build_object('files', jsonb_build_array(jsonb_build_object('revision_id', tests.u(11), 'content', 'module top; endmodule'))), 'every earlier revision can still be downloaded');
select tests.ok(public.chip_lab_sync_manifest(tests.u(200), 1) -> 'files' = tests.get('m') -> 'files', 'and the first manifest still says the same');

-- ---------------------------------------------------------------- older writers
select public.chip_lab_save_design(tests.u(200), 5, 'save', p_files => (select files - 'tb/top_tb.v' || jsonb_build_object('rtl/renamed.v', files -> 'tb/top_tb.v', 'new.v', 'module n; endmodule') from public.chip_lab_designs));
select tests.ok((select path = 'rtl/renamed.v' and deleted_at is null from public.chip_lab_files where id = tests.u(1)) and (select count(*) = 4 from public.chip_lab_files where deleted_at is null), 'a save through the older function is recorded, a rename as a rename');
select tests.ok((select source_client = 'other' and device_id is null from public.chip_lab_manifests where revision = 6), 'and marked as coming from a client that doesn''t say');
update public.chip_lab_designs set files = files - 'new.v', client_updated_at = now() + interval '1 second' where id = tests.u(200);
select tests.ok((select deleted_at is not null from public.chip_lab_files where path = 'new.v') and (select count(*) = 7 from public.chip_lab_manifests), 'so is a direct write to the table');
select tests.keep('r', public.chip_lab_sync_commit(tests.u(1030), tests.u(101), tests.u(200), 7, '[]', jsonb_build_object('restore_version', (select id from public.chip_lab_design_versions where version_number = 1))));
select tests.ok(tests.get('r') ->> 'status' = 'committed'
  and (select files ->> 'rtl/top.v' = 'module top; endmodule' from public.chip_lab_designs) and (select reason = 'restore' from public.chip_lab_manifests where revision = 8), 'restoring a version is a new revision');
select public.chip_lab_sync_commit(tests.u(1031), tests.u(101), tests.u(200), 8, '[]', '{"name": "Counter 2", "simulation_summary": {"status": "completed"}}');
select tests.ok((select name = 'Counter 2' and simulation_summary is not null from public.chip_lab_designs) and (select name = 'Counter 2' from public.chip_lab_manifests where revision = 9), 'a new project name is a revision too');
select tests.keep('r', public.chip_lab_sync_commit(tests.u(1032), tests.u(101), tests.u(200), 9, jsonb_build_array(tests.put(tests.u(5), null, 'mine.v', 'mine')), '{"keep_replaced": true, "simulation_summary": null}'));
select tests.ok(tests.get('r') ->> 'status' = 'committed'
  and (select reason = 'before-overwrite' from public.chip_lab_design_versions order by version_number desc offset 1 limit 1) and (select simulation_summary is null from public.chip_lab_designs), 'keeping one''s own copy after a conflict puts the other one in the version history');

-- ---------------------------------------------------------------- runs
select tests.keep('run', public.chip_lab_record_run(tests.u(200), jsonb_build_object('kind', 'compile', 'engine', 'e', 'engine_version', '1', 'status', 'success', 'duration_ms', 9, 'files_sha256', repeat('a', 64), 'device_id', tests.u(101),
  'tree_sha256', (select tree_sha256 from public.chip_lab_manifests order by revision desc limit 1))));
select tests.ok((select r.manifest_id = m.id and r.source_client = 'macos' from public.chip_lab_runs r, public.chip_lab_manifests m where r.id = (tests.get('run') ->> 'id')::uuid and m.revision = 10), 'a run is tied to the manifest it ran on');
select tests.keep('run2', public.chip_lab_record_run(tests.u(200), jsonb_build_object('kind', 'compile', 'engine', 'e', 'engine_version', '1', 'status', 'success', 'duration_ms', 9,
  'tree_sha256', tests.sha((select string_agg(path || E'\n' || case path when 'mine.v' then tests.sha('mine 2') else sha256 end || E'\n', '' order by path collate "C") from public.chip_lab_files where deleted_at is null)))));
select tests.ok((select manifest_id is null from public.chip_lab_runs where id = (tests.get('run2') ->> 'id')::uuid), 'a run on unsaved edits isn''t tied to a revision it didn''t run on');
select public.chip_lab_sync_commit(tests.u(1040), tests.u(101), tests.u(200), 10, jsonb_build_array(tests.put(tests.u(5), tests.f(tests.u(200), 'mine.v') ->> 'head_revision_id', 'mine.v', 'mine 2')));
select tests.ok((select m.revision = 11 from public.chip_lab_runs r join public.chip_lab_manifests m on m.id = r.manifest_id where r.id = (tests.get('run2') ->> 'id')::uuid), 'until those edits are saved');

-- ---------------------------------------------------------------- large files
insert into storage.objects (bucket_id, name, metadata) values ('chip-lab-sources', auth.uid() || '/' || tests.u(200) || '/' || tests.u(6) || '/' || tests.u(61), '{"size": 5000000}');
select tests.keep('big', jsonb_build_array(jsonb_build_object('op', 'put', 'file_id', tests.u(6), 'revision_id', tests.u(61), 'path', 'mem/rom.hex', 'sha256', repeat('b', 64), 'bytes', 5000000, 'storage_path', auth.uid() || '/' || tests.u(200) || '/' || tests.u(6) || '/' || tests.u(61))));
select tests.ok(public.chip_lab_sync_commit(tests.u(1050), tests.u(101), tests.u(200), 11, jsonb_set(tests.get('big'), '{0,bytes}', '6000000')) ->> 'code' = 'content_missing', 'a large file that wasn''t uploaded whole can''t be committed');
select tests.ok(public.chip_lab_sync_commit(tests.u(1051), tests.u(101), tests.u(200), 11, jsonb_set(tests.get('big'), '{0,storage_path}', to_jsonb('00000000-0000-4000-8000-000000000b20/x/y/z'::text))) ->> 'code' = 'invalid_change', 'nor one stored somewhere else');
select tests.keep('r', public.chip_lab_sync_commit(tests.u(1052), tests.u(101), tests.u(200), 11, tests.get('big')));
select tests.ok(tests.get('r') ->> 'status' = 'committed' and not (select files ? 'mem/rom.hex' from public.chip_lab_designs)
  and exists (select 1 from jsonb_array_elements(public.chip_lab_sync_manifest(tests.u(200)) -> 'files') x where x ->> 'path' = 'mem/rom.hex' and x ->> 'storage_path' is not null), 'a large file is in the manifest, not in the project''s text');
select public.chip_lab_save_design(tests.u(200), 12, 'save', p_files => (select files from public.chip_lab_designs));
select tests.ok((select deleted_at is null from public.chip_lab_files where id = tests.u(6)), 'an older page that doesn''t know about it can''t lose it');
select tests.ok(public.chip_lab_sync_commit(tests.u(1053), tests.u(101), tests.u(200), 13, jsonb_build_array(tests.put(tests.u(7), null, 'mem/rom.hex', 'x'))) ->> 'code' = 'path_taken', 'nor can another file take its name');
delete from storage.objects where bucket_id = 'chip-lab-sources';
select tests.ok((select count(*) = 1 from storage.objects where bucket_id = 'chip-lab-sources'), 'a stored revision can''t be deleted');
select tests.keep('copy', to_jsonb(public.chip_lab_duplicate_design(tests.u(200))));
select tests.ok((select count(*) = 1 from public.chip_lab_files where project_id = (tests.get('copy') #>> '{}')::uuid and storage_path is not null and id <> tests.u(6)), 'a duplicate has its own file ids, and the large file too');
select tests.refused($$insert into storage.objects (bucket_id, name, metadata) values ('chip-lab-sources', auth.uid() || '/' || tests.u(999) || '/' || tests.u(6) || '/' || tests.u(61), '{}')$$, 'nothing can be stored for a project one doesn''t have');

-- ---------------------------------------------------------------- finding out what changed
select tests.ok(public.chip_lab_sync_ack(tests.u(101), tests.u(200), 13) ->> 'status' = 'ok' and public.chip_lab_sync_ack(tests.u(101), tests.u(200), 99) ->> 'code' = 'revision_unknown', 'a device confirms how far it is');
select tests.keep('rec', public.chip_lab_sync_reconcile(jsonb_build_object(tests.u(200), 13, tests.u(555), 3)));
select tests.ok(jsonb_array_length(tests.get('rec') -> 'projects') = 1 and tests.get('rec') #>> '{projects,0,project_id}' = tests.get('copy') #>> '{}' and tests.get('rec') -> 'gone' = jsonb_build_array(tests.u(555)), 'a device that was away learns which projects are new and which are gone');
select tests.ok(public.chip_lab_sync_reconcile(jsonb_build_object(tests.u(200), 4)) @> jsonb_build_object('projects', jsonb_build_array(jsonb_build_object('project_id', tests.u(200), 'revision', 13, 'known_revision', 4))), 'and which have changed');
select tests.ok(public.chip_lab_sync_commit(tests.u(1060), tests.u(101), tests.u(200), 13, '[]', '{"trashed": true}') ->> 'deleted_at' is not null
  and public.chip_lab_sync_commit(tests.u(1061), tests.u(101), tests.u(200), 14, jsonb_build_array(tests.put(tests.u(8), null, 'z.v', 'z'))) ->> 'code' = 'project_deleted'
  and public.chip_lab_sync_commit(tests.u(1062), tests.u(101), tests.u(200), 14, '[]', '{"trashed": false}') ->> 'status' = 'committed', 'a project goes to the trash and back; in the trash it can''t be edited');

-- ---------------------------------------------------------------- notices
set local realtime.topic to 'chip-lab:00000000-0000-4000-8000-000000000a20';
select tests.ok((select count(*) > 10 and bool_and(private and payload ?& array['project_id', 'revision'] and payload::text !~ 'module|Counter') from realtime.messages), 'every change sent a private notice with ids only');

-- ---------------------------------------------------------------- nobody writes by hand, nobody sees another account
select tests.refused($$insert into public.chip_lab_file_revisions (id, file_id, project_id, user_id, change, path_changed, content_changed, path, sha256, bytes, project_revision, source_client) select gen_random_uuid(), id, project_id, user_id, 'updated', false, true, path, sha256, 1, 99, 'web' from public.chip_lab_files limit 1$$, 'a revision can''t be inserted by hand');
select tests.refused($$delete from public.chip_lab_file_revisions$$, 'nor deleted');
select tests.refused($$update public.chip_lab_manifests set tree_sha256 = repeat('0', 64)$$, 'nor a manifest changed');
select tests.refused($$insert into public.chip_lab_devices (user_id, id, platform, name) values (auth.uid(), gen_random_uuid(), 'macos', 'x')$$, 'nor a device made up in the table');
select tests.refused($$select private.chip_lab_sync_backfill()$$, 'the private functions can''t be called');
set local request.jwt.claims to '{"sub": "00000000-0000-4000-8000-000000000b20", "role": "authenticated"}';
select tests.ok((select count(*) = 0 from public.chip_lab_files) and (select count(*) = 0 from public.chip_lab_file_revisions) and (select count(*) = 0 from public.chip_lab_file_contents) and (select count(*) = 0 from public.chip_lab_manifests)
  and (select count(*) = 0 from public.chip_lab_devices) and (select count(*) = 0 from public.chip_lab_sync_operations) and (select count(*) = 0 from public.chip_lab_sync_cursors) and (select count(*) = 0 from storage.objects) and (select count(*) = 0 from realtime.messages), 'another account sees none of it, also when it asks for the owner''s notices');
select tests.ok(public.chip_lab_sync_commit(tests.u(2000), tests.u(101), tests.u(200), 15) ->> 'code' = 'unknown_device', 'it can''t write as the owner''s device');
select public.chip_lab_sync_register_device(tests.u(101), 'macos', 'Ravi''s Mac');
select tests.ok(public.chip_lab_sync_commit(tests.u(2001), tests.u(101), tests.u(200), 15) ->> 'code' = 'not_found' and public.chip_lab_sync_manifest(tests.u(200)) ->> 'code' = 'not_found' and public.chip_lab_sync_changes(tests.u(200), 1) ->> 'code' = 'not_found'
  and public.chip_lab_sync_download(tests.u(200), array[tests.u(11)]) ->> 'code' = 'not_found' and public.chip_lab_sync_ack(tests.u(101), tests.u(200), 1) ->> 'code' = 'not_found' and public.chip_lab_sync_operation(tests.u(1010)) ->> 'state' = 'unknown', 'knowing the ids of a project, file or operation gives another account nothing');
select tests.ok(public.chip_lab_sync_create(tests.u(2002), tests.u(101), tests.u(200), '{"name": "Mine"}', tests.get('files')) ->> 'code' = 'id_taken' and public.chip_lab_sync_create(tests.u(2003), tests.u(101), tests.u(300), '{"name": "Mine"}', tests.get('files')) ->> 'code' = 'id_taken', 'nor can it take over a project or file id');
set local role anon;
set local request.jwt.claims to '{"role": "anon"}';
select tests.refused($$select public.chip_lab_sync_manifest(tests.u(200))$$, 'a visitor can''t call the functions');
select tests.refused($$select 1 from public.chip_lab_files$$, 'or read the tables');

-- ---------------------------------------------------------------- working copies for courses and examinations
-- As the college migrations make them. They allow this origin; a database without them is made to.
reset role;
alter table public.chip_lab_designs drop constraint chip_lab_designs_origin_check, add constraint chip_lab_designs_origin_check check (origin in ('chip-lab', 'browser-import', 'shared-copy', 'assignment'));
insert into public.chip_lab_designs (id, user_id, client_id, name, files, origin) values (tests.u(400), '00000000-0000-4000-8000-000000000a20', 'a-1', 'Exam task', '{"a.v": "module a; endmodule"}', 'assignment');
select tests.keep('notices', to_jsonb((select count(*) from realtime.messages)));
set local role authenticated;
set local request.jwt.claims to '{"sub": "00000000-0000-4000-8000-000000000a20", "role": "authenticated"}';
select tests.ok(public.chip_lab_sync_reconcile() -> 'projects' @> jsonb_build_array(jsonb_build_object('project_id', tests.u(200))) and not public.chip_lab_sync_reconcile() -> 'projects' @> jsonb_build_array(jsonb_build_object('project_id', tests.u(400)))
  and public.chip_lab_sync_reconcile(jsonb_build_object(tests.u(400), 1)) -> 'gone' = jsonb_build_array(tests.u(400)), 'no device is told of a working copy for a course');
select tests.ok(public.chip_lab_sync_manifest(tests.u(400)) ->> 'code' = 'not_synced' and public.chip_lab_sync_changes(tests.u(400), 1) ->> 'code' = 'not_synced' and public.chip_lab_sync_download(tests.u(400), array[tests.u(1)]) ->> 'code' = 'not_synced'
  and public.chip_lab_sync_ack(tests.u(101), tests.u(400), 1) ->> 'code' = 'not_synced', 'nor can it read one');
select tests.ok(public.chip_lab_sync_commit(tests.u(1080), tests.u(101), tests.u(400), 1, jsonb_build_array(tests.put(tests.u(401), null, 'b.v', 'b'))) ->> 'code' = 'not_synced'
  and public.chip_lab_sync_commit(tests.u(1081), tests.u(100), tests.u(400), 1, '[]', '{"trashed": true}') ->> 'code' = 'not_synced' and tests.rev(tests.u(400)) = 1, 'nor change one, a browser''s device included');
select tests.refused($$insert into storage.objects (bucket_id, name, metadata) values ('chip-lab-sources', concat_ws('/', auth.uid(), tests.u(400), tests.u(1), tests.u(2)), '{"size": 1}')$$, 'nor store a large file for one');
select tests.ok(public.chip_lab_save_design(tests.u(400), 1, 'save', p_files => '{"a.v": "module a; wire w; endmodule"}') ->> 'status' = 'saved' and public.chip_lab_save_design(tests.u(400), 1, 'save', p_files => '{"a.v": "old"}') ->> 'status' = 'conflict', 'the website saves it with the older function, which checks its revision');
reset role;
select tests.ok((select files ->> 'a.v' like '%wire%' from public.chip_lab_designs where id = tests.u(400)), 'and keeps the newer code');
select tests.ok(not exists (select 1 from public.chip_lab_files where project_id = tests.u(400)) and not exists (select 1 from public.chip_lab_manifests where project_id = tests.u(400))
  and to_jsonb((select count(*) from realtime.messages)) = tests.get('notices') and private.chip_lab_sync_backfill() = 0 and (select projects_without_manifest = 0 from private.chip_lab_sync_report()), 'nothing of it is recorded or announced, and the migration run again passes it over');
delete from public.chip_lab_designs where id = tests.u(400);

-- ---------------------------------------------------------------- the clean-up
reset role;
select tests.ok((private.chip_lab_sync_cleanup(30) ->> 'manifests')::integer = 0, 'the clean-up leaves everything that is recent');
update public.chip_lab_manifests set created_at = now() - interval '400 days';
update public.chip_lab_file_revisions set created_at = now() - interval '400 days';
update public.chip_lab_file_contents set created_at = now() - interval '400 days';
select tests.keep('before', (select jsonb_agg(to_jsonb(d) order by id) from public.chip_lab_designs d));
select tests.ok((private.chip_lab_sync_cleanup(180) ->> 'manifests')::integer > 0 and (select count(*) = 15 from public.chip_lab_manifests where project_id = tests.u(200)), 'without p_apply it only counts');
select private.chip_lab_sync_cleanup(180, true);
select tests.ok((select jsonb_agg(to_jsonb(d) order by id) from public.chip_lab_designs d) = tests.get('before') and not exists (select 1 from public.chip_lab_runs r where r.manifest_id is null)
  and exists (select 1 from public.chip_lab_manifests where project_id = tests.u(200) and revision = 15)
  and not exists (select 1 from public.chip_lab_design_versions v where v.design_id = tests.u(200) and not exists (select 1 from public.chip_lab_manifests m where m.project_id = v.design_id and m.revision = v.design_revision))
  and not exists (select 1 from public.chip_lab_manifests m, unnest(m.file_revisions) x where not exists (select 1 from public.chip_lab_file_revisions r where r.id = x))
  and not exists (select 1 from public.chip_lab_file_revisions r where r.storage_path is null and r.change <> 'deleted' and not exists (select 1 from public.chip_lab_file_contents c where c.project_id = r.project_id and c.sha256 = r.sha256)),
  'with it, the newest revision, kept versions and runs keep everything they name');
select tests.ok((select count(*) < 15 from public.chip_lab_manifests where project_id = tests.u(200)), 'and the rest is thinned out');

-- ---------------------------------------------------------------- deleting forever
set local role authenticated;
set local request.jwt.claims to '{"sub": "00000000-0000-4000-8000-000000000a20", "role": "authenticated"}';
select public.chip_lab_sync_commit(tests.u(1070), tests.u(100), tests.u(200), 15, '[]', '{"trashed": true}');
select tests.ok(jsonb_array_length(public.chip_lab_purge_design(tests.u(200), 'Counter 2') -> 'sources') = 0, 'deleting a project forever leaves a large file that its duplicate has too');
update public.chip_lab_designs set deleted_at = now(), client_updated_at = now() + interval '1 minute' where id = (tests.get('copy') #>> '{}')::uuid;
select tests.ok(jsonb_array_length(public.chip_lab_purge_design((tests.get('copy') #>> '{}')::uuid, 'Copy of Counter 2') -> 'sources') = 1, 'the last project that has it names it for deletion');
delete from storage.objects where bucket_id = 'chip-lab-sources';
select tests.ok((select count(*) = 0 from storage.objects where bucket_id = 'chip-lab-sources') and (select count(*) = 0 from public.chip_lab_files), 'and then it can be deleted');
rollback;
