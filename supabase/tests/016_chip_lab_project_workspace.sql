-- Chip Lab project workspace (migration 22) checks: specifications and their unchangeable versions, links to design
-- files and testbenches, uploaded documents in private storage, verification reports built from stored rows, runs
-- kept as evidence, the trash, delete forever (which keeps reports and never touches GitHub), and that another
-- student or a visitor can reach none of it.
\set ON_ERROR_STOP 1
set client_min_messages = notice;
begin;
create schema tests;
grant usage on schema tests to anon, authenticated, service_role;
insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-4000-8000-000000000a16', 'asha16@example.test', '{}'),
  ('00000000-0000-4000-8000-000000000b16', 'ravi16@example.test', '{}');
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

-- ---------------------------------------------------------------- Asha creates a project
set local role authenticated;
set local request.jwt.claims to '{"sub": "00000000-0000-4000-8000-000000000a16", "role": "authenticated"}';
insert into public.chip_lab_designs (client_id, name, files, top_module)
  values ('pw', 'ALU project', '{"rtl/alu.sv": "module alu; endmodule", "tb/alu_tb.sv": "module alu_tb; endmodule"}', 'alu');
insert into tests.kv select 'd', id::text from public.chip_lab_designs where client_id = 'pw';
select tests.ok((select count(*) from public.chip_lab_designs where id = tests.get('d')::uuid and deleted_at is null) = 1, 'a new project is not in the trash');

-- ---------------------------------------------------------------- specifications
insert into tests.kv select 'spec', public.chip_lab_create_spec(tests.get('d')::uuid, 'ALU behaviour', 'Opcodes and flags', 'functional',
  '{"body": "# ALU\nADD sets carry.", "body_format": "markdown", "note": "first draft"}') ->> 'spec_id';
select tests.ok((select current_version from public.chip_lab_specs where id = tests.get('spec')::uuid) = 1, 'creating a specification makes version 1');
select tests.ok((select body_sha256 = encode(sha256(convert_to(body, 'UTF8')), 'hex') and source = 'written' and extraction = 'written'
                   from public.chip_lab_spec_versions where spec_id = tests.get('spec')::uuid), 'the version''s hash is computed by the database');
select tests.refused($$select public.chip_lab_create_spec(tests.get('d')::uuid, 'Empty', '', '', '{"body": "   "}')$$, 'a written specification needs some text');
select tests.refused($$select public.chip_lab_create_spec(tests.get('d')::uuid, '', '', '', '{"body": "x"}')$$, 'a specification needs a title');
select tests.refused($$select public.chip_lab_create_spec(tests.get('d')::uuid, 'Bad folder', '', '../secret', '{"body": "x"}')$$, 'a folder can''t climb out with ..');
select tests.ok((public.chip_lab_add_spec_version(tests.get('spec')::uuid, 1, '{"body": "# ALU\nADD and SUB set carry.", "body_format": "markdown"}') ->> 'version_number') = '2',
                'editing the text adds version 2');
select tests.ok((public.chip_lab_add_spec_version(tests.get('spec')::uuid, 1, '{"body": "stale edit"}') ->> 'status') = 'conflict',
                'an edit based on an older version is refused as a conflict, not saved over the newer one');
select tests.ok((select count(*) from public.chip_lab_spec_versions where spec_id = tests.get('spec')::uuid) = 2, 'both versions are kept (history)');
select tests.refused($$update public.chip_lab_spec_versions set body = 'rewritten history'$$, 'a stored version can''t be changed');
select tests.refused($$delete from public.chip_lab_spec_versions$$, 'or deleted on its own');
select tests.refused($$insert into public.chip_lab_specs (user_id, design_id, title) values ('00000000-0000-4000-8000-000000000a16', tests.get('d')::uuid, 'direct')$$, 'specifications are written only through the functions');
select public.chip_lab_update_spec(tests.get('spec')::uuid, 'ALU behaviour', 'Opcodes, flags', 'functional/alu', 'in-review');
select tests.ok((select folder = 'functional/alu' and status = 'in-review' from public.chip_lab_specs where id = tests.get('spec')::uuid), 'details, folder and status can be edited');
select tests.refused($$select public.chip_lab_update_spec(tests.get('spec')::uuid, null, null, null, 'verified')$$, 'there is no "verified" status a student could set');

