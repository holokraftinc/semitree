-- Migration 14 (Chip Lab Phase 1, 2026-12-13): Chip Lab accounts, saved designs, tool jobs,
-- the anonymous-work import log and a personal data export.
--
-- Security model (the site is a static export, so the database is the only place access is enforced):
--  * Nothing in this migration is readable or writable by `anon`. A visitor who is not signed in gets
--    "permission denied" from every Chip Lab table and function, whatever the browser code does.
--  * Every row belongs to one user (user_id defaults to auth.uid(), and RLS checks it on every read and write),
--    so one user can never read or change another user's Chip Lab data.
--  * Tool jobs (compile, simulate, synthesize) can only be requested through chip_lab_request_job(), which checks
--    that the design belongs to the caller. Only a trusted worker (service role, never in the browser) can set
--    a job's status or result.
--  * Older writes never overwrite newer ones (same rule as project_progress), so importing old browser work
--    cannot replace a newer copy in the account.

-- ------------------------------------------------------------------ Chip Lab profile
-- Linked one-to-one to the existing identity (auth.users) and the site profile (public.profiles).
-- It holds only Chip Lab settings; name, picture and privacy stay in public.profiles.
create table public.chip_lab_profiles (
  user_id        uuid primary key references auth.users (id) on delete cascade default auth.uid(),
  preferred_hdl  text not null default 'verilog' check (preferred_hdl in ('verilog', 'systemverilog', 'vhdl')),
  editor_settings jsonb not null default '{}'::jsonb check (jsonb_typeof(editor_settings) = 'object' and pg_column_size(editor_settings) <= 4096),
  first_seen_at  timestamptz not null default now(),
  last_seen_at   timestamptz not null default now(),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);
create trigger chip_lab_profiles_touch before update on public.chip_lab_profiles
  for each row execute function public.touch_updated_at();

-- Creates the caller's Chip Lab profile on the first visit and records the visit. Returns the row.
create or replace function public.ensure_chip_lab_profile() returns public.chip_lab_profiles
language plpgsql
security invoker
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  r public.chip_lab_profiles;
begin
  if me is null then
    raise exception 'Sign in to use Chip Lab' using errcode = '42501';
  end if;
  insert into public.chip_lab_profiles (user_id) values (me)
    on conflict (user_id) do update set last_seen_at = now()
    returning * into r;
  return r;
end
$$;

-- ------------------------------------------------------------------ saved designs
create table public.chip_lab_designs (
  id                uuid primary key default gen_random_uuid(),
  user_id           uuid not null references auth.users (id) on delete cascade default auth.uid(),
  -- A stable id chosen by the browser, so the same design saved twice (or imported twice) is one row.
  client_id         text not null check (client_id ~ '^[A-Za-z0-9_-]{1,64}$'),
  name              text not null check (char_length(btrim(name)) between 1 and 120),
  kind              text not null default 'hdl' check (kind in ('hdl', 'logic-circuit')),
  language          text not null default 'verilog' check (language in ('verilog', 'systemverilog', 'vhdl', 'semitree-circuit')),
  -- Source files as { "<path>": "<text>" }; a logic circuit is stored as { "circuit.json": "<json>" }.
  files             jsonb not null default '{}'::jsonb check (jsonb_typeof(files) = 'object' and pg_column_size(files) <= 262144),
  top_module        text check (top_module ~ '^[A-Za-z_][A-Za-z0-9_$]{0,63}$'),
  -- Where the design came from: made in Chip Lab, or imported from work saved in a browser before sign-in.
  origin            text not null default 'chip-lab' check (origin in ('chip-lab', 'browser-import')),
  client_updated_at timestamptz not null default now(),
  revision          integer not null default 1,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  unique (user_id, client_id),
  check ((kind = 'logic-circuit') = (language = 'semitree-circuit'))
);
create index chip_lab_designs_user_updated on public.chip_lab_designs (user_id, updated_at desc);

