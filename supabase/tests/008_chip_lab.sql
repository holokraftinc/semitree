-- Chip Lab Phase 1 checks: visitors get nothing, each user sees only their own Chip Lab data, tool jobs go
-- through the checked function only, older writes never replace newer ones, and the data export is personal.
\set ON_ERROR_STOP 1
set client_min_messages = notice;
begin;
create schema tests;
grant usage on schema tests to anon, authenticated;
insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-4000-8000-0000000000a8', 'asha8@example.test', '{}'),
  ('00000000-0000-4000-8000-0000000000b8', 'ravi8@example.test', '{}');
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
create table tests.ids (k text primary key, v uuid);
grant all on tests.ids to anon, authenticated;

-- ---------------------------------------------------------------- visitors (not signed in)
set local role anon;
set local request.jwt.claims to '{"role": "anon"}';
select tests.refused($$select * from public.chip_lab_designs$$, 'visitors cannot read designs');
select tests.refused($$insert into public.chip_lab_designs (client_id, name) values ('x', 'x')$$, 'visitors cannot save a design');
select tests.refused($$select * from public.chip_lab_profiles$$, 'visitors cannot read Chip Lab profiles');
select tests.refused($$select * from public.chip_lab_jobs$$, 'visitors cannot read tool jobs');
select tests.refused($$select * from public.anonymous_imports$$, 'visitors cannot read the import log');
select tests.refused($$select public.ensure_chip_lab_profile()$$, 'visitors cannot open Chip Lab');
select tests.refused($$select public.chip_lab_request_job('00000000-0000-4000-8000-000000000000', 'compile')$$, 'visitors cannot run the compiler');
select tests.refused($$select public.export_my_data()$$, 'visitors cannot export data');

-- ---------------------------------------------------------------- Asha
set local role authenticated;
set local request.jwt.claims to '{"sub": "00000000-0000-4000-8000-0000000000a8", "role": "authenticated"}';
select tests.ok((select (public.ensure_chip_lab_profile()).user_id) = '00000000-0000-4000-8000-0000000000a8', 'the first visit creates a Chip Lab profile linked to the signed-in identity');
select tests.ok((select count(*) from public.chip_lab_profiles) = 1, 'a second visit keeps one profile');
select public.ensure_chip_lab_profile();
select tests.ok((select count(*) from public.chip_lab_profiles) = 1, 'still one profile after another visit');
update public.chip_lab_profiles set preferred_hdl = 'vhdl';
select tests.ok((select preferred_hdl from public.chip_lab_profiles) = 'vhdl', 'the owner can change their settings');
select tests.refused($$update public.chip_lab_profiles set user_id = '00000000-0000-4000-8000-0000000000b8'$$, 'a profile cannot be moved to another user');

insert into public.chip_lab_designs (client_id, name, files, top_module, client_updated_at)
  values ('counter', 'Counter', '{"counter.v": "module counter; endmodule"}', 'counter', '2026-12-13T10:00:00Z');
insert into tests.ids select 'asha-design', id from public.chip_lab_designs where client_id = 'counter';
select tests.ok((select revision from public.chip_lab_designs where client_id = 'counter') = 1, 'a new design starts at revision 1');
select tests.refused($$insert into public.chip_lab_designs (user_id, client_id, name) values ('00000000-0000-4000-8000-0000000000b8', 'planted', 'Planted')$$, 'a design cannot be saved into another user''s account');
select tests.refused($$insert into public.chip_lab_designs (client_id, name) values ('counter', 'Again')$$, 'the same browser id is one design');
select tests.refused($$insert into public.chip_lab_designs (client_id, name, kind, language) values ('mix', 'Mix', 'hdl', 'semitree-circuit')$$, 'kind and language must match');
select tests.refused($$insert into public.chip_lab_designs (client_id, name) values ('bad id!', 'Bad')$$, 'a bad browser id is refused');

-- Newer account data wins: an older copy (e.g. imported from a browser) changes nothing.
update public.chip_lab_designs set name = 'Old copy', client_updated_at = '2026-12-01T00:00:00Z' where client_id = 'counter';
select tests.ok((select name from public.chip_lab_designs where client_id = 'counter') = 'Counter', 'an older write does not overwrite a newer design');
insert into public.chip_lab_designs (client_id, name, client_updated_at) values ('counter', 'Older import', '2026-12-01T00:00:00Z')
  on conflict (user_id, client_id) do update set name = excluded.name, client_updated_at = excluded.client_updated_at;
select tests.ok((select name from public.chip_lab_designs where client_id = 'counter') = 'Counter', 'an older import (upsert) does not overwrite a newer design');
update public.chip_lab_designs set name = 'Counter v2', client_updated_at = '2026-12-13T11:00:00Z' where client_id = 'counter';
select tests.ok((select name || revision from public.chip_lab_designs where client_id = 'counter') = 'Counter v22', 'a newer write is saved and the revision goes up');

