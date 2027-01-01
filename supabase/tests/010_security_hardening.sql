-- Security hardening checks (migration 16, docs/SECURITY_REPORT.md):
--   * the catalogue: RLS on every table, what visitors can read and call, no TRUNCATE, definer functions pinned;
--   * a sweep over every table with a user_id: another user and a visitor can't read, change or delete the rows;
--   * privilege escalation: no switching to the service role, no reading answer keys or the private schema;
--   * rate limits on share links and other functions, insert rates, row caps, and the security log;
--   * injection-shaped input to the functions visitors can call.
\set ON_ERROR_STOP 1
set client_min_messages = notice;
begin;
create schema tests;
grant usage on schema tests to anon, authenticated;
insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-4000-8000-0000000010a0', 'asha10@example.test', '{"full_name": "Asha Ten"}'),
  ('00000000-0000-4000-8000-0000000010b0', 'ravi10@example.test', '{"full_name": "Ravi Ten"}');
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
  exception when insufficient_privilege or check_violation or unique_violation or not_null_violation or foreign_key_violation or raise_exception or invalid_text_representation or invalid_schema_name or undefined_function or undefined_table then
    if sqlerrm like 'FAIL:%' then raise; end if;
    raise notice 'ok - % (refused: %)', what, sqlstate;
    return;
  end;
  raise exception 'FAIL: % (statement was allowed)', what;
end $$;
grant execute on function tests.refused(text, text) to anon, authenticated;
-- Message of the error a statement raises, or null.
create function tests.error_of(stmt text) returns text language plpgsql as $$
begin
  execute stmt;
  return null;
exception when others then
  return sqlerrm;
end $$;
grant execute on function tests.error_of(text) to anon, authenticated;
create function tests.affected(stmt text) returns bigint language plpgsql as $$
declare n bigint;
begin
  execute stmt;
  get diagnostics n = row_count;
  return n;
exception when insufficient_privilege then
  return 0;
end $$;
grant execute on function tests.affected(text) to anon, authenticated;
create table tests.kv (k text primary key, v text);
grant all on tests.kv to anon, authenticated;
create function tests.get(key text) returns text language sql as $$ select v from tests.kv where k = key $$;
grant execute on function tests.get(text) to anon, authenticated;
grant usage on schema tests to service_role;
grant execute on all functions in schema tests to service_role;
grant all on tests.kv to service_role;

-- ---------------------------------------------------------------- catalogue
select tests.ok((select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
                  where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity) = 0,
                'every table in public has Row Level Security on');
select tests.ok((select coalesce(string_agg(c.relname, ','), '') from pg_class c join pg_namespace n on n.oid = c.relnamespace
                  where n.nspname = 'public' and c.relkind in ('r', 'v', 'm')
                    and (has_table_privilege('anon', c.oid, 'insert') or has_table_privilege('anon', c.oid, 'update') or has_table_privilege('anon', c.oid, 'delete'))) = '',
                'visitors can write to no table');
select tests.ok((select coalesce(string_agg(c.relname, ',' order by c.relname), '') from pg_class c join pg_namespace n on n.oid = c.relnamespace
                  where n.nspname = 'public' and c.relkind in ('r', 'v', 'm') and has_table_privilege('anon', c.oid, 'select'))
                = 'learning_paths,lessons,project_templates',
                'visitors can read only the published course tables (quizzes need an account since migration 17)');
select tests.ok((select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
                  where n.nspname = 'public' and c.relkind = 'r'
                    and (has_table_privilege('anon', c.oid, 'truncate') or has_table_privilege('authenticated', c.oid, 'truncate')
                      or has_table_privilege('authenticated', c.oid, 'trigger') or has_table_privilege('authenticated', c.oid, 'references'))) = 0,
                'the API roles have no TRUNCATE, TRIGGER or REFERENCES right on any table');