create trigger chip_lab_designs_touch before update on public.chip_lab_designs
  for each row execute function public.touch_updated_at();
create trigger chip_lab_designs_revision before update on public.chip_lab_designs
  for each row execute function public.bump_revision();
create trigger chip_lab_designs_revision_start before insert on public.chip_lab_designs
  for each row execute function public.start_revision();

-- An update based on an older copy than the one stored changes nothing (newer account data always wins).
create or replace function public.ignore_stale_design_update() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.client_updated_at < old.client_updated_at then
    return null;
  end if;
  -- The owner and the browser id never change.
  new.user_id := old.user_id;
  new.client_id := old.client_id;
  return new;
end
$$;
revoke all on function public.ignore_stale_design_update() from public, anon, authenticated;
create trigger chip_lab_designs_a_stale before update on public.chip_lab_designs
  for each row execute function public.ignore_stale_design_update();

create or replace function public.limit_chip_lab_designs() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (select count(*) from public.chip_lab_designs where user_id = new.user_id) >= 200 then
    raise exception 'You can keep up to 200 designs. Delete one first.' using errcode = 'check_violation';
  end if;
  return new;
end
$$;
revoke all on function public.limit_chip_lab_designs() from public, anon, authenticated;
create trigger chip_lab_designs_limit before insert on public.chip_lab_designs
  for each row execute function public.limit_chip_lab_designs();

-- ------------------------------------------------------------------ tool jobs
-- The compiler, simulator and synthesis tools arrive in later phases. Their requests go through this table so
-- the access rules exist (and are tested) before the tools do. A browser can request a job for its own design
-- and read its own jobs; only a trusted worker using the service role can update one.
create table public.chip_lab_jobs (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references auth.users (id) on delete cascade default auth.uid(),
  design_id    uuid not null references public.chip_lab_designs (id) on delete cascade,
  kind         text not null check (kind in ('compile', 'simulate', 'synthesize')),
  status       text not null default 'queued' check (status in ('queued', 'running', 'succeeded', 'failed', 'cancelled')),
  design_revision integer not null,
  result       jsonb check (result is null or (jsonb_typeof(result) = 'object' and pg_column_size(result) <= 524288)),
  created_at   timestamptz not null default now(),
  started_at   timestamptz,
  finished_at  timestamptz
);
create index chip_lab_jobs_user_created on public.chip_lab_jobs (user_id, created_at desc);
create index chip_lab_jobs_queue on public.chip_lab_jobs (created_at) where status = 'queued';

create or replace function public.chip_lab_request_job(p_design_id uuid, p_kind text) returns public.chip_lab_jobs
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  d public.chip_lab_designs;
  r public.chip_lab_jobs;
begin
  if me is null then
    raise exception 'Sign in to use Chip Lab' using errcode = '42501';
  end if;
  select * into d from public.chip_lab_designs where id = p_design_id and user_id = me;
  if not found then
    -- The same answer for "no such design" and "someone else's design", so ids can't be probed.
    raise exception 'Design not found' using errcode = '42501';
  end if;
  if p_kind not in ('compile', 'simulate', 'synthesize') then
    raise exception 'Unknown tool' using errcode = 'check_violation';
  end if;
  if (select count(*) from public.chip_lab_jobs where user_id = me and status in ('queued', 'running')) >= 5 then
    raise exception 'You already have 5 jobs waiting. Let one finish first.' using errcode = 'check_violation';
  end if;
  insert into public.chip_lab_jobs (user_id, design_id, kind, design_revision)
    values (me, d.id, p_kind, d.revision)
    returning * into r;
  return r;
end
$$;

-- A user may cancel their own job while it waits.
create or replace function public.chip_lab_cancel_job(p_job_id uuid) returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'Sign in to use Chip Lab' using errcode = '42501';
  end if;
  update public.chip_lab_jobs set status = 'cancelled', finished_at = now()
   where id = p_job_id and user_id = auth.uid() and status = 'queued';
end
$$;