-- Tool jobs
select tests.ok((select (public.chip_lab_request_job((select v from tests.ids where k = 'asha-design'), 'compile')).status) = 'queued', 'the owner can request a compile of their own design');
select tests.ok((select count(*) from public.chip_lab_jobs) = 1, 'and sees the job');
select tests.refused($$insert into public.chip_lab_jobs (design_id, kind, design_revision) select v, 'simulate', 1 from tests.ids where k = 'asha-design'$$, 'jobs cannot be inserted directly');
select tests.refused($$update public.chip_lab_jobs set status = 'succeeded', result = '{"ok": true}'$$, 'a user cannot mark their own job as finished');
select tests.refused($$select public.chip_lab_request_job((select v from tests.ids where k = 'asha-design'), 'format-disk')$$, 'an unknown tool is refused');
select public.chip_lab_request_job((select v from tests.ids where k = 'asha-design'), 'simulate');
select public.chip_lab_request_job((select v from tests.ids where k = 'asha-design'), 'synthesize');
select public.chip_lab_request_job((select v from tests.ids where k = 'asha-design'), 'compile');
select public.chip_lab_request_job((select v from tests.ids where k = 'asha-design'), 'compile');
select tests.refused($$select public.chip_lab_request_job((select v from tests.ids where k = 'asha-design'), 'compile')$$, 'no more than 5 jobs can wait at once');
select public.chip_lab_cancel_job((select id from public.chip_lab_jobs order by created_at limit 1));
select tests.ok((select count(*) from public.chip_lab_jobs where status = 'cancelled') = 1, 'the owner can cancel a waiting job');

-- Import log
insert into public.anonymous_imports (source, item_key, outcome, target_table) values ('circuit-builder', 'circuit-abc', 'imported', 'chip_lab_designs');
select tests.refused($$insert into public.anonymous_imports (source, item_key, outcome) values ('circuit-builder', 'circuit-abc', 'imported')$$, 'the same browser item is imported once');
select tests.refused($$update public.anonymous_imports set outcome = 'kept-newer-account-copy'$$, 'the import log cannot be rewritten');

-- Export
select tests.ok((select (public.export_my_data()) ->> 'format') = 'semitree.account-export', 'the owner can export their data');
select tests.ok((select jsonb_array_length((public.export_my_data()) -> 'chip_lab_designs')) = 1, 'the export has their design');
select tests.ok((select jsonb_array_length((public.export_my_data()) -> 'anonymous_imports')) = 1, 'and their import log');

-- ---------------------------------------------------------------- Ravi cannot see or touch any of it
set local request.jwt.claims to '{"sub": "00000000-0000-4000-8000-0000000000b8", "role": "authenticated"}';
select tests.ok((select count(*) from public.chip_lab_designs) = 0, 'another user sees none of the designs');
select tests.ok((select count(*) from public.chip_lab_jobs) = 0, 'or the jobs');
select tests.ok((select count(*) from public.chip_lab_profiles) = 0, 'or the Chip Lab profile');
select tests.ok((select count(*) from public.anonymous_imports) = 0, 'or the import log');
update public.chip_lab_designs set name = 'Hacked', client_updated_at = '2030-01-01T00:00:00Z';
delete from public.chip_lab_designs;
select tests.refused($$select public.chip_lab_request_job((select v from tests.ids where k = 'asha-design'), 'compile')$$, 'another user cannot run tools on the design');
select public.chip_lab_cancel_job((select id from public.chip_lab_jobs limit 1));
select tests.ok((select jsonb_array_length((public.export_my_data()) -> 'chip_lab_designs')) = 0, 'another user''s export has none of it');
set local request.jwt.claims to '{"sub": "00000000-0000-4000-8000-0000000000a8", "role": "authenticated"}';
select tests.ok((select name from public.chip_lab_designs where client_id = 'counter') = 'Counter v2', 'and cannot change or delete it');

-- ---------------------------------------------------------------- deleting the account removes everything
reset role;
delete from auth.users where id = '00000000-0000-4000-8000-0000000000a8';
select tests.ok((select count(*) from public.chip_lab_designs where user_id = '00000000-0000-4000-8000-0000000000a8') = 0
  and (select count(*) from public.chip_lab_jobs where user_id = '00000000-0000-4000-8000-0000000000a8') = 0
  and (select count(*) from public.chip_lab_profiles where user_id = '00000000-0000-4000-8000-0000000000a8') = 0
  and (select count(*) from public.anonymous_imports where user_id = '00000000-0000-4000-8000-0000000000a8') = 0,
  'deleting the account deletes all Chip Lab data');
rollback;
