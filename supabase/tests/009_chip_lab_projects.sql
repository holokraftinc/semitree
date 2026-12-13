-- Chip Lab Phase 7 checks: version history, save with conflict checks, restore, duplicate, rename, share links
-- (unlisted, read-only, revocable, expiring, only the chosen parts, no email or user id), and that one user can never
-- read, change or share another user's design.
\set ON_ERROR_STOP 1
set client_min_messages = notice;
begin;
create schema tests;
grant usage on schema tests to anon, authenticated;
insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-4000-8000-0000000000a9', 'asha9@example.test', '{}'),
  ('00000000-0000-4000-8000-0000000000b9', 'ravi9@example.test', '{}');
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

-- ---------------------------------------------------------------- Asha creates and saves a design
set local role authenticated;
set local request.jwt.claims to '{"sub": "00000000-0000-4000-8000-0000000000a9", "role": "authenticated"}';
insert into public.chip_lab_designs (client_id, name, description, files, top_module, template_id, version_number)
  values ('and', 'AND gate', 'My first gate', '{"and_gate.v": "module and_gate(input a, b, output y); assign y = a & b; endmodule", "and_gate_tb.v": "module tb; endmodule"}', 'and_gate', 'and_gate', 99);
insert into tests.kv select 'd', id::text from public.chip_lab_designs where client_id = 'and';
select tests.ok((select version_number from public.chip_lab_designs where client_id = 'and') = 1, 'a new design starts at version 1 whatever the client sends');
select tests.ok((select count(*) from public.chip_lab_design_versions where design_id = tests.get('d')::uuid and reason = 'created' and version_number = 1) = 1, 'creating a design adds version 1 to its history');
select tests.ok((select template_id || '|' || description from public.chip_lab_designs where client_id = 'and') = 'and_gate|My first gate', 'template and description are stored');

-- Manual save: new revision and a history entry.
select tests.ok((select public.chip_lab_save_design(tests.get('d')::uuid, 1, 'save', 'AND gate v2', null, '{"and_gate.v": "// v2", "and_gate_tb.v": "module tb; endmodule"}', null,
  '{"verdict": "PASS", "passed": 4, "failed": 0, "files_sha256": "abc"}'::jsonb) ->> 'status') = 'saved', 'the owner can save with the current revision');
select tests.ok((select version_number = 2 and revision = 2 and name = 'AND gate v2' and simulation_summary ->> 'verdict' = 'PASS' from public.chip_lab_designs where id = tests.get('d')::uuid), 'a save bumps the revision, adds version 2 and keeps the simulation summary');
select tests.ok((select count(*) from public.chip_lab_design_versions where design_id = tests.get('d')::uuid) = 2, 'history has two entries');

-- Conflict: an editor still on revision 1 can't overwrite revision 2.
select tests.ok((select public.chip_lab_save_design(tests.get('d')::uuid, 1, 'autosave', null, null, '{"and_gate.v": "// stale tab"}') ->> 'status') = 'conflict', 'a save from an out-of-date copy is reported as a conflict');
select tests.ok((select files ->> 'and_gate.v' from public.chip_lab_designs where id = tests.get('d')::uuid) = '// v2', 'and changes nothing');

-- Autosave on the current revision: saved, but no new history entry within 10 minutes of the last one.
select tests.ok((select (public.chip_lab_save_design(tests.get('d')::uuid, 2, 'autosave', null, null, '{"and_gate.v": "// v3 autosaved", "and_gate_tb.v": "module tb; endmodule"}', null, null, true)) ->> 'version_created') = 'false', 'an autosave soon after a save does not add a history entry');
select tests.ok((select version_number = 2 and revision = 3 and simulation_summary is null from public.chip_lab_designs where id = tests.get('d')::uuid), 'it updates the design (and can clear a stale simulation summary)');
-- Pretend the last entry is old: the next autosave adds one.
reset role;
update public.chip_lab_design_versions set created_at = now() - interval '11 minutes' where design_id = tests.get('d')::uuid;
set local role authenticated;
select tests.ok((select (public.chip_lab_save_design(tests.get('d')::uuid, 3, 'autosave', null, null, '{"and_gate.v": "// v4 autosaved", "and_gate_tb.v": "module tb; endmodule"}')) ->> 'version_created') = 'true', 'an autosave 10+ minutes after the last entry adds one');
select tests.ok((select reason from public.chip_lab_design_versions where design_id = tests.get('d')::uuid order by version_number desc limit 1) = 'autosave', 'marked as an autosave');