-- An upload: the file must really be in the caller's folder; its size and type come from Storage.
select tests.refused($$select public.chip_lab_add_spec_version(tests.get('spec')::uuid, 2, jsonb_build_object('source', 'upload', 'extraction', 'pdf', 'file_name', 'alu.pdf',
  'file_path', '00000000-0000-4000-8000-000000000a16/' || tests.get('d') || '/11111111-1111-4111-8111-111111111111'))$$, 'an upload that isn''t in Storage is refused');
insert into storage.objects (bucket_id, name, metadata)
  values ('chip-lab-documents', '00000000-0000-4000-8000-000000000a16/' || tests.get('d') || '/11111111-1111-4111-8111-111111111111', '{"size": 2048, "mimetype": "application/pdf"}');
select tests.ok((public.chip_lab_add_spec_version(tests.get('spec')::uuid, 2, jsonb_build_object('source', 'upload', 'extraction', 'pdf', 'file_name', 'alu.pdf', 'file_bytes', 1,
  'file_path', '00000000-0000-4000-8000-000000000a16/' || tests.get('d') || '/11111111-1111-4111-8111-111111111111', 'body', 'ADD sets carry')) ->> 'version_number') = '3',
  'an uploaded PDF becomes version 3');
select tests.ok((select file_bytes = 2048 and file_mime = 'application/pdf' from public.chip_lab_spec_versions where spec_id = tests.get('spec')::uuid and version_number = 3),
                'the stored size and type come from Storage, not from the browser');
insert into storage.objects (bucket_id, name, metadata)
  values ('chip-lab-documents', '00000000-0000-4000-8000-000000000a16/' || tests.get('d') || '/22222222-2222-4222-8222-222222222222', '{"size": 10, "mimetype": "image/png"}');
select tests.refused($$select public.chip_lab_add_spec_version(tests.get('spec')::uuid, 3, jsonb_build_object('source', 'upload', 'extraction', 'none', 'file_name', 'x.png',
  'file_path', '00000000-0000-4000-8000-000000000a16/' || tests.get('d') || '/22222222-2222-4222-8222-222222222222'))$$, 'a picture is not accepted as a specification file');
select tests.refused($$insert into storage.objects (bucket_id, name) values ('chip-lab-documents', '00000000-0000-4000-8000-000000000a16/' || tests.get('d') || '/alu.pdf')$$,
                     'a stored object name can''t carry the file''s own name');

-- Links to design files and testbenches.
select public.chip_lab_link_spec(tests.get('spec')::uuid, 'design-file', 'rtl/alu.sv', true);
select public.chip_lab_link_spec(tests.get('spec')::uuid, 'testbench', 'tb/alu_tb.sv', true);
select public.chip_lab_link_spec(tests.get('spec')::uuid, 'testbench', 'tb/alu_tb.sv', true);
select tests.ok((select count(*) from public.chip_lab_spec_links where spec_id = tests.get('spec')::uuid) = 2, 'a specification links to a design file and a testbench (once each)');
select tests.refused($$select public.chip_lab_link_spec(tests.get('spec')::uuid, 'design-file', '../etc/passwd', true)$$, 'a link target must be a project path');
select tests.refused($$select public.chip_lab_link_spec(tests.get('spec')::uuid, 'requirement', 'x', true)$$, 'only known link kinds');

-- ---------------------------------------------------------------- documents and generated files
insert into storage.objects (bucket_id, name, metadata)
  values ('chip-lab-documents', '00000000-0000-4000-8000-000000000a16/' || tests.get('d') || '/33333333-3333-4333-8333-333333333333', '{"size": 300, "mimetype": "text/csv"}');