-- ------------------------------------------------------------------ anonymous-work import log
-- One row per item of browser work the user chose to import, so the same item is never imported twice and the
-- user can see what came from where. Only written after the user confirms the import in the browser.
create table public.anonymous_imports (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references auth.users (id) on delete cascade default auth.uid(),
  source       text not null check (source in ('chip-explorer', 'circuit-builder', 'projects', 'reading-progress')),
  item_key     text not null check (item_key ~ '^[A-Za-z0-9_.:~/-]{1,200}$'),
  outcome      text not null check (outcome in ('imported', 'kept-newer-account-copy')),
  target_table text check (target_table ~ '^[a-z_]{1,64}$'),
  target_id    text check (char_length(target_id) <= 200),
  imported_at  timestamptz not null default now(),
  unique (user_id, source, item_key)
);

-- ------------------------------------------------------------------ access rules
alter table public.chip_lab_profiles enable row level security;
alter table public.chip_lab_designs enable row level security;
alter table public.chip_lab_jobs enable row level security;
alter table public.anonymous_imports enable row level security;

-- Start from no rights at all (Supabase's default privileges grant everything to the API roles), then grant
-- exactly what each table needs.
revoke all on public.chip_lab_profiles, public.chip_lab_designs, public.chip_lab_jobs, public.anonymous_imports from anon, authenticated, public;

grant select, insert, delete on public.chip_lab_profiles to authenticated;
grant update (preferred_hdl, editor_settings, last_seen_at) on public.chip_lab_profiles to authenticated;
create policy "chip lab profiles: owner" on public.chip_lab_profiles for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

grant select, insert, update, delete on public.chip_lab_designs to authenticated;
create policy "chip lab designs: owner" on public.chip_lab_designs for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- Jobs: read your own; create only through chip_lab_request_job(); never update directly.
grant select on public.chip_lab_jobs to authenticated;
create policy "chip lab jobs: owner reads" on public.chip_lab_jobs for select to authenticated
  using (user_id = (select auth.uid()));

grant select, insert, delete on public.anonymous_imports to authenticated;
create policy "anonymous imports: owner" on public.anonymous_imports for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

revoke all on function public.ensure_chip_lab_profile(), public.chip_lab_request_job(uuid, text), public.chip_lab_cancel_job(uuid) from public, anon;
grant execute on function public.ensure_chip_lab_profile(), public.chip_lab_request_job(uuid, text), public.chip_lab_cancel_job(uuid) to authenticated;

-- ------------------------------------------------------------------ personal data export
-- Everything the database holds about the signed-in user, as one JSON document. It runs with the caller's own
-- rights (security invoker), so Row Level Security still limits every table to the caller's rows; the explicit
-- user filters are a second guard. Files in storage are listed by the site, which can read the caller's folders.
create or replace function public.export_my_data() returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  t text;
  rows jsonb;
  out jsonb;
begin
  if me is null then
    raise exception 'Not signed in' using errcode = '42501';
  end if;
  out := jsonb_build_object(
    'format', 'semitree.account-export',
    'version', 1,
    'exported_at', now(),
    'user_id', me,
    'profile', (select to_jsonb(p) from public.profiles p where p.id = me)
  );
  foreach t in array array[
    'user_preferences', 'saved_explorations', 'exploration_shares', 'exploration_notes', 'bookmarks',
    'learning_progress', 'learning_activity', 'project_progress', 'student_projects', 'project_notes',
    'quiz_attempts', 'chip_lab_profiles', 'chip_lab_designs', 'chip_lab_jobs', 'anonymous_imports'
  ] loop
    if to_regclass('public.' || t) is not null then
      execute format('select coalesce(jsonb_agg(to_jsonb(x)), ''[]''::jsonb) from public.%I x where x.user_id = $1', t)
        into rows using me;
      out := out || jsonb_build_object(t, rows);
    end if;
  end loop;
  return out;
end
$$;
revoke all on function public.export_my_data() from public, anon;
grant execute on function public.export_my_data() to authenticated;