-- "Keep my version" after a conflict: the stored copy is kept in history first.
select tests.ok((select public.chip_lab_save_design(tests.get('d')::uuid, 1, 'overwrite', null, null, '{"and_gate.v": "// mine wins", "and_gate_tb.v": "module tb; endmodule"}') ->> 'status') = 'saved', 'overwrite saves even from an old revision');
select tests.ok((select files ->> 'and_gate.v' from public.chip_lab_design_versions where design_id = tests.get('d')::uuid and reason = 'before-overwrite') = '// v4 autosaved', 'and the copy it replaced is in the history');

-- Bad input
select tests.refused($$select public.chip_lab_save_design(tests.get('d')::uuid, 99, 'save', null, null, '{"../etc.v": "x"}')$$, 'file names with .. are refused');
select tests.refused($$select public.chip_lab_save_design(tests.get('d')::uuid, 99, 'save', null, null, '{"a.v": 5}')$$, 'non-text files are refused');
select tests.refused($$select public.chip_lab_save_design(tests.get('d')::uuid, 99, 'save', null, null, null, null, '{"verdict": "GREAT"}')$$, 'a malformed simulation summary is refused');
select tests.refused($$select public.chip_lab_save_design(tests.get('d')::uuid, 99, 'publish')$$, 'unknown save modes are refused');
select tests.refused($$insert into public.chip_lab_design_versions (design_id, user_id, version_number, reason, name, files, design_revision) values (tests.get('d')::uuid, '00000000-0000-4000-8000-0000000000a9', 77, 'save', 'x', '{}', 1)$$, 'history entries cannot be written directly');
select tests.refused($$update public.chip_lab_design_versions set files = '{"x.v": "forged"}'$$, 'history entries cannot be changed');

-- Restore version 2: files come back, current copy is kept, name stays.
insert into tests.kv select 'v2', id::text from public.chip_lab_design_versions where design_id = tests.get('d')::uuid and version_number = 2;
insert into tests.kv select 'rev', revision::text from public.chip_lab_designs where id = tests.get('d')::uuid;
select tests.ok((select public.chip_lab_restore_version(tests.get('v2')::uuid, 1) ->> 'status') = 'conflict', 'restoring from an out-of-date copy is a conflict');
select tests.ok((select public.chip_lab_restore_version(tests.get('v2')::uuid, tests.get('rev')::int) ->> 'status') = 'saved', 'the owner can restore an earlier version');
select tests.ok((select files ->> 'and_gate.v' = '// v2' and simulation_summary ->> 'verdict' = 'PASS' and name = 'AND gate v2' from public.chip_lab_designs where id = tests.get('d')::uuid), 'restore brings back the files and simulation summary, and keeps the name');
select tests.ok((select reason from public.chip_lab_design_versions where design_id = tests.get('d')::uuid order by version_number desc limit 1) = 'restore', 'the restore is itself a history entry');
select tests.ok((select count(*) from public.chip_lab_design_versions where design_id = tests.get('d')::uuid and files ->> 'and_gate.v' = '// mine wins') >= 1, 'the copy before the restore is still in the history');

-- History limit
do $$ begin
  for i in 1..35 loop
    perform public.chip_lab_save_design((select v::uuid from tests.kv where k = 'd'), (select revision from public.chip_lab_designs where id = (select v::uuid from tests.kv where k = 'd')), 'save', null, null, jsonb_build_object('and_gate.v', '// save ' || i));
  end loop;
end $$;
select tests.ok((select count(*) from public.chip_lab_design_versions where design_id = tests.get('d')::uuid) = public.chip_lab_version_limit(), 'history keeps the newest 30 entries');
select tests.ok((select min(version_number) from public.chip_lab_design_versions where design_id = tests.get('d')::uuid) > 1, 'oldest entries are removed first');