insert into tests.kv select 'art', public.chip_lab_register_artifact(tests.get('d')::uuid, jsonb_build_object('path', 'docs/timing.csv', 'kind', 'document',
  'storage_path', '00000000-0000-4000-8000-000000000a16/' || tests.get('d') || '/33333333-3333-4333-8333-333333333333', 'mime', 'text/csv'))::text;
select tests.ok((select bytes = 300 from public.chip_lab_artifacts where id = tests.get('art')::uuid), 'a document is recorded with its stored size');
select tests.refused($$select public.chip_lab_register_artifact(tests.get('d')::uuid, jsonb_build_object('path', 'docs/again.csv', 'kind', 'document',
  'storage_path', '00000000-0000-4000-8000-000000000a16/' || tests.get('d') || '/33333333-3333-4333-8333-333333333333'))$$, 'one stored file can''t be recorded twice');
select public.chip_lab_rename_artifact(tests.get('art')::uuid, 'docs/timing-v2.csv');
select tests.ok((select path = 'docs/timing-v2.csv' from public.chip_lab_artifacts where id = tests.get('art')::uuid), 'a document can be renamed or moved');
select tests.refused($$select public.chip_lab_rename_artifact(tests.get('art')::uuid, '../../other/x.csv')$$, 'but not out of the project');
select tests.refused($$update public.chip_lab_artifacts set bytes = 1$$, 'a student can''t change a file record directly');

-- ---------------------------------------------------------------- runs, evidence and reports
insert into tests.kv select 'run1', public.chip_lab_record_run(tests.get('d')::uuid, jsonb_build_object('kind', 'simulate', 'engine', 'x', 'engine_version', '1',
  'status', 'completed', 'verdict', 'PASS', 'duration_ms', 5, 'testbench', 'tb/alu_tb.sv', 'design_revision', 1,
  'assertions', '[{"file": "tb/alu_tb.sv", "line": 3, "kind": "immediate", "status": "passed", "pass_count": 4}, {"file": "tb/alu_tb.sv", "line": 9, "kind": "immediate", "status": "not-executed"}]'::jsonb,
  'coverage', '[{"category": "code", "metric": "toggle", "covered": 6, "total": 8, "source": "toggles in the waveform"}]'::jsonb)) ->> 'id';
select tests.refused($$select public.chip_lab_create_report(tests.get('d')::uuid, 'Report', '{}', array[tests.get('spec')::uuid], '[]')$$, 'a report needs at least one run');
select tests.refused($$select public.chip_lab_create_report(tests.get('d')::uuid, 'Report', array[tests.get('run1')::uuid], array[tests.get('spec')::uuid],
  ('[{"spec_id": "' || tests.get('spec') || '", "judgement": "verified"}]')::jsonb)$$, 'a judgement of "verified" is not allowed');
insert into tests.kv select 'rep', public.chip_lab_create_report(tests.get('d')::uuid, 'Sprint 1 evidence', array[tests.get('run1')::uuid], array[tests.get('spec')::uuid],
  ('[{"spec_id": "' || tests.get('spec') || '", "judgement": "partly-covered", "note": "Only ADD is tested"}]')::jsonb)::text;
select tests.ok((select snapshot -> 'runs' -> 0 -> 'assertions' ->> 'passed' = '1' and snapshot -> 'runs' -> 0 -> 'assertions' ->> 'not_executed' = '1'
                   and snapshot -> 'runs' -> 0 -> 'coverage' -> 0 ->> 'total' = '8'
                   and snapshot -> 'specifications' -> 0 ->> 'version' = '3'
                   and snapshot -> 'specifications' -> 0 -> 'links' @> '[{"kind": "testbench", "target": "tb/alu_tb.sv"}]'
                   from public.chip_lab_verification_reports where id = tests.get('rep')::uuid), 'the report''s numbers come from the stored rows');
select tests.ok((select snapshot ->> 'statement' like '%do not show that a specification is fully verified%' from public.chip_lab_verification_reports where id = tests.get('rep')::uuid),
                'the report says plainly that passing runs are not full verification');
