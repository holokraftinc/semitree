-- Phase 8 checks: chip notes, revisions (conflict protection) and private descriptions in shares.
-- Runs in one transaction that is rolled back.
\set ON_ERROR_STOP 1
set client_min_messages = notice;
begin;
create schema tests;
grant usage on schema tests to anon, authenticated;

insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-4000-8000-0000000000a1', 'asha@example.test', '{"full_name": "Asha K"}'),
  ('00000000-0000-4000-8000-0000000000b1', 'ravi@example.test', '{"full_name": "Ravi M"}');
update public.profiles set username = 'asha', onboarding_completed = true where id = '00000000-0000-4000-8000-0000000000a1';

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
  exception when insufficient_privilege or check_violation or not_null_violation or foreign_key_violation or raise_exception then
    if sqlerrm like 'FAIL:%' then raise; end if;
    raise notice 'ok - % (refused: %)', what, sqlstate;
    return;
  end;
  raise exception 'FAIL: % (statement was allowed)', what;
end $$;
grant execute on function tests.refused(text, text) to anon, authenticated;

-- ---------------------------------------------------------------- Asha's notes
set local role authenticated;
set local request.jwt.claims to '{"sub": "00000000-0000-4000-8000-0000000000a1", "role": "authenticated"}';

insert into public.exploration_notes (id, model_id, level_id, title, content)
  values ('10000000-0000-4000-8000-000000000001', 'processor-package', 'package', 'Whole chip', 'The lid spreads heat.');
insert into public.exploration_notes (id, model_id, level_id, component_id, content, revision)
  values ('10000000-0000-4000-8000-000000000002', 'finfet', 'device', 'gate', 'The gate wraps three sides.', 99);
select tests.ok((select count(*) from public.exploration_notes) = 2, 'a note can belong to a chip, or to a part of it, without a saved exploration');
select tests.ok((select revision from public.exploration_notes where id = '10000000-0000-4000-8000-000000000002') = 1, 'a new note starts at revision 1 whatever the client sends');
select tests.refused($$insert into public.exploration_notes (content) values ('Floating')$$, 'a note must be attached to something');
select tests.refused($$insert into public.exploration_notes (model_id, content) values ('Bad Id!', 'x')$$, 'a bad model id is refused');

-- Conflict protection: an update carrying an old revision changes nothing.
update public.exploration_notes set content = 'Edit from tab 1' where id = '10000000-0000-4000-8000-000000000001' and revision = 1;
select tests.ok((select revision from public.exploration_notes where id = '10000000-0000-4000-8000-000000000001') = 2, 'each update bumps the revision');
update public.exploration_notes set content = 'Late edit from tab 2' where id = '10000000-0000-4000-8000-000000000001' and revision = 1;
select tests.ok((select content from public.exploration_notes where id = '10000000-0000-4000-8000-000000000001') = 'Edit from tab 1', 'an update based on an old revision cannot overwrite newer content');
update public.exploration_notes set content = 'Tab 1 again', revision = 1 where id = '10000000-0000-4000-8000-000000000001';
select tests.ok((select revision from public.exploration_notes where id = '10000000-0000-4000-8000-000000000001') = 3, 'a client cannot set the revision itself');

-- A saved exploration with a private description, shared without a public one.
insert into public.saved_explorations (id, title, description, model_id, model_version, snapshot)
  values ('20000000-0000-4000-8000-000000000001', 'My package view', 'Private: exam revision notes', 'processor-package', 1,
          '{"format": "semitree.exploration", "version": 1, "model": {"id": "processor-package", "version": 1}}');
select tests.ok((select revision from public.saved_explorations where id = '20000000-0000-4000-8000-000000000001') = 1, 'a saved exploration starts at revision 1');
update public.saved_explorations set title = 'Package, renamed' where id = '20000000-0000-4000-8000-000000000001' and revision = 1;
select tests.ok((select revision from public.saved_explorations where id = '20000000-0000-4000-8000-000000000001') = 2, 'renaming a saved exploration bumps its revision');
insert into public.exploration_notes (exploration_id, component_id, content)
  values ('20000000-0000-4000-8000-000000000001', 'heat-spreader', 'Secret note on the lid');
create temporary table share_slugs (kind text, slug text) on commit drop;
grant all on share_slugs to authenticated, anon;
insert into share_slugs select 'plain', share_slug from public.create_exploration_share('20000000-0000-4000-8000-000000000001', 'public');
insert into share_slugs select 'described', share_slug from public.create_exploration_share('20000000-0000-4000-8000-000000000001', 'unlisted', null, 'A public summary');

-- ---------------------------------------------------------------- Ravi and visitors
reset role;
set local role authenticated;
set local request.jwt.claims to '{"sub": "00000000-0000-4000-8000-0000000000b1", "role": "authenticated"}';
select tests.ok((select count(*) from public.exploration_notes) = 0, 'another user sees none of the notes');
update public.exploration_notes set content = 'hijack' where id = '10000000-0000-4000-8000-000000000001';
select tests.refused($$insert into public.exploration_notes (exploration_id, content) values ('20000000-0000-4000-8000-000000000001', 'x')$$, 'another user cannot attach a note to the exploration');

reset role;
set local role anon;
set local request.jwt.claims to '{"role": "anon"}';
select tests.ok((select description from public.get_shared_exploration((select slug from share_slugs where kind = 'plain'))) is null, 'a share never shows the private description');
select tests.ok((select description from public.get_shared_exploration((select slug from share_slugs where kind = 'described'))) = 'A public summary', 'a share shows the description written for it');
select tests.ok(not exists (select 1 from public.list_public_explorations() where description like 'Private%'), 'the public gallery never shows a private description');
select tests.ok((select snapshot::text from public.get_shared_exploration((select slug from share_slugs where kind = 'plain'))) not like '%Secret note%', 'a share does not include notes');
select tests.refused($$select * from public.exploration_notes$$, 'visitors cannot read notes');

reset role;
select tests.ok((select content from public.exploration_notes where id = '10000000-0000-4000-8000-000000000001') = 'Tab 1 again', 'the other user''s update changed nothing');

rollback;