select tests.ok((select coalesce(string_agg(p.proname, ',' order by p.proname), '') from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                  where n.nspname = 'public' and p.prosecdef and has_function_privilege('anon', p.oid, 'execute'))
                = 'academic_open_invitation,evaluation_worker_claim,evaluation_worker_complete,evaluation_worker_fail,evaluation_worker_heartbeat,get_chip_lab_share,get_public_profile,get_shared_exploration,is_shared_thumbnail,list_public_explorations',
                'visitors can call only the six public read functions that run with owner rights, and the four for evaluation workers, which ask for a worker''s token');
select tests.ok((select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                  where n.nspname in ('public', 'private') and p.prosecdef
                    and not coalesce(p.proconfig::text[] @> array['search_path=""'], false)) = 0,
                'every SECURITY DEFINER function pins an empty search_path');
select tests.ok(not has_schema_privilege('anon', 'private', 'usage') and not has_schema_privilege('authenticated', 'private', 'usage'),
                'the private schema is not usable by the API roles');
select tests.ok((select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                  where n.nspname = 'private' and (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute'))) = 0,
                'no private function is executable by the API roles');
select tests.ok(not has_table_privilege('authenticated', 'public.quiz_answer_keys', 'select'), 'signed-in users cannot read quiz answer keys');
select tests.ok(not exists (select 1 from pg_policies where schemaname = 'storage' and policyname = 'model assets: public read'),
                'the model-assets bucket can no longer be listed by visitors');
select tests.ok((select count(*) from storage.buckets where public) = 2 and (select bool_and(file_size_limit is not null and allowed_mime_types is not null) from storage.buckets),
                'two public buckets (avatars, model assets); every bucket has a size limit and a file-type allowlist');
-- Wrapped functions keep their name, arguments and rights.
select tests.ok(has_function_privilege('anon', 'public.get_chip_lab_share(text)', 'execute')
                and not has_function_privilege('anon', 'public.create_chip_lab_share(uuid, boolean, boolean, boolean, text, integer)', 'execute')
                and has_function_privilege('authenticated', 'public.create_chip_lab_share(uuid, boolean, boolean, boolean, text, integer)', 'execute')
                and not has_function_privilege('anon', 'public.username_available(text)', 'execute'),
                'rate-limited functions keep the execute rights they had');

-- ---------------------------------------------------------------- Asha's private data
set local role authenticated;
set local request.jwt.claims to '{"sub": "00000000-0000-4000-8000-0000000010a0", "role": "authenticated"}';
insert into public.chip_lab_designs (client_id, name, files, top_module) values ('sec', 'Secret design', '{"secret.v": "module secret(output y); assign y = 1; endmodule"}', 'secret');
insert into tests.kv select 'design', id::text from public.chip_lab_designs where client_id = 'sec';
insert into tests.kv select 'token', public.create_chip_lab_share(tests.get('design')::uuid) ->> 'token';
insert into tests.kv select 'share', id::text from public.chip_lab_shares limit 1;
insert into public.saved_explorations (title, model_id, model_version, snapshot) values ('Mine', 'chip', 1, '{"format": "semitree.exploration", "version": 1, "model": {"id": "chip"}}');
insert into public.bookmarks (resource_type, resource_id) values ('lesson', 'what-is-a-chip');
insert into public.learning_progress (module_id, lesson_id) values ('m1', 'l1');
insert into public.learning_activity (activity_type, resource_type, resource_id) values ('lesson_opened', 'lesson', 'what-is-a-chip');
select tests.ok((select count(*) from public.chip_lab_designs) = 1, 'Asha sees her own design');

-- ---------------------------------------------------------------- Ravi tries every table
set local request.jwt.claims to '{"sub": "00000000-0000-4000-8000-0000000010b0", "role": "authenticated"}';
do $$
declare
  t record;
  n bigint;
  asha constant uuid := '00000000-0000-4000-8000-0000000010a0';
  checked int := 0;
begin
  for t in
    select c.relname from pg_class c join pg_namespace ns on ns.oid = c.relnamespace
     where ns.nspname = 'public' and c.relkind = 'r'
       and exists (select 1 from pg_attribute a where a.attrelid = c.oid and a.attname = 'user_id' and not a.attisdropped)
  loop
    begin
      execute format('select count(*) from public.%I where user_id = $1', t.relname) into n using asha;
    exception when insufficient_privilege then n := 0;
    end;
    if n <> 0 then raise exception 'FAIL: another user can read Asha''s rows in %', t.relname; end if;
    if tests.affected(format('update public.%I set user_id = user_id where user_id = %L', t.relname, asha)) <> 0 then
      raise exception 'FAIL: another user can change Asha''s rows in %', t.relname;
    end if;
    if tests.affected(format('delete from public.%I where user_id = %L', t.relname, asha)) <> 0 then
      raise exception 'FAIL: another user can delete Asha''s rows in %', t.relname;
    end if;
    checked := checked + 1;
  end loop;
  if checked < 15 then raise exception 'FAIL: only % tables with user_id were checked', checked; end if;
  raise notice 'ok - another signed-in user can read, change or delete none of Asha''s rows (% tables)', checked;
end $$;
select tests.ok((select count(*) from public.profiles where id = '00000000-0000-4000-8000-0000000010a0') = 0, 'another user cannot read Asha''s private profile row');
select tests.ok((public.chip_lab_save_design(tests.get('design')::uuid, 1, 'overwrite', 'Stolen', null, '{"x.v": "// mine"}') ->> 'status') = 'not_found', 'another user cannot save over Asha''s design (it looks like it does not exist)');
select tests.refused($$select public.create_chip_lab_share(tests.get('design')::uuid)$$, 'another user cannot share Asha''s design');
select tests.ok(public.revoke_chip_lab_share(tests.get('share')::uuid) = false, 'another user cannot turn off Asha''s share link');
select tests.refused($$select public.chip_lab_request_job(tests.get('design')::uuid, 'compile')$$, 'another user cannot run jobs on Asha''s design');
select tests.ok(public.chip_lab_duplicate_design(tests.get('design')::uuid) is null, 'another user cannot duplicate Asha''s design by id');
-- Moving one's own row to someone else is refused.
insert into public.bookmarks (resource_type, resource_id) values ('lesson', 'ravi-lesson');
select tests.refused($$update public.bookmarks set user_id = '00000000-0000-4000-8000-0000000010a0' where resource_id = 'ravi-lesson'$$, 'a user cannot hand a row to another user');
select tests.refused($$insert into public.bookmarks (user_id, resource_type, resource_id) values ('00000000-0000-4000-8000-0000000010a0', 'lesson', 'planted')$$, 'a user cannot create rows in another user''s name');

-- ---------------------------------------------------------------- privilege escalation
select tests.ok(not pg_has_role('authenticated', 'service_role', 'member') and not pg_has_role('anon', 'authenticated', 'member'), 'the API roles are not members of the service role (or of each other)');
select tests.refused($$select * from private.security_events$$, 'a signed-in user cannot read the security log');
select tests.refused($$select private.throttle('x', 'user', 1, 60, 'x')$$, 'a signed-in user cannot call private functions');
select tests.refused($$select public.chip_lab_save_design_impl(null, null, null, null, null, null, null, null, null, null)$$, 'the unlimited original is not reachable under its old schema');
select tests.refused($$select * from public.quiz_answer_keys$$, 'a signed-in user cannot read quiz answer keys');
select tests.refused($$insert into public.lessons (id, title) values ('fake', 'Fake lesson')$$, 'a signed-in user cannot add course content');
select tests.refused($$update public.profiles set id = '00000000-0000-4000-8000-0000000010a0' where id = '00000000-0000-4000-8000-0000000010b0'$$, 'a user cannot take over another profile id');
-- A forged role claim in the JWT doesn't change the database role: the API maps roles from the signed token, and
-- auth.uid() still decides ownership. (Signature checking is Supabase's; here we check the database side.)
set local request.jwt.claims to '{"sub": "00000000-0000-4000-8000-0000000010b0", "role": "service_role"}';
select tests.ok((select count(*) from public.chip_lab_designs where user_id = '00000000-0000-4000-8000-0000000010a0') = 0, 'a role claim alone does not lift Row Level Security');
set local request.jwt.claims to '{"sub": "00000000-0000-4000-8000-0000000010b0", "role": "authenticated"}';

-- ---------------------------------------------------------------- visitors
set local role anon;
set local request.jwt.claims to '{"role": "anon"}';
do $$
declare t record; n bigint; checked int := 0;
begin
  for t in select c.relname from pg_class c join pg_namespace ns on ns.oid = c.relnamespace
            where ns.nspname = 'public' and c.relkind = 'r' and c.relname not in ('learning_paths', 'lessons', 'project_templates', 'quizzes')
  loop
    begin
      execute format('select count(*) from public.%I', t.relname) into n;
    exception when insufficient_privilege then n := 0;
    end;
    if n <> 0 then raise exception 'FAIL: a visitor can read rows of %', t.relname; end if;
    checked := checked + 1;
  end loop;
  raise notice 'ok - a visitor reads no rows from any private table (% tables)', checked;
end $$;
select tests.refused($$select public.chip_lab_copy_shared_design(tests.get('token'), null)$$, 'a visitor cannot copy a shared design');
select tests.refused($$select public.export_my_data()$$, 'a visitor cannot call the data export');
select tests.ok((public.get_chip_lab_share(tests.get('token')) ->> 'name') = 'Secret design', 'a visitor can open a working share link');
select tests.ok(public.get_chip_lab_share(tests.get('token')) ->> 'user_id' is null and position('asha10' in public.get_chip_lab_share(tests.get('token'))::text) = 0,
                'the shared copy carries no user id or email');
-- Injection-shaped input: parameters are never spliced into SQL.
select tests.ok(public.get_chip_lab_share($$' or '1'='1$$) is null, 'a quote-injection token returns nothing');
select tests.ok(public.get_chip_lab_share($$x'); delete from public.chip_lab_designs; --$$) is null, 'a statement-injection token returns nothing');
select tests.ok((select count(*) from public.get_public_profile($$' or 1=1 --$$)) = 0, 'an injection-shaped username returns nothing');
select tests.ok((select count(*) from public.get_shared_exploration($$%' or '1'='1$$)) = 0, 'an injection-shaped share slug returns nothing');
reset role;
select tests.ok((select count(*) from public.chip_lab_designs where id = tests.get('design')::uuid) = 1, 'Asha''s design is still there after all of that');

-- ---------------------------------------------------------------- rate limits: visitors by IP
set local role anon;
set local request.jwt.claims to '{"role": "anon"}';
set local request.headers to '{"cf-connecting-ip": "203.0.113.7"}';
do $$ begin
  for i in 1..58 loop perform public.get_chip_lab_share('A' || lpad(i::text, 42, 'a')); end loop;
end $$;
select tests.ok(public.get_chip_lab_share(tests.get('token')) is not null, 'a visitor stays within the share-link read limit (60 a minute)');
select tests.ok(public.get_chip_lab_share(tests.get('token')) is not null, 'call 60 still works');
select tests.ok(tests.error_of($$select public.get_chip_lab_share(tests.get('token'))$$) like 'Too many requests from your network%', 'call 61 from the same IP in the same minute is refused with a plain message');
set local request.headers to '{"cf-connecting-ip": "198.51.100.9"}';
select tests.ok(public.get_chip_lab_share(tests.get('token')) is not null, 'another IP is not affected');
reset role;
select tests.ok((select count(*) from private.rate_limit_hits where bucket like '%203.0.113.7%' or bucket like '%198.51.100.9%') = 0, 'raw IP addresses are never stored');
select tests.ok((select count(*) from private.security_events where event = 'rate_limit.reached' and detail ->> 'action' = 'get_chip_lab_share') = 1, 'reaching the limit is logged once');

-- ---------------------------------------------------------------- rate limits: signed-in users
set local role authenticated;
set local request.jwt.claims to '{"sub": "00000000-0000-4000-8000-0000000010a0", "role": "authenticated"}';
-- Share links: 30 an hour (one already made above). Turn each off so the "10 working links" cap isn't what stops us.
do $$ declare r jsonb; begin
  for i in 2..30 loop
    r := public.create_chip_lab_share((select v::uuid from tests.kv where k = 'design'));
    perform public.revoke_chip_lab_share((r ->> 'id')::uuid);
  end loop;
end $$;
select tests.ok(tests.error_of($$select public.create_chip_lab_share(tests.get('design')::uuid)$$) like 'You have made a lot of share links%', 'the 31st share link in an hour is refused');
select tests.ok((select count(*) from public.chip_lab_shares) = 30, 'no extra link was stored');
-- Deleting links doesn't reset the limit (it used to: the 200-link cap counted only rows that still existed).
delete from public.chip_lab_shares where revoked_at is not null;
select tests.ok(tests.error_of($$select public.create_chip_lab_share(tests.get('design')::uuid)$$) like 'You have made a lot of share links%', 'deleting old links does not reset the hourly limit');
-- Another user has their own allowance.
set local request.jwt.claims to '{"sub": "00000000-0000-4000-8000-0000000010b0", "role": "authenticated"}';
insert into public.chip_lab_designs (client_id, name, files) values ('r', 'Ravi design', '{"r.v": "module r; endmodule"}');
select tests.ok(public.create_chip_lab_share((select id from public.chip_lab_designs where client_id = 'r')) ? 'token', 'another user can still make links');
-- Copies of shared designs: 30 an hour.
do $$ begin
  for i in 1..30 loop perform public.chip_lab_copy_shared_design((select v from tests.kv where k = 'token'), 'Copy ' || i); end loop;
end $$;
select tests.ok(tests.error_of($$select public.chip_lab_copy_shared_design(tests.get('token'), null)$$) like 'You have copied a lot of shared designs%', 'the 31st copy of a shared design in an hour is refused');
reset role;
select tests.ok((select count(*) from private.security_events where event = 'chip_lab.shared_copy') = 30, 'each copy of a shared design is logged');
select tests.ok((select count(*) from private.security_events where event = 'chip_lab.share_created') >= 31
                and (select count(*) from private.security_events where event = 'chip_lab.share_revoked') = 29, 'share links made and turned off are logged');
select tests.ok((select count(*) from private.security_events where detail::text ~* 'module|token_hash|@example') = 0, 'the log holds no code, token hashes or email addresses');

-- Direct inserts: exploration share rows, 30 an hour; saved explorations capped at 500 rows.
set local role authenticated;
set local request.jwt.claims to '{"sub": "00000000-0000-4000-8000-0000000010b0", "role": "authenticated"}';
insert into public.bookmarks (resource_type, resource_id) select 'lesson', 'bulk-' || g from generate_series(1, 599) g;
select tests.ok(tests.error_of($$insert into public.bookmarks (resource_type, resource_id) values ('lesson', 'one-too-many')$$) like 'Too many changes%', 'the 601st bookmark in an hour is refused');
reset role;
set local request.jwt.claims to '{"role": "service_role"}';
insert into public.saved_explorations (user_id, title, model_id, model_version, snapshot)
  select '00000000-0000-4000-8000-0000000010b0', 'Old ' || g, 'chip', 1, '{"format": "semitree.exploration", "version": 1, "model": {"id": "chip"}}' from generate_series(1, 500) g;
set local role authenticated;
set local request.jwt.claims to '{"sub": "00000000-0000-4000-8000-0000000010b0", "role": "authenticated"}';
select tests.ok(tests.error_of($$insert into public.saved_explorations (title, model_id, model_version, snapshot) values ('One more', 'chip', 1, '{"format": "semitree.exploration", "version": 1, "model": {"id": "chip"}}')$$)
                like 'You have reached the limit of 500%', 'a user can keep at most 500 saved explorations');
reset role;

-- The service role (used only from the dashboard or a trusted server) is never limited.
set local role service_role;
set local request.jwt.claims to '{"role": "service_role"}';
set local request.headers to '{"cf-connecting-ip": "203.0.113.7"}';
select tests.ok(public.get_chip_lab_share(tests.get('token')) is not null, 'the service role is not rate limited');
reset role;

rollback;