select tests.ok((select kept from public.chip_lab_runs where id = tests.get('run1')::uuid), 'a run cited by a report is kept as evidence');
select tests.refused($$update public.chip_lab_verification_reports set title = 'edited'$$, 'a report can''t be edited afterwards');

-- 100 more runs: the kept run survives the "newest 100" clean-up.
select public.chip_lab_record_run(tests.get('d')::uuid, jsonb_build_object('kind', 'compile', 'engine', 'x', 'engine_version', '1', 'status', 'success', 'duration_ms', 1))
  from generate_series(1, 101);
select tests.ok((select count(*) from public.chip_lab_runs where id = tests.get('run1')::uuid) = 1, 'a kept run is never removed by the clean-up');
select tests.ok((select count(*) from public.chip_lab_runs where design_id = tests.get('d')::uuid and not kept) = 100, 'the other runs still keep to the newest 100');
select public.chip_lab_keep_run(tests.get('run1')::uuid, false);
select tests.ok((select not kept from public.chip_lab_runs where id = tests.get('run1')::uuid), 'a run can be released again');
select public.chip_lab_keep_run(tests.get('run1')::uuid, true);

select tests.ok((select count(*) from public.chip_lab_project_activity(tests.get('d')::uuid, 200) where kind = 'spec') = 3
                and (select count(*) from public.chip_lab_project_activity(tests.get('d')::uuid, 200) where kind = 'report') = 1
                and (select count(*) from public.chip_lab_project_activity(tests.get('d')::uuid, 200) where kind = 'file') = 1, 'recent activity lists specs, files and reports');

select tests.ok((select passed = 1 and not_executed = 1 and sites = 2 from public.chip_lab_run_assertion_counts(tests.get('d')::uuid) where run_id = tests.get('run1')::uuid), 'assertion totals per run are counted from the stored results');

-- ---------------------------------------------------------------- Ravi can reach none of it
set local request.jwt.claims to '{"sub": "00000000-0000-4000-8000-000000000b16", "role": "authenticated"}';
select tests.ok((select count(*) from public.chip_lab_specs) = 0 and (select count(*) from public.chip_lab_spec_versions) = 0
                and (select count(*) from public.chip_lab_spec_links) = 0 and (select count(*) from public.chip_lab_artifacts) = 0
                and (select count(*) from public.chip_lab_verification_reports) = 0, 'another student reads none of Asha''s specs, files or reports');
select tests.ok((select count(*) from public.chip_lab_project_activity(tests.get('d')::uuid, 200)) = 0
                and (select count(*) from public.chip_lab_run_assertion_counts(tests.get('d')::uuid)) = 0, 'or her project''s activity and results');
select tests.ok((select count(*) from storage.objects where bucket_id = 'chip-lab-documents') = 0, 'or her stored documents');
select tests.refused($$select public.chip_lab_create_spec(tests.get('d')::uuid, 'Mine now', '', '', '{"body": "x"}')$$, 'or add a specification to her project');
select tests.refused($$select public.chip_lab_add_spec_version(tests.get('spec')::uuid, 3, '{"body": "x"}')$$, 'or edit her specification');
select tests.refused($$select public.chip_lab_link_spec(tests.get('spec')::uuid, 'testbench', 'tb/x.sv', true)$$, 'or link it');
select tests.refused($$select public.chip_lab_delete_spec(tests.get('spec')::uuid)$$, 'or delete it');
select tests.refused($$select public.chip_lab_rename_artifact(tests.get('art')::uuid, 'mine.csv')$$, 'or rename her files');
select tests.refused($$select public.chip_lab_keep_run(tests.get('run1')::uuid, false)$$, 'or release her evidence');
select tests.refused($$select public.chip_lab_create_report(tests.get('d')::uuid, 'Fake', array[tests.get('run1')::uuid], null, '[]')$$, 'or make a report on her project');
select tests.refused($$select public.chip_lab_trash_design(tests.get('d')::uuid, true)$$, 'or move her project to the trash');
select tests.refused($$select public.chip_lab_purge_design(tests.get('d')::uuid, 'ALU project', true)$$, 'or delete it');
select tests.refused($$insert into storage.objects (bucket_id, name) values ('chip-lab-documents', '00000000-0000-4000-8000-000000000a16/' || tests.get('d') || '/44444444-4444-4444-8444-444444444444')$$,
                     'or upload into her folder');