-- Rename and duplicate
select tests.ok((select public.chip_lab_rename_design(tests.get('d')::uuid, '  Two-input AND  ') ->> 'name') = 'Two-input AND', 'the owner can rename a design');
select tests.refused($$select public.chip_lab_rename_design(tests.get('d')::uuid, '   ')$$, 'an empty name is refused');
insert into tests.kv values ('dup', (select public.chip_lab_duplicate_design(tests.get('d')::uuid))::text);
select tests.ok((select name = 'Copy of Two-input AND' and version_number = 1 and files ->> 'and_gate.v' = '// save 35' from public.chip_lab_designs where id = tests.get('dup')::uuid), 'duplicate makes an independent copy at version 1');
select tests.ok((select reason from public.chip_lab_design_versions where design_id = tests.get('dup')::uuid) = 'duplicate', 'its history starts with a duplicate entry');
select public.chip_lab_save_design(tests.get('dup')::uuid, 1, 'save', null, null, '{"and_gate.v": "// changed copy"}');
select tests.ok((select files ->> 'and_gate.v' from public.chip_lab_designs where id = tests.get('d')::uuid) = '// save 35', 'changing the copy leaves the original alone');

-- Put a known simulation summary and description back for the share tests.
select public.chip_lab_save_design(tests.get('d')::uuid, (select revision from public.chip_lab_designs where id = tests.get('d')::uuid), 'save', null, 'Private notes: ask Ravi',
  '{"and_gate.v": "module and_gate; endmodule", "and_gate_tb.v": "module and_gate_tb; endmodule"}', null, '{"verdict": "PASS", "passed": 4, "failed": 0}');

-- Share links
insert into tests.kv select 'share1', public.create_chip_lab_share(tests.get('d')::uuid)::text;
insert into tests.kv select 'tok1', (tests.get('share1')::jsonb) ->> 'token';
select tests.ok((select tests.get('tok1') ~ '^[A-Za-z0-9_-]{43}$'), 'a share token is 43 URL-safe characters (256 random bits)');
select tests.ok((select count(*) from public.chip_lab_shares where token_hash = extensions.digest(tests.get('tok1'), 'sha256')) = 1, 'only the token''s hash is stored');
select tests.ok(not exists (select 1 from public.chip_lab_shares s where s::text like '%' || tests.get('tok1') || '%'), 'the token itself is not in the table');
insert into tests.kv select 'share2', public.create_chip_lab_share(tests.get('d')::uuid, false, true, true, 'Asha (EE 2nd year)', 7)::text;
insert into tests.kv select 'tok2', (tests.get('share2')::jsonb) ->> 'token';
select tests.ok(tests.get('tok1') <> tests.get('tok2'), 'each link gets a different token');
select tests.refused($$select public.create_chip_lab_share(tests.get('d')::uuid, true, false, false, null, 0)$$, 'an expiry of 0 days is refused');
select tests.refused($$insert into public.chip_lab_shares (design_id, user_id, token_hash, token_hint, include_testbench, include_description, include_simulation, content, source_version_number) values (tests.get('d')::uuid, '00000000-0000-4000-8000-0000000000a9', extensions.digest('chosen', 'sha256'), 'abcd', true, true, true, '{}', 1)$$, 'shares cannot be inserted directly (no chosen tokens)');
select tests.refused($$update public.chip_lab_shares set revoked_at = null$$, 'shares cannot be edited directly');
select tests.ok((select count(*) from public.chip_lab_shares) = 2, 'the owner sees their links');

-- After sharing, the owner keeps editing: the link still shows the copy that was shared.
select public.chip_lab_save_design(tests.get('d')::uuid, (select revision from public.chip_lab_designs where id = tests.get('d')::uuid), 'save', null, null, '{"and_gate.v": "// edited after sharing", "and_gate_tb.v": "x"}');

