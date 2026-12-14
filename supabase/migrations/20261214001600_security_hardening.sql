-- Security hardening (2026-12-14). See docs/SECURITY_REPORT.md.
--
-- 1. A private schema (never exposed through the API) for rate-limit counters and a security event log.
-- 2. Rate limits on the database functions that create things or that visitors can call, so a script with a valid
--    session (or none) can't hammer them. The function bodies are not copied: each one is moved into the private
--    schema unchanged and a thin public function with the same name, arguments and result checks the limit, then
--    calls it. Only SECURITY DEFINER functions are wrapped this way (a definer wrapper around an invoker function
--    would run it without Row Level Security).
-- 3. Insert-rate limits and row caps on the tables users write directly (through RLS) that had no cap yet.
-- 4. Least privilege: the API roles lose TRUNCATE, REFERENCES and TRIGGER on every public table (TRUNCATE ignores
--    Row Level Security; the API can't send it today, but nothing should depend on that), and new functions are no
--    longer executable by visitors unless a migration grants it.
-- 5. The model-assets bucket stops being listable by visitors. It stays a public bucket, so a file's public URL
--    still works; only the "list everything in the bucket" call is refused. The app doesn't use this bucket today.
--
-- Errors use SQLSTATE 23514 (check_violation) with a plain-language message, the same as the existing caps, so the
-- site shows the message as it already does for "You can keep up to 200 designs".

-- ------------------------------------------------------------------ private schema
create schema if not exists private;
revoke all on schema private from public;
revoke all on schema private from anon, authenticated;

-- One row per (action + caller, time window). Callers are a user id or a SHA-256 of the request IP: raw IP
-- addresses are never stored.
create table private.rate_limit_hits (
  bucket       text not null check (char_length(bucket) <= 200),
  window_start timestamptz not null,
  hits         integer not null default 0,
  primary key (bucket, window_start)
);

-- Security-relevant events: limits reached, share links made, turned off or copied. No source code, tokens,
-- passwords or email addresses are written here. Read it in the SQL Editor (docs/SECURITY_MONITORING.md).
create table private.security_events (
  id           bigint generated always as identity primary key,
  occurred_at  timestamptz not null default now(),
  event        text not null check (event ~ '^[a-z0-9_.:-]{1,80}$'),
  user_id      uuid,
  ip_hash      text check (ip_hash is null or ip_hash ~ '^[0-9a-f]{64}$'),
  detail       jsonb not null default '{}'::jsonb check (jsonb_typeof(detail) = 'object' and pg_column_size(detail) <= 2048)
);
create index security_events_time on private.security_events (occurred_at desc);
create index security_events_event_time on private.security_events (event, occurred_at desc);

revoke all on all tables in schema private from public, anon, authenticated;

-- SHA-256 of the caller's IP address as Supabase's API gateway reports it, or of 'unknown'. cf-connecting-ip is set
-- by Cloudflare in front of Supabase and can't be chosen by the caller; the other headers are fallbacks.
create or replace function private.request_ip_hash() returns text
language plpgsql stable
set search_path = ''
as $$
declare
  h jsonb;
  ip text;
begin
  begin
    h := nullif(current_setting('request.headers', true), '')::jsonb;
  exception when others then
    h := null;
  end;
  ip := coalesce(nullif(btrim(h ->> 'cf-connecting-ip'), ''), nullif(btrim(h ->> 'x-real-ip'), ''),
                 nullif(btrim(split_part(coalesce(h ->> 'x-forwarded-for', ''), ',', 1)), ''), 'unknown');
  return encode(extensions.digest('semitree-ip:' || left(ip, 64), 'sha256'), 'hex');
end
$$;

create or replace function private.log_event(p_event text, p_detail jsonb default '{}'::jsonb) returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into private.security_events (event, user_id, ip_hash, detail)
  values (p_event, auth.uid(), private.request_ip_hash(), coalesce(p_detail, '{}'::jsonb));
end
$$;

-- Counts one call of p_action for the caller in a fixed window and refuses the call once p_max calls were made in
-- that window. p_scope: 'user' (signed-in caller; signed-out callers pass through to the function, which refuses
-- them itself), 'ip' or 'user_or_ip' (the user when signed in, otherwise the IP). The service role is not limited.
-- A refused call raises, which rolls its own count back, so the counter stays at p_max for the rest of the window.
-- The moment the limit is reached is logged once per window as rate_limit.reached.
create or replace function private.throttle(p_action text, p_scope text, p_max integer, p_window_seconds integer, p_message text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  subject text;
  ws timestamptz;
  n integer;
begin
  if coalesce(auth.jwt() ->> 'role', '') = 'service_role' then
    return;
  end if;
  if p_scope = 'user' then
    if uid is null then return; end if;
    subject := 'u:' || uid::text;
  elsif p_scope = 'user_or_ip' and uid is not null then
    subject := 'u:' || uid::text;
  else
    subject := 'ip:' || private.request_ip_hash();
  end if;
  ws := to_timestamp(floor(extract(epoch from now()) / p_window_seconds) * p_window_seconds);
  insert into private.rate_limit_hits as r (bucket, window_start, hits)
  values (left(p_action || '|' || subject, 200), ws, 1)
  on conflict (bucket, window_start) do update set hits = r.hits + 1
  returning hits into n;
  if n > p_max then
    raise exception '%', p_message using errcode = 'check_violation', hint = 'rate_limited';
  end if;
  if n = p_max then
    insert into private.security_events (event, user_id, ip_hash, detail)
    values ('rate_limit.reached', uid, private.request_ip_hash(),
            jsonb_build_object('action', p_action, 'limit', p_max, 'window_seconds', p_window_seconds));
  end if;
  -- Housekeeping now and then: counters older than two days, events older than 90 days.
  if random() < 0.01 then
    delete from private.rate_limit_hits where window_start < now() - interval '2 days';
    delete from private.security_events where occurred_at < now() - interval '90 days';
  end if;
end
$$;

revoke all on all functions in schema private from public, anon, authenticated;

-- ------------------------------------------------------------------ rate-limited function wrappers
-- Moves public.<fn> (a SECURITY DEFINER function) to private.<fn>_impl and puts a public function with the same
-- signature in its place that calls private.throttle first. Execute rights are copied from the old function.
create or replace function private.add_rate_limit(p_fn regprocedure, p_scope text, p_max integer, p_window_seconds integer, p_message text)
returns void
language plpgsql
set search_path = ''
as $fn$
declare
  f record;
  impl text;
  args_def text;
  call_args text;
  ret text;
  body text;
  anon_ok boolean;
  auth_ok boolean;
begin
  select p.proname, p.prosecdef, p.proretset, p.pronargs, p.proargnames, p.proargmodes,
         pg_get_function_arguments(p.oid) as args, pg_get_function_identity_arguments(p.oid) as ident,
         pg_get_function_result(p.oid) as result
    into f
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where p.oid = p_fn and n.nspname = 'public';
  if not found then raise exception 'add_rate_limit: % is not a public function', p_fn; end if;
  if not f.prosecdef then raise exception 'add_rate_limit: % is not SECURITY DEFINER', p_fn; end if;
  if f.proargmodes is not null and exists (select 1 from unnest(f.proargmodes) m where m not in ('i', 't')) then
    raise exception 'add_rate_limit: % has OUT/INOUT/VARIADIC arguments', p_fn;
  end if;
  anon_ok := has_function_privilege('anon', p_fn, 'execute');
  auth_ok := has_function_privilege('authenticated', p_fn, 'execute');

  impl := f.proname || '_impl';
  execute format('alter function public.%I(%s) rename to %I', f.proname, f.ident, impl);
  execute format('alter function public.%I(%s) set schema private', impl, f.ident);
  execute format('revoke all on function private.%I(%s) from public, anon, authenticated', impl, f.ident);

  -- Call by position: $1, $2, ... (the wrapper has exactly the same input arguments).
  select coalesce(string_agg('$' || i, ', ' order by i), '') into call_args from generate_series(1, f.pronargs) i;
  if f.proretset then
    body := format('return query select * from private.%I(%s);', impl, call_args);
  elsif f.result = 'void' then
    body := format('perform private.%I(%s);', impl, call_args);
  else
    body := format('return private.%I(%s);', impl, call_args);
  end if;
  execute format($w$
    create function public.%I(%s) returns %s
    language plpgsql
    security definer
    set search_path = ''
    as $body$
    begin
      perform private.throttle(%L, %L, %s, %s, %L);
      %s
    end
    $body$
    $w$,
    f.proname, f.args, f.result, f.proname, p_scope, p_max, p_window_seconds, p_message, body);
  execute format('revoke all on function public.%I(%s) from public, anon, authenticated', f.proname, f.ident);
  if auth_ok then execute format('grant execute on function public.%I(%s) to authenticated', f.proname, f.ident); end if;
  if anon_ok then execute format('grant execute on function public.%I(%s) to anon', f.proname, f.ident); end if;
  -- The wrapper calls private.throttle and private.<fn>_impl as its owner, so the API roles need no rights on them.
end
$fn$;
revoke all on function private.add_rate_limit(regprocedure, text, integer, integer, text) from public, anon, authenticated;

do $$
declare
  slow constant text := 'Too many requests in a short time. Please wait a few minutes and try again.';
  busy constant text := 'Too many requests from your network just now. Please wait a minute and try again.';
begin
  -- Chip Lab: making things.
  perform private.add_rate_limit('public.create_chip_lab_share(uuid, boolean, boolean, boolean, text, integer)'::regprocedure, 'user', 30, 3600,
    'You have made a lot of share links in the last hour. Please wait a while before making another.');
  perform private.add_rate_limit('public.revoke_chip_lab_share(uuid)'::regprocedure, 'user', 120, 3600, slow);
  perform private.add_rate_limit('public.chip_lab_copy_shared_design(text, text)'::regprocedure, 'user', 30, 3600,
    'You have copied a lot of shared designs in the last hour. Please wait a while before copying another.');
  perform private.add_rate_limit('public.chip_lab_duplicate_design(uuid, text)'::regprocedure, 'user', 60, 3600, slow);
  -- Autosave runs at most every 4 seconds while typing (900 an hour), so 1500 never stops a real student.
  perform private.add_rate_limit('public.chip_lab_save_design(uuid, integer, text, text, text, jsonb, text, jsonb, boolean, text)'::regprocedure, 'user', 1500, 3600,
    'Saving too often just now. Your work is still in this tab: wait a minute and save again.');
  perform private.add_rate_limit('public.chip_lab_rename_design(uuid, text, text)'::regprocedure, 'user', 300, 3600, slow);
  perform private.add_rate_limit('public.chip_lab_restore_version(uuid, integer)'::regprocedure, 'user', 120, 3600, slow);
  perform private.add_rate_limit('public.chip_lab_request_job(uuid, text)'::regprocedure, 'user', 120, 3600, slow);
  -- What visitors can call: share links, shared explorations, public profiles. Per IP when signed out.
  perform private.add_rate_limit('public.get_chip_lab_share(text)'::regprocedure, 'user_or_ip', 60, 60, busy);
  perform private.add_rate_limit('public.get_shared_exploration(text)'::regprocedure, 'user_or_ip', 60, 60, busy);
  perform private.add_rate_limit('public.get_public_profile(text)'::regprocedure, 'user_or_ip', 60, 60, busy);
  perform private.add_rate_limit('public.list_public_explorations(integer, timestamptz)'::regprocedure, 'user_or_ip', 30, 60, busy);
  -- Signed in: checking whether a username is free (onboarding, settings).
  perform private.add_rate_limit('public.username_available(text)'::regprocedure, 'user', 300, 3600, slow);
end
$$;

-- Share-link activity goes into the security log (ids only, never the token or the code).
create or replace function private.log_share_created() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    perform private.log_event('chip_lab.share_created', jsonb_build_object('share_id', new.id, 'design_id', new.design_id, 'expires_at', new.expires_at));
  elsif new.revoked_at is not null and old.revoked_at is null then
    perform private.log_event('chip_lab.share_revoked', jsonb_build_object('share_id', new.id, 'design_id', new.design_id));
  end if;
  return new;
end
$$;
create trigger zz_security_log after insert or update of revoked_at on public.chip_lab_shares
  for each row execute function private.log_share_created();

create or replace function private.log_shared_copy() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.log_event('chip_lab.shared_copy', jsonb_build_object('design_id', new.id));
  return new;
end
$$;
create trigger zz_security_log_copy after insert on public.chip_lab_designs
  for each row when (new.origin = 'shared-copy') execute function private.log_shared_copy();

-- ------------------------------------------------------------------ direct-write limits (tables written through RLS)
-- BEFORE INSERT trigger: TG_ARGV[0] = most inserts per window, TG_ARGV[1] = window in seconds.
create or replace function private.rate_limit_insert() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.throttle('insert:' || tg_table_name, 'user', tg_argv[0]::integer, tg_argv[1]::integer,
    'Too many changes in a short time. Please wait a few minutes and try again.');
  return new;
end
$$;

-- BEFORE INSERT trigger: TG_ARGV[0] = most rows one user may keep in this table.
create or replace function private.cap_rows_per_user() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := (to_jsonb(new) ->> 'user_id')::uuid;
  n bigint;
begin
  if uid is null then return new; end if;
  execute format('select count(*) from %I.%I where user_id = $1', tg_table_schema, tg_table_name) into n using uid;
  if n >= tg_argv[0]::bigint then
    -- (Not logged: the refused insert rolls back, and a log row with it. Supabase's API logs show these 400s.)
    raise exception 'You have reached the limit of % saved items here. Delete some old ones first.', tg_argv[0]
      using errcode = 'check_violation', hint = 'row_cap';
  end if;
  return new;
end
$$;
revoke all on all functions in schema private from public, anon, authenticated;

-- Insert rates (per signed-in user).
create trigger zz_rate_limit before insert on public.chip_lab_designs for each row execute function private.rate_limit_insert('120', '3600');
create trigger zz_rate_limit before insert on public.saved_explorations for each row execute function private.rate_limit_insert('120', '3600');
create trigger zz_rate_limit before insert on public.exploration_shares for each row execute function private.rate_limit_insert('30', '3600');
create trigger zz_rate_limit before insert on public.exploration_notes for each row execute function private.rate_limit_insert('300', '3600');
create trigger zz_rate_limit before insert on public.project_notes for each row execute function private.rate_limit_insert('300', '3600');
create trigger zz_rate_limit before insert on public.bookmarks for each row execute function private.rate_limit_insert('600', '3600');
create trigger zz_rate_limit before insert on public.learning_activity for each row execute function private.rate_limit_insert('600', '3600');
-- Importing browser work after the first sign-in can be a few hundred items at once.
create trigger zz_rate_limit before insert on public.anonymous_imports for each row execute function private.rate_limit_insert('2000', '3600');

-- Row caps where none existed (chip_lab_designs, project_progress and student_projects already have theirs).
create trigger zz_row_cap before insert on public.saved_explorations for each row execute function private.cap_rows_per_user('500');
create trigger zz_row_cap before insert on public.exploration_shares for each row execute function private.cap_rows_per_user('200');
create trigger zz_row_cap before insert on public.exploration_notes for each row execute function private.cap_rows_per_user('2000');
create trigger zz_row_cap before insert on public.project_notes for each row execute function private.cap_rows_per_user('2000');
create trigger zz_row_cap before insert on public.bookmarks for each row execute function private.cap_rows_per_user('2000');
create trigger zz_row_cap before insert on public.learning_progress for each row execute function private.cap_rows_per_user('5000');
create trigger zz_row_cap before insert on public.anonymous_imports for each row execute function private.cap_rows_per_user('5000');

-- ------------------------------------------------------------------ least privilege
do $$
declare
  t record;
begin
  for t in
    select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relkind in ('r', 'p', 'v', 'm', 'f')
  loop
    execute format('revoke truncate, references, trigger on public.%I from anon, authenticated', t.relname);
  end loop;
end
$$;
-- Tables and functions made by later migrations (as this role): no TRUNCATE/REFERENCES/TRIGGER for the API roles,
-- and no execute right for visitors unless the migration grants it on purpose.
alter default privileges in schema public revoke truncate, references, trigger on tables from anon, authenticated;
alter default privileges in schema public revoke execute on functions from anon;
alter default privileges revoke execute on functions from public;

-- ------------------------------------------------------------------ storage
-- Was: create policy "model assets: public read" on storage.objects for select to anon, authenticated using (bucket_id = 'model-assets');
-- A SELECT policy is only needed to list or download through the API; public URLs of a public bucket don't use it.
drop policy if exists "model assets: public read" on storage.objects;

-- Let the API pick up the moved and wrapped functions straight away (Supabase also does this on its own).
notify pgrst, 'reload schema';