select tests.refused($$insert into storage.objects (bucket_id, name) values ('chip-lab-documents', '00000000-0000-4000-8000-000000000b16/' || tests.get('d') || '/44444444-4444-4444-8444-444444444444')$$,
                     'or into his own folder for her project');
delete from public.chip_lab_artifacts;
delete from public.chip_lab_verification_reports;
reset role;
select tests.ok((select count(*) from public.chip_lab_artifacts) = 1 and (select count(*) from public.chip_lab_verification_reports) = 1, 'his deletes reach none of her rows');

-- Ravi's own project, to check a report can't cite another project's spec.
set local role authenticated;
set local request.jwt.claims to '{"sub": "00000000-0000-4000-8000-000000000b16", "role": "authenticated"}';
insert into public.chip_lab_designs (client_id, name, files) values ('rv', 'Ravi project', '{"a.v": "module a; endmodule"}');
insert into tests.kv select 'rd', id::text from public.chip_lab_designs where client_id = 'rv';
insert into tests.kv select 'rrun', public.chip_lab_record_run(tests.get('rd')::uuid, '{"kind": "compile", "engine": "x", "engine_version": "1", "status": "success", "duration_ms": 1}') ->> 'id';
select tests.refused($$select public.chip_lab_create_report(tests.get('rd')::uuid, 'Borrowed', array[tests.get('rrun')::uuid], array[tests.get('spec')::uuid], '[]')$$, 'a report can''t cite another student''s specification');
select tests.refused($$select public.chip_lab_create_report(tests.get('rd')::uuid, 'Borrowed', array[tests.get('run1')::uuid], null, '[]')$$, 'or another student''s run');

-- ---------------------------------------------------------------- visitors
set local role anon;
set local request.jwt.claims to '{"role": "anon"}';
select tests.refused($$select count(*) from public.chip_lab_specs$$, 'visitors can''t read specifications');
select tests.refused($$select public.chip_lab_project_activity(tests.get('d')::uuid, 5)$$, 'or project activity');
select tests.refused($$select public.chip_lab_create_spec(tests.get('d')::uuid, 'x', '', '', '{"body": "x"}')$$, 'or create anything');
reset role;
select tests.ok((select not public from storage.buckets where id = 'chip-lab-documents'), 'the documents bucket is private');

-- ---------------------------------------------------------------- trash and delete forever (Asha)
set local role authenticated;
set local request.jwt.claims to '{"sub": "00000000-0000-4000-8000-000000000a16", "role": "authenticated"}';
-- A repository link and a share, to see what deleting does to them.
reset role;
insert into public.chip_lab_github_installations (user_id, installation_id, account_login, account_type, repository_selection) values ('00000000-0000-4000-8000-000000000a16', 916, 'asha-dev', 'User', 'selected');
insert into public.chip_lab_repo_links (design_id, user_id, installation_id, repo_id, repo_full_name, private, default_branch, branch, mapping)
  values (tests.get('d')::uuid, '00000000-0000-4000-8000-000000000a16', 916, 7001, 'asha-dev/alu', true, 'main', 'main', '[{"repo": "", "chip": ""}]');