-- ---------------------------------------------------------------- a visitor with the link
set local role anon;
set local request.jwt.claims to '{"role": "anon"}';
select tests.ok((select public.get_chip_lab_share(tests.get('tok1')) -> 'files' ->> 'and_gate.v') = 'module and_gate; endmodule', 'a visitor with the link can read the shared design');
select tests.ok((select public.get_chip_lab_share(tests.get('tok1')) -> 'testbench_files' ->> 'and_gate_tb.v') = 'module and_gate_tb; endmodule', 'and the testbench, when it was chosen');
select tests.ok((select public.get_chip_lab_share(tests.get('tok1')) ? 'description') = false, 'the description is left out unless chosen');
select tests.ok((select public.get_chip_lab_share(tests.get('tok1')) ? 'simulation_summary') = false, 'the simulation summary is left out unless chosen');
select tests.ok((select (public.get_chip_lab_share(tests.get('tok1')) ->> 'author_label') is null), 'no name is shown unless the owner typed one');
select tests.ok((select public.get_chip_lab_share(tests.get('tok2')) ? 'testbench_files') = false, 'a link without the testbench leaves it out');
select tests.ok((select public.get_chip_lab_share(tests.get('tok2')) ->> 'description') = 'Private notes: ask Ravi', 'the description appears when chosen');
select tests.ok((select public.get_chip_lab_share(tests.get('tok2')) -> 'simulation_summary' ->> 'verdict') = 'PASS', 'the simulation summary appears when chosen');
select tests.ok((select public.get_chip_lab_share(tests.get('tok2')) ->> 'author_label') = 'Asha (EE 2nd year)', 'the owner''s chosen label is shown');
select tests.ok((select public.get_chip_lab_share(tests.get('tok1'))::text not like '%example.test%' and public.get_chip_lab_share(tests.get('tok1'))::text not like '%00000000-0000-4000-8000-0000000000a9%'), 'a shared copy never contains the owner''s email or user id');
select tests.ok((select public.get_chip_lab_share(tests.get('tok2'))::text not like '%example.test%' and public.get_chip_lab_share(tests.get('tok2'))::text not like '%00000000-0000-4000-8000-0000000000a9%'), 'not even with every option on');
select tests.ok((select public.get_chip_lab_share(tests.get('tok1')) -> 'files' ->> 'and_gate.v') <> '// edited after sharing', 'later edits are not visible through an existing link');
select tests.ok(public.get_chip_lab_share(repeat('A', 43)) is null, 'a well-formed but wrong token returns nothing');
select tests.ok(public.get_chip_lab_share('short') is null, 'a malformed token returns nothing');
select tests.ok(public.get_chip_lab_share(null) is null, 'no token returns nothing');
select tests.refused($$select * from public.chip_lab_shares$$, 'visitors cannot list share links');
select tests.refused($$select * from public.chip_lab_design_versions$$, 'visitors cannot read version history');
select tests.refused($$select * from public.chip_lab_designs$$, 'visitors cannot read designs');
select tests.refused($$select public.chip_lab_copy_shared_design(tests.get('tok1'))$$, 'visitors cannot copy a shared design into an account');
select tests.refused($$select public.chip_lab_save_design(tests.get('d')::uuid, 1)$$, 'visitors cannot save');
select tests.refused($$select public.create_chip_lab_share(tests.get('d')::uuid)$$, 'visitors cannot make links');
select tests.refused($$select public.revoke_chip_lab_share((tests.get('share1')::jsonb ->> 'id')::uuid)$$, 'visitors cannot turn links off');