set local role authenticated;
set local request.jwt.claims to '{"sub": "00000000-0000-4000-8000-000000000a16", "role": "authenticated"}';
insert into tests.kv select 'tok', public.create_chip_lab_share(tests.get('d')::uuid, false, false, false, null, null) ->> 'token';
select tests.ok(public.get_chip_lab_share(tests.get('tok')) is not null, 'the share link works before the project is trashed');
select tests.refused($$select public.chip_lab_purge_design(tests.get('d')::uuid, 'ALU project', true)$$, 'a project must be in the trash before it can be deleted forever');
select public.chip_lab_trash_design(tests.get('d')::uuid, true);
select tests.ok((select deleted_at is not null from public.chip_lab_designs where id = tests.get('d')::uuid), 'deleting moves the project to the trash');
select tests.ok((select count(*) from public.chip_lab_specs where design_id = tests.get('d')::uuid) = 1 and (select count(*) from public.chip_lab_runs where design_id = tests.get('d')::uuid) > 0,
                'nothing in it is gone yet');
select tests.ok(public.get_chip_lab_share(tests.get('tok')) is null, 'its share link stops working while it is in the trash');
select tests.refused($$select public.chip_lab_create_spec(tests.get('d')::uuid, 'In trash', '', '', '{"body": "x"}')$$, 'a project in the trash can''t be changed');
select public.chip_lab_trash_design(tests.get('d')::uuid, false);
select tests.ok((select deleted_at is null from public.chip_lab_designs where id = tests.get('d')::uuid) and public.get_chip_lab_share(tests.get('tok')) is not null,
                'restoring brings the project and its share link back');
select public.chip_lab_trash_design(tests.get('d')::uuid, true);
select tests.refused($$select public.chip_lab_purge_design(tests.get('d')::uuid, 'wrong name', true)$$, 'deleting forever needs the project''s name typed');
insert into tests.kv select 'purge', public.chip_lab_purge_design(tests.get('d')::uuid, 'ALU project', true)::text;
select tests.ok((tests.get('purge')::jsonb ->> 'reports_kept') = '1', 'delete forever reports how many verification reports it kept');
select tests.ok(jsonb_array_length(tests.get('purge')::jsonb -> 'documents') = 2, 'and lists the stored documents for the browser to remove');
select tests.ok((select count(*) from public.chip_lab_designs where id = tests.get('d')::uuid) = 0
                and (select count(*) from public.chip_lab_specs) = 0 and (select count(*) from public.chip_lab_artifacts) = 0
                and (select count(*) from public.chip_lab_runs where design_id = tests.get('d')::uuid) = 0, 'the project, its specs, files and runs are gone');
select tests.ok((select design_id is null and snapshot -> 'project' ->> 'name' = 'ALU project' from public.chip_lab_verification_reports where id = tests.get('rep')::uuid),
                'its verification report stays, detached, with the frozen evidence');
reset role;
select tests.ok((select count(*) from public.chip_lab_repo_links where design_id = tests.get('d')::uuid) = 0
                and (select count(*) from public.chip_lab_github_installations where installation_id = 916) = 1, 'only the repository link goes; the GitHub installation is untouched');
select tests.ok((select count(*) from public.chip_lab_designs where client_id = 'rv') = 1, 'Ravi''s project is untouched');

-- Delete forever without keeping reports.
set local role authenticated;
set local request.jwt.claims to '{"sub": "00000000-0000-4000-8000-000000000b16", "role": "authenticated"}';
insert into tests.kv select 'rspec', public.chip_lab_create_spec(tests.get('rd')::uuid, 'Spec', '', '', '{"body": "x"}') ->> 'spec_id';
select public.chip_lab_create_report(tests.get('rd')::uuid, 'R', array[tests.get('rrun')::uuid], array[tests.get('rspec')::uuid], '[]'::jsonb);
select public.chip_lab_trash_design(tests.get('rd')::uuid, true);
select tests.ok((public.chip_lab_purge_design(tests.get('rd')::uuid, 'Ravi project', false) ->> 'reports_kept') = '0', 'reports go too only when the owner asks');
select tests.ok((select count(*) from public.chip_lab_verification_reports) = 0, 'Ravi has no reports left');
select tests.ok((public.export_my_data() ? 'chip_lab_specs') and (public.export_my_data() ? 'chip_lab_verification_reports'), 'the personal data export covers the new tables');

rollback;