-- ---------------------------------------------------------------- Ravi (another signed-in user)
set local role authenticated;
set local request.jwt.claims to '{"sub": "00000000-0000-4000-8000-0000000000b9", "role": "authenticated"}';
select tests.ok((select count(*) from public.chip_lab_designs) = 0, 'another user cannot see the design');
select tests.ok((select count(*) from public.chip_lab_design_versions) = 0, 'or its history');
select tests.ok((select count(*) from public.chip_lab_shares) = 0, 'or its share links');
select tests.ok((select public.chip_lab_save_design(tests.get('d')::uuid, 1, 'overwrite', 'Hacked', null, '{"x.v": "hacked"}') ->> 'status') = 'not_found', 'another user cannot save over the design, even with overwrite');
select tests.ok((select public.chip_lab_rename_design(tests.get('d')::uuid, 'Hacked') ->> 'status') = 'not_found', 'or rename it');
select tests.ok((select public.chip_lab_restore_version(tests.get('v2')::uuid, 1) ->> 'status') = 'not_found', 'or restore its versions');
select tests.ok(public.chip_lab_duplicate_design(tests.get('d')::uuid) is null, 'or duplicate it');
select tests.refused($$select public.create_chip_lab_share(tests.get('d')::uuid)$$, 'or make a share link for it');
select tests.ok(public.revoke_chip_lab_share((tests.get('share1')::jsonb ->> 'id')::uuid) = false, 'or turn off its links');
delete from public.chip_lab_design_versions;
delete from public.chip_lab_shares;
select tests.ok((select public.get_chip_lab_share(tests.get('tok1')) ->> 'name') = 'Two-input AND', 'a signed-in viewer with the link can read it too');
insert into tests.kv values ('copy', (select public.chip_lab_copy_shared_design(tests.get('tok1')))::text);
select tests.ok((select origin = 'shared-copy' and name = 'Copy of Two-input AND' and files ->> 'and_gate.v' = 'module and_gate; endmodule' and files ? 'and_gate_tb.v' from public.chip_lab_designs where id = tests.get('copy')::uuid), 'a signed-in viewer can keep their own copy');
select public.chip_lab_save_design(tests.get('copy')::uuid, 1, 'save', 'Ravi''s version', null, '{"and_gate.v": "// Ravi edits his copy"}');
select tests.ok((select count(*) from public.chip_lab_designs) = 1, 'the copy is the viewer''s only design (the original stays invisible)');
select tests.ok(public.chip_lab_copy_shared_design('nope') is null, 'a bad token copies nothing');

-- ---------------------------------------------------------------- back to Asha: nothing of hers changed; revoke and expiry
set local request.jwt.claims to '{"sub": "00000000-0000-4000-8000-0000000000a9", "role": "authenticated"}';
select tests.ok((select name = 'Two-input AND' and files ->> 'and_gate.v' = '// edited after sharing' from public.chip_lab_designs where id = tests.get('d')::uuid), 'the owner''s design is unchanged by the viewers');
select tests.ok((select count(*) from public.chip_lab_design_versions where design_id = tests.get('d')::uuid) = public.chip_lab_version_limit(), 'and so is its history');
select tests.ok((select count(*) from public.chip_lab_shares) = 2, 'and so are her links');
select tests.ok(public.revoke_chip_lab_share((tests.get('share1')::jsonb ->> 'id')::uuid), 'the owner can turn a link off');
select tests.ok((select revoked_at is not null from public.chip_lab_shares where id = (tests.get('share1')::jsonb ->> 'id')::uuid), 'it is marked as turned off');
set local role anon;
set local request.jwt.claims to '{"role": "anon"}';
select tests.ok(public.get_chip_lab_share(tests.get('tok1')) is null, 'a turned-off link no longer works');
select tests.ok(public.get_chip_lab_share(tests.get('tok2')) is not null, 'other links keep working');
reset role;
update public.chip_lab_shares set expires_at = now() - interval '1 second' where id = (tests.get('share2')::jsonb ->> 'id')::uuid;
set local role anon;
select tests.ok(public.get_chip_lab_share(tests.get('tok2')) is null, 'an expired link no longer works');
set local role authenticated;
set local request.jwt.claims to '{"sub": "00000000-0000-4000-8000-0000000000a9", "role": "authenticated"}';
insert into tests.kv select 'tok3', public.create_chip_lab_share(tests.get('d')::uuid) ->> 'token';
delete from public.chip_lab_designs where id = tests.get('d')::uuid;
select tests.ok((select count(*) from public.chip_lab_shares where design_id = tests.get('d')::uuid) = 0, 'deleting a design deletes its links');
select tests.ok(public.get_chip_lab_share(tests.get('tok3')) is null, 'so they stop working');
select tests.ok((select count(*) from public.chip_lab_design_versions where design_id = tests.get('d')::uuid) = 0, 'and its history');
select tests.ok((select jsonb_typeof((public.export_my_data()) -> 'chip_lab_design_versions')) = 'array' and (select jsonb_typeof((public.export_my_data()) -> 'chip_lab_shares')) = 'array', 'the data export includes history and links');
rollback;
